import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shieldView, shieldViews } from '../src/lib/shield.js';

const failingPolicy = (over = {}) => ({
  id: 'r1', kind: 'policy', jql: 'project = X', lastRun: {
    result: 'fail', count: 3, truncated: false,
    sample: [{ key: 'X-1', summary: 'a' }, { key: 'X-2', summary: 'b' }, { key: 'SECRET-9', summary: 'private' }],
    claimStates: [], missingKeys: [], ...over },
});
const claim = (states, over = {}) => ({
  id: 'c1', kind: 'claim', jql: 'key = A-1', lastRun: { result: 'fail', count: 1, sample: [{ key: 'A-1', summary: 's' }], claimStates: states, missingKeys: [], ...over },
});
const st = (key) => ({ key, requestedKey: key, status: 'Done', summary: `secret summary of ${key}` });

test('policy: restricted issue is removed, counted, and the verdict count is untouched', async () => {
  const [v] = await shieldViews([failingPolicy()], {
    searchAsViewer: async () => ({ count: 2, truncated: false, issues: [{ key: 'X-1' }, { key: 'X-2' }] }),
  });
  assert.deepEqual(v.lastRun.sample.map((i) => i.key), ['X-1', 'X-2']);
  assert.equal(v.lastRun.count, 3);
  assert.equal(v.shield.hidden, 1);
  assert.equal(JSON.stringify(v).includes('private'), false);
});

test('policy: viewer who sees everything gets no pill', async () => {
  const [v] = await shieldViews([failingPolicy()], {
    searchAsViewer: async () => ({ count: 3, truncated: false, issues: [{ key: 'X-1' }, { key: 'X-2' }, { key: 'SECRET-9' }] }),
  });
  assert.equal(v.shield.hidden, 0);
  assert.equal(v.lastRun.sample.length, 3);
});

test('policy: viewer who sees nothing gets all hidden and no summaries', async () => {
  const [v] = await shieldViews([failingPolicy()], { searchAsViewer: async () => ({ count: 0, truncated: false, issues: [] }) });
  assert.equal(v.lastRun.sample.length, 0);
  assert.equal(v.shield.hidden, 3);
  assert.equal(JSON.stringify(v).includes('private'), false);
});

test('fails closed: if Jira cannot be asked as the viewer, no issue details are shown', async () => {
  const [v] = await shieldViews([failingPolicy()], { searchAsViewer: async () => { throw new Error('401'); } });
  assert.equal(v.shield.unavailable, true);
  assert.equal(v.lastRun.sample.length, 0);
  assert.equal(JSON.stringify(v).includes('private'), false);
  assert.equal(v.lastRun.count, 3);
});

test('claim: restricted issue state (status and summary) is removed', async () => {
  const [v] = await shieldViews([claim([st('A-1'), st('HR-5')])], {
    fetchStatesAsViewer: async () => ({ found: [st('A-1')], missing: ['HR-5'] }),
  });
  assert.deepEqual(v.lastRun.claimStates.map((s) => s.key), ['A-1']);
  assert.equal(v.shield.hidden, 1);
  assert.equal(JSON.stringify(v).includes('secret summary of HR-5'), false);
});

test('claim: fails closed too', async () => {
  const [v] = await shieldViews([claim([st('A-1')])], { fetchStatesAsViewer: async () => { throw new Error('boom'); } });
  assert.equal(v.lastRun.claimStates.length, 0);
  assert.equal(v.shield.unavailable, true);
});

test('issues the app itself could not find are not a permission matter and stay listed', async () => {
  const [v] = await shieldViews(
    [claim([], { missingKeys: ['A-9'], sample: [{ key: 'A-9', summary: 'Not found in Jira' }] })],
    { fetchStatesAsViewer: async () => { throw new Error('must not be called'); } },
  );
  assert.equal(v.lastRun.sample.length, 1);
  assert.equal(v.shield.hidden, 0);
});

test('passing policy rules and never-run rules cost no Jira call', async () => {
  let calls = 0;
  const deps = { searchAsViewer: async () => { calls += 1; return { count: 0, issues: [] }; } };
  const out = await shieldViews([{ id: 'p', kind: 'policy', jql: 'x', lastRun: { result: 'pass', count: 0, sample: [], claimStates: [] } }, { id: 'n', kind: 'policy', lastRun: null }], deps);
  assert.equal(calls, 0);
  assert.equal(out.every((v) => v.shield.hidden === 0), true);
});

test('truncated results report "at least"', () => {
  const v = shieldView(failingPolicy({ truncated: true, count: 500 }), { visibleKeys: new Set(['X-1']), viewerCount: 400, viewerTruncated: false });
  assert.equal(v.shield.hidden, 100);
  assert.equal(v.shield.hiddenAtLeast, true);
});

// ---- data that changed since the last run is not a permission gap ----

const same = (count, keys) => async () => ({ count, truncated: false, issues: keys.map((key) => ({ key })) });

test('policy: the viewer sees fewer only because Jira changed since the last run, so nothing is called hidden', async () => {
  // Last run counted 1 (TEST-8). Now neither the viewer nor the app finds anything.
  const [v] = await shieldViews([failingPolicy({ count: 1, sample: [{ key: 'TEST-8', summary: 'x' }] })], {
    searchAsViewer: same(0, []),
    searchAsApp: same(0, []),
  });
  assert.equal(v.shield.hidden, 0);
  assert.equal(v.shield.changed, true);
});

test('policy: a real restriction is still hidden when the app still sees the violators now', async () => {
  const [v] = await shieldViews([failingPolicy()], {
    searchAsViewer: same(2, ['X-1', 'X-2']),
    searchAsApp: same(3, ['X-1', 'X-2', 'SECRET-9']),
  });
  assert.equal(v.shield.hidden, 1);
  assert.equal(v.shield.changed, false);
  assert.equal(JSON.stringify(v).includes('private'), false);
});

test('policy: new violators since the last run count against what the viewer cannot see', async () => {
  const [v] = await shieldViews([failingPolicy()], {
    searchAsViewer: same(2, ['X-1', 'X-2']),
    searchAsApp: same(5, ['X-1', 'X-2', 'SECRET-9', 'SECRET-10', 'SECRET-11']),
  });
  assert.equal(v.shield.hidden, 3);
  assert.equal(v.shield.changed, true);
});

test('policy: if the live app search fails, fall back to the stored count and hide (fail closed)', async () => {
  const [v] = await shieldViews([failingPolicy({ count: 1, sample: [{ key: 'TEST-8', summary: 'x' }] })], {
    searchAsViewer: same(0, []),
    searchAsApp: async () => { throw new Error('503'); },
  });
  assert.equal(v.shield.hidden, 1);
  assert.equal(v.shield.changed, false);
});

test('policy: the live app search is only asked when the viewer sees fewer than the stored count', async () => {
  let asked = 0;
  await shieldViews([failingPolicy()], {
    searchAsViewer: same(3, ['X-1', 'X-2', 'SECRET-9']),
    searchAsApp: async () => { asked += 1; return { count: 3, truncated: false, issues: [] }; },
  });
  assert.equal(asked, 0);
});
