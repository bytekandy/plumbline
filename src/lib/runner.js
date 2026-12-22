import { RESULT, resultFromCount, runSignature, shouldRecord } from './runlogic.js';
import { sentencePresent } from './text.js';

/**
 * The runner: executes approved rules and writes the evidence ledger.
 *
 * The AI wrote the JQL once, and a human approved it. From then on this file only runs
 * plain JQL against Jira. No AI is involved in any pass or fail verdict.
 *
 * Dependencies are injected (`deps`) so the logic can be tested without Forge:
 *   deps.store        rule and ledger storage (see store.js)
 *   deps.enumerate    (jql) => { count, truncated, issues: [{ key, summary }] }  throws on failure
 *   deps.fetchPage    (pageId) => { status: 'ok', text } | { status: 'missing' }  throws on failure
 *   deps.fetchIssueStates  (keys) => { found: [{ key, summary, status, ... }], missing: [key] }  throws on failure
 *                          (only used by claim rules)
 */

export const SAMPLE_SIZE = 25; // violating issues kept in each ledger line
export const LEDGER_KEEP = 1000; // ledger lines kept per rule

// Guard for rules that read Jira's development panel (pull requests, commits). On a site with no linked
// repository, "0 open pull requests" would read as a pass. One probe asks whether ANY issue has a linked
// commit. The probe is a proxy: it also reads zero when a repository is connected but no commit names an issue.
export const DEV_DATA_PROBE = 'development[commits].all > 0';
export const NO_DEV_DATA =
  'No commits linked in Jira, so development data is missing. Connect a repository and put issue keys in branch names or commit messages. This is not a pass.';
