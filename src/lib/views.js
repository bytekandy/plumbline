import { displayStatus, textWarning } from './runlogic.js';

/** What the UI is allowed to see about a rule. */
export const toView = (rule) => ({
  id: rule.id,
  pageId: rule.pageId,
  sentence: rule.sentence,
  textHash: rule.textHash.slice(0, 8),
  jql: rule.jql,
  explanation: rule.explanation,
  assumptions: rule.assumptions ?? [],
  status: rule.status,
  approvedBy: rule.approvedBy,
  approvedAt: rule.approvedAt,
  kind: rule.kind ?? 'policy',
  claimKeys: rule.claimKeys ?? [],
  textState: rule.textState ?? null,
  statusSince: rule.statusSince ?? null,
  statusSinceSource: rule.statusSinceSource ?? null,
  lastPassedAt: rule.lastPassedAt ?? null,
  lastRun: rule.lastRun
    ? {
        at: rule.lastRun.at,
        result: rule.lastRun.result,
        count: rule.lastRun.count,
        truncated: rule.lastRun.truncated,
        sample: rule.lastRun.sample,
        error: rule.lastRun.error,
        trigger: rule.lastRun.trigger,
        claimStates: rule.lastRun.claimStates ?? [],
        missingKeys: rule.lastRun.missingKeys ?? [],
      }
    : null,
  display: displayStatus(rule),
  warning: textWarning(rule),
});

