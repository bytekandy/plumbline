---
name: plumbline
description: Check whether a Confluence page is still true against live Jira before you trust it or act on it. Use when a task relies on a Confluence page, spec, runbook or status page, or when asked whether documentation is up to date.
---

# Plumbline

Plumbline turns sentences on a Confluence page into live tests against Jira.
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

## Restricted issues

Answers are filtered for the person asking.
If `hidden_violations` is above 0, some violating issues exist that this person cannot see.
Report the count. Do not guess the keys or summaries.
If `details_unavailable` is true, the person's permissions could not be confirmed, so no issue details are shown.
Treat that as untrusted.

## Errors

- `That page or rule does not exist, or you do not have permission to see it.` Do not retry with other ids to probe. Tell the user.
- `Plumbline has no rules in this installation ...` The call reached an installation that holds no rules. Plumbline's rules live in the Confluence installation of the app. This is not a pass. Ask the user to enable the tools on the Confluence installation.

## Rules for you

- Never describe an empty or errored answer as "the page is fine".
- Quote the rule sentence and the label when you report a failure.
- These tools only read. You cannot create, pause or delete rules from here. Rules are made in Confluence by selecting a sentence and choosing "Make this a rule".

## Setup (for whoever installs it)

1. Install Plumbline on the site, in both Jira and Confluence.
2. In Atlassian Administration open Apps, Sites, your site, Connected apps. Open the Plumbline entry that is connected to Confluence (the site lists two) and choose Details. Under Tools, turn on "Expose tools to MCP-compatible apps". The Jira entry holds no rules, so enabling it adds nothing.
3. In Claude Code run `claude mcp add --transport http plumbline https://mcp.atlassian.com/forge/<app id>`, then `/mcp` to sign in and pick the site.
4. Ask for the truth of a page, for example: "Is Confluence page 4521985 safe to trust?"
