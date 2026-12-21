import { enumerateIssues, fetchStatesAsViewer, searchAsViewer } from './jira.js';
import { shieldViews } from './shield.js';
import { toView } from './views.js';

/**
 * Turn stored rules into what THIS person may see: the rule views with the Mirror Shield applied.
 * Use this everywhere a rule leaves the backend (macro, Rovo, MCP), never `toView` alone.
 */
export const viewsForViewer = (rules) => shieldViews(rules.map(toView), { searchAsViewer, fetchStatesAsViewer, searchAsApp: (jql) => enumerateIssues(jql) });
