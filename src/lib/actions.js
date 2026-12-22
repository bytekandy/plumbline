import { isPageId } from './pages.js';
import { loadCoverage } from './coverage.js';
import { pageTruth, ruleTruth, sortByConcern } from './truth.js';

/**
 * The Truth Gate actions. One set of read-only functions serves both the Rovo agent
 * (inside Atlassian) and the rovo:mcp endpoint (Claude Code, Cursor and other agents).
 *
 * They answer for the PERSON asking:
 *  - they must be able to open the page the rule belongs to (checked as that person),
 *  - and issue keys and summaries are filtered by the Mirror Shield, so restricted issues are counted, never named.
 * Nothing here writes anything.
 *
 * Expected problems come back as { error } so the agent can read them. Unexpected problems throw.
 *
 * Everything the actions need from the outside world is passed in, so tests can run them without Forge.
 */

export const NOT_VISIBLE = 'That page or rule does not exist, or you do not have permission to see it.';

/**
 * Forge keeps storage separate for each installation of an app. Stilltrue's rules are written
 * by the Confluence installation, so the Jira installation has an empty store.
 * Without this message, an agent asking through Jira would read "no rules" as "nothing to worry about".
 */
export const NO_RULES_HERE =
  "Stilltrue has no rules in this installation. Stilltrue's rules live in Confluence (select a sentence on a page and choose Make this a rule). " +
  'If you are asking through Jira, ask through Confluence instead. This is not a pass: nothing was checked.';

const MAX_LISTED = 50;

/** Rovo and MCP pass the inputs as properties of the first argument. */
const input = (payload, name) => String(payload?.[name] ?? '').trim();

export const createTruthActions = ({ store, canViewPage, viewsForViewer, loadPage }) => {
  /** True when this installation holds no rules at all, on any page. */
  const hasNoRules = async () => (await store.listRules()).length === 0;

  const getPageTruth = async (payload) => {
    const pageId = input(payload, 'pageId');
    if (!isPageId(pageId)) return { error: 'pageId must be the numeric Confluence page id.' };
    if (await hasNoRules()) return { error: NO_RULES_HERE };
    if (!(await canViewPage(pageId))) return { error: NOT_VISIBLE };

    const rules = await store.listRulesForPage(pageId);
    const views = await viewsForViewer(rules);
    const coverage = await loadCoverage(loadPage, pageId, views);
    return { page_id: pageId, checked_at: new Date().toISOString(), ...pageTruth(views), coverage };
  };

  const checkPolicy = async (payload) => {
    const ruleId = input(payload, 'ruleId');
    if (await hasNoRules()) return { error: NO_RULES_HERE };
    const rule = ruleId ? await store.getRule(ruleId) : null;
    // Same answer for "no such rule" and "you cannot see its page", so rule ids cannot be probed.
    if (!rule || !(await canViewPage(rule.pageId))) return { error: NOT_VISIBLE };

    const [view] = await viewsForViewer([rule]);
    const runs = await store.listRuns(rule.id, 20);
    return {
      ...ruleTruth(view, Date.now()),
      // Dated history without issue keys: it shows when the rule failed and how badly, nothing restricted.
      history: runs.map((run) => ({
        at: run.at,
        trigger: run.trigger,
        result: run.result,
        violations: run.count,
        sentence_state: run.textState,
        error: run.error,
      })),
    };
  };

  const listRules = async (payload) => {
    const spaceKey = input(payload, 'spaceKey').toUpperCase();
    const pageId = input(payload, 'pageId');
    if (pageId && !isPageId(pageId)) return { error: 'pageId must be the numeric Confluence page id.' };

    let rules = await store.listRules();
    if (rules.length === 0) return { error: NO_RULES_HERE };
    let unlabelled = 0;
    if (pageId) rules = rules.filter((rule) => rule.pageId === pageId);
    if (spaceKey) {
      // Rules created before spaces were recorded get their space the first time their page is opened.
      unlabelled = rules.filter((rule) => !rule.spaceKey).length;
      rules = rules.filter((rule) => (rule.spaceKey ?? '').toUpperCase() === spaceKey);
    }

    // Only rules on pages this person may open.
    const pageIds = [...new Set(rules.map((rule) => rule.pageId))];
    const allowed = new Set();
    await Promise.all(pageIds.map(async (id) => ((await canViewPage(id)) ? allowed.add(id) : null)));
    rules = rules.filter((rule) => allowed.has(rule.pageId));

    const views = await viewsForViewer(rules.slice(0, MAX_LISTED));
    const now = Date.now();
    const summaries = sortByConcern(views.map((view) => ruleTruth(view, now))).map((rule) => ({
      rule_id: rule.rule_id,
      page_id: rule.page_id,
      sentence: rule.sentence,
      kind: rule.kind,
      state: rule.state,
      label: rule.label,
      trusted: rule.trusted,
      violations: rule.violations,
      last_checked: rule.last_checked,
      valid_until: rule.valid_until,
      status_since: rule.status_since,
      stamp: rule.stamp,
      problems: rule.problems,
    }));
    return {
      count: summaries.length,
      needing_attention: summaries.filter((rule) => !rule.trusted && rule.state !== 'paused').length,
      ...(unlabelled > 0 ? { note: `${unlabelled} older rule(s) have no space recorded yet and are not included. Open their page once to fix that.` } : {}),
      rules: summaries,
    };
  };

  return { getPageTruth, checkPolicy, listRules };
};
