import Resolver from '@forge/resolver';
import { chat } from '@forge/llm';
import { compileSentence } from '../lib/compile.js';
import { deps } from '../lib/deps.js';
import { MAX_CLAIM_KEYS, extractIssueKeys, keysMissingFromJql } from '../lib/claims.js';
import { enumerateIssues, fetchIssueStates, loadSite, validateJql } from '../lib/jira.js';
import { canEditPage, fetchPage, fetchPageEditedAt, isPageId } from '../lib/pages.js';
import { runRule } from '../lib/runner.js';
import { displayStatus, textWarning } from '../lib/runlogic.js';
import { hashSentence, sentencePresent } from '../lib/text.js';
import { loadCoverage } from '../lib/coverage.js';
import { oldestCheck } from '../lib/truth.js';
import { viewsForViewer } from '../lib/viewer.js';

/**
 * Backend functions the Confluence UI calls (the macro and the "Make this a rule" menu).
 * Expected problems (no permission, bad input) come back as { ok: false, error }.
 * Unexpected problems (Jira down, storage failure) throw, and the UI shows the message.
 */

const resolver = new Resolver();

const MAX_RULES = 50; // keeps one runner pass inside its time budget
const MAX_SENTENCE = 1000;
const MAX_JQL = 2000;
const DRY_RUN_LIMIT = 200; // how many violators the approval screen counts before showing "200+"
const RECHECK_COOLDOWN_MS = 15 * 1000;

const problem = (error) => ({ ok: false, error });

/** The space key of the page, from the platform context (not from anything the browser sent). */
const platformSpaceKey = (context) => context?.extension?.space?.key ?? null;

/** Load a rule and make sure the caller may edit its page. Returns { rule } or { error }. */
const loadEditableRule = async (ruleId) => {
  const rule = await deps.store.getRule(String(ruleId ?? ''));
  if (!rule) return { error: 'That rule no longer exists.' };
  if (!(await canEditPage(rule.pageId))) return { error: 'You need edit permission on the page to change this rule.' };
  return { rule };
};

/** Count violators for the approval screen. */
const dryRun = async (jql) => {
  const found = await enumerateIssues(jql, { maxIssues: DRY_RUN_LIMIT });
  return { count: found.count, truncated: found.truncated, sample: found.issues.slice(0, 5) };
};

/**
 * Does the sentence make a claim about specific Jira issues (it names issue keys)?
 * Only keys that really exist in Jira count. Words like ISO-27001 look like keys but are ignored.
 * Returns { error } when the sentence names too many issues, otherwise the claim details.
 */
const detectClaim = async (sentence) => {
  const candidates = extractIssueKeys(sentence);
  if (candidates.length === 0) return { claimKeys: [], ignoredKeys: [], claimStates: [] };
  if (candidates.length > MAX_CLAIM_KEYS) return { error: `That sentence names ${candidates.length} issues. Limit is ${MAX_CLAIM_KEYS}. Select a shorter sentence.` };
  const { found } = await fetchIssueStates(candidates);
  const claimKeys = found.map((state) => state.requestedKey);
  return { claimKeys, ignoredKeys: candidates.filter((key) => !claimKeys.includes(key)), claimStates: found };
};

// Rules shown in the macro for one page.
resolver.define('listPageRules', async ({ payload, context }) => {
  if (!isPageId(payload?.pageId)) return problem('Could not read the page id.');
  const rules = await deps.store.listRulesForPage(payload.pageId);
  rules.sort((a, b) => (a.approvedAt < b.approvedAt ? -1 : 1));

  // Older rules did not store their space. The platform tells us the space of the page being viewed.
  const spaceKey = platformSpaceKey(context);
  for (const rule of rules) {
    if (!rule.spaceKey && spaceKey) {
      rule.spaceKey = spaceKey;
      await deps.store.patchRule(rule.id, (fresh) => ({ ...fresh, spaceKey: fresh.spaceKey ?? spaceKey }));
    }
  }

  const [views, stats, editedAt] = await Promise.all([viewsForViewer(rules), deps.store.getStats(), fetchPageEditedAt(payload.pageId)]);
  // Coverage is worked out from the page as it is now, every time. Nothing is cached.
  const coverage = await loadCoverage(fetchPage, payload.pageId, views);
  return { ok: true, rules: views, stats, page: { editedAt, verifiedAt: oldestCheck(views) }, coverage };
});

// Step 1 of "Make this a rule": the AI writes a JQL, Jira checks it, we count violators.
resolver.define('compile', async ({ payload }) => {
  const sentence = String(payload?.sentence ?? '').replace(/\s+/g, ' ').trim();
  if (!sentence) return problem('Select a sentence on the page first.');
  if (sentence.length > MAX_SENTENCE) return problem(`The sentence is too long (limit ${MAX_SENTENCE} characters).`);

  const claim = await detectClaim(sentence);
  if (claim.error) return problem(claim.error);

  const compiled = await compileSentence(sentence, { chat, loadSite, validateJql }, { claimKeys: claim.claimKeys });
  const result = { ok: true, sentence, kind: claim.claimKeys.length > 0 ? 'claim' : 'policy', ...claim, ...compiled };
  if (compiled.valid) Object.assign(result, await dryRun(compiled.jql));
  return result;
});

