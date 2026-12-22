import api, { route } from '@forge/api';

/**
 * Thin wrappers around the Jira REST API.
 * Every call throws when Jira answers with an error. A failed call must never look like
 * an empty result, because "Jira failed" and "no issues violate the rule" are very different.
 *
 * We use `asApp()` because the scheduled runner has no user. That means the app reads Jira
 * with its own permissions. The macro therefore shows issue keys and summaries to everyone
 * who can view the page. Mention this to admins when installing.
 */

const JSON_HEADERS = { 'Content-Type': 'application/json', Accept: 'application/json' };

const fail = async (what, res) => {
  throw new Error(`${what} failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
};

/** Request Jira as the app (the scheduled runner has no user). */
const asApp = (path, options) => api.asApp().requestJira(path, options);

/** Request Jira as the person looking at the page. Jira applies that person's own permissions. */
const asViewer = (path, options) => api.asUser().requestJira(path, options);

/** Call Jira with the given identity and return parsed JSON. */
const jiraJson = async (what, path, options, request = asApp) => {
  const res = await request(path, options);
  if (!res.ok) await fail(what, res);
  return res.json();
};

const names = (body, pick = (item) => item.name) => {
  const items = Array.isArray(body) ? body : body.values ?? [];
  return items.map(pick).filter(Boolean);
};

// Only a guard on prompt size. Built-in fields are never cut.
const MAX_CUSTOM_FIELDS = 1000;

/**
 * Field names for the model: every built-in field first, then custom ones, each name once.
 * A cut list made the model refuse rules about "Fix versions" on a site with many fields.
 */
export const fieldNames = (body) => {
  const items = Array.isArray(body) ? body : body.values ?? [];
  const system = names(items.filter((field) => !field.custom));
  const custom = names(items.filter((field) => field.custom)).slice(0, MAX_CUSTOM_FIELDS);
  return [...new Set([...system, ...custom])];
};

/** Real names from this Jira site. The model may only use these values. */
export const loadSite = async () => {
  const [priorities, issueTypes, statuses, fields, projects] = await Promise.all([
    jiraJson('Loading priorities', route`/rest/api/3/priority`),
    jiraJson('Loading issue types', route`/rest/api/3/issuetype`),
    jiraJson('Loading statuses', route`/rest/api/3/status`),
    jiraJson('Loading fields', route`/rest/api/3/field`),
    jiraJson('Loading projects', route`/rest/api/3/project/search?maxResults=50`),
  ]);
  return {
    priorities: names(priorities),
    issueTypes: [...new Set(names(issueTypes))],
    statuses: [...new Set(names(statuses))],
    fields: fieldNames(fields),
    projects: names(projects, (project) => project.key),
  };
};

/** Ask Jira whether a JQL string is valid. Returns { errors } (empty list means valid). */
export const validateJql = async (jql) => {
  const body = await jiraJson('JQL validation', route`/rest/api/3/jql/parse?validation=strict`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ queries: [jql] }),
  });
  return { errors: body?.queries?.[0]?.errors ?? [] };
};

/**
 * List the issues that match a JQL query, following Jira's page tokens.
 * Stops at `maxIssues` and says so with `truncated: true`, so the UI can show "200+".
 * Unlike the approximate-count endpoint, this gives an exact count when not truncated.
 */
export const enumerateIssues = async (jql, { maxIssues = 500, pageSize = 100, request = asApp } = {}) => {
  const issues = [];
  let nextPageToken;
  let truncated = false;

  do {
    const body = await jiraJson('Issue search', route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({
        jql,
        maxResults: Math.min(pageSize, maxIssues - issues.length),
        fields: ['summary'],
        ...(nextPageToken ? { nextPageToken } : {}),
      }),
    }, request);

    for (const issue of body.issues ?? []) {
      issues.push({ key: issue.key, summary: issue.fields?.summary ?? '' });
    }
    nextPageToken = body.nextPageToken;

    // More results exist but we are at our limit.
    if (nextPageToken && issues.length >= maxIssues) {
      truncated = true;
      nextPageToken = undefined;
    }
  } while (nextPageToken);

  return { count: issues.length, truncated, issues };
};

/** The real request: read one issue with the given identity. Replaced by a fake in tests. */
const issueRequester = (request) => (key) =>
  request(route`/rest/api/3/issue/${key}?fields=summary,status,resolution,fixVersions`, {
    headers: { Accept: 'application/json' },
  });

const requestIssue = issueRequester(asApp);
const requestIssueAsViewer = issueRequester(asViewer);

/**
 * Current state of specific issues, for claim rules ("ENGS-6 is still open").
 * One request per key, because a search that names a missing issue is rejected as a whole.
 * Returns { found, missing }. A 404 or 403 means Jira cannot show the issue to the app.
 * Any other failure throws: we must not mistake "Jira is down" for "the issue is gone".
 */
export const fetchIssueStates = async (keys, request = requestIssue) => {
  const outcomes = await Promise.all(
    keys.map(async (key) => {
      const res = await request(key);
      if (res.status === 404 || res.status === 403) return { key, issue: null };
      if (!res.ok) await fail(`Reading ${key}`, res);
      return { key, issue: await res.json() };
    }),
  );

  const found = [];
  const missing = [];
  for (const { key, issue } of outcomes) {
    if (!issue) {
      missing.push(key);
      continue;
    }
    found.push({
      requestedKey: key,
      key: issue.key,
      summary: issue.fields?.summary ?? '',
      status: issue.fields?.status?.name ?? 'Unknown',
      statusCategory: issue.fields?.status?.statusCategory?.name ?? 'Unknown',
      resolution: issue.fields?.resolution?.name ?? null,
      fixVersions: (issue.fields?.fixVersions ?? []).map((version) => version.name),
    });
  }
  return { found, missing };
};

// ---- Mirror Shield: the same reads, as the person looking at the page ----

/** Run a rule's JQL as the viewer. Jira returns only the issues that person may see. */
export const searchAsViewer = (jql) => enumerateIssues(jql, { request: asViewer });

/** Read specific issues as the viewer. 404 and 403 mean they may not see the issue. */
export const fetchStatesAsViewer = (keys) => fetchIssueStates(keys, requestIssueAsViewer);
