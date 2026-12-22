import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_ATTEMPTS, buildSystemPrompt, compileSentence, parseModelJson, readText } from '../src/lib/compile.js';

const SITE = {
  priorities: ['Highest', 'High', 'Medium'],
  issueTypes: ['Bug', 'Story'],
  statuses: ['To Do', 'In Progress', 'Done'],
  fields: ['Summary', 'Assignee'],
  projects: ['ENG'],
};

const reply = (object) => ({ choices: [{ message: { content: JSON.stringify(object) } }], usage: { total_tokens: 100 } });

/** Fake dependencies. `replies` are returned one per chat call, in order. */
const makeDeps = ({ replies, validate }) => {
  const calls = { chat: [], validate: [] };
  let i = 0;
  return {
    calls,
    deps: {
      loadSite: async () => SITE,
      chat: async (request) => {
        calls.chat.push(structuredClone(request));
        const next = replies[Math.min(i, replies.length - 1)];
        i += 1;
        return typeof next === 'function' ? next() : next;
      },
      validateJql: async (jql) => {
        calls.validate.push(jql);
        return validate ? validate(jql) : { errors: [] };
      },
    },
  };
};

test('valid JQL on the first try', async () => {
  const { deps, calls } = makeDeps({
    replies: [reply({ jql: 'issuetype = Bug', explanation: 'bugs', expressible: true, assumptions: [] })],
  });
  const out = await compileSentence('All bugs', deps);
  assert.equal(out.valid, true);
  assert.equal(out.jql, 'issuetype = Bug');
  assert.equal(out.attempts, 1);
  assert.equal(calls.chat.length, 1);
  assert.equal(out.totalTokens, 100);
});

test('Jira rejects the first query: the model sees the error and its second query is used', async () => {
  const { deps, calls } = makeDeps({
    replies: [
      reply({ jql: 'priority = P1', explanation: 'x', expressible: true, assumptions: [] }),
      reply({ jql: 'priority = Highest', explanation: 'fixed', expressible: true, assumptions: ['P1 mapped to Highest'] }),
    ],
    validate: (jql) => (jql === 'priority = P1' ? { errors: ["The option 'P1' for field 'priority' does not exist."] } : { errors: [] }),
  });
  const out = await compileSentence('P1 bugs need owners', deps);
  assert.equal(out.valid, true);
  assert.equal(out.jql, 'priority = Highest');
  assert.equal(out.attempts, 2);
  assert.deepEqual(out.assumptions, ['P1 mapped to Highest']);
  // the repair request really contained Jira's complaint
  const lastUserMessage = calls.chat[1].messages.at(-1).content;
  assert.match(lastUserMessage, /does not exist/);
});

test('still invalid after the last attempt: NOT valid, errors are kept', async () => {
  const { deps } = makeDeps({
    replies: [reply({ jql: 'nonsense ===', explanation: 'x', expressible: true, assumptions: [] })],
    validate: () => ({ errors: ['Error in the JQL Query: unexpected ==='] }),
  });
  const out = await compileSentence('anything', deps);
  assert.equal(out.valid, false);
  assert.equal(out.attempts, MAX_ATTEMPTS);
  assert.deepEqual(out.errors, ['Error in the JQL Query: unexpected ===']);
});

test('the model says the policy is not expressible: stop, do not validate, not valid', async () => {
  const { deps, calls } = makeDeps({
    replies: [reply({ jql: '', explanation: 'Needs human judgement', expressible: false, assumptions: [] })],
  });
  const out = await compileSentence('Be nice to each other', deps);
  assert.equal(out.valid, false);
  assert.equal(out.expressible, false);
  assert.equal(out.explanation, 'Needs human judgement');
  assert.equal(calls.validate.length, 0);
  assert.equal(calls.chat.length, 1);
});

test('expressible true but empty jql is treated as not expressible', async () => {
  const { deps } = makeDeps({ replies: [reply({ jql: '', explanation: 'x', expressible: true, assumptions: [] })] });
  const out = await compileSentence('anything', deps);
  assert.equal(out.valid, false);
  assert.equal(out.expressible, false);
});

test('a reply that is not JSON is retried once, then succeeds', async () => {
  const { deps } = makeDeps({
    replies: [
      { choices: [{ message: { content: 'Sure! Here is your query.' } }] },
      reply({ jql: 'issuetype = Bug', explanation: 'x', expressible: true, assumptions: [] }),
    ],
  });
  const out = await compileSentence('All bugs', deps);
  assert.equal(out.valid, true);
});

test('a model that never returns JSON makes the call throw instead of returning a fake result', async () => {
  const { deps } = makeDeps({ replies: [{ choices: [{ message: { content: 'no json here' } }] }] });
  await assert.rejects(() => compileSentence('anything', deps), /valid JSON/);
});

