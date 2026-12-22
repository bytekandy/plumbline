import { deps } from '../lib/deps.js';
import { runDue } from '../lib/runner.js';

// The function has 120 seconds (see manifest). Stop starting new rules after 100 seconds.
const BUDGET_MS = 100 * 1000;

/**
 * Scheduled trigger: runs every 5 minutes (the shortest interval Forge offers).
 * Executes every active rule's stored JQL. No AI is used here.
 */
export const runner = async () => {
  const summary = await runDue(deps, { budgetMs: BUDGET_MS });
  console.log(`Stilltrue runner: ${JSON.stringify(summary)}`);
  return summary;
};
