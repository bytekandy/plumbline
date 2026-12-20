/**
 * Storage for rules and the evidence ledger, on top of Forge Key-Value Storage.
 *
 * Keys:
 *   rule:<ruleId>                 one approved rule
 *   run:<ruleId>:<ISO timestamp>  one line of the evidence ledger
 *
 * The kvs object and WhereConditions are passed in so tests can use an in-memory fake.
 * Remember: Forge storage is separate per app installation. Everything here lives in the
 * Confluence installation, which is the "brain" of the app.
 */

const RULE_PREFIX = 'rule:';
const RUN_PREFIX = 'run:';
const STATS_KEY = 'stats:global';
const PAGE_SIZE = 100;
const DELETE_BATCH = 25;

export const createStore = ({ kvs, WhereConditions }) => {
  /** Read every entry whose key starts with `prefix`, following the cursor until the end. */
  const listByPrefix = async (prefix) => {
    const entries = [];
    let cursor;
    do {
      let query = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(PAGE_SIZE);
      if (cursor) query = query.cursor(cursor);
      const page = await query.getMany();
      entries.push(...(page.results ?? []));
      cursor = page.nextCursor;
    } while (cursor);
    return entries;
  };

  const deleteKeys = async (keys) => {
    for (let i = 0; i < keys.length; i += DELETE_BATCH) {
      const chunk = keys.slice(i, i + DELETE_BATCH);
      await Promise.all(chunk.map((key) => kvs.delete(key)));
    }
  };

  const ruleKey = (ruleId) => `${RULE_PREFIX}${ruleId}`;
  const runKey = (ruleId, at) => `${RUN_PREFIX}${ruleId}:${at}`;

  return {
    /** All rules on the site. The list is small (we cap it), so a full read is fine. */
    async listRules() {
      return (await listByPrefix(RULE_PREFIX)).map((entry) => entry.value);
    },

    async listRulesForPage(pageId) {
      return (await this.listRules()).filter((rule) => rule.pageId === String(pageId));
    },

    getRule: (ruleId) => kvs.get(ruleKey(ruleId)),

    saveRule: (rule) => kvs.set(ruleKey(rule.id), rule),

    /**
     * Read the freshest copy, change it, write it back.
     * Used by the runner so it does not overwrite a pause or delete done while it was busy.
     * Returns the saved rule, or null if the rule no longer exists.
     */
    async patchRule(ruleId, change) {
      const fresh = await kvs.get(ruleKey(ruleId));
      if (!fresh) return null;
      const updated = change(fresh) ?? fresh;
      await kvs.set(ruleKey(ruleId), updated);
      return updated;
    },

    /** Delete a rule and its whole ledger. */
    async deleteRule(ruleId) {
      const runs = await listByPrefix(`${RUN_PREFIX}${ruleId}:`);
      await deleteKeys(runs.map((entry) => entry.key));
      await kvs.delete(ruleKey(ruleId));
    },

    /** Add a ledger line, then drop the oldest lines beyond `keepLast`. */
    async appendRun(run, keepLast) {
      await kvs.set(runKey(run.ruleId, run.at), run);
      const runs = await listByPrefix(`${RUN_PREFIX}${run.ruleId}:`);
      if (runs.length > keepLast) {
        const oldestFirst = runs.map((entry) => entry.key).sort();
        await deleteKeys(oldestFirst.slice(0, runs.length - keepLast));
      }
    },

    /**
     * Count of deterministic checks (each one is plain JQL, no AI, no Automation step).
     * Read-modify-write, so two checks finishing at the same instant can lose one count.
     * The checks run one after another inside the runner, so this is rare and the number is a close tally.
     */
    async addChecks(count = 1) {
      const stats = (await kvs.get(STATS_KEY)) ?? { checks: 0 };
      const updated = { ...stats, checks: (stats.checks ?? 0) + count };
      await kvs.set(STATS_KEY, updated);
      return updated;
    },

    async getStats() {
      return (await kvs.get(STATS_KEY)) ?? { checks: 0 };
    },

    /** Newest first. */
    async listRuns(ruleId, limit) {
      const runs = (await listByPrefix(`${RUN_PREFIX}${ruleId}:`)).map((entry) => entry.value);
      return runs.sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, limit);
    },
  };
};
