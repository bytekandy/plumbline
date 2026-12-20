import { createHash } from 'node:crypto';

/**
 * Text helpers for the "has the policy sentence changed?" check.
 *
 * A rule is born from one sentence on a Confluence page. We hash that sentence
 * when a human approves the rule. Later we look at the page again and ask:
 * is that exact sentence still there? If not, the rule may no longer match
 * what the page says, and we say so instead of silently carrying on.
 */

// Named HTML entities that show up in Confluence storage format.
const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  lsquo: "'",
  rsquo: "'",
  ldquo: '"',
  rdquo: '"',
  ndash: '-',
  mdash: '-',
  hellip: '...',
};

/** Turn &amp; &#39; &#x27; and friends back into normal characters. Unknown entities stay as they are. */
export const decodeEntities = (input) =>
  String(input ?? '').replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (match, body) => {
    if (body[0] === '#') {
      const isHex = body[1].toLowerCase() === 'x';
      const code = isHex ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? match;
  });

/**
 * Convert Confluence storage-format HTML to plain text.
 * Block-level closing tags become spaces so words from different paragraphs do not glue together.
 */
export const htmlToText = (html) =>
  decodeEntities(
    String(html ?? '')
      .replace(/<\/(p|li|h[1-6]|td|th|tr|div|ac:[a-z-]+)>/gi, ' ')
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<[^>]*>/g, ''),
  );

/**
 * Make two pieces of text comparable: same Unicode form, straight quotes and dashes,
 * single spaces, lower case. Selected text and page text are both run through this.
 */
export const normalizeText = (text) =>
  String(text ?? '')
    .normalize('NFKC')
    .replace(/[‘’‛]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

/** SHA-256 of the normalized sentence. This is what we store with the rule. */
export const hashSentence = (sentence) => createHash('sha256').update(normalizeText(sentence)).digest('hex');

/**
 * Is the sentence still on the page?
 * An empty sentence is never "present": that would make every page match.
 */
export const sentencePresent = (pageText, sentence) => {
  const wanted = normalizeText(sentence);
  if (!wanted) return false;
  return normalizeText(pageText).includes(wanted);
};
