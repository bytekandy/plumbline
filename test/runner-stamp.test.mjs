import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runRule } from '../src/lib/runner.js';
import { createFakeStore, issues, makeDeps, makeRule } from './helpers.mjs';

const T = (m) => new Date(Date.UTC(2026, 11, 19, 12, m)).toISOString();
const MS = (m) => Date.parse(T(m));

/** A rule whose violation count we control from the test. */
const setup = async (ruleOverrides = {}) => {
  const { store } = createFakeStore();
  const rule = makeRule(ruleOverrides);
  await store.saveRule(rule);
  let count = 0;
  const deps = makeDeps({
    store,
    enumerate: async () => {
      if (count === 'boom') throw new Error('Issue search failed (500)');
      return { count, truncated: false, issues: issues(...Array.from({ length: count }, (_, i) => `A-${i + 1}`)) };
    },
  });
  const run = async (minute, nextCount, opts = {}) => {
    count = nextCount;
    const fresh = await store.getRule(rule.id);
    await runRule(fresh, deps, { now: MS(minute), ...opts });
    return store.getRule(rule.id);
  };
  return { store, rule, run };
};

const ledger = async (store, id, lines) => {
  for (const [minute, result] of lines) await store.appendRun({ ruleId: id, at: T(minute), result, count: result === 'fail' ? 1 : 0, textState: 'ok' }, 1000);
};

test('first run: status_since is the run time, marked first_seen; a pass sets last_passed_at', async () => {
  const { run } = await setup();
  const r = await run(0, 0);
  assert.equal(r.statusSince, T(0));
  assert.equal(r.statusSinceSource, 'first_seen');
  assert.equal(r.lastPassedAt, T(0));
});

test('first run that fails: last_passed_at is null, never made up', async () => {
  const { run } = await setup();
  const r = await run(0, 2);
  assert.equal(r.statusSince, T(0));
  assert.equal(r.lastPassedAt, null);
});

test('the same result again keeps status_since, and a pass moves last_passed_at forward', async () => {
  const { run } = await setup();
  await run(0, 0);
  const r = await run(5, 0);
  assert.equal(r.statusSince, T(0));
  assert.equal(r.lastPassedAt, T(5));
});

test('pass to fail resets status_since, and last_passed_at stays at the last pass', async () => {
  const { run } = await setup();
  await run(0, 0);
  await run(5, 0);
  const r = await run(10, 3);
  assert.equal(r.statusSince, T(10));
  assert.equal(r.statusSinceSource, 'observed');
  assert.equal(r.lastPassedAt, T(5));
  const still = await run(15, 3);
  assert.equal(still.statusSince, T(10));
  assert.equal(still.lastPassedAt, T(5));
});

test('fail to pass resets status_since again and updates last_passed_at', async () => {
  const { run } = await setup();
  await run(0, 0);
  await run(5, 3);
  const r = await run(10, 0);
  assert.equal(r.statusSince, T(10));
  assert.equal(r.statusSinceSource, 'observed');
  assert.equal(r.lastPassedAt, T(10));
});

test('an error is its own state: it resets status_since and is not a pass', async () => {
  const { run } = await setup();
  await run(0, 0);
  const r = await run(5, 'boom');
  assert.equal(r.lastRun.result, 'error');
  assert.equal(r.statusSince, T(5));
  assert.equal(r.lastPassedAt, T(0));
});

test('a manual re-check does not reset status_since', async () => {
  const { run } = await setup();
  await run(0, 0);
  const r = await run(3, 0, { manual: true });
  assert.equal(r.statusSince, T(0));
});

// ---- rules saved before this change have no stamp fields ----

const oldRule = (result, at) => ({ lastRun: { at, atMs: Date.parse(at), result, count: result === 'fail' ? 1 : 0, sample: [], textState: 'ok' } });

test('backfill: several streaks in the ledger, current run passes, so since is the start of the latest pass streak', async () => {
  const { store, rule, run } = await setup(oldRule('pass', T(30)));
  await ledger(store, rule.id, [[0, 'pass'], [10, 'fail'], [20, 'pass'], [30, 'pass']]);
  const r = await run(40, 0);
  assert.equal(r.statusSince, T(20));
  assert.equal(r.statusSinceSource, 'ledger');
  assert.equal(r.lastPassedAt, T(40));
});

test('backfill: a failing rule gets status_since from its fail streak and last_passed_at from the newest pass line', async () => {
  const { store, rule, run } = await setup(oldRule('fail', T(30)));
  await ledger(store, rule.id, [[0, 'pass'], [10, 'pass'], [20, 'fail'], [30, 'fail']]);
  const r = await run(40, 2);
  assert.equal(r.statusSince, T(20));
  assert.equal(r.statusSinceSource, 'ledger');
  assert.equal(r.lastPassedAt, T(10));
});

test('backfill: a failing rule with no pass in the ledger has last_passed_at null', async () => {
  const { store, rule, run } = await setup(oldRule('fail', T(30)));
  await ledger(store, rule.id, [[20, 'fail'], [30, 'fail']]);
  const r = await run(40, 2);
  assert.equal(r.statusSince, T(20));
  assert.equal(r.lastPassedAt, null);
});

test('backfill: an empty ledger falls back to the last known run and says first_seen', async () => {
  const { run } = await setup(oldRule('pass', T(30)));
  const r = await run(40, 0);
  assert.equal(r.statusSince, T(30));
  assert.equal(r.statusSinceSource, 'first_seen');
});

test('backfill: the result changed since the stored run, so this run starts a new state, no ledger needed', async () => {
  const { store, rule, run } = await setup(oldRule('pass', T(30)));
  await ledger(store, rule.id, [[0, 'pass'], [30, 'pass']]);
  const r = await run(40, 2);
  assert.equal(r.statusSince, T(40));
  assert.equal(r.statusSinceSource, 'observed');
  assert.equal(r.lastPassedAt, T(30));
});

test('a rule that already has the fields never reads the ledger again', async () => {
  const { store, run } = await setup({ ...oldRule('pass', T(30)), statusSince: T(5), statusSinceSource: 'observed', lastPassedAt: T(30) });
  const real = store.listRuns;
  let reads = 0;
  store.listRuns = async (...args) => { reads += 1; return real(...args); };
  const r = await run(40, 0);
  assert.equal(reads, 0);
  assert.equal(r.statusSince, T(5));
});
