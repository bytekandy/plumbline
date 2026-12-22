/**
 * "Truth Gate": a plain answer to "can I trust this page right now?" for humans, Rovo and coding agents.
 *
 * Everything here is deterministic. It only reads results the runner already measured
 * (or that the Mirror Shield re-filtered for the viewer). No AI decides anything.
 */

import { RESULT } from './runlogic.js';

// The runner fires every 5 minutes. Three missed runs in a row and we no longer vouch for the result.
export const STALE_AFTER_MS = 15 * 60 * 1000;
// The runner's interval. Quoted in every stamp so an agent knows how often the answer is refreshed.
export const RECHECK_EVERY_MINUTES = 5;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "22:00 UTC" when the moment is on today's UTC date, otherwise "19 Dec 09:30 UTC". Plain text for clients that only show text. */
const formatMoment = (iso, now) => {
  const d = new Date(iso);
  const time = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} UTC`;
  const sameDay = d.toISOString().slice(0, 10) === new Date(now).toISOString().slice(0, 10);
  return sameDay ? time : `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${time}`;
};

const STATE_WORDS = {
  pass: { label: 'Passing', verb: 'passing' },
  fail: { label: 'Failing', verb: 'failing' },
  error: { label: 'Check failed', verb: 'erroring' },
};

/** One sentence an agent can read even if its client drops the structured fields. Never names an issue. */
const stampLine = ({ state, checkedAt, validUntil, stale, statusSince, lastPassedAt }, now) => {
  if (state === 'paused') return 'Paused, not being checked.';
  if (state === 'not_run' || !checkedAt) return 'Not checked yet.';
  const words = STATE_WORDS[state] ?? STATE_WORDS.error;
  const parts = [`${words.label}, checked ${formatMoment(checkedAt, now)}`];
  parts.push(stale ? `expired at ${formatMoment(validUntil, now)}` : `trust until ${formatMoment(validUntil, now)}`);
  if (statusSince) parts.push(`${words.verb} since ${formatMoment(statusSince, now)}`);
  if (state !== 'pass' && lastPassedAt) parts.push(`last passed ${formatMoment(lastPassedAt, now)}`);
  return `${parts.join(', ')}. Re-checked every ${RECHECK_EVERY_MINUTES} minutes.`;
};

const SENTENCE_PROBLEMS = {
  changed: 'The sentence on the page was edited after it was approved, so the check may test something else.',
  'page-missing': 'The page this rule belongs to was deleted.',
  unknown: 'Stilltrue could not read the page to confirm the sentence is unchanged.',
};

/**
 * One rule, in the shape agents get. `view` is a rule view, already shielded for the viewer.
 * `trusted` is true only when the last check passed, is fresh, and the sentence is unchanged.
 */
export const ruleTruth = (view, now) => {
  const last = view.lastRun;
  const checkedMs = last?.atMs ?? (last?.at ? Date.parse(last.at) : null);
  const stale = checkedMs === null || now - checkedMs > STALE_AFTER_MS;

  const problems = [];
  let state;
  if (view.status === 'paused') {
    state = 'paused';
  } else if (!last) {
    state = 'not_run';
    problems.push('This rule has not been checked yet.');
  } else if (last.result === RESULT.ERROR) {
    state = 'error';
    problems.push(`The last check could not run: ${last.error}`);
  } else if (last.result === RESULT.FAIL) {
    state = 'fail';
    problems.push(
      view.kind === 'claim'
        ? 'Jira no longer agrees with this sentence. The page is out of date.'
        : `${last.count}${last.truncated ? '+' : ''} issue(s) break this rule.`,
    );
  } else {
    state = 'pass';
  }

  if (state !== 'paused' && last && stale) problems.push('The last check is more than 15 minutes old.');
  if (state !== 'paused' && SENTENCE_PROBLEMS[view.textState]) problems.push(SENTENCE_PROBLEMS[view.textState]);
  if (last?.missingKeys?.length > 0) problems.push(`Jira cannot find: ${last.missingKeys.join(', ')}.`);
  if (view.shield?.changed) problems.push('Jira data changed since the last check, so the list of issues is not shown. The next check refreshes it.');

  const trusted = state === 'pass' && !stale && view.textState === 'ok' && !(last?.missingKeys?.length > 0);

  // The stamp. All of it is read from what the runner already measured, never guessed.
  // A rule that was never checked, or is paused, has no dates.
  const hasStamp = state !== 'paused' && checkedMs !== null;
  const validUntil = hasStamp ? new Date(checkedMs + STALE_AFTER_MS).toISOString() : null;
  const statusSince = view.statusSince ?? null;
  const lastPassedAt = view.lastPassedAt ?? null;

  return {
    rule_id: view.id,
    page_id: view.pageId,
    sentence: view.sentence,
    kind: view.kind,
    state,
    label: view.display.label,
    trusted,
    violations: last?.result === RESULT.FAIL ? last.count : 0,
    violations_truncated: Boolean(last?.truncated),
    last_checked: last?.at ?? null,
    valid_until: validUntil,
    recheck_every_minutes: RECHECK_EVERY_MINUTES,
    status_since: statusSince,
    status_since_source: statusSince ? view.statusSinceSource ?? null : null,
    last_passed_at: lastPassedAt,
    sentence_changed_since_approval: view.textState === 'changed',
    stamp: stampLine(
      { state, checkedAt: last?.at ?? null, validUntil, stale, statusSince, lastPassedAt },
      now,
    ),
    stale,
    sentence_state: view.textState ?? 'unknown',
    problems,
    // Only issues this viewer may open. Restricted ones are counted, never named.
    issues: (last?.result === RESULT.FAIL ? last.sample ?? [] : []).slice(0, 10).map((issue) => ({ key: issue.key, summary: issue.summary })),
    issue_states: (last?.claimStates ?? []).map((s) => ({ key: s.key, status: s.status, fix_versions: s.fixVersions })),
    hidden_violations: view.shield?.hidden ?? 0,
    hidden_violations_at_least: Boolean(view.shield?.hiddenAtLeast),
    details_unavailable: Boolean(view.shield?.unavailable),
  };
};

/**
 * The verdict for a page.
 *   trusted      every active rule passes, is fresh and unchanged. safe_to_trust is true.
 *   untrusted    at least one active rule fails, errored, is stale or drifted. safe_to_trust is false.
 *   unmonitored  no active rules, so nothing was verified. safe_to_trust is false, but this is not evidence the page is wrong.
 */
export const pageTruth = (views, now = Date.now()) => {
  const rules = views.map((view) => ruleTruth(view, now));
  const active = rules.filter((rule) => rule.state !== 'paused');

  let verdict;
  if (active.length === 0) verdict = 'unmonitored';
  else if (active.every((rule) => rule.trusted)) verdict = 'trusted';
  else verdict = 'untrusted';

  const reasons =
    verdict === 'unmonitored'
      ? ['No active Stilltrue rules on this page, so nothing here has been verified.']
      : active.filter((rule) => !rule.trusted).map((rule) => `"${rule.sentence}": ${rule.problems.join(' ')}`);

  // The page is only as fresh as its oldest active rule. One rule that never ran means no date at all.
  const untilValues = active.map((rule) => rule.valid_until);
  const validUntil = active.length === 0 || untilValues.some((value) => value === null)
    ? null
    : untilValues.reduce((earliest, value) => (value < earliest ? value : earliest));

  let stamp;
  if (verdict === 'unmonitored') stamp = 'No active Stilltrue rules on this page. Nothing here has been verified.';
  else if (verdict === 'trusted') stamp = `Trusted: every active rule passes. Valid until ${formatMoment(validUntil, now)}. Re-checked every ${RECHECK_EVERY_MINUTES} minutes.`;
  else {
    const attention = active.filter((rule) => !rule.trusted).length;
    stamp = `Not safe to trust: ${attention} of ${active.length} active rules need attention. Re-checked every ${RECHECK_EVERY_MINUTES} minutes.`;
  }

  return {
    safe_to_trust: verdict === 'trusted',
    verdict,
    now: new Date(now).toISOString(),
    valid_until: validUntil,
    stamp,
    reasons,
    active_rules: active.length,
    paused_rules: rules.length - active.length,
    rules,
  };
};

/**
 * "Last verified" for a page: the OLDEST last check among its active rules, because the page is only
 * as freshly verified as its stalest rule. Null when there are no active rules or one has never run.
 */
export const oldestCheck = (views) => {
  const active = views.filter((view) => view.status !== 'paused');
  if (active.length === 0 || active.some((view) => !view.lastRun?.at)) return null;
  return active.map((view) => view.lastRun.at).reduce((oldest, at) => (at < oldest ? at : oldest));
};

/** Failing and out-of-date rules first, then the rest. Used when listing many rules. */
export const sortByConcern = (summaries) => {
  const rank = (rule) => (rule.trusted ? 2 : rule.state === 'paused' ? 3 : 0);
  return [...summaries].sort((a, b) => rank(a) - rank(b));
};
