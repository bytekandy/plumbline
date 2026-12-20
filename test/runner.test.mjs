import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LEDGER_KEEP, runDue, runRule } from '../src/lib/runner.js';
import { createFakeStore, issues, makeDeps, makeRule } from './helpers.mjs';

const MIN = 60 * 1000;

const setup = async (ruleOverrides, depOverrides) => {
  const { store, data } = createFakeStore();
  const rule = makeRule(ruleOverrides);
  await store.saveRule(rule);
  const deps = makeDeps({ store, ...depOverrides });
  return { store, data, rule, deps };
};

test('zero violations: pass, and the first run goes in the ledger', async () => {
  const { store, rule, deps } = await setup();
  const outcome = await runRule(rule, deps, { now: 1000 });
  assert.equal(outcome.run.result, 'pass');
  assert.equal(outcome.run.count, 0);
  assert.equal(outcome.recorded, true);
  assert.equal((await store.listRuns(rule.id, 10)).length, 1);
  assert.equal((await store.getRule(rule.id)).lastRun.result, 'pass');
});

test('violations: fail with the sample issues and exact count', async () => {
  const { rule, deps } = await setup({}, { enumerate: async () => ({ count: 3, truncated: false, issues: issues('A-1', 'A-2', 'A-3') }) });
  const outcome = await runRule(rule, deps, { now: 1000 });
  assert.equal(outcome.run.result, 'fail');
  assert.equal(outcome.run.count, 3);
  assert.deepEqual(outcome.run.sample.map((i) => i.key), ['A-1', 'A-2', 'A-3']);
});

test('the ledger keeps at most 25 sample issues but reports the true count', async () => {
  const many = issues(...Array.from({ length: 120 }, (_, i) => `A-${i + 1}`));
  const { rule, deps } = await setup({}, { enumerate: async () => ({ count: 120, truncated: false, issues: many }) });
  const { run } = await runRule(rule, deps, { now: 1000 });
  assert.equal(run.count, 120);
  assert.equal(run.sample.length, 25);
});

test('Jira failure is an error result and NEVER a pass', async () => {
  const { store, rule, deps } = await setup({}, {
    enumerate: async () => {
      throw new Error('Issue search failed (500): boom');
    },
  });
  const { run } = await runRule(rule, deps, { now: 1000 });
  assert.equal(run.result, 'error');
  assert.equal(run.count, null);
  assert.match(run.error, /500/);
  assert.equal((await store.getRule(rule.id)).lastRun.result, 'error');
});

test('an unchanged result is not written to the ledger again within the hour', async () => {
  const { store, rule, deps } = await setup();
  await runRule(rule, deps, { now: 0 });
  const second = await runRule(await store.getRule(rule.id), deps, { now: 5 * MIN });
  assert.equal(second.recorded, false);
  assert.equal((await store.listRuns(rule.id, 10)).length, 1);
  // but the rule still shows the newer check time
  assert.equal((await store.getRule(rule.id)).lastRun.atMs, 5 * MIN);
});

test('a changed result IS written, and so is the hourly heartbeat', async () => {
  let violators = [];
  const { store, rule, deps } = await setup({}, {
    enumerate: async () => ({ count: violators.length, truncated: false, issues: violators }),
  });
  await runRule(rule, deps, { now: 0 });
  violators = issues('A-1');
  const changed = await runRule(await store.getRule(rule.id), deps, { now: 5 * MIN });
  assert.equal(changed.recorded, true);
  const heartbeat = await runRule(await store.getRule(rule.id), deps, { now: 5 * MIN + 60 * MIN });
  assert.equal(heartbeat.recorded, true);
  assert.equal((await store.listRuns(rule.id, 10)).length, 3);
});

test('manual re-check is always recorded', async () => {
  const { store, rule, deps } = await setup();
  await runRule(rule, deps, { now: 0 });
  const manual = await runRule(await store.getRule(rule.id), deps, { now: 1000, manual: true });
  assert.equal(manual.recorded, true);
  assert.equal(manual.run.trigger, 'manual');
});

test('sentence still on the page: textState ok', async () => {
  const { rule, deps } = await setup();
  assert.equal((await runRule(rule, deps, { now: 1 })).run.textState, 'ok');
});

test('sentence edited on the page: textState changed, and the rule keeps running', async () => {
  const { rule, deps } = await setup({}, {
    fetchPage: async () => ({ status: 'ok', text: '<p>Every Critical bug should have an owner.</p>' }),
  });
  const { run } = await runRule(rule, deps, { now: 1 });
  assert.equal(run.textState, 'changed');
  assert.equal(run.result, 'pass'); // the JQL result is still reported honestly
});

