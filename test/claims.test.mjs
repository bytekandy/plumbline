import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildClaimPrompt, claimGuardError, extractIssueKeys, jqlMentionsKey, keysMissingFromJql } from '../src/lib/claims.js';

test('extracts issue keys, unique and in order', () => {
  assert.deepEqual(extractIssueKeys('ENGS-6 is open and ENGS-8 too. ENGS-6 again, also SEC_OPS-149.'), ['ENGS-6', 'ENGS-8', 'SEC_OPS-149']);
});

test('no keys in a plain policy sentence', () => {
  assert.deepEqual(extractIssueKeys('Every Critical bug must have an owner.'), []);
  assert.deepEqual(extractIssueKeys(''), []);
  assert.deepEqual(extractIssueKeys(undefined), []);
});

test('lower case and partial words are not keys', () => {
  assert.deepEqual(extractIssueKeys('see engs-6 and xENGS-6x and 6-ENGS'), []);
});

test('key-shaped words that are not Jira issues are still extracted here (existence is checked against Jira later)', () => {
  assert.deepEqual(extractIssueKeys('Comply with ISO-27001 and SHA-256.'), ['ISO-27001', 'SHA-256']);
});

test('a key is matched as a whole word, not inside a longer key', () => {
  assert.equal(jqlMentionsKey('key = ENGS-6 AND statusCategory = Done', 'ENGS-6'), true);
  assert.equal(jqlMentionsKey('key in (ENGS-6,ENGS-8)', 'ENGS-6'), true);
  assert.equal(jqlMentionsKey('key = ENGS-60', 'ENGS-6'), false);
  assert.equal(jqlMentionsKey('key = XENGS-6', 'ENGS-6'), false);
  assert.equal(jqlMentionsKey('key = "ENGS-6"', 'ENGS-6'), true);
  assert.equal(jqlMentionsKey('key = engs-6', 'ENGS-6'), true);
});

test('a query that names nothing mentions no key', () => {
  assert.equal(jqlMentionsKey('statusCategory = Done', 'ENGS-6'), false);
  assert.equal(jqlMentionsKey('', 'ENGS-6'), false);
  assert.equal(jqlMentionsKey(undefined, 'ENGS-6'), false);
});

test('keysMissingFromJql lists exactly the keys the query ignores', () => {
  assert.deepEqual(keysMissingFromJql('key = ENGS-6 AND statusCategory = Done', ['ENGS-6', 'ENGS-8']), ['ENGS-8']);
  assert.deepEqual(keysMissingFromJql('key in (ENGS-6, ENGS-8)', ['ENGS-6', 'ENGS-8']), []);
});

test('claim prompt names every key and says the query finds the FALSE case', () => {
  const prompt = buildClaimPrompt(['ENGS-6', 'ENGS-8']);
  assert.match(prompt, /ENGS-6, ENGS-8/);
  assert.match(prompt, /claim is FALSE/);
});

test('guard error names the ignored keys', () => {
  assert.match(claimGuardError(['ENGS-8']), /ENGS-8/);
});
