import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeEntities, hashSentence, htmlToText, normalizeText, sentencePresent } from '../src/lib/text.js';

test('hash ignores spacing, case and curly quotes', () => {
  const a = hashSentence("Every Critical bug must have an owner. Don't ignore it.");
  const b = hashSentence("  every   critical bug must have an owner.\n Don’t ignore it. ");
  assert.equal(a, b);
});

test('hash changes when the meaning of the sentence changes', () => {
  assert.notEqual(hashSentence('Every bug must have an owner.'), hashSentence('Every bug should have an owner.'));
  assert.notEqual(hashSentence('Every bug must have an owner.'), hashSentence('Every bug must have an owner within 2 days.'));
});

test('hash is a 64 character hex string', () => {
  assert.match(hashSentence('anything'), /^[0-9a-f]{64}$/);
});

test('decodeEntities handles named, decimal and hex entities and leaves unknown ones alone', () => {
  assert.equal(decodeEntities('A &amp; B &lt;ok&gt; &#39;x&#39; &#x27;y&#x27; &nbsp;z'), "A & B <ok> 'x' 'y'  z");
  assert.equal(decodeEntities('&notanentity; &#99999999;'), '&notanentity; &#99999999;');
});

test('htmlToText strips tags but keeps paragraphs apart', () => {
  const text = htmlToText('<p>First rule.</p><p>Second <strong>rule</strong>.</p><ul><li>Item</li></ul>');
  assert.equal(normalizeText(text), 'first rule. second rule. item');
});

test('sentence is found when it spans bold text and entities', () => {
  const page = '<p>Policy: every <strong>Critical</strong> bug must have an owner &amp; a due date.</p>';
  assert.equal(sentencePresent(htmlToText(page), 'Every Critical bug must have an owner & a due date.'), true);
});

test('sentence is NOT found after the wording changed', () => {
  const page = '<p>Every Critical bug should have an owner.</p>';
  assert.equal(sentencePresent(htmlToText(page), 'Every Critical bug must have an owner.'), false);
});

test('sentence is NOT found on an unrelated page', () => {
  assert.equal(sentencePresent('Nothing about bugs here.', 'Every Critical bug must have an owner.'), false);
});

test('an empty sentence is never "present"', () => {
  assert.equal(sentencePresent('some page text', ''), false);
  assert.equal(sentencePresent('some page text', '   \n '), false);
});
