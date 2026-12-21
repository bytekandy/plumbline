import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STALE_AFTER_MS, pageTruth, ruleTruth, sortByConcern } from '../src/lib/truth.js';
import { createFakeStore } from './helpers.mjs';

const NOW = Date.parse('2026-12-20T10:00:00Z');
const view = (over = {}, last = {}) => ({
  id: 'r', pageId: '1', sentence: 'S', kind: 'policy', status: 'active', textState: 'ok',
  display: { label: 'Passing' },
  lastRun: { at: new Date(NOW - 60_000).toISOString(), result: 'pass', count: 0, sample: [], claimStates: [], missingKeys: [], ...last },
  ...over,
});

test('all passing, fresh, unchanged = trusted', () => {
  const t = pageTruth([view()], NOW);
  assert.equal(t.safe_to_trust, true);
  assert.equal(t.verdict, 'trusted');
});

test('one failing rule makes the page untrusted and names the rule', () => {
  const t = pageTruth([view(), view({ id: 'x', sentence: 'Bad rule' }, { result: 'fail', count: 2, sample: [{ key: 'A-1', summary: 's' }] })], NOW);
  assert.equal(t.safe_to_trust, false);
  assert.equal(t.verdict, 'untrusted');
  assert.match(t.reasons[0], /Bad rule/);
  assert.equal(t.rules[1].violations, 2);
});

test('a check error is never trusted', () => {
  assert.equal(pageTruth([view({}, { result: 'error', error: 'boom' })], NOW).safe_to_trust, false);
});

test('a stale pass is not trusted', () => {
  const old = view({}, { at: new Date(NOW - STALE_AFTER_MS - 1000).toISOString() });
  const t = pageTruth([old], NOW);
  assert.equal(t.safe_to_trust, false);
  assert.equal(t.rules[0].stale, true);
});

test('a drifted sentence is not trusted even when the query passes', () => {
  for (const textState of ['changed', 'page-missing', 'unknown']) {
    assert.equal(pageTruth([view({ textState })], NOW).safe_to_trust, false, textState);
  }
});

test('a rule that never ran is not trusted', () => {
  assert.equal(pageTruth([view({ lastRun: null })], NOW).safe_to_trust, false);
});

test('a claim naming a missing issue is not trusted', () => {
  assert.equal(pageTruth([view({ kind: 'claim' }, { missingKeys: ['A-9'] })], NOW).safe_to_trust, false);
});

test('no rules: unmonitored, not trusted, and the reason says nothing was verified', () => {
  const t = pageTruth([], NOW);
  assert.equal(t.verdict, 'unmonitored');
  assert.equal(t.safe_to_trust, false);
  assert.match(t.reasons[0], /nothing here has been verified/);
});

test('paused rules are ignored in the verdict but counted', () => {
  const t = pageTruth([view(), view({ status: 'paused' }, { result: 'fail', count: 5 })], NOW);
  assert.equal(t.verdict, 'trusted');
  assert.equal(t.paused_rules, 1);
  assert.equal(pageTruth([view({ status: 'paused' })], NOW).verdict, 'unmonitored');
});

test('hidden violations are reported as a count, with no keys', () => {
  const r = ruleTruth(view({ shield: { hidden: 2, hiddenAtLeast: false, unavailable: false } }, { result: 'fail', count: 3, sample: [{ key: 'A-1', summary: 's' }] }), NOW);
  assert.equal(r.hidden_violations, 2);
  assert.deepEqual(r.issues.map((i) => i.key), ['A-1']);
});

test('data that changed since the last check is explained, not shown as a hidden issue', () => {
  const r = ruleTruth(view({ shield: { hidden: 0, hiddenAtLeast: false, unavailable: false, changed: true } }, { result: 'fail', count: 1, sample: [] }), NOW);
  assert.equal(r.hidden_violations, 0);
  assert.equal(r.trusted, false);
  assert.ok(r.problems.some((p) => /changed since the last check/.test(p)));
});

test('sortByConcern puts failing rules first', () => {
  const sorted = sortByConcern([{ id: 1, trusted: true, state: 'pass' }, { id: 2, trusted: false, state: 'fail' }, { id: 3, trusted: false, state: 'paused' }]);
  assert.deepEqual(sorted.map((r) => r.id), [2, 1, 3]);
});

test('counter: counts every executed check, starts at 0', async () => {
  const { store } = createFakeStore();
  assert.deepEqual(await store.getStats(), { checks: 0 });
  await store.addChecks(1);
  await store.addChecks(2);
  assert.equal((await store.getStats()).checks, 3);
});
