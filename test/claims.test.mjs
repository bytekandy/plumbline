import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildClaimPrompt, claimGuardError, extractIssueKeys, jqlMentionsKey, keysMissingFromJql } from '../src/lib/claims.js';

test('extracts issue keys, unique and in order', () => {
  assert.deepEqual(extractIssueKeys('TEST-6 is open and TEST-8 too. TEST-6 again, also SEC_OPS-149.'), ['TEST-6', 'TEST-8', 'SEC_OPS-149']);
});

test('no keys in a plain policy sentence', () => {
  assert.deepEqual(extractIssueKeys('Every Critical bug must have an owner.'), []);
  assert.deepEqual(extractIssueKeys(''), []);
  assert.deepEqual(extractIssueKeys(undefined), []);
});

test('lower case and partial words are not keys', () => {
  assert.deepEqual(extractIssueKeys('see test-6 and xTEST-6x and 6-TEST'), []);
});

test('key-shaped words that are not Jira issues are still extracted here (existence is checked against Jira later)', () => {
  assert.deepEqual(extractIssueKeys('Comply with ISO-27001 and SHA-256.'), ['ISO-27001', 'SHA-256']);
});

test('a key is matched as a whole word, not inside a longer key', () => {
  assert.equal(jqlMentionsKey('key = TEST-6 AND statusCategory = Done', 'TEST-6'), true);
  assert.equal(jqlMentionsKey('key in (TEST-6,TEST-8)', 'TEST-6'), true);
  assert.equal(jqlMentionsKey('key = TEST-60', 'TEST-6'), false);
  assert.equal(jqlMentionsKey('key = XTEST-6', 'TEST-6'), false);
  assert.equal(jqlMentionsKey('key = "TEST-6"', 'TEST-6'), true);
  assert.equal(jqlMentionsKey('key = test-6', 'TEST-6'), true);
});

test('a query that names nothing mentions no key', () => {
  assert.equal(jqlMentionsKey('statusCategory = Done', 'TEST-6'), false);
  assert.equal(jqlMentionsKey('', 'TEST-6'), false);
  assert.equal(jqlMentionsKey(undefined, 'TEST-6'), false);
});

test('keysMissingFromJql lists exactly the keys the query ignores', () => {
  assert.deepEqual(keysMissingFromJql('key = TEST-6 AND statusCategory = Done', ['TEST-6', 'TEST-8']), ['TEST-8']);
  assert.deepEqual(keysMissingFromJql('key in (TEST-6, TEST-8)', ['TEST-6', 'TEST-8']), []);
});

test('claim prompt names every key and says the query finds the FALSE case', () => {
  const prompt = buildClaimPrompt(['TEST-6', 'TEST-8']);
  assert.match(prompt, /TEST-6, TEST-8/);
  assert.match(prompt, /claim is FALSE/);
});

test('guard error names the ignored keys', () => {
  assert.match(claimGuardError(['TEST-8']), /TEST-8/);
});
