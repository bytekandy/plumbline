# Stilltrue

**[Install Stilltrue on your Atlassian site](https://developer.atlassian.com/console/install/3cb9ec4c-a76d-4ef9-a115-44721d251471?signature=AYABeKZyP6p0AmCJUo4nRMzBhg4AAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBgb9Gk5aGrNTNIsLpHU5ixQAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDLDJgUBYaugLBUbuAAIBEIA77wi4DJVTGK%2FU2FdShtMR%2Bvqxni4S8OuttHfUfxJ7AdlQotVp56UhqrDZetcyViFYZfqzyJ3KCZa%2BjGQAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgE777NFbzbbYYzFlZlF9xDRAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMVgkY1VzL1O1mbhU4AgEQgDs%2BOO7jGURifDkh7NjFG001csh%2BxT05B8gzYAl18jBqJOYor9YfPYTtA2s%2BXG0VyYM5z4UC1hdrikySEQAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAd5S6ocdzQ940yw9f0zXxSUAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAzEYH82RQKaIW%2BzKXcCARCAO3%2BqQkt639CwGj0b1JoSxyZyLdAVyZmZQeTTcGkSaIRwAg9Xv8sLuGfV%2F3CI3pnp14v2GxejNX70prWeAgAAAAAMAAAQAAAAAAAAAAAAAAAAACKxjXRFsJ58oXxoPm%2FuzwX%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADLnwY0PbyJ6OBjm4bimrcHMgX0XkMjfciDnUokFPIVFOjOEzgx%2FdmuPN2aBxkVpMsIUgKACip0hM%2B4ClmlqcIR8plE%3D&product=confluence&product=jira)** (Jira and Confluence).

Unit tests for your wiki and your AI's brain.

Stilltrue is an Atlassian Forge app that answers one question: **can I still trust this Confluence page?**
You turn a sentence on the page into a test, and Jira keeps running it.
People see the answer on the page, and Rovo and coding agents such as Claude Code get the same answer when they ask.

## The problem

Pages go stale, and nobody notices.
A runbook says "TEST-6 is still open", the ticket was closed last week, and a teammate or an AI agent acts on the old sentence.

## How it works

1. **Pick a sentence.** Highlight it on a Confluence page and choose "Make this a rule".
2. **Approve the test.** AI writes a Jira query that looks for issues breaking the sentence, and lists any guess it had to make. You check it and approve it.
3. **Jira keeps checking.** The query runs every 5 minutes. No AI takes part in any check, so the AI never decides what is true.
4. **Everyone gets the same answer.** It shows on the page, in Rovo, and in your coding agent.

A sentence can be a promise that must always hold ("Done issues must have a fix version.") or a fact about the present ("TEST-6 is still open.").
Stilltrue never rewrites your page.

## One page, one answer

Take a Definition of Done page with four sentences:

| The page says | Stilltrue answers |
|---|---|
| Done issues in TEST must have a fix version. | **Failing.** 3 issues break it, and it names them. |
| No issue is Done with an open pull request. | **Passing.** |
| The design is clear to the team. | **A judgment call.** No query can settle it. |
| Every release has a rollback plan. | **Untested.** A firm promise that nothing checks. |

So the answer for the whole page is: **do not trust it yet**, one rule is failing.
The pull request rule needs a code host connected to Jira.

That one answer also tells you how far it can be relied on:

- **It is dated.** It says when the check ran and when it expires, 15 minutes later. An old check is never presented as a current one.
- **It admits its gaps.** A page with passing tests can still hold promises nobody checks, and Stilltrue lists them.
- **It respects permissions.** You never see the name of an issue you are not allowed to see. You are told that some are hidden.
- **It does not guess.** If a check errors, or the sentence was edited after approval, the page is not reported as safe.
- **Repeating it uses no AI.** A scheduled check costs 0 Rovo credits and 0 Automation steps.

## Use it through MCP

Stilltrue's tools are a standard remote MCP server, so you are not limited to one assistant or to command line tools.
Any app that can connect to a remote MCP server and sign in with OAuth should work, such as a desktop app, a web assistant, an editor or a coding agent.
We use Claude Code in the steps below, and we have not tested the other apps.

The server address to add in your app is:

```
https://mcp.atlassian.com/forge/3cb9ec4c-a76d-4ef9-a115-44721d251471
```

In Codex, for example, run `codex mcp add stilltrue --url` followed by that address, then `codex mcp login stilltrue`.
In other apps, look for the setting that adds a custom or remote MCP server.

You do not need to clone this repository to use Stilltrue.
The MCP server is hosted by Atlassian, and the plugin below only adds the skill and the connection.

### What you need first

1. The Stilltrue app installed on your Atlassian site, on both Jira and Confluence.
2. A site admin enabling Stilltrue's tools. In admin.atlassian.com open Apps, then Sites, then your site, then Connected apps. Open the Stilltrue entry that is connected to Confluence, then Details, then Enable tools. Tools are off by default.
3. At least one Stilltrue rule on a Confluence page you want to check.

### Install the plugin in Claude Code

Run these inside Claude Code.
They install the skill and the connection together.

```
/plugin marketplace add bytekandy/stilltrue
/plugin install stilltrue@stilltrue
```

Then run `/mcp`, pick `stilltrue`, and sign in to your Atlassian site.
Claude Code downloads everything itself from this public repository.

**Your site is missing from the sign-in list?**
The list may show only some of your sites.
This usually means Stilltrue's tools are still off on the missing site: turn them on as described in step 2 above, wait a minute, then sign in again.
Also check that Stilltrue is installed on that site, and that your browser is logged in with the Atlassian account that uses it.

### Without the plugin

One command installs the skill and one connects the tools.

```
curl -fsSL https://raw.githubusercontent.com/bytekandy/stilltrue/main/install.sh | sh
claude mcp add --transport http stilltrue https://mcp.atlassian.com/forge/3cb9ec4c-a76d-4ef9-a115-44721d251471
```

Use `sh -s -- --global` after the pipe to install the skill for every project instead of the current folder.
Prefer to do it by hand?
Save [plugin/skills/stilltrue/SKILL.md](plugin/skills/stilltrue/SKILL.md) as `.claude/skills/stilltrue/SKILL.md`.
The file must be named `SKILL.md`, in a folder named `stilltrue`.

### Try it

Ask Claude: "Before I follow the Confluence page 12345, is it still accurate?"
Claude should call `get-page-truth`, then tell you whether the page is safe to trust, when that was checked, which rules fail, and which promises on the page nobody tests.
Ask it to write a Python function instead, and Stilltrue should stay out of the way.

The skill is what makes Claude reach for the tools at the right moment.
The MCP connection is what gives it the tools.
You need both.

### The tools behind the answer

All three only read.

- `get-page-truth` gives the whole page: every rule, a `safe_to_trust` flag, and the sentences nobody tests.
- `check-policy` gives one rule in detail, with its violating issues and recent history.
- `list-rules` lists rules with counts only.

## Use it with Rovo

On a site where Rovo is available, the Stilltrue agent answers the same questions in Rovo Chat, for example "Can I trust this page?"
It uses the same three actions as the MCP server.

## Privacy and permissions

Stilltrue asks for four scopes:

- `read:jira-work` to run the approved queries.
- `read:page:confluence` and `read:content-details:confluence` to read the page the rule belongs to.
- `storage:app` to keep rules, run history and the evidence ledger inside Forge storage.

It writes nothing to Jira or Confluence pages.
The only AI use is the one-time query suggestion, through the Forge LLM, and a human approves its output.
See [PRIVACY.md](PRIVACY.md) for details.

## For developers

You only need this section to change Stilltrue or run your own copy.

```
git clone https://github.com/bytekandy/stilltrue.git
cd stilltrue
npm install
npm test
```

The tests use Node's built-in runner and need no Atlassian account.
To deploy your own copy you need the Forge CLI and your own app: run `forge register` to get your own app id, then `forge deploy` and `forge install`.
After a scope change, redeploy and reinstall.

How the code is organised:

- `manifest.yml` declares the macro, the context menu, the scheduled runner, the Forge LLM, the three actions, the Rovo agent and the Rovo MCP server.
- `src/lib/compile.js` asks the LLM for a query and validates it before anything is stored.
- `src/lib/runner.js` runs approved rules on the schedule and keeps the ledger.
- `src/lib/truth.js` builds the answers, `coverage.js` finds untested sentences, and `shield.js` checks what the viewer may see.
- `src/lib/actions.js` holds the three read-only tools, and `src/truth.js` wires them to Forge.
- `src/frontend/main-ui-kit/` is the macro, written with Forge UI Kit.
- `plugin/` is what Claude Code installs, and `.claude-plugin/marketplace.json` tells it where to find it.

## License

Stilltrue is released under the [MIT License](LICENSE).
The skill file is covered by the same license, so you can copy it into your own agent setup.
