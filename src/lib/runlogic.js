/**
 * Pure rules for interpreting a check run. No Forge calls in here, so it is easy to test.
 */

export const RESULT = Object.freeze({ PASS: 'pass', FAIL: 'fail', ERROR: 'error' });

// A rule passes only when Jira confirms that zero issues violate it.
// An error is its own result. It must never be shown as a pass.
export const resultFromCount = (count) => (count > 0 ? RESULT.FAIL : RESULT.PASS);

/** One short string that changes whenever something worth recording changes. */
export const runSignature = (run) =>
  [
    run.result,
    run.textState,
    run.count,
    run.truncated ? 'T' : 'F',
    (run.sample ?? []).map((issue) => issue.key).join(','),
    run.error ?? '',
    // For claim rules: a change in any referenced issue's status or fix versions is worth a ledger line.
    (run.claimStates ?? []).map((s) => `${s.key}:${s.status}:${(s.fixVersions ?? []).join('/')}`).join(','),
    (run.missingKeys ?? []).join(','),
  ].join('|');

/**
 * Should this run get its own line in the evidence ledger?
 * The runner fires every 5 minutes, so we only write when:
 *  - it is the first run,
 *  - a person pressed "Re-check now",
 *  - anything meaningful changed (result, violators, sentence state, error),
 *  - or an hour passed since the last recorded line (a heartbeat that proves the check kept running).
 *
 * `previous` is the small summary saved on the rule: { atMs, signature }.
 */
export const shouldRecord = (previous, run, { now, manual = false, heartbeatMs = 60 * 60 * 1000 }) => {
  if (!previous) return true;
  if (manual) return true;
  if (previous.signature !== runSignature(run)) return true;
  return now - previous.atMs >= heartbeatMs;
};

/** The label and colour the macro shows for a rule. Computed on the server so the UI stays dumb. */
export const displayStatus = (rule) => {
  if (rule.status === 'paused') return { label: 'Paused', appearance: 'default' };
  const last = rule.lastRun;
  if (!last) return { label: 'Not run yet', appearance: 'new' };
  if (last.result === RESULT.ERROR) return { label: 'Check failed', appearance: 'removed' };
  // A claim rule is about a sentence on the page being true, so it reads differently.
  if (rule.kind === 'claim') {
    return last.result === RESULT.FAIL
      ? { label: 'Page is out of date', appearance: 'removed' }
      : { label: 'Claim holds', appearance: 'success' };
  }
  if (last.result === RESULT.FAIL) {
    return { label: `Failing: ${last.count}${last.truncated ? '+' : ''}`, appearance: 'removed' };
  }
  return { label: 'Passing', appearance: 'success' };
};

/** Extra warning shown next to the status when the sentence on the page no longer matches the approved one. */
export const textWarning = (rule) => {
  switch (rule.textState) {
    case 'changed':
      return 'The sentence on the page changed after this rule was approved. Re-approve it or delete it.';
    case 'page-missing':
      return 'The page this rule came from was deleted.';
    case 'unknown':
      return 'Could not read the page to confirm the sentence is unchanged.';
    default:
      return null;
  }
};
