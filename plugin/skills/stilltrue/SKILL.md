---
name: stilltrue
description: Check whether a Confluence page is still true against live Jira before you trust it or act on it. Use when a task relies on a Confluence page, spec, runbook or status page, or when asked whether documentation is up to date.
---

# Stilltrue

Stilltrue turns sentences on a Confluence page into live tests against Jira.
A person approves each test once. After that, Jira itself gives the verdict, never an AI.
You read those verdicts through three read-only tools.

## Tool names

Use the base names below.
Depending on the environment, the MCP client may show them with a suffix, for example `get-page-truth_development`.
Match on the base name and call whichever variant the client lists.

| Tool | Input | Use it to |
| --- | --- | --- |
| `get-page-truth` | `pageId` (numeric Confluence page id) | Get the verdict for one page: every rule, its state, and `safe_to_trust`. |
| `check-policy` | `ruleId` | Get one rule in detail, with its dated check history. |
| `list-rules` | optional `spaceKey`, optional `pageId` | See which rules exist and which need attention. |

## When to call

Call `get-page-truth` before you rely on a Confluence page for a decision, a code change or a status report.
The page id is the number in the page URL, `/pages/<id>/`.
Call `list-rules` when you do not know which pages are monitored.
Call `check-policy` only when you need to explain why one rule failed.

## How to read the answer

- `safe_to_trust: true` means every rule on the page passed recently and no sentence has changed since it was approved. Trust the page.
- `safe_to_trust: false` means do not rely on the page. Read `reasons` and tell the user which sentences are wrong or unchecked.
- `verdict` is one of `trusted`, `untrusted` or `unmonitored`. `unmonitored` means the page has no rules, so nothing was verified. It is not a pass.
- A rule with `kind: "claim"` names real Jira issues. State `fail` with label "Page is out of date" means Jira no longer agrees with the sentence. `issue_states` shows what Jira says now.
- A rule with `kind: "policy"` lists the issues that break it. `violations` is the real count.
- `stale: true`, an errored check, a changed sentence or a missing issue all make a rule untrusted.

## The best-before stamp

Every answer says how long it can be trusted.
Each rule has `last_checked`, `valid_until`, `recheck_every_minutes`, `status_since` and `last_passed_at`.
The answer for the whole page has `now`, `valid_until` and a one-line `stamp` you can quote.

- `valid_until` is the time after which Stilltrue itself stops vouching for the result. It is 15 minutes after the last check, and rules are re-checked every 5 minutes.
- Compare `valid_until` with `now`. If `now` is later, the answer has expired. Call the tool again before you rely on it, and say so if it is still expired.
- `status_since` is when the rule entered its current state. `status_since_source` says how Stilltrue knows: `observed` (seen changing), `ledger` (read from the history of an older rule) or `first_seen` (the earliest check it has, so the real start may be earlier).
- `last_passed_at` is the last time the rule passed. On a failing rule it tells you how long the sentence was true. `null` means it never passed in the history Stilltrue has.
- `sentence_changed_since_approval: true` means the page text was edited after a person approved the test. The test may now check something else.
- A rule that has never run, or is paused, has no dates. Do not invent one.
- A field that is missing from an answer means `null`. For example a rule that never passed has no `last_passed_at`.

## Coverage: what nobody is checking

`get-page-truth` also returns `coverage`, which reads the page as it is now and sorts its promises:

- `tested`: a Stilltrue rule checks this sentence. `tested_sentences` shows each rule's own state. A failing rule is still tested. Tested does not mean true.
- `partly_tested`: a rule covers only part of the sentence. Treat the rest as untested.
- `judgment`: soft or opinion sentences (should, may, "the design is clear"). A person decides these, Jira cannot.
- `untested`: a hard promise (must, every, never, no X ...) that no rule checks. `untested_sentences` lists them. Treat each one as opinion, not fact, until a rule covers it.
- `coverage_complete: false` means at least one hard promise is untested or only partly tested. It does not change `safe_to_trust`, which depends only on the rules.
- `state: "unavailable"` means the page could not be read. No counts are given. Do not read that as "nothing is untested".
- `truncated: true` means the page was long and only the first part was read.

Tell the user when a promise you are about to rely on is untested.
A rule about pull requests that says "No commits linked in Jira, so development data is missing" is not a pass. It means Jira has no development data to check.

## Restricted issues

Answers are filtered for the person asking.
If `hidden_violations` is above 0, some violating issues exist that this person cannot see.
Report the count. Do not guess the keys or summaries.
If `details_unavailable` is true, the person's permissions could not be confirmed, so no issue details are shown.
Treat that as untrusted.

## Errors

- `That page or rule does not exist, or you do not have permission to see it.` Do not retry with other ids to probe. Tell the user.
- `Stilltrue has no rules in this installation ...` The call reached an installation that holds no rules. Stilltrue's rules live in the Confluence installation of the app. This is not a pass. Ask the user to enable the tools on the Confluence installation.

## Rules for you

- Never describe an empty or errored answer as "the page is fine".
- Quote the rule sentence and the label when you report a failure.
- These tools only read. You cannot create, pause or delete rules from here. Rules are made in Confluence by selecting a sentence and choosing "Make this a rule".

## Setup (for whoever installs it)

1. Install Stilltrue on the site, in both Jira and Confluence.
2. In Atlassian Administration open Apps, Sites, your site, Connected apps. Open the Stilltrue entry that is connected to Confluence (the site lists two) and choose Details. Under Tools, turn on "Expose tools to MCP-compatible apps". The Jira entry holds no rules, so enabling it adds nothing.
3. In Claude Code run `claude mcp add --transport http stilltrue https://mcp.atlassian.com/forge/<app id>`, then `/mcp` to sign in and pick the site.
4. Ask for the truth of a page, for example: "Is Confluence page 4521985 safe to trust?"
