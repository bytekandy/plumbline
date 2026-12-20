import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RESULT, displayStatus, resultFromCount, runSignature, shouldRecord, textWarning } from '../src/lib/runlogic.js';

const HOUR = 60 * 60 * 1000;
const run = (overrides = {}) => ({
  result: 'pass',
  textState: 'ok',
  count: 0,
  truncated: false,
  sample: [],
  error: null,
  ...overrides,
});

test('zero violations passes, any violation fails', () => {
  assert.equal(resultFromCount(0), RESULT.PASS);
  assert.equal(resultFromCount(1), RESULT.FAIL);
  assert.equal(resultFromCount(250), RESULT.FAIL);
});

test('the first run is always recorded', () => {
  assert.equal(shouldRecord(undefined, run(), { now: 1 }), true);
  assert.equal(shouldRecord(null, run(), { now: 1 }), true);
});

test('an identical run inside the heartbeat window is not recorded', () => {
  const previous = { atMs: 0, signature: runSignature(run()) };
  assert.equal(shouldRecord(previous, run(), { now: 5 * 60 * 1000 }), false);
});

test('an identical run is recorded once the heartbeat has passed', () => {
  const previous = { atMs: 0, signature: runSignature(run()) };
  assert.equal(shouldRecord(previous, run(), { now: HOUR }), true);
  assert.equal(shouldRecord(previous, run(), { now: HOUR - 1 }), false);
});

test('a manual re-check is always recorded', () => {
  const previous = { atMs: 0, signature: runSignature(run()) };
  assert.equal(shouldRecord(previous, run(), { now: 1000, manual: true }), true);
});

test('each kind of change is recorded', () => {
  const base = run({ result: 'fail', count: 1, sample: [{ key: 'A-1' }] });
  const previous = { atMs: 0, signature: runSignature(base) };
  const at = { now: 1000 };
  assert.equal(shouldRecord(previous, run({ result: 'pass' }), at), true, 'fail to pass');
  assert.equal(shouldRecord(previous, { ...base, sample: [{ key: 'A-2' }] }, at), true, 'different violator');
  assert.equal(shouldRecord(previous, { ...base, count: 2 }, at), true, 'different count');
  assert.equal(shouldRecord(previous, { ...base, textState: 'changed' }, at), true, 'sentence changed');
  assert.equal(shouldRecord(previous, { ...base, result: 'error', error: 'Jira down' }, at), true, 'error appears');
  assert.equal(shouldRecord(previous, { ...base, truncated: true }, at), true, 'truncation changes');
});

test('the same error repeated is not recorded again inside the heartbeat window', () => {
  const failed = run({ result: 'error', count: null, error: 'Jira down' });
  const previous = { atMs: 0, signature: runSignature(failed) };
  assert.equal(shouldRecord(previous, failed, { now: 1000 }), false);
});

test('an error never displays as passing', () => {
  const status = displayStatus({ status: 'active', lastRun: run({ result: 'error', count: null, error: 'x' }) });
  assert.equal(status.label, 'Check failed');
  assert.equal(status.appearance, 'removed');
});

test('display labels', () => {
  assert.deepEqual(displayStatus({ status: 'active' }), { label: 'Not run yet', appearance: 'new' });
  assert.deepEqual(displayStatus({ status: 'active', lastRun: run() }), { label: 'Passing', appearance: 'success' });
  assert.deepEqual(displayStatus({ status: 'active', lastRun: run({ result: 'fail', count: 3 }) }), {
    label: 'Failing: 3',
    appearance: 'removed',
  });
  assert.equal(displayStatus({ status: 'active', lastRun: run({ result: 'fail', count: 200, truncated: true }) }).label, 'Failing: 200+');
  assert.equal(displayStatus({ status: 'paused', lastRun: run() }).label, 'Paused');
});

test('text warnings', () => {
  assert.equal(textWarning({ textState: 'ok' }), null);
  assert.match(textWarning({ textState: 'changed' }), /changed/);
  assert.match(textWarning({ textState: 'page-missing' }), /deleted/);
  assert.match(textWarning({ textState: 'unknown' }), /Could not read/);
});
