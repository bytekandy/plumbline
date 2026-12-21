import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTruthActions } from '../src/lib/actions.js';
import { toView } from '../src/lib/views.js';

const rule = {
  id: 'r1', pageId: '1', sentence: 'Done issues in ENGS must have a fix version.', textHash: 'a'.repeat(64), jql: 'x', status: 'active',
  approvedAt: '2026-12-21T00:00:00Z', kind: 'policy', textState: 'ok',
  lastRun: { at: new Date().toISOString(), result: 'fail', count: 3, sample: [], claimStates: [], missingKeys: [], textState: 'ok' },
};

const make = (loadPage) =>
  createTruthActions({
    store: { listRules: async () => [rule], listRulesForPage: async () => [rule], getRule: async () => rule, listRuns: async () => [] },
    canViewPage: async () => true,
    viewsForViewer: async (rules) => rules.map(toView),
    loadPage,
  });

const PAGE = '<p>Done issues in ENGS must have a fix version.</p><p>Every release has a rollback plan.</p>';

test('get-page-truth carries coverage next to the verdict, and coverage does not change safe_to_trust', async () => {
  const actions = make(async () => ({ status: 'ok', html: PAGE }));
  const out = await actions.getPageTruth({ pageId: '1' });
  assert.equal(out.coverage.state, 'ok');
  assert.equal(out.coverage.tested, 1);
  assert.equal(out.coverage.untested, 1);
  assert.equal(out.coverage.coverage_complete, false);
  assert.equal(out.safe_to_trust, false); // the failing rule decides this, as before
});

test('a rule that passes keeps the page trusted even when a promise is untested', async () => {
  const passing = { ...rule, lastRun: { ...rule.lastRun, result: 'pass', count: 0 } };
  const actions = createTruthActions({
    store: { listRules: async () => [passing], listRulesForPage: async () => [passing] },
    canViewPage: async () => true,
    viewsForViewer: async (rules) => rules.map(toView),
    loadPage: async () => ({ status: 'ok', html: PAGE }),
  });
  const out = await actions.getPageTruth({ pageId: '1' });
  assert.equal(out.safe_to_trust, true);
  assert.equal(out.coverage.coverage_complete, false);
});

test('if the page body cannot be read, coverage is unavailable and never zeros', async () => {
  const out = await make(async () => { throw new Error('Page read failed (503)'); }).getPageTruth({ pageId: '1' });
  assert.equal(out.coverage.state, 'unavailable');
  assert.equal('tested' in out.coverage, false);
  assert.equal('untested' in out.coverage, false);
  assert.equal(out.verdict, 'untrusted'); // the verdict itself is untouched
});

test('a missing page body is unavailable too', async () => {
  const out = await make(async () => ({ status: 'missing' })).getPageTruth({ pageId: '1' });
  assert.equal(out.coverage.state, 'unavailable');
});

test('no loader wired means unavailable, not an empty report', async () => {
  const out = await make(undefined).getPageTruth({ pageId: '1' });
  assert.equal(out.coverage.state, 'unavailable');
});

test('coverage holds only page text and the rule state, no issue keys or summaries', async () => {
  const withIssues = { ...rule, lastRun: { ...rule.lastRun, sample: [{ key: 'SECRET-9', summary: 'private plans' }] } };
  const actions = createTruthActions({
    store: { listRules: async () => [withIssues], listRulesForPage: async () => [withIssues] },
    canViewPage: async () => true,
    viewsForViewer: async (rules) => rules.map(toView),
    loadPage: async () => ({ status: 'ok', html: PAGE }),
  });
  const out = await actions.getPageTruth({ pageId: '1' });
  assert.equal(JSON.stringify(out.coverage).includes('SECRET'), false);
  assert.equal(JSON.stringify(out.coverage).includes('private'), false);
});
