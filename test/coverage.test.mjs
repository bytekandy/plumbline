import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_SENTENCES, classifySentence, computeCoverage, splitSentences } from '../src/lib/coverage.js';

// ---- real Confluence storage shapes ----

// The Stilltrue macro as Confluence stores it (trimmed from the dev page), followed by plain paragraphs.
const MACRO = `<ac:adf-extension><ac:adf-node type="extension"><ac:adf-attribute key="extension-key">3cb9ec4c/static/plumbline-macro</ac:adf-attribute><ac:adf-attribute key="text">Stilltrue spike (Development)</ac:adf-attribute></ac:adf-node><ac:adf-fallback><ac:adf-node type="extension"><ac:adf-attribute key="extension-key">3cb9ec4c/static/plumbline-macro</ac:adf-attribute></ac:adf-node></ac:adf-fallback></ac:adf-extension>`;

const rule = (over = {}) => ({
  id: 'r1', status: 'active', kind: 'policy', textState: 'ok',
  sentence: 'Done issues in ENGS must have a fix version.',
  lastRun: { result: 'fail', count: 3 },
  ...over,
});

test('the macro XML never leaks into the sentences', () => {
  const out = splitSentences(`${MACRO}<p local-id="x">Done issues in ENGS must have a fix version.</p><p>ENGS-6 is still open.</p>`);
  assert.deepEqual(out, ['Done issues in ENGS must have a fix version.', 'ENGS-6 is still open.']);
});

test('list items, table cells and headings are separate sentences', () => {
  const html = `<h2>Definition of Done</h2>
<ul><li><p>Every story must have a reviewed pull request</p></li><li><p>Docs are updated</p></li></ul>
<table><tbody><tr><th>Check</th><th>Rule</th></tr><tr><td><p>Build</p></td><td><p>The build must be green.</p></td></tr></tbody></table>`;
  const out = splitSentences(html);
  assert.ok(out.includes('Every story must have a reviewed pull request'));
  assert.ok(out.includes('Docs are updated'));
  assert.ok(out.includes('The build must be green.'));
  assert.equal(out.some((s) => /Docs are updated Check/.test(s)), false);
});

test('several sentences in one paragraph are split, and abbreviations do not split', () => {
  const out = splitSentences('<p>Reviews are required, e.g. for hotfixes. Every release needs notes. See the plan vs. the draft.</p>');
  assert.deepEqual(out, ['Reviews are required, e.g. for hotfixes.', 'Every release needs notes.', 'See the plan vs. the draft.']);
});

test('entities are decoded, code blocks and macro parameters are skipped, rich text bodies are kept', () => {
  const html = `<p>Don&rsquo;t merge with failing checks &amp; no review.</p>
<ac:structured-macro ac:name="code"><ac:parameter ac:name="language">js</ac:parameter><ac:plain-text-body><![CDATA[const must = always();]]></ac:plain-text-body></ac:structured-macro>
<ac:structured-macro ac:name="info"><ac:rich-text-body><p>Hotfixes must be reviewed.</p></ac:rich-text-body></ac:structured-macro>`;
  const out = splitSentences(html);
  assert.equal(out.some((s) => /const must/.test(s) || /language/.test(s)), false);
  assert.ok(out.includes('Hotfixes must be reviewed.'));
  assert.ok(out.some((s) => s.startsWith("Don't merge")));
});

test('task lists are read', () => {
  const out = splitSentences('<ac:task-list><ac:task><ac:task-id>1</ac:task-id><ac:task-status>incomplete</ac:task-status><ac:task-body>Every PR must link a ticket</ac:task-body></ac:task></ac:task-list>');
  assert.deepEqual(out, ['Every PR must link a ticket']);
});

// ---- the word rules ----

test('hard words make a promise', () => {
  for (const s of ['Done issues in ENGS must have a fix version.', 'Every release has a rollback plan.', 'No issue is Done with an open pull request.',
    'Reviews are required for hotfixes.', 'Never deploy on Friday.', 'All bugs shall be triaged.', 'Always add a changelog entry.']) {
    assert.equal(classifySentence(s), 'hard', s);
  }
});

test('soft words win: should, may, ideally and friends are judgment even next to a hard word', () => {
  for (const s of ['Every release should have a rollback plan.', 'Reviews may be skipped for typo fixes.', 'Ideally all bugs are triaged within a day.', 'We recommend a changelog entry.', 'Try to keep PRs small.']) {
    assert.equal(classifySentence(s), 'judgment', s);
  }
});

test('a strong modal beats a soft word in the same sentence, and may not is a prohibition', () => {
  assert.equal(classifySentence('All PRs must be reviewed, ideally within a day.'), 'hard');
  assert.equal(classifySentence('Contractors may not merge to main.'), 'hard');
});

test('opinion-shaped sentences are judgment', () => {
  assert.equal(classifySentence('The design is clear to the team.'), 'judgment');
  assert.equal(classifySentence('The code is easy to maintain.'), 'judgment');
});

