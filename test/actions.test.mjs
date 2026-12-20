import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NO_RULES_HERE, NOT_VISIBLE, createTruthActions } from '../src/lib/actions.js';
import { shieldViews } from '../src/lib/shield.js';
import { toView } from '../src/lib/views.js';
import { createFakeStore, issues, makeClaimRule, makeRule } from './helpers.mjs';

const PAGE = '4521985';
const failedRun = (over = {}) => ({
  at: new Date().toISOString(), result: 'fail', count: 2, truncated: false,
  sample: issues('SECRET-1', 'SECRET-2'), claimStates: [], missingKeys: [], trigger: 'schedule', ...over,
});

/** Actions wired to a fake store, a viewer-permission shield, and spies that record any use of app-level access. */
const build = async ({ rules = [], canView = async () => true, viewer = {} } = {}) => {
  const { store } = createFakeStore();
  for (const rule of rules) await store.saveRule(rule);
  const calls = { canViewPage: 0, viewer: 0 };
  const shield = {
    searchAsViewer: async (jql) => {
      calls.viewer += 1;
      return (viewer.search ?? (async () => ({ count: 0, truncated: false, issues: [] })))(jql);
    },
    fetchStatesAsViewer: async (keys) => {
      calls.viewer += 1;
      return (viewer.states ?? (async () => ({ found: [], missing: [] })))(keys);
    },
  };
  const actions = createTruthActions({
    store,
    canViewPage: async (id) => { calls.canViewPage += 1; return canView(id); },
    viewsForViewer: (list) => shieldViews(list.map(toView), shield),
  });
  return { actions, calls, store };
};

test('empty installation (the Jira side): every action says so and checks nothing', async () => {
  const { actions, calls } = await build();
  for (const result of [
    await actions.getPageTruth({ pageId: PAGE }),
    await actions.checkPolicy({ ruleId: 'rule-1' }),
    await actions.listRules({}),
  ]) {
    assert.deepEqual(result, { error: NO_RULES_HERE });
  }
  assert.match(NO_RULES_HERE, /live in Confluence/);
  assert.match(NO_RULES_HERE, /not a pass/);
  assert.equal(calls.canViewPage, 0);
  assert.equal(calls.viewer, 0);
});

test('an empty answer is never shaped like a verdict', async () => {
  const { actions } = await build();
  const result = await actions.getPageTruth({ pageId: PAGE });
  assert.equal('safe_to_trust' in result, false);
  assert.equal('verdict' in result, false);
});

test('installation with rules but none on this page: unmonitored, not an error', async () => {
  const { actions } = await build({ rules: [makeRule({ id: 'other', pageId: '999', lastRun: failedRun() })] });
  const result = await actions.getPageTruth({ pageId: PAGE });
  assert.equal(result.verdict, 'unmonitored');
  assert.equal(result.safe_to_trust, false);
});

test('page truth: failing rule makes the page untrusted', async () => {
  const { actions } = await build({
    rules: [makeRule({ lastRun: failedRun() })],
    viewer: { search: async () => ({ count: 2, truncated: false, issues: issues('SECRET-1', 'SECRET-2') }) },
  });
  const result = await actions.getPageTruth({ pageId: PAGE });
  assert.equal(result.verdict, 'untrusted');
  assert.equal(result.safe_to_trust, false);
  assert.deepEqual(result.rules[0].issues.map((i) => i.key), ['SECRET-1', 'SECRET-2']);
});

test('a page the viewer cannot open gets the same answer as a missing page, and no rule data', async () => {
  const { actions, calls } = await build({ rules: [makeRule({ lastRun: failedRun() })], canView: async () => false });
  assert.deepEqual(await actions.getPageTruth({ pageId: PAGE }), { error: NOT_VISIBLE });
  assert.deepEqual(await actions.checkPolicy({ ruleId: 'rule-1' }), { error: NOT_VISIBLE });
  assert.deepEqual(await actions.checkPolicy({ ruleId: 'no-such-rule' }), { error: NOT_VISIBLE });
  assert.equal(calls.viewer, 0);
});

test('Mirror Shield over the actions: a viewer who sees nothing gets counts only, never keys or summaries', async () => {
  const { actions } = await build({
    rules: [makeRule({ lastRun: failedRun() }), makeClaimRule({ lastRun: failedRun({ count: 1, sample: issues('SECRET-1'), claimStates: [{ requestedKey: 'SECRET-1', key: 'SECRET-1', summary: 'private plan', status: 'Done' }] }) })],
    viewer: { search: async () => ({ count: 0, truncated: false, issues: [] }), states: async () => ({ found: [], missing: ['SECRET-1'] }) },
  });
  for (const result of [await actions.getPageTruth({ pageId: PAGE }), await actions.listRules({}), await actions.checkPolicy({ ruleId: 'rule-1' })]) {
    const text = JSON.stringify(result);
    assert.equal(text.includes('SECRET-'), false, text);
    assert.equal(text.includes('private plan'), false, text);
  }
  const truth = await actions.getPageTruth({ pageId: PAGE });
  assert.equal(truth.safe_to_trust, false);
  assert.equal(truth.rules.find((rule) => rule.kind === 'policy').hidden_violations, 2);
});

test('Mirror Shield fails closed: when the viewer cannot be asked, no issue details come back', async () => {
  const { actions } = await build({
    rules: [makeRule({ lastRun: failedRun() })],
    viewer: { search: async () => { throw new Error('asUser rejected for this client'); } },
  });
  const result = await actions.getPageTruth({ pageId: PAGE });
  const text = JSON.stringify(result);
  assert.equal(text.includes('SECRET-'), false, text);
  assert.equal(result.rules[0].details_unavailable, true);
  assert.equal(result.safe_to_trust, false);
});

test('list-rules only lists rules on pages the viewer can open', async () => {
  const { actions } = await build({
    rules: [makeRule({ id: 'a', pageId: '1', lastRun: failedRun() }), makeRule({ id: 'b', pageId: '2', lastRun: failedRun() })],
    canView: async (id) => id === '1',
    viewer: { search: async () => ({ count: 2, truncated: false, issues: issues('SECRET-1', 'SECRET-2') }) },
  });
  const result = await actions.listRules({});
  assert.deepEqual(result.rules.map((rule) => rule.rule_id), ['a']);
});

test('bad input is rejected before any lookup', async () => {
  const { actions, calls } = await build({ rules: [makeRule()] });
  assert.match((await actions.getPageTruth({ pageId: 'abc' })).error, /numeric/);
  assert.match((await actions.listRules({ pageId: 'abc' })).error, /numeric/);
  assert.equal(calls.canViewPage, 0);
});
