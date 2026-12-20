import { kvs, WhereConditions } from '@forge/kvs';
import { createStore } from './store.js';
import { enumerateIssues, fetchIssueStates } from './jira.js';
import { fetchPage } from './pages.js';

/**
 * The real dependencies the runner needs, wired to Forge.
 * Tests build their own fake version of this object instead.
 */
export const deps = {
  store: createStore({ kvs, WhereConditions }),
  enumerate: (jql) => enumerateIssues(jql),
  fetchPage,
  fetchIssueStates,
};