test('failures from Jira validation propagate and are not turned into "valid"', async () => {
  const { deps } = makeDeps({
    replies: [reply({ jql: 'issuetype = Bug', explanation: 'x', expressible: true, assumptions: [] })],
    validate: () => {
      throw new Error('JQL validation failed (503)');
    },
  });
  await assert.rejects(() => compileSentence('All bugs', deps), /503/);
});

test('failures from the site lookup propagate', async () => {
  const deps = {
    loadSite: async () => {
      throw new Error('Loading priorities failed (403)');
    },
    chat: async () => reply({}),
    validateJql: async () => ({ errors: [] }),
  };
  await assert.rejects(() => compileSentence('anything', deps), /403/);
});

test('assumptions that are not an array are ignored safely', async () => {
  const { deps } = makeDeps({
    replies: [reply({ jql: 'issuetype = Bug', explanation: 'x', expressible: true, assumptions: 'oops' })],
  });
  assert.deepEqual((await compileSentence('All bugs', deps)).assumptions, []);
});

test('the system prompt lists the real site values and forbids silent guesses', () => {
  const prompt = buildSystemPrompt(SITE);
  assert.match(prompt, /Priorities: Highest, High, Medium/);
  assert.match(prompt, /Projects: ENG/);
  assert.match(prompt, /never pick a value silently/);
});

test('the system prompt teaches only the checked pull request form and keeps other development queries out', () => {
  const prompt = buildSystemPrompt(SITE);
  assert.match(prompt, /use exactly development\[pullrequests\]\.open > 0/);
  assert.match(prompt, /Do not use any other development\[\.\.\.\] form/);
  assert.match(prompt, /builds, deployments, commits or code reviews are not expressible/);
});

test('readText and parseModelJson handle the shapes models return', () => {
  assert.equal(readText({ choices: [{ message: { content: 'hi' } }] }), 'hi');
  assert.equal(readText({ choices: [{ message: { content: [{ text: 'a' }, { text: 'b' }] } }] }), 'ab');
  assert.equal(readText({}), '');
  assert.deepEqual(parseModelJson('```json\n{"a":1}\n```'), { a: 1 });
  assert.throws(() => parseModelJson('not json'));
});

// ---- claim rules: the query must name every issue the page talks about ----

test('claim mode: the model is told about the issues and the claim-is-false rule', async () => {
  const { deps, calls } = makeDeps({
    replies: [reply({ jql: 'key = TEST-6 AND statusCategory = Done', explanation: 'x', expressible: true, assumptions: [] })],
  });
  await compileSentence('TEST-6 is still open.', deps, { claimKeys: ['TEST-6'] });
  const system = calls.chat[0].messages[0].content;
  assert.match(system, /TEST-6/);
  assert.match(system, /claim is FALSE/);
});

test('claim mode: a query that ignores the issue is rejected by OUR guard, even though Jira accepts it, and the model retries', async () => {
  const { deps, calls } = makeDeps({
    replies: [
      reply({ jql: 'statusCategory = Done', explanation: 'too broad', expressible: true, assumptions: [] }),
      reply({ jql: 'key = TEST-6 AND statusCategory = Done', explanation: 'fixed', expressible: true, assumptions: [] }),
    ],
  });
  const out = await compileSentence('TEST-6 is still open.', deps, { claimKeys: ['TEST-6'] });
  assert.equal(out.valid, true);
  assert.equal(out.jql, 'key = TEST-6 AND statusCategory = Done');
  assert.equal(out.attempts, 2);
  assert.match(calls.chat[1].messages.at(-1).content, /does not mention TEST-6/);
});

test('claim mode: a model that never names the issue ends up NOT valid', async () => {
  const { deps } = makeDeps({ replies: [reply({ jql: 'statusCategory = Done', explanation: 'x', expressible: true, assumptions: [] })] });
  const out = await compileSentence('TEST-6 is still open.', deps, { claimKeys: ['TEST-6'] });
  assert.equal(out.valid, false);
  assert.match(out.errors[0], /TEST-6/);
});

test('claim mode: with several issues, naming only some of them is rejected', async () => {
  const { deps } = makeDeps({ replies: [reply({ jql: 'key = TEST-6', explanation: 'x', expressible: true, assumptions: [] })] });
  const out = await compileSentence('TEST-6 and TEST-8 are open.', deps, { claimKeys: ['TEST-6', 'TEST-8'] });
  assert.equal(out.valid, false);
  assert.match(out.errors[0], /TEST-8/);
});

test('policy mode is unchanged: no key guard and no claim text in the prompt', async () => {
  const { deps, calls } = makeDeps({ replies: [reply({ jql: 'issuetype = Bug', explanation: 'x', expressible: true, assumptions: [] })] });
  const out = await compileSentence('All bugs need owners', deps);
  assert.equal(out.valid, true);
  assert.doesNotMatch(calls.chat[0].messages[0].content, /CLAIM/);
});