test('plain statements, headings and questions are not promises', () => {
  for (const s of ['ENGS-28 is in progress.', 'Definition of Done', 'Who owns the release?', 'Must every release have a rollback plan?', 'Last reviewed in March.']) {
    assert.equal(classifySentence(s), 'none', s);
  }
});

// ---- coverage ----

const PAGE = `<p>Done issues in ENGS must have a fix version.</p><p>The design is clear to the team.</p><p>Every release has a rollback plan.</p><p>ENGS-28 is in progress.</p>`;

test('tested, judgment and untested are counted, and coverage is not complete', () => {
  const cov = computeCoverage({
    html: PAGE,
    views: [rule(), rule({ id: 'c', kind: 'claim', sentence: 'ENGS-28 is in progress.', lastRun: { result: 'pass' } })],
  });
  assert.equal(cov.state, 'ok');
  assert.equal(cov.tested, 2);
  assert.equal(cov.partly_tested, 0);
  assert.equal(cov.judgment, 1);
  assert.equal(cov.untested, 1);
  assert.deepEqual(cov.untested_sentences, ['Every release has a rollback plan.']);
  assert.equal(cov.coverage_complete, false);
  assert.equal(cov.truncated, false);
});

test('a tested sentence reports its rule and its pass or fail, because tested is not verified', () => {
  const cov = computeCoverage({ html: PAGE, views: [rule()] });
  assert.deepEqual(cov.tested_sentences, [
    { sentence: 'Done issues in ENGS must have a fix version.', rule_id: 'r1', rule_state: 'fail' },
  ]);
});

test('every hard promise covered: coverage is complete (judgment lines do not block it)', () => {
  const cov = computeCoverage({
    html: '<p>Done issues in ENGS must have a fix version.</p><p>The design is clear to the team.</p>',
    views: [rule()],
  });
  assert.equal(cov.untested, 0);
  assert.equal(cov.coverage_complete, true);
});

test('a rule built from part of a sentence still covers it; at least 80 percent is tested', () => {
  const html = '<p>Done issues in ENGS must have a fix version, always.</p>';
  const cov = computeCoverage({ html, views: [rule({ sentence: 'Done issues in ENGS must have a fix version' })] });
  assert.equal(cov.tested, 1);
  assert.equal(cov.partly_tested, 0);
});

test('under 80 percent is partly tested, with the share, and it is incomplete coverage', () => {
  const html = '<p>Every Done issue has a fix version and a release note and a linked design and an owner.</p>';
  const cov = computeCoverage({ html, views: [rule({ sentence: 'Every Done issue has a fix version' })] });
  assert.equal(cov.tested, 0);
  assert.equal(cov.partly_tested, 1);
  assert.equal(cov.partly_tested_sentences[0].covered_percent < 80, true);
  assert.equal(cov.partly_tested_sentences[0].covered_percent > 0, true);
  assert.equal(cov.untested, 0);
  assert.equal(cov.coverage_complete, false);
});

test('a drifted rule sentence never counts as tested', () => {
  // The page was edited after approval: the sentence now says more, so the rule's text is no longer inside it.
  const cov = computeCoverage({ html: '<p>Done issues in ENGS must have a fix version and a release note.</p>', views: [rule()] });
  assert.equal(cov.tested, 0);
  assert.equal(cov.untested, 1);
});

test('a rule flagged changed does not count even if its text is still found', () => {
  const cov = computeCoverage({ html: '<p>Done issues in ENGS must have a fix version.</p>', views: [rule({ textState: 'changed' })] });
  assert.equal(cov.tested, 0);
  assert.equal(cov.untested, 1);
});

test('paused rules do not cover anything', () => {
  const cov = computeCoverage({ html: '<p>Done issues in ENGS must have a fix version.</p>', views: [rule({ status: 'paused' })] });
  assert.equal(cov.tested, 0);
  assert.equal(cov.untested, 1);
});

test('long pages are cut at the cap and say so', () => {
  const html = Array.from({ length: MAX_SENTENCES + 25 }, (_, i) => `<p>Item ${i} must pass.</p>`).join('');
  const cov = computeCoverage({ html, views: [] });
  assert.equal(cov.truncated, true);
  assert.equal(cov.untested, MAX_SENTENCES);
});

test('an empty page has no promises and nothing to complain about', () => {
  const cov = computeCoverage({ html: '', views: [] });
  assert.equal(cov.state, 'ok');
  assert.equal(cov.untested, 0);
  assert.equal(cov.coverage_complete, true);
});

test('the untested list is capped so one answer stays small', () => {
  const html = Array.from({ length: 60 }, (_, i) => `<p>Item ${i} must pass.</p>`).join('');
  const cov = computeCoverage({ html, views: [] });
  assert.equal(cov.untested, 60);
  assert.equal(cov.untested_sentences.length, 20);
});
