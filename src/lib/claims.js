/**
 * "Page claim" rules: a sentence on a page that says something about specific Jira issues,
 * for example "ENGS-6 is still open" or "Login redesign (ENGS-8) ships in version 2.1".
 *
 * The page can go stale when the issue changes. A claim rule fails when Jira no longer
 * agrees with the page. Everything here is plain text matching. The AI is not involved.
 */

// A Jira issue key: project key (letters, digits, underscore), a dash, a number. Upper case only.
// Words like ISO-27001 or SHA-256 also match this shape. We only keep keys that really exist
// in Jira (checked elsewhere), so they are ignored.
const KEY_PATTERN = /\b[A-Z][A-Z0-9_]{1,9}-\d{1,7}\b/g;

// More claims than this in one sentence is almost certainly not one rule.
export const MAX_CLAIM_KEYS = 10;

/** Unique issue-key-shaped words in a sentence, in order of appearance. */
export const extractIssueKeys = (text) => [...new Set(String(text ?? '').match(KEY_PATTERN) ?? [])];

/** Does the JQL mention this key as a whole word? "ENGS-6" must not match inside "ENGS-60". */
export const jqlMentionsKey = (jql, key) => new RegExp(`(^|[^A-Za-z0-9_-])${key}($|[^A-Za-z0-9_-])`, 'i').test(String(jql ?? ''));

/** Keys from the list that the JQL does not mention. Empty means the query covers every key. */
export const keysMissingFromJql = (jql, keys) => keys.filter((key) => !jqlMentionsKey(jql, key));

/**
 * Extra instructions for the model when the sentence is a claim about issues.
 * The model must write the query that finds issues where the claim is FALSE (the page is wrong).
 */
export const buildClaimPrompt = (keys) =>
  ` This sentence is a CLAIM that a page makes about these specific issues: ${keys.join(', ')}. ` +
  'Write JQL that matches an issue only when the claim is FALSE, meaning the page is out of date. ' +
  'The JQL must name every one of these issue keys, for example key = ENGS-6 AND statusCategory = Done ' +
  'for the claim "ENGS-6 is still open". ' +
  'If the sentence makes different claims about different issues, combine them with OR, each part naming its own key.';

/** The error we feed back to the model when its JQL ignores some of the issues. */
export const claimGuardError = (missingKeys) =>
  `The query must restrict to the issues the page talks about, but it does not mention ${missingKeys.join(', ')}.`;
