import { deps } from './lib/deps.js';
import { canViewPage } from './lib/pages.js';
import { createTruthActions } from './lib/actions.js';
import { viewsForViewer } from './lib/viewer.js';

/**
 * Forge entry points for the Truth Gate actions (get-page-truth, check-policy, list-rules).
 * The logic lives in lib/actions.js so tests can run it without Forge.
 */
const actions = createTruthActions({ store: deps.store, canViewPage, viewsForViewer, loadPage: deps.fetchPage });

export const getPageTruth = actions.getPageTruth;
export const checkPolicy = actions.checkPolicy;
export const listRules = actions.listRules;
