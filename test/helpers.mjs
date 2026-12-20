import { createStore } from '../src/lib/store.js';

/**
 * An in-memory stand-in for Forge Key-Value Storage.
 * It copies values on the way in and out, like the real service, so tests cannot
 * accidentally rely on shared object references.
 */
export const createFakeKvs = ({ pageSize = 100 } = {}) => {
  const data = new Map();
  const clone = (value) => (value === undefined ? undefined : structuredClone(value));

  const kvs = {
    get: async (key) => clone(data.get(key)),
    set: async (key, value) => {
      data.set(key, clone(value));
    },
    delete: async (key) => {
      data.delete(key);
    },
    // Mimics kvs.query().where('key', beginsWith(x)).limit(n).cursor(c).getMany()
    query: () => {
      let prefix = '';
      let limit = pageSize;
      let cursor = 0;
      const builder = {
        where: (_property, condition) => {
          prefix = condition.prefix;
          return builder;
        },
        limit: (n) => {
          limit = Math.min(n, pageSize);
          return builder;
        },
        cursor: (c) => {
          cursor = Number(c);
          return builder;
        },
        getMany: async () => {
          const keys = [...data.keys()].filter((key) => key.startsWith(prefix)).sort();
          const slice = keys.slice(cursor, cursor + limit);
          const next = cursor + limit < keys.length ? String(cursor + limit) : undefined;
          return { results: slice.map((key) => ({ key, value: clone(data.get(key)) })), nextCursor: next };
        },
      };
      return builder;
    },
  };
  return { kvs, data };
};

export const WhereConditions = { beginsWith: (prefix) => ({ prefix }) };

export const createFakeStore = (options) => {
  const fake = createFakeKvs(options);
  return { store: createStore({ kvs: fake.kvs, WhereConditions }), ...fake };
};

/** A rule as the approval flow would save it. */
export const makeRule = (overrides = {}) => ({
  id: 'rule-1',
  pageId: '4521985',
  sentence: 'Every Critical bug must have an owner.',
  textHash: 'a'.repeat(64),
  jql: 'issuetype = Bug AND priority = Critical AND assignee is EMPTY',
  explanation: 'Critical bugs without an assignee.',
  assumptions: [],
  status: 'active',
  approvedBy: 'user-1',
  approvedAt: '2026-12-15T10:00:00.000Z',
  ...overrides,
});

/** Build runner dependencies around a fake store. Everything can be overridden per test. */
export const makeDeps = ({ store, enumerate, fetchPage, fetchIssueStates }) => ({
  store,
  enumerate: enumerate ?? (async () => ({ count: 0, truncated: false, issues: [] })),
  fetchPage:
    fetchPage ??
    (async () => ({ status: 'ok', text: '<p>Every Critical bug must have an owner.</p>' })),
  fetchIssueStates: fetchIssueStates ?? (async () => ({ found: [], missing: [] })),
});

/** A claim rule: "ENGS-6 is still open", failing when ENGS-6 is Done. */
export const makeClaimRule = (overrides = {}) =>
  makeRule({
    id: 'claim-1',
    sentence: 'ENGS-6 is still open.',
    kind: 'claim',
    claimKeys: ['ENGS-6'],
    jql: 'key = ENGS-6 AND statusCategory = Done',
    ...overrides,
  });

export const state = (key, status = 'Done', extra = {}) => ({
  requestedKey: key,
  key,
  summary: `Summary of ${key}`,
  status,
  statusCategory: status === 'Done' ? 'Done' : 'To Do',
  resolution: null,
  fixVersions: [],
  ...extra,
});

export const issues = (...keys) => keys.map((key) => ({ key, summary: `Summary of ${key}` }));