test('page deleted: textState page-missing', async () => {
  const { rule, deps } = await setup({}, { fetchPage: async () => ({ status: 'missing' }) });
  assert.equal((await runRule(rule, deps, { now: 1 })).run.textState, 'page-missing');
});

test('page unreadable: textState unknown, never ok', async () => {
  const { rule, deps } = await setup({}, {
    fetchPage: async () => {
      throw new Error('Confluence down');
    },
  });
  const { run } = await runRule(rule, deps, { now: 1 });
  assert.equal(run.textState, 'unknown');
});

test('a rule deleted while its check runs is not brought back and leaves no ledger line', async () => {
  const { store, data, rule, deps } = await setup();
  deps.enumerate = async () => {
    await store.deleteRule(rule.id); // someone deletes it mid-run
    return { count: 0, truncated: false, issues: [] };
  };
  const outcome = await runRule(rule, deps, { now: 1 });
  assert.equal(outcome, null);
  assert.equal(await store.getRule(rule.id), undefined);
  assert.equal([...data.keys()].filter((key) => key.startsWith('run:')).length, 0);
});

test('a pause done while the check runs is not overwritten', async () => {
  const { store, rule, deps } = await setup();
  deps.enumerate = async () => {
    await store.patchRule(rule.id, (fresh) => ({ ...fresh, status: 'paused' }));
    return { count: 0, truncated: false, issues: [] };
  };
  await runRule(rule, deps, { now: 1 });
  assert.equal((await store.getRule(rule.id)).status, 'paused');
});

test('the ledger never grows past its limit', async () => {
  const { store, rule } = await setup();
  for (let i = 0; i < 5; i += 1) {
    await store.appendRun({ ruleId: rule.id, at: new Date(1_000_000 + i).toISOString() }, 3);
  }
  const runs = await store.listRuns(rule.id, 100);
  assert.equal(runs.length, 3);
  // the OLDEST were dropped, the newest kept, newest first
  assert.deepEqual(runs.map((r) => r.at), [1_000_004, 1_000_003, 1_000_002].map((ms) => new Date(ms).toISOString()));
  assert.ok(LEDGER_KEEP >= 100);
});

test('runDue runs only active rules, least recently checked first', async () => {
  const { store } = createFakeStore();
  await store.saveRule(makeRule({ id: 'recent', lastRun: { atMs: 900 } }));
  await store.saveRule(makeRule({ id: 'never' }));
  await store.saveRule(makeRule({ id: 'old', lastRun: { atMs: 100 } }));
  await store.saveRule(makeRule({ id: 'paused', status: 'paused' }));

  const order = [];
  const deps = makeDeps({
    store,
    enumerate: async (jql) => {
      order.push(jql);
      return { count: 0, truncated: false, issues: [] };
    },
  });
  // identify rules by their JQL
  for (const id of ['recent', 'never', 'old', 'paused']) await store.patchRule(id, (r) => ({ ...r, jql: `jql-${id}` }));

  const summary = await runDue(deps, { budgetMs: 10_000, now: () => 1000 });
  assert.deepEqual(order, ['jql-never', 'jql-old', 'jql-recent']);
  assert.deepEqual(summary, { total: 3, ran: 3, failedToRun: 0, skippedForTime: 0 });
});

test('runDue stops starting rules when the time budget is used and says how many it skipped', async () => {
  const { store } = createFakeStore();
  for (const id of ['r1', 'r2', 'r3']) await store.saveRule(makeRule({ id }));
  const deps = makeDeps({ store });
  let clock = 0;
  const summary = await runDue(deps, { budgetMs: 100, now: () => (clock += 60) });
  assert.equal(summary.total, 3);
  assert.equal(summary.ran + summary.skippedForTime, 3);
  assert.ok(summary.skippedForTime >= 1, 'something was skipped for time');
  assert.ok(summary.ran >= 1, 'something ran');
});

test('one rule that cannot be saved does not stop the others', async () => {
  const { store } = createFakeStore();
  await store.saveRule(makeRule({ id: 'bad', lastRun: { atMs: 1 } }));
  await store.saveRule(makeRule({ id: 'good', lastRun: { atMs: 2 } }));
  const realPatch = store.patchRule.bind(store);
  store.patchRule = async (id, change) => {
    if (id === 'bad') throw new Error('storage exploded');
    return realPatch(id, change);
  };
  const deps = makeDeps({ store });
  const originalError = console.error;
  console.error = () => {};
  try {
    const summary = await runDue(deps, { budgetMs: 10_000, now: () => 1000 });
    assert.equal(summary.failedToRun, 1);
    assert.equal(summary.ran, 1);
  } finally {
    console.error = originalError;
  }
  assert.equal((await store.getRule('good')).lastRun.result, 'pass');
});
