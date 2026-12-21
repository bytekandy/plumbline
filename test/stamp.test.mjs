import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RECHECK_EVERY_MINUTES, STALE_AFTER_MS, oldestCheck, pageTruth, ruleTruth } from '../src/lib/truth.js';
import { shieldViews } from '../src/lib/shield.js';

// "Now" is 2026-12-21 22:10 UTC. The last check was at 22:00 UTC, so the stamp runs until 22:15 UTC.
const NOW = Date.parse('2026-12-21T22:10:00Z');
const CHECKED = '2026-12-21T22:00:00.000Z';

const view = (over = {}, last = {}) => ({
  id: 'r', pageId: '1', sentence: 'S', kind: 'policy', status: 'active', textState: 'ok',
  display: { label: 'Passing' },
  statusSince: '2026-12-19T09:30:00.000Z',
  statusSinceSource: 'observed',
  lastPassedAt: '2026-12-21T22:00:00.000Z',
  lastRun: { at: CHECKED, result: 'pass', count: 0, sample: [], claimStates: [], missingKeys: [], ...last },
  ...over,
});

test('a fresh result is valid for 15 minutes after the check and says it is re-checked every 5', () => {
  const r = ruleTruth(view(), NOW);
  assert.equal(STALE_AFTER_MS, 15 * 60 * 1000);
  assert.equal(r.valid_until, '2026-12-21T22:15:00.000Z');
  assert.equal(r.recheck_every_minutes, 5);
  assert.equal(RECHECK_EVERY_MINUTES, 5);
  assert.equal(r.stale, false);
});

test('at exactly 15 minutes the result is still valid, one millisecond later it is not', () => {
  const edge = Date.parse(CHECKED) + STALE_AFTER_MS;
  const atEdge = ruleTruth(view(), edge);
  assert.equal(atEdge.stale, false);
  assert.equal(atEdge.trusted, true);
  assert.match(atEdge.stamp, /trust until 22:15 UTC/);

  const past = ruleTruth(view(), edge + 1);
  assert.equal(past.stale, true);
  assert.equal(past.trusted, false);
  assert.equal(past.valid_until, '2026-12-21T22:15:00.000Z');
  assert.match(past.stamp, /expired at 22:15 UTC/);
  assert.doesNotMatch(past.stamp, /trust until/);
});

test('a rule that never ran has no dates at all, never an invented one', () => {
  const r = ruleTruth(view({ lastRun: null, statusSince: undefined, lastPassedAt: undefined }), NOW);
  assert.equal(r.valid_until, null);
  assert.equal(r.status_since, null);
  assert.equal(r.last_passed_at, null);
  assert.equal(r.stamp, 'Not checked yet.');
});

test('status_since, its source and last_passed_at come from the stored rule', () => {
  const r = ruleTruth(view({ statusSinceSource: 'ledger', lastPassedAt: '2026-12-19T09:30:00.000Z' }), NOW);
  assert.equal(r.status_since, '2026-12-19T09:30:00.000Z');
  assert.equal(r.status_since_source, 'ledger');
  assert.equal(r.last_passed_at, '2026-12-19T09:30:00.000Z');
});

test('a rule that never passed has last_passed_at null', () => {
  const r = ruleTruth(view({ lastPassedAt: null }, { result: 'fail', count: 1, sample: [{ key: 'A-1', summary: 's' }] }), NOW);
  assert.equal(r.last_passed_at, null);
  assert.doesNotMatch(r.stamp, /last passed/);
});

test('sentence_changed_since_approval follows the drift check', () => {
  assert.equal(ruleTruth(view({ textState: 'ok' }), NOW).sentence_changed_since_approval, false);
  assert.equal(ruleTruth(view({ textState: 'changed' }), NOW).sentence_changed_since_approval, true);
  assert.equal(ruleTruth(view({ textState: 'unknown' }), NOW).sentence_changed_since_approval, false);
});

test('stamp line for a passing rule', () => {
  assert.equal(
    ruleTruth(view(), NOW).stamp,
    'Passing, checked 22:00 UTC, trust until 22:15 UTC, passing since 19 Dec 09:30 UTC. Re-checked every 5 minutes.',
  );
});

test('stamp line for a failing rule says when it last passed', () => {
  const r = ruleTruth(
    view({ statusSince: '2026-12-21T21:10:00.000Z', lastPassedAt: '2026-12-21T18:05:00.000Z' }, { result: 'fail', count: 3, sample: [{ key: 'SECRET-1', summary: 'private' }] }),
    NOW,
  );
  assert.equal(
    r.stamp,
    'Failing, checked 22:00 UTC, trust until 22:15 UTC, failing since 21:10 UTC, last passed 18:05 UTC. Re-checked every 5 minutes.',
  );
});

