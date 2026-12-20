import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeStore, makeRule } from './helpers.mjs';

test('listRules follows the cursor past one page of results', async () => {
  const { store } = createFakeStore({ pageSize: 100 });
  for (let i = 0; i < 250; i += 1) await store.saveRule(makeRule({ id: `r${String(i).padStart(3, '0')}` }));
  assert.equal((await store.listRules()).length, 250);
});

test('listRulesForPage returns only that page', async () => {
  const { store } = createFakeStore();
  await store.saveRule(makeRule({ id: 'a', pageId: '1' }));
  await store.saveRule(makeRule({ id: 'b', pageId: '2' }));
  await store.saveRule(makeRule({ id: 'c', pageId: '1' }));
  const ids = (await store.listRulesForPage('1')).map((r) => r.id).sort();
  assert.deepEqual(ids, ['a', 'c']);
  assert.deepEqual(await store.listRulesForPage('999'), []);
});

test('rules and ledger lines do not leak into each other', async () => {
  const { store } = createFakeStore();
  await store.saveRule(makeRule({ id: 'a' }));
  await store.appendRun({ ruleId: 'a', at: '2026-12-15T10:00:00.000Z' }, 10);
  assert.equal((await store.listRules()).length, 1);
  assert.equal((await store.listRuns('a', 10)).length, 1);
});

test('ledger of one rule is not mixed up with a rule whose id starts the same way', async () => {
  const { store } = createFakeStore();
  await store.appendRun({ ruleId: 'abc', at: '2026-12-15T10:00:00.000Z' }, 10);
  await store.appendRun({ ruleId: 'abcd', at: '2026-12-15T11:00:00.000Z' }, 10);
  assert.equal((await store.listRuns('abc', 10)).length, 1);
  assert.equal((await store.listRuns('abcd', 10)).length, 1);
});

test('deleteRule removes the rule and only its own ledger', async () => {
  const { store, data } = createFakeStore();
  await store.saveRule(makeRule({ id: 'a' }));
  await store.saveRule(makeRule({ id: 'b' }));
  for (let i = 0; i < 60; i += 1) await store.appendRun({ ruleId: 'a', at: new Date(i * 1000).toISOString() }, 1000);
  await store.appendRun({ ruleId: 'b', at: '2026-12-15T10:00:00.000Z' }, 1000);

  await store.deleteRule('a');
  assert.equal(await store.getRule('a'), undefined);
  assert.equal((await store.listRuns('a', 100)).length, 0);
  assert.ok(await store.getRule('b'));
  assert.equal((await store.listRuns('b', 100)).length, 1);
  assert.equal([...data.keys()].filter((k) => k.startsWith('run:a:')).length, 0);
});

test('patchRule returns null for a rule that does not exist and never creates it', async () => {
  const { store } = createFakeStore();
  assert.equal(await store.patchRule('ghost', (r) => ({ ...r, status: 'paused' })), null);
  assert.equal(await store.getRule('ghost'), undefined);
});

test('listRuns returns newest first and respects the limit', async () => {
  const { store } = createFakeStore();
  for (const t of [3, 1, 2, 5, 4]) await store.appendRun({ ruleId: 'a', at: new Date(t * 1000).toISOString() }, 100);
  const runs = await store.listRuns('a', 3);
  assert.deepEqual(runs.map((r) => new Date(r.at).getTime() / 1000), [5, 4, 3]);
});
