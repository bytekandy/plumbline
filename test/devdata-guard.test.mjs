import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runRule } from '../src/lib/runner.js';
import { createFakeStore, issues, makeDeps, makeRule } from './helpers.mjs';

const PR_JQL = 'statusCategory = Done AND development[pullrequests].open > 0';
const PROBE = 'development[commits].all > 0';

const setup = async ({ jql = PR_JQL, rule = {}, answers }) => {
  const { store } = createFakeStore();
  const made = makeRule({ jql, ...rule });
  await store.saveRule(made);
  const asked = [];
  const deps = makeDeps({
    store,
    enumerate: async (query) => {
      asked.push(query);
      return answers(query);
    },
  });
  return { store, made, deps, asked };
};

const none = { count: 0, truncated: false, issues: [] };

test('a development rule with zero hits and no commits linked anywhere is NOT a pass', async () => {
  const { made, deps } = await setup({ answers: () => none });
  const { run } = await runRule(made, deps, { now: 1000 });
  assert.equal(run.result, 'error');
  assert.match(run.error, /no commits linked in Jira/i);
  assert.match(run.error, /development data is missing/i);
});

test('a development rule with zero hits is a pass when commits are linked, and the probe is the commits query', async () => {
  const { made, deps, asked } = await setup({
    answers: (q) => (q === PROBE ? { count: 1, truncated: true, issues: issues('A-1') } : none),
  });
  const { run } = await runRule(made, deps, { now: 1000 });
  assert.equal(run.result, 'pass');
  assert.deepEqual(asked, [PR_JQL, PROBE]);
});

test('a development rule that fails does not need the probe', async () => {
  const { made, deps, asked } = await setup({ answers: () => ({ count: 1, truncated: false, issues: issues('A-1') }) });
  const { run } = await runRule(made, deps, { now: 1000 });
  assert.equal(run.result, 'fail');
  assert.deepEqual(asked, [PR_JQL]);
});

test('if the probe itself cannot run, the result is an error, never a pass', async () => {
  const { made, deps } = await setup({
    answers: (q) => {
      if (q === PROBE) throw new Error('Issue search failed (500)');
      return none;
    },
  });
  const { run } = await runRule(made, deps, { now: 1000 });
  assert.equal(run.result, 'error');
});

test('ordinary rules never run a probe', async () => {
  const { made, deps, asked } = await setup({ jql: 'project = ENGS AND status = Done AND fixVersion is EMPTY', answers: () => none });
  const { run } = await runRule(made, deps, { now: 1000 });
  assert.equal(run.result, 'pass');
  assert.equal(asked.length, 1);
});

test('deployment rules are not guarded, because the probe says nothing about deployments', async () => {
  const { made, deps, asked } = await setup({ jql: 'deploymentEnvironmentType = production', answers: () => none });
  const { run } = await runRule(made, deps, { now: 1000 });
  assert.equal(run.result, 'pass');
  assert.equal(asked.length, 1);
});

test('the guard also reads as untrusted in the truth view', async () => {
  const { made, deps } = await setup({ answers: () => none });
  const { run, rule } = await runRule(made, deps, { now: Date.now() });
  const { ruleTruth } = await import('../src/lib/truth.js');
  const t = ruleTruth({ ...rule, display: { label: 'x' }, lastRun: run, textState: 'ok' }, Date.now());
  assert.equal(t.trusted, false);
  assert.equal(t.state, 'error');
});
