import { decodeEntities, normalizeText } from './text.js';

/**
 * Truth coverage: which promises on a page have a live Jira test, which are opinion, and which nobody tests.
 *
 * Everything here is deterministic word rules. No AI sets any tag, and nothing leaves the site.
 *   Tested by Jira    an active, unchanged rule's approved text sits inside the sentence and covers most of it
 *   Partly tested     a rule covers only part of the sentence
 *   Human judgment    soft words (should, may, ideally) or an opinion-shaped sentence
 *   Untested          a hard promise (must, every, never, no X ...) with no rule
 * A failing rule is still "tested". The tag says a test exists, the rule's own state says whether it passes.
 *
 * The score is read from the page body at the moment it is asked for, so it can never be stale.
 */

export const MAX_SENTENCES = 200; // a page longer than this is cut, and `truncated` says so
const LISTED = 20; // how many sentences one answer names per tag
const TESTED_SHARE = 0.8; // a rule must cover at least this much of the sentence to count as "tested"

// ---- reading the page ----

// Confluence storage format keeps macro settings and code as text nodes. None of that is page prose.
const NOT_PROSE = [
  /<ac:adf-extension[\s\S]*?<\/ac:adf-extension>/gi, // Forge macros, including their fallback copy
  /<ac:parameter[\s\S]*?<\/ac:parameter>/gi,
  /<ac:plain-text-body>[\s\S]*?<\/ac:plain-text-body>/gi, // code blocks
  /<ac:plain-text-link-body>[\s\S]*?<\/ac:plain-text-link-body>/gi,
  /<!\[CDATA\[[\s\S]*?\]\]>/g,
  /<ac:task-id>[\s\S]*?<\/ac:task-id>/gi,
  /<ac:task-status>[\s\S]*?<\/ac:task-status>/gi,
  /<ac:inline-comment-marker[^>]*>/gi,
];

// Closing these tags ends a line, so list items and table cells never glue together.
const BLOCK_END = /<\/(p|li|ul|ol|h[1-6]|td|th|tr|table|div|blockquote|pre|ac:task|ac:task-body|ac:rich-text-body|ac:layout-cell|ac:layout-section)>|<br\s*\/?>/gi;

// Dots that do not end a sentence.
const ABBREVIATIONS = /\b(e\.g|i\.e|etc|vs|approx|incl|resp|cf|mr|mrs|ms|dr|st|no)\./gi;
const DOT = '\u0001';

export const splitSentences = (html) => {
  let text = String(html ?? '');
  for (const pattern of NOT_PROSE) text = text.replace(pattern, ' ');
  text = decodeEntities(text.replace(BLOCK_END, '\n').replace(/<[^>]*>/g, ''));

  const sentences = [];
  for (const line of text.split('\n')) {
    const clean = line.replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    const protectedLine = clean.replace(ABBREVIATIONS, (m) => m.slice(0, -1) + DOT);
    for (const piece of protectedLine.split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/)) {
      const sentence = piece.split(DOT).join('.').trim();
      if (sentence.length >= 3) sentences.push(sentence);
    }
  }
  return sentences;
};

// ---- the word rules ----

const STRONG = /\b(must|shall|required|mandatory|never|always|cannot|may not|must not)\b/i;
const SOFT = /\b(should|may|might|ideally|ideal|recommended|recommend|try to|prefer|preferably|consider|nice to have|where possible|if possible|encouraged)\b/i;
const QUANTIFIED = /\b(every|all|each)\b/i;
const NEGATED = /^no\s+\w+|\bnone of\b|\bno\s+(\w+\s+){1,3}(is|are|has|have|may|can|will|without|with)\b/i;
const OPINION = /\b(clear|clearly|good|well[- ]\w+|easy|easily|simple|appropriate|appropriately|reasonable|sufficient|adequate|intuitive|readable|maintainable|understandable|high[- ]quality|proper|properly)\b/i;

/** 'hard' (a promise a test could check), 'judgment' (opinion or soft), or 'none' (not a promise). */
export const classifySentence = (sentence) => {
  const s = String(sentence ?? '').trim();
  if (!s || s.endsWith('?')) return 'none';
  if (STRONG.test(s)) return 'hard';
  if (SOFT.test(s)) return 'judgment'; // soft words win over "every" and "all"
  if (QUANTIFIED.test(s) || NEGATED.test(s)) return 'hard';
  if (OPINION.test(s)) return 'judgment';
  return 'none';
};

// ---- the score ----

/** Best share of `sentence` that one active, unchanged rule covers, or 0. */
const bestCover = (normSentence, rules) => {
  let best = { share: 0, rule: null };
  for (const rule of rules) {
    if (!normSentence.includes(rule.norm)) continue;
    const share = rule.norm.length / normSentence.length;
    if (share > best.share) best = { share, rule };
  }
  return best;
};

export const computeCoverage = ({ html, views }) => {
  const rules = (views ?? [])
    .filter((view) => view.status !== 'paused' && view.textState !== 'changed')
    .map((view) => ({ view, norm: normalizeText(view.sentence) }))
    .filter((rule) => rule.norm.length > 0);

  const all = splitSentences(html);
  const truncated = all.length > MAX_SENTENCES;
  const sentences = truncated ? all.slice(0, MAX_SENTENCES) : all;

  const tested = [];
  const partly = [];
  const judgment = [];
  const untested = [];

  for (const sentence of sentences) {
    const { share, rule } = bestCover(normalizeText(sentence), rules);
    if (rule && share >= TESTED_SHARE) {
      tested.push({ sentence, rule_id: rule.view.id, rule_state: rule.view.lastRun?.result ?? 'not_run' });
    } else if (rule) {
      partly.push({ sentence, covered_percent: Math.round(share * 100), rule_id: rule.view.id });
    } else {
      const kind = classifySentence(sentence);
      if (kind === 'hard') untested.push(sentence);
      else if (kind === 'judgment') judgment.push(sentence);
    }
  }

  return {
    state: 'ok',
    tested: tested.length,
    partly_tested: partly.length,
    judgment: judgment.length,
    untested: untested.length,
    tested_sentences: tested.slice(0, LISTED),
    partly_tested_sentences: partly.slice(0, LISTED),
    judgment_sentences: judgment.slice(0, LISTED),
    untested_sentences: untested.slice(0, LISTED),
    coverage_complete: untested.length === 0 && partly.length === 0,
    truncated,
  };
};

/**
 * Read the page and score it. Any failure becomes `unavailable`, so a broken read can never look like
 * "nothing is untested". Shared by the MCP tool and the macro.
 */
export const loadCoverage = async (loadPage, pageId, views) => {
  if (!loadPage) return coverageUnavailable('No page reader is wired in.');
  try {
    const page = await loadPage(pageId);
    if (page.status !== 'ok') return coverageUnavailable('The page could not be read.');
    return computeCoverage({ html: page.html, views });
  } catch (err) {
    return coverageUnavailable(err?.message);
  }
};

/** The answer when the page body could not be read. It carries no counts, so it cannot look like "nothing untested". */
export const coverageUnavailable = (reason) => ({ state: 'unavailable', reason: String(reason ?? 'The page body could not be read.').slice(0, 200) });
