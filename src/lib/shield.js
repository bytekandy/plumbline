/**
 * Mirror Shield: show each person only the issues that Jira itself lets them see.
 *
 * The scheduled runner reads Jira as the app, so its stored results can contain issues
 * that the person looking at the page is not allowed to open. Before a rule goes to a
 * screen (macro, Rovo, MCP) we re-ask Jira as that person and drop what they cannot see.
 *
 * The verdict (pass or fail) and the violation count stay as the app measured them.
 * Only the issue keys and summaries are filtered, and we say how many were hidden.
 *
 * Jira does the permission work. We only compare keys. If we cannot ask Jira as the
 * person, we hide everything (fail closed). Hiding too much is safe, showing too much is not.
 *
 * Dependencies are passed in so tests do not need Jira:
 *   deps.searchAsViewer(jql)         => { count, truncated, issues: [{ key }] }   throws on failure
 *   deps.searchAsApp(jql)            => { count, truncated, issues: [{ key }] }   optional, throws on failure
 *     Asked only when the viewer sees fewer violators than the last stored run. It tells a real
 *     permission gap (the app still sees them now) from Jira data that changed since the last run.
 *   deps.fetchStatesAsViewer(keys)   => { found: [{ key }], missing: [key] }      throws on failure
 */

/** The shield info attached to every rule view. */
const noShield = () => ({ hidden: 0, hiddenAtLeast: false, unavailable: false, changed: false });

/**
 * Work out what one viewer may see for one rule view.
 * Returns the view with `lastRun.sample` and `lastRun.claimStates` filtered, plus `shield`.
 */
export const shieldView = (view, outcome) => {
  const last = view.lastRun;
  if (!last) return { ...view, shield: noShield() };

  const sample = last.sample ?? [];
  const claimStates = last.claimStates ?? [];
  // Issues the app could not find at all are not a permission matter, and their text is ours.
  const missing = new Set(last.missingKeys ?? []);

  // Nothing here to protect.
  if (sample.every((issue) => missing.has(issue.key)) && claimStates.length === 0) {
    return { ...view, shield: noShield() };
  }

  // We could not ask Jira as this person: show no issue details at all.
  if (!outcome || outcome.unavailable) {
    const hiddenSample = sample.filter((issue) => !missing.has(issue.key));
    return {
      ...view,
      lastRun: { ...last, sample: sample.filter((issue) => missing.has(issue.key)), claimStates: [] },
      shield: { hidden: Math.max(hiddenSample.length, last.count ?? 0, claimStates.length), hiddenAtLeast: false, unavailable: true },
    };
  }

  const visible = outcome.visibleKeys;
  const shownSample = sample.filter((issue) => missing.has(issue.key) || visible.has(issue.key));
  const shownStates = claimStates.filter((state) => visible.has(state.key) || visible.has(state.requestedKey));

  // Policy rules: the viewer's own search count shows how many violators they can see in total,
  // which is more exact than the capped sample. Claim rules: count the issues we had to hide.
  //
  // The stored count can be out of date: Jira data may have changed since the last run (a pull
  // request was closed, an issue moved). When the viewer sees fewer than the stored count, the
  // app searched again just now (`liveCount`), and hidden is measured against that. If the live
  // app search failed or was not asked, we fall back to the stored count, which hides more (fail closed).
  let hidden;
  let hiddenAtLeast = false;
  let changed = false;
  if (view.kind === 'claim') {
    hidden = claimStates.length - shownStates.length;
  } else {
    const storedCount = last.count ?? 0;
    const baseCount = outcome.liveCount ?? storedCount;
    hidden = Math.max(0, baseCount - (outcome.viewerCount ?? shownSample.length));
    hiddenAtLeast = Boolean(last.truncated || outcome.liveTruncated || outcome.viewerTruncated) && hidden > 0;
    changed = outcome.liveCount !== undefined && outcome.liveCount !== storedCount;
  }

  return {
    ...view,
    lastRun: { ...last, sample: shownSample, claimStates: shownStates },
    shield: { hidden, hiddenAtLeast, unavailable: false, changed },
  };
};

/** Ask Jira, as the viewer, what they can see for one rule view. Never throws. */
const askJira = async (view, deps) => {
  const last = view.lastRun;
  try {
    if (view.kind === 'claim') {
      const keys = (last.claimStates ?? []).map((state) => state.requestedKey ?? state.key);
      if (keys.length === 0) return null;
      const { found } = await deps.fetchStatesAsViewer(keys);
      return { visibleKeys: new Set(found.flatMap((state) => [state.key, state.requestedKey])) };
    }
    // A policy rule only has violators to protect when the last run failed.
    if (last.result !== 'fail' || (last.sample ?? []).length === 0) return null;
    const found = await deps.searchAsViewer(view.jql);
    const outcome = {
      visibleKeys: new Set(found.issues.map((issue) => issue.key)),
      viewerCount: found.count,
      viewerTruncated: found.truncated,
    };
    // The viewer sees fewer than the last run counted: restricted issues, or data that changed since.
    if (deps.searchAsApp && found.count < (last.count ?? 0)) {
      try {
        const live = await deps.searchAsApp(view.jql);
        outcome.liveCount = live.count;
        outcome.liveTruncated = live.truncated;
      } catch {
        // Could not tell the two cases apart: keep the stored count, so we hide rather than show.
      }
    }
    return outcome;
  } catch (err) {
    return { unavailable: true, reason: String(err?.message ?? err).slice(0, 200) };
  }
};

/** Apply the shield to a list of rule views. One Jira question per rule that has something to protect. */
export const shieldViews = async (views, deps) =>
  Promise.all(
    views.map(async (view) => {
      if (!view.lastRun) return { ...view, shield: noShield() };
      const outcome = await askJira(view, deps);
      if (outcome === null) return { ...view, shield: noShield() };
      return shieldView(view, outcome);
    }),
  );
