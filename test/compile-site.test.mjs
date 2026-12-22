import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSystemPrompt } from '../src/lib/compile.js';

const { fieldNames } = await import('../src/lib/jira.js');

const custom = (n) => Array.from({ length: n }, (_, i) => ({ name: `Custom ${i}`, custom: true }));
const system = ['Fix versions', 'Description', 'Due date', 'Original estimate'].map((name) => ({ name, custom: false }));

test('built-in fields are kept even when hundreds of custom fields come first', () => {
  const names = fieldNames([...custom(500), ...system]);
  for (const { name } of system) assert.ok(names.includes(name), `${name} was cut off`);
});

test('custom fields are not cut at 120', () => {
  assert.ok(fieldNames(custom(300)).includes('Custom 299'));
});

test('built-in fields are listed first and repeated names appear once', () => {
  const names = fieldNames([
    { name: 'Justification', custom: true },
    { name: 'Justification', custom: true },
    { name: 'Summary', custom: false },
    { name: '', custom: true },
  ]);
  assert.deepEqual(names, ['Summary', 'Justification']);
});

test('the prompt says Done means the Done status category, not only the status named Done', () => {
  const prompt = buildSystemPrompt({ priorities: [], issueTypes: [], statuses: ['Done', 'Closed'], fields: [], projects: [] });
  assert.match(prompt, /statusCategory = Done/);
  assert.match(prompt, /includes statuses such as Resolved and Closed/);
  assert.match(prompt, /only when the sentence names a status/);
  // "Unresolved" is about the resolution field, not the status.
  assert.match(prompt, /[Uu]nresolved means resolution is EMPTY/);
});
