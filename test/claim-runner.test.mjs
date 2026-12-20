import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runRule } from '../src/lib/runner.js';
import { displayStatus, runSignature, shouldRecord } from '../src/lib/runlogic.js';
import { createFakeStore, issues, makeClaimRule, makeDeps, makeRule, state } from './helpers.mjs';

const pageWithClaim = async () => ({ status: 'ok', text: '<p>ENGS-6 is still open.</p>' });

const setup = async (ruleOverrides, depOverrides) => {
  const { store } = createFakeStore();
  const rule = makeClaimRule(ruleOverrides);
  await store.saveRule(rule);
  return { store, rule, deps: makeDeps({ store, fetchPage: pageWithClaim, ...depOverrides }) };
};

test('claim is true: the violation query finds nothing, result pass, current states are recorded', async () => {
  const { rule, deps } = await setup({}, {
    fetchIssueStates: async () => ({ found: [state('ENGS-6', 'In Progress')], missing: [] }),
    enumerate: async () => ({ count: 0, truncated: false, issues: [] }),
  });
  const { run } = await runRule(rule, deps, { now: 1 });
  assert.equal(run.result, 'pass');
  assert.equal(run.claimStates[0].status, 'In Progress');
  assert.deepEqual(run.missingKeys, []);
});

test('claim is false: the page is out of date, the stale issue is listed', async () => {
  const { rule, deps } = await setup({}, {
    fetchIssueStates: async () => ({ found: [state('ENGS-6', 'Done')], missing: [] }),
    enumerate: async () => ({ count: 1, truncated: false, issues: issues('ENGS-6') }),
  });
  const { run, rule: saved } = await runRule(rule, deps, { now: 1 });
  assert.equal(run.result, 'fail');
  assert.deepEqual(run.sample.map((i) => i.key), ['ENGS-6']);
  assert.equal(displayStatus(saved).label, 'Page is out of date');
});

test('an issue Jira cannot find fails the rule and skips the JQL (Jira would reject a query naming it)', async () => {
  let jqlCalls = 0;
  const { rule, deps } = await setup({ claimKeys: ['ENGS-6', 'ENGS-99'] }, {
    fetchIssueStates: async () => ({ found: [state('ENGS-6', 'In Progress')], missing: ['ENGS-99'] }),
    enumerate: async () => {
      jqlCalls += 1;
      return { count: 0, truncated: false, issues: [] };
    },
  });
  const { run } = await runRule(rule, deps, { now: 1 });
  assert.equal(run.result, 'fail');
  assert.deepEqual(run.missingKeys, ['ENGS-99']);
  assert.equal(run.count, 1);
  assert.match(run.sample[0].summary, /Not found/);
  assert.equal(jqlCalls, 0);
});

test('Jira failing while reading the issues is an error, never "claim holds" and never "issue missing"', async () => {
  const { rule, deps } = await setup({}, {
    fetchIssueStates: async () => {
      throw new Error('Reading ENGS-6 failed (500): boom');
    },
  });
  const { run, rule: saved } = await runRule(rule, deps, { now: 1 });
  assert.equal(run.result, 'error');
  assert.match(run.error, /500/);
  assert.equal(displayStatus(saved).label, 'Check failed');
});

test('the JQL failing for a claim rule is an error too', async () => {
  const { rule, deps } = await setup({}, {
    fetchIssueStates: async () => ({ found: [state('ENGS-6')], missing: [] }),
    enumerate: async () => {
      throw new Error('Issue search failed (400)');
    },
  });
  assert.equal((await runRule(rule, deps, { now: 1 })).run.result, 'error');
});

test('policy rules never ask for issue states', async () => {
  const { store } = createFakeStore();
  const rule = makeRule();
  await store.saveRule(rule);
  let calls = 0;
  const deps = makeDeps({
    store,
    fetchIssueStates: async () => {
      calls += 1;
      return { found: [], missing: [] };
    },
  });
  await runRule(rule, deps, { now: 1 });
  assert.equal(calls, 0);
});

test('a change in a referenced issue status is written to the ledger even when the verdict is the same', async () => {
  let current = state('ENGS-6', 'In Progress');
  const { store, rule, deps } = await setup({}, {
    fetchIssueStates: async () => ({ found: [current], missing: [] }),
    enumerate: async () => ({ count: 0, truncated: false, issues: [] }),
  });
  await runRule(rule, deps, { now: 0 });
  const unchanged = await runRule(await store.getRule(rule.id), deps, { now: 5 * 60 * 1000 });
  assert.equal(unchanged.recorded, false);

  current = state('ENGS-6', 'In Review');
  const changed = await runRule(await store.getRule(rule.id), deps, { now: 10 * 60 * 1000 });
  assert.equal(changed.recorded, true);
  assert.equal((await store.listRuns(rule.id, 10)).length, 2);
});

test('a new fix version is a recorded change too', () => {
  const base = { result: 'pass', textState: 'ok', count: 0, sample: [], claimStates: [state('A-1', 'Done')] };
  const withVersion = { ...base, claimStates: [state('A-1', 'Done', { fixVersions: ['2.1'] })] };
  assert.notEqual(runSignature(base), runSignature(withVersion));
  assert.equal(shouldRecord({ atMs: 0, signature: runSignature(base) }, withVersion, { now: 1000 }), true);
});

test('claim labels', () => {
  const pass = { kind: 'claim', status: 'active', lastRun: { result: 'pass' } };
  const fail = { kind: 'claim', status: 'active', lastRun: { result: 'fail', count: 1 } };
  assert.deepEqual(displayStatus(pass), { label: 'Claim holds', appearance: 'success' });
  assert.deepEqual(displayStatus(fail), { label: 'Page is out of date', appearance: 'removed' });
  assert.equal(displayStatus({ ...fail, status: 'paused' }).label, 'Paused');
  assert.equal(displayStatus({ kind: 'claim', status: 'active', lastRun: { result: 'error' } }).label, 'Check failed');
  // old rules without a kind still read as before
  assert.equal(displayStatus({ status: 'active', lastRun: { result: 'fail', count: 2 } }).label, 'Failing: 2');
});
