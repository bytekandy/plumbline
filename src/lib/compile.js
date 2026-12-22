import { buildClaimPrompt, claimGuardError, keysMissingFromJql } from './claims.js';

/**
 * Turns a policy sentence into a violation JQL with an LLM, then lets Jira check the result.
 *
 * The model only writes the test. Jira validates it, and a human approves it before it is
 * ever run on a schedule. Dependencies are injected so the loop can be tested without Forge:
 *   deps.chat          ({ model, messages }) => LLM response
 *   deps.loadSite      () => { priorities, issueTypes, statuses, fields, projects }
 *   deps.validateJql   (jql) => { errors: string[] }   throws if validation itself failed
 */

// Haiku is the cheap model. Do not set temperature or top_p: newer models reject them.
export const MODEL = 'claude-haiku-5-5';

// How many times the model may try. The second try sees Jira's complaint about the first.
export const MAX_ATTEMPTS = 2;

/** Pull the generated text out of an LLM response, whatever shape the content has. */
export const readText = (response) => {
  const content = response?.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((part) => part.text ?? '').join('');
  return '';
};

/** Models sometimes wrap JSON in code fences. Strip them, then parse. */
export const parseModelJson = (text) => JSON.parse(String(text).replace(/```json|```/g, '').trim());

export const buildSystemPrompt = (site, claimKeys = []) =>
  'You turn a team policy sentence into a Jira JQL query that finds VIOLATIONS of the policy ' +
  '(issues that break it). Reply with JSON only: ' +
  '{"jql": string, "explanation": string, "expressible": boolean, "assumptions": string[]}. ' +
  'If the policy cannot be expressed in plain JQL, set expressible to false, jql to an empty string, and say why in explanation. ' +
  'Only use values that exist on this Jira site. ' +
  'If the sentence uses a name that is not an exact site value (for example "P1" or "Blocker"), ' +
  'never pick a value silently: choose the closest by meaning AND list every such guess in assumptions, ' +
  'for example "P1 mapped to Critical (assumed top priority)". ' +
  'Use an empty assumptions array only when every value matched exactly. ' +
  `Priorities: ${site.priorities.join(', ')}. ` +
  `Issue types: ${site.issueTypes.join(', ')}. ` +
  `Statuses: ${site.statuses.join(', ')}. ` +
  `Projects: ${site.projects.join(', ')}. ` +
  `Field names: ${site.fields.join(', ')}. ` +
  // "Done" is also a status name. status = Done silently misses other finished statuses, which reads as a pass.
  'When a policy speaks of done, completed or finished work, use statusCategory = Done, which includes statuses such as Resolved and Closed. ' +
  'For open or unfinished work use statusCategory != Done. ' +
  'Unresolved means resolution is EMPTY, which is about the resolution field and not the status. ' +
  'Use status = "<name>" only when the sentence names a status, for example "in the status Done" or "waiting in To Do". ' +
  // Pull request counts come from Jira's development panel, not from a field. Only the form below was
  // checked against a live site. Anything else about builds, deployments or reviews stays inexpressible.
  'One exception to the site-values rule: Jira can count open pull requests through the development panel. ' +
  'For a policy about pull requests use exactly development[pullrequests].open > 0, for example ' +
  '"No issue is Done with an open pull request" is statusCategory = Done AND development[pullrequests].open > 0. ' +
  'Do not use any other development[...] form. Policies about builds, deployments, commits or code reviews are not expressible.' +
  (claimKeys.length > 0 ? buildClaimPrompt(claimKeys) : '');

/**
 * sentence -> JQL -> Jira validation -> one repair attempt.
 * `claimKeys` is set when the sentence is a claim about specific issues. Then the query must
 * also mention every one of those issues, and we check that ourselves instead of trusting the model.
 * Throws if the LLM or Jira cannot be reached or the model never returns usable JSON.
 */
export const compileSentence = async (sentence, deps, { claimKeys = [] } = {}) => {
  const site = await deps.loadSite();
  const messages = [
    { role: 'system', content: buildSystemPrompt(site, claimKeys) },
    { role: 'user', content: sentence },
  ];

  const attempts = [];
  let totalTokens = 0;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const response = await deps.chat({ model: MODEL, messages });
    totalTokens += response?.usage?.total_tokens ?? 0;
    const rawText = readText(response);

    let parsed;
    try {
      parsed = parseModelJson(rawText);
    } catch (err) {
      // Unreadable reply. Ask once more, otherwise give up loudly.
      if (attempt === MAX_ATTEMPTS) throw new Error('The model did not return valid JSON.');
      messages.push({ role: 'assistant', content: rawText });
      messages.push({ role: 'user', content: 'That was not valid JSON. Reply with the JSON object only.' });
      continue;
    }

    const entry = {
      attempt,
      jql: parsed.jql ?? '',
      explanation: parsed.explanation ?? '',
      assumptions: Array.isArray(parsed.assumptions) ? parsed.assumptions : [],
      expressible: parsed.expressible !== false && Boolean(parsed.jql),
      errors: [],
    };
    attempts.push(entry);

    // The model says it cannot be written as JQL. Stop honestly.
    if (!entry.expressible) break;

    const check = await deps.validateJql(entry.jql);
    entry.errors = [...check.errors];
    // Our own check: a claim query that ignores some of the issues would test the wrong thing.
    if (entry.errors.length === 0 && claimKeys.length > 0) {
      const ignored = keysMissingFromJql(entry.jql, claimKeys);
      if (ignored.length > 0) entry.errors.push(claimGuardError(ignored));
    }
    if (entry.errors.length === 0) break;

    // Show the model Jira's complaint so it can repair its own query.
    messages.push({ role: 'assistant', content: rawText });
    messages.push({
      role: 'user',
      content: `That JQL was rejected with these errors: ${entry.errors.join(' | ')}. Fix it using only valid site values. Reply with the same JSON shape.`,
    });
  }

  const last = attempts[attempts.length - 1];
  return {
    jql: last.jql,
    explanation: last.explanation,
    assumptions: last.assumptions,
    expressible: last.expressible,
    valid: last.expressible && last.errors.length === 0,
    errors: last.errors,
    attempts: attempts.length,
    totalTokens,
  };
};
