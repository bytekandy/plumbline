import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runDue, runRule } from '../src/lib/runner.js';
import { createFakeStore, makeDeps, makeRule } from './helpers.mjs';

test('every executed check adds one to the counter, scheduled or manual, pass or error', async () => {
  const { store } = createFakeStore();
  await store.saveRule(makeRule({ id: 'a' }));
  await store.saveRule(makeRule({ id: 'b', textHash: 'h2' }));
  let fail = false;
  const deps = makeDeps({ store, enumerate: async () => { if (fail) throw new Error('x'); return { count: 0, truncated: false, issues: [] }; } });
  await runDue(deps, { budgetMs: 10000 });
  assert.equal((await store.getStats()).checks, 2);
  fail = true;
  await runRule(await store.getRule('a'), deps, { manual: true, now: Date.now() + 1 });
  assert.equal((await store.getStats()).checks, 3);
});

test('paused rules do not add to the counter', async () => {
  const { store } = createFakeStore();
  await store.saveRule(makeRule({ id: 'p', status: 'paused' }));
  await runDue(makeDeps({ store }), { budgetMs: 10000 });
  assert.equal((await store.getStats()).checks, 0);
});
