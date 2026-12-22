import { test } from 'node:test';
import assert from 'node:assert/strict';

// jira.js imports @forge/api, which is installed, so it can be loaded in tests.
const { fetchIssueStates } = await import('../src/lib/jira.js');

const reply = (status, body = {}) => ({
  status,
  ok: status >= 200 && status < 300,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

const issueBody = (key, overrides = {}) => ({
  key,
  fields: {
    summary: `Summary of ${key}`,
    status: { name: 'Done', statusCategory: { name: 'Done' } },
    resolution: { name: 'Fixed' },
    fixVersions: [{ name: '2.1' }, { name: '2.2' }],
    ...overrides,
  },
});

test('maps the fields the macro shows', async () => {
  const { found, missing } = await fetchIssueStates(['TEST-6'], async (key) => reply(200, issueBody(key)));
  assert.deepEqual(missing, []);
  assert.deepEqual(found, [
    {
      requestedKey: 'TEST-6',
      key: 'TEST-6',
      summary: 'Summary of TEST-6',
      status: 'Done',
      statusCategory: 'Done',
      resolution: 'Fixed',
      fixVersions: ['2.1', '2.2'],
    },
  ]);
});

test('404 and 403 mean the issue is missing for us', async () => {
  const { found, missing } = await fetchIssueStates(['A-1', 'A-2', 'A-3'], async (key) => reply({ 'A-1': 404, 'A-2': 403, 'A-3': 200 }[key], issueBody(key)));
  assert.deepEqual(missing, ['A-1', 'A-2']);
  assert.deepEqual(found.map((s) => s.key), ['A-3']);
});

test('a server error THROWS. It is not "missing" and not "found"', async () => {
  await assert.rejects(() => fetchIssueStates(['A-1', 'A-2'], async (key) => (key === 'A-2' ? reply(500, { error: 'boom' }) : reply(200, issueBody(key)))), /Reading A-2 failed \(500\)/);
});

test('rate limiting and auth errors also throw', async () => {
  for (const status of [401, 429, 503]) {
    await assert.rejects(() => fetchIssueStates(['A-1'], async () => reply(status)), new RegExp(String(status)));
  }
});

test('a moved issue keeps the key the page used so the rule can still find it', async () => {
  const { found } = await fetchIssueStates(['OLD-1'], async () => reply(200, issueBody('NEW-9')));
  assert.equal(found[0].requestedKey, 'OLD-1');
  assert.equal(found[0].key, 'NEW-9');
});

test('missing optional fields get safe defaults', async () => {
  const { found } = await fetchIssueStates(['A-1'], async () => reply(200, { key: 'A-1', fields: {} }));
  assert.deepEqual(found[0], { requestedKey: 'A-1', key: 'A-1', summary: '', status: 'Unknown', statusCategory: 'Unknown', resolution: null, fixVersions: [] });
});

test('no keys, no requests', async () => {
  let calls = 0;
  const out = await fetchIssueStates([], async () => {
    calls += 1;
    return reply(200);
  });
  assert.deepEqual(out, { found: [], missing: [] });
  assert.equal(calls, 0);
});
