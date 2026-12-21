# Plumbline privacy policy

Last updated: 2026-12-21

Plumbline is an Atlassian Forge app.
It turns sentences on Confluence pages into checks that run against live Jira data.
This page says what the app stores, what it sends, and who can see it.

## Short version

- Plumbline runs on Atlassian's Forge platform and keeps its data in Forge storage for your site.
- It makes no network calls to anything outside Atlassian. The app declares no external egress.
- The only AI step is writing a Jira query from a sentence, once, through Atlassian's Forge LLM module.
- Plumbline stores the Atlassian account ID of the person who approved each rule.
- The developer does not receive your page or issue content.

## What the app stores

All of this lives in Forge storage for your installation.

- **Rules:** the sentence you selected, a hash of it, the Jira query (JQL) that tests it, a short explanation, any assumptions the AI listed, the status of the rule (active or paused), the page id and space key, and any issue keys named in a claim.
- **Approver:** the Atlassian account ID of the person who approved the rule, and the approval time. This is personal data. It is shown in the macro as that person's name and avatar.
- **Check ledger:** for each rule, one line per check with the time, the result, the violation count, any error message, and whether the check was scheduled or manual. Each line keeps up to 25 of the violating issues, with their key and summary, and for claim rules the status of the named issues. The last 1,000 lines per rule are kept.
- **Counter:** one site wide number, the count of checks run.

The summaries are copied from Jira, so they can contain whatever your team wrote in them, including names.

## What the app reads

- **Jira:** issues, as needed to run the approved queries and to show what Jira says now. Scope: `read:jira-work`.
- **Confluence:** the page that holds a rule, to tell whether the sentence has changed since it was approved. Scopes: `read:page:confluence`, `read:content-details:confluence`.

The app never writes to Jira or Confluence.

## What is sent to the AI

When someone asks Plumbline to write a test, the app sends this to the Forge LLM module (model: Claude):

- the sentence, and any issue keys it names,
- the names of your site's priorities, issue types, statuses, fields and projects, so the query uses real names.

It does not send page bodies, issue descriptions, comments or user details.
The model is reached through Atlassian's Forge platform, not through a connection the developer runs.
The AI only writes the query. A person approves it, and plain JQL then gives every verdict.
The AI never decides whether a rule passes.

## Who can see what

- Checks run as the app, so the ledger holds issues the app can see.
- When a person opens the macro, or an agent calls a Plumbline tool for them, Plumbline asks Jira again as that person.
- Issues the person cannot see are counted, never named, and their summaries are not shown.
- If Plumbline cannot confirm what the person may see, it shows no issue details at all.
- A person who cannot open a page cannot read that page's rules.

## Rovo agent and MCP tools

Plumbline provides three read-only tools: `get-page-truth`, `check-policy` and `list-rules`.
They are used by a Rovo agent inside Atlassian and by external MCP clients that a site admin has enabled.
External clients sign in with the person's Atlassian account, and the answers follow the rules above.
The tools cannot create, change or delete anything.

## Sharing

Plumbline does not sell your data and does not share it with third parties.
The app has no analytics or tracking of its own.
Atlassian may collect usage and log data about the app under its own terms.

## Retention and deletion

- Deleting a rule in the macro deletes the rule and its whole ledger.
- Removing a sentence from a page does not delete its rule. Delete the rule in the macro.
- Uninstalling the app removes its Forge storage, as described in Atlassian's Forge documentation.

## Changes

If this policy changes, the date at the top changes with it.

## Contact

Questions or deletion requests: open an issue at https://github.com/bytekandy/plumbline/issues