test('stamp line for an errored check never reads like a pass', () => {
  const r = ruleTruth(view({}, { result: 'error', error: 'boom', count: null }), NOW);
  assert.match(r.stamp, /^Check failed, checked 22:00 UTC/);
  assert.doesNotMatch(r.stamp, /Passing/);
});

test('stamp line for a paused rule', () => {
  assert.equal(ruleTruth(view({ status: 'paused' }), NOW).stamp, 'Paused, not being checked.');
});

test('the stamp never carries issue keys or summaries', () => {
  const r = ruleTruth(view({}, { result: 'fail', count: 1, sample: [{ key: 'SECRET-9', summary: 'private plans' }] }), NOW);
  assert.doesNotMatch(JSON.stringify([r.stamp, r.valid_until, r.status_since, r.last_passed_at]), /SECRET|private/);
});

test('Mirror Shield does not change the stamp, only the issue list', async () => {
  const failing = view({}, { result: 'fail', count: 2, sample: [{ key: 'X-1', summary: 'a' }, { key: 'SECRET-9', summary: 'private' }] });
  failing.jql = 'project = X';
  const [shielded] = await shieldViews([failing], {
    searchAsViewer: async () => ({ count: 1, truncated: false, issues: [{ key: 'X-1' }] }),
  });
  const open = ruleTruth(failing, NOW);
  const filtered = ruleTruth(shielded, NOW);
  for (const field of ['valid_until', 'status_since', 'status_since_source', 'last_passed_at', 'stamp', 'recheck_every_minutes']) {
    assert.equal(filtered[field], open[field], field);
  }
  assert.equal(filtered.hidden_violations, 1);
  assert.equal(JSON.stringify(filtered).includes('SECRET'), false);
});

// ---- the page level ----

test('page valid_until is the earliest across active rules, and now is the response time', () => {
  const early = view({ id: 'a' }, { at: '2026-12-21T22:02:00.000Z' });
  const late = view({ id: 'b' }, { at: '2026-12-21T22:08:00.000Z' });
  const t = pageTruth([late, early], NOW);
  assert.equal(t.valid_until, '2026-12-21T22:17:00.000Z');
  assert.equal(t.now, '2026-12-21T22:10:00.000Z');
});

test('page valid_until ignores paused rules', () => {
  const paused = view({ id: 'p', status: 'paused' }, { at: '2026-12-21T20:00:00.000Z' });
  const t = pageTruth([paused, view()], NOW);
  assert.equal(t.valid_until, '2026-12-21T22:15:00.000Z');
});

test('page valid_until is null when any active rule has never run', () => {
  const t = pageTruth([view(), view({ id: 'n', lastRun: null })], NOW);
  assert.equal(t.valid_until, null);
  assert.equal(t.safe_to_trust, false);
});

test('a page with no active rules has no valid_until and says nothing was verified', () => {
  const t = pageTruth([], NOW);
  assert.equal(t.valid_until, null);
  assert.equal(t.verdict, 'unmonitored');
  assert.match(t.stamp, /Nothing here has been verified/);
});

test('page stamp: trusted, untrusted', () => {
  const trusted = pageTruth([view()], NOW);
  assert.equal(trusted.stamp, 'Trusted: every active rule passes. Valid until 22:15 UTC. Re-checked every 5 minutes.');
  const bad = pageTruth([view(), view({ id: 'f' }, { result: 'fail', count: 1, sample: [] })], NOW);
  assert.equal(bad.stamp, 'Not safe to trust: 1 of 2 active rules need attention. Re-checked every 5 minutes.');
});

// ---- the macro's "Last verified" ----

test('oldestCheck is the stalest active rule, because the page is only as fresh as that', () => {
  const a = view({ id: 'a' }, { at: '2026-12-21T22:08:00.000Z' });
  const b = view({ id: 'b' }, { at: '2026-12-21T21:50:00.000Z' });
  assert.equal(oldestCheck([a, b]), '2026-12-21T21:50:00.000Z');
});

test('oldestCheck skips paused rules, and is null with no active rules or a never-run rule', () => {
  const paused = view({ id: 'p', status: 'paused' }, { at: '2026-12-21T10:00:00.000Z' });
  assert.equal(oldestCheck([paused, view()]), CHECKED);
  assert.equal(oldestCheck([paused]), null);
  assert.equal(oldestCheck([]), null);
  assert.equal(oldestCheck([view(), view({ id: 'n', lastRun: null })]), null);
});