const usesDevelopmentData = (jql) => /development\[/i.test(jql ?? '');

/** Is the approved sentence still on its page? */
const checkSentence = async (rule, deps) => {
  try {
    const page = await deps.fetchPage(rule.pageId);
    if (page.status === 'missing') return 'page-missing';
    return sentencePresent(page.text, rule.sentence) ? 'ok' : 'changed';
  } catch (err) {
    // We could not look. That is "unknown", never "ok".
    return 'unknown';
  }
};

const failedCheck = (err) => ({
  result: RESULT.ERROR,
  count: null,
  truncated: false,
  sample: [],
  error: String(err?.message ?? err).slice(0, 300),
});

/**
 * Run the stored JQL. Any failure becomes an explicit error result, never a pass.
 *
 * Claim rules look at the referenced issues first. If the page mentions an issue that Jira
 * cannot find (deleted, moved out of reach, or not visible to the app), the page is out of
 * date, and the JQL is skipped because Jira would reject a query naming a missing issue.
 */
const checkViolations = async (rule, deps) => {
  try {
    const extra = {};
    if (rule.kind === 'claim') {
      const { found, missing } = await deps.fetchIssueStates(rule.claimKeys ?? []);
      extra.claimStates = found;
      extra.missingKeys = missing;
      if (missing.length > 0) {
        return {
          result: RESULT.FAIL,
          count: missing.length,
          truncated: false,
          sample: missing.map((key) => ({ key, summary: 'Not found in Jira (deleted, moved, or not visible to the app)' })),
          error: null,
          ...extra,
        };
      }
    }
    const found = await deps.enumerate(rule.jql);
    // A development rule that finds nothing proves nothing unless Jira has development data at all.
    if (found.count === 0 && usesDevelopmentData(rule.jql)) {
      const probe = await deps.enumerate(DEV_DATA_PROBE, { maxIssues: 1, pageSize: 1 });
      if (probe.count === 0) throw new Error(NO_DEV_DATA);
    }
    return {
      result: resultFromCount(found.count),
      count: found.count,
      truncated: Boolean(found.truncated),
      sample: found.issues.slice(0, SAMPLE_SIZE),
      error: null,
      ...extra,
    };
  } catch (err) {
    return failedCheck(err);
  }
};

/**
 * Rules saved before the stamp existed have no `statusSince` or `lastPassedAt`. Work them out once from
 * the evidence ledger. The ledger only gets a line when something changed (plus an hourly heartbeat),
 * so the oldest line of the current unbroken streak is when the rule entered its state.
 * `lastPass` can lag by up to the hour between heartbeats, which is why it is only used for old rules.
 */
const readLedgerHistory = async (rule, result, deps) => {
  const lines = await deps.store.listRuns(rule.id, LEDGER_KEEP); // newest first
  let streakStart = null;
  for (const line of lines) {
    if (line.result !== result) break;
    streakStart = line.at;
  }
  return { streakStart, lastPass: lines.find((line) => line.result === RESULT.PASS)?.at ?? null };
};

/**
 * The stamp fields the runner keeps on each rule:
 *   statusSince       when the rule entered its current result (pass, fail or error), and how we know
 *   lastPassedAt      the most recent pass we saw, or null if there never was one
 */
const nextStamp = (fresh, run, history) => {
  const previous = fresh.lastRun?.result;
  const changed = previous !== run.result;

  let since;
  let source;
  if (fresh.statusSince && !changed) {
    since = fresh.statusSince;
    source = fresh.statusSinceSource ?? 'observed';
  } else if (changed && fresh.lastRun) {
    since = run.at;
    source = 'observed';
  } else if (!fresh.lastRun) {
    since = run.at;
    source = 'first_seen';
  } else if (history?.streakStart) {
    since = history.streakStart;
    source = 'ledger';
  } else {
    // An older rule with an empty ledger: the last run we know about is the best we have.
    since = fresh.lastRun.at;
    source = 'first_seen';
  }

  let lastPassedAt;
  if (run.result === RESULT.PASS) lastPassedAt = run.at;
  else if (fresh.lastPassedAt !== undefined) lastPassedAt = fresh.lastPassedAt;
  else lastPassedAt = history?.lastPass ?? null;

  return { statusSince: since, statusSinceSource: source, lastPassedAt };
};

/**
 * Run one rule now. Saves the outcome on the rule and, when it matters, in the ledger.
 * Returns { rule, run, recorded } or null if the rule was deleted while we worked.
 */
export const runRule = async (rule, deps, { manual = false, now = Date.now() } = {}) => {
  const textState = await checkSentence(rule, deps);
  const outcome = await checkViolations(rule, deps);

  const run = {
    ruleId: rule.id,
    at: new Date(now).toISOString(),
    atMs: now,
    trigger: manual ? 'manual' : 'schedule',
    textHash: rule.textHash,
    jql: rule.jql,
    textState,
    ...outcome,
  };

  // Only rules from before the stamp existed need the ledger. Brand new rules have nothing to read.
  const needsHistory = Boolean(rule.lastRun) && (rule.statusSince === undefined || rule.lastPassedAt === undefined);
  const history = needsHistory ? await readLedgerHistory(rule, run.result, deps) : null;

  let recorded = false;
  const saved = await deps.store.patchRule(rule.id, (fresh) => {
    recorded = shouldRecord(fresh.lastRecorded, run, { now, manual });
    return {
      ...fresh,
      ...nextStamp(fresh, run, history),
      textState,
      lastRun: run,
      lastRecorded: recorded ? { atMs: now, signature: runSignature(run) } : fresh.lastRecorded,
    };
  });
  if (!saved) return null; // deleted while running

  if (recorded) await deps.store.appendRun(run, LEDGER_KEEP);
  await deps.store.addChecks(1);
  return { rule: saved, run, recorded };
};

/**
 * Run every active rule, least recently checked first, until the time budget is used up.
 * A failing rule never stops the others.
 */
export const runDue = async (deps, { budgetMs, now = () => Date.now() }) => {
  const started = now();
  const rules = (await deps.store.listRules()).filter((rule) => rule.status === 'active');
  rules.sort((a, b) => (a.lastRun?.atMs ?? 0) - (b.lastRun?.atMs ?? 0));

  const summary = { total: rules.length, ran: 0, failedToRun: 0, skippedForTime: 0 };
  for (const rule of rules) {
    if (now() - started >= budgetMs) {
      summary.skippedForTime += 1;
      continue;
    }
    try {
      await runRule(rule, deps, { now: now() });
      summary.ran += 1;
    } catch (err) {
      // Storage failed or similar. Count it and move on to the next rule.
      summary.failedToRun += 1;
      console.error(`Stilltrue runner: rule ${rule.id} could not be run: ${err?.message ?? err}`);
    }
  }
  return summary;
};