// The approver edited the JQL by hand. Validate it and count again.
resolver.define('testJql', async ({ payload }) => {
  const jql = String(payload?.jql ?? '').trim();
  if (!jql) return problem('The query is empty.');
  if (jql.length > MAX_JQL) return problem('The query is too long.');
  const check = await validateJql(jql);
  if (check.errors.length > 0) return { ok: true, valid: false, errors: check.errors };
  return { ok: true, valid: true, errors: [], ...(await dryRun(jql)) };
});

// Step 2: a human approved. Save the rule and run it once so the badge shows up immediately.
resolver.define('approveRule', async ({ payload, context }) => {
  const sentence = String(payload?.sentence ?? '').replace(/\s+/g, ' ').trim();
  const jql = String(payload?.jql ?? '').trim();
  const pageId = String(payload?.pageId ?? '');

  if (!isPageId(pageId)) return problem('Could not read the page id.');
  if (!sentence || sentence.length > MAX_SENTENCE) return problem('The sentence is missing or too long.');
  if (!jql || jql.length > MAX_JQL) return problem('The query is missing or too long.');
  if (!(await canEditPage(pageId))) return problem('You need edit permission on this page to create rules.');

  // If the AI guessed any values, a person must have confirmed them (the UI sends this flag).
  const assumptions = Array.isArray(payload?.assumptions) ? payload.assumptions.map(String).slice(0, 20) : [];
  if (assumptions.length > 0 && payload?.acknowledged !== true) return problem('Confirm that you checked the AI\'s guesses before approving.');

  // The sentence must really be on the page. This stops made-up rules and makes the hash meaningful.
  const page = await fetchPage(pageId);
  if (page.status === 'missing') return problem('That page no longer exists.');
  if (!sentencePresent(page.text, sentence)) return problem('That sentence was not found on the page. Publish the page and select the text again.');

  // Jira has the final word on whether the query is valid.
  const check = await validateJql(jql);
  if (check.errors.length > 0) return problem(`Jira rejected the query: ${check.errors.join(' | ')}`);

  // Work out again, on the server, whether this is a claim about issues. Never trust the screen for that.
  const claim = await detectClaim(sentence);
  if (claim.error) return problem(claim.error);
  const ignoredByQuery = keysMissingFromJql(jql, claim.claimKeys);
  if (ignoredByQuery.length > 0) return problem(`The query must mention every issue the sentence talks about. It does not mention ${ignoredByQuery.join(', ')}.`);

  const rules = await deps.store.listRules();
  const textHash = hashSentence(sentence);
  const existing = rules.find((rule) => rule.pageId === pageId && rule.textHash === textHash);
  if (!existing && rules.length >= MAX_RULES) return problem(`This site already has ${MAX_RULES} rules. Delete one first.`);

  const now = new Date().toISOString();
  const rule = {
    ...(existing ?? { id: crypto.randomUUID(), createdAt: now }),
    pageId,
    sentence,
    textHash,
    kind: claim.claimKeys.length > 0 ? 'claim' : 'policy',
    claimKeys: claim.claimKeys,
    jql,
    explanation: String(payload?.explanation ?? '').slice(0, 1000),
    assumptions,
    assumptionsAcknowledged: assumptions.length > 0,
    status: 'active',
    approvedBy: context?.accountId ?? null,
    approvedAt: now,
    spaceKey: platformSpaceKey(context) ?? existing?.spaceKey ?? null,
  };
  await deps.store.saveRule(rule);

  // First run now, recorded in the ledger, so the page shows a real result straight away.
  const first = await runRule(rule, deps, { manual: true });
  const [view] = await viewsForViewer([first.rule]);
  return { ok: true, rule: view, updatedExisting: Boolean(existing) };
});

// "Re-check now". Any page viewer may press it, but not more than once every few seconds.
resolver.define('recheck', async ({ payload }) => {
  const rule = await deps.store.getRule(String(payload?.ruleId ?? ''));
  if (!rule) return problem('That rule no longer exists.');
  if (Date.now() - (rule.lastRun?.atMs ?? 0) < RECHECK_COOLDOWN_MS) return problem('Checked a moment ago. Try again in a few seconds.');
  const outcome = await runRule(rule, deps, { manual: true });
  if (!outcome) return problem('That rule no longer exists.');
  const [view] = await viewsForViewer([outcome.rule]);
  return { ok: true, rule: view };
});

resolver.define('setRuleStatus', async ({ payload }) => {
  const status = payload?.status;
  if (status !== 'active' && status !== 'paused') return problem('Unknown status.');
  const { rule, error } = await loadEditableRule(payload?.ruleId);
  if (error) return problem(error);
  const saved = await deps.store.patchRule(rule.id, (fresh) => ({ ...fresh, status }));
  if (!saved) return problem('That rule no longer exists.');
  const [view] = await viewsForViewer([saved]);
  return { ok: true, rule: view };
});

resolver.define('deleteRule', async ({ payload }) => {
  const { rule, error } = await loadEditableRule(payload?.ruleId);
  if (error) return problem(error);
  await deps.store.deleteRule(rule.id);
  return { ok: true };
});

// The evidence ledger for one rule, newest first.
resolver.define('listRuns', async ({ payload }) => {
  const limit = Math.min(Math.max(Number(payload?.limit) || 20, 1), 100);
  const runs = await deps.store.listRuns(String(payload?.ruleId ?? ''), limit);
  return {
    ok: true,
    runs: runs.map((run) => ({
      at: run.at,
      trigger: run.trigger,
      result: run.result,
      count: run.count,
      truncated: run.truncated,
      textState: run.textState,
      textHash: run.textHash.slice(0, 8),
      error: run.error,
    })),
  };
});

export const handler = resolver.getDefinitions();
