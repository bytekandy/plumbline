# Plumbline

Unit tests for your wiki and your AI's brain.

Plumbline is an Atlassian Forge app.
It turns sentences on a Confluence page into live tests against Jira.
A person approves each test once, and from then on Jira itself gives the verdict, never an AI.
People see the verdicts on the page, Rovo can read them, and coding agents such as Claude Code can read them over MCP.

## The problem

Pages go stale, and nobody notices.
A runbook says "ENGS-6 is still open", the ticket was closed last week, and a teammate or an AI agent acts on the old sentence.
Keeping docs in sync by hand is slow, and doing it with AI automations costs money on every run.
Teams also hesitate to let an AI rewrite their documents.

Plumbline does not rewrite anything.
It checks what the page says against live Jira, shows what is wrong, and tells agents when not to trust the page.

## How it works

1. **Select a sentence.** Highlight a sentence on a Confluence page and choose "Make this a rule", or write the sentence on the page and open the Plumbline macro.
2. **The AI writes the test once.** The Forge LLM turns the sentence into a Jira query (JQL) that finds issues that break the rule. If the sentence cannot be tested with Jira, it says so and refuses to guess.
3. **A human approves.** You see the query and the assumptions the AI made, and you must tick a box confirming you checked them. Nothing runs before that.
4. **Jira gives the verdict.** A scheduled trigger runs the plain query every 5 minutes. No AI is involved in any check after approval.
5. **The page shows the result.** The macro shows Passing or Failing with a count, the exact violating issues, when it was last checked, and an evidence ledger.

There are two kinds of rule:

- **Policy rules** describe what must never happen, for example "Done issues in ENGS must have a fix version." They fail when any issue breaks the rule.
- **Claim rules** describe a fact on the page, for example "ENGS-6 is still open." They fail when Jira says the claim is false, and the macro then says the page is out of date.

If someone edits the sentence after approval, Plumbline notices that the text no longer matches the approved rule and flags it, instead of silently testing an old meaning.

## What you get

**Truth Gate.** Three read-only tools that tell a person or an agent whether a page is safe to trust:

- `get-page-truth` returns every rule on a page with its state, plus an overall `safe_to_trust` flag.
- `check-policy` returns one rule in detail, with its violating issues and recent history.
- `list-rules` lists rules with counts only.

The same three actions serve a Rovo agent and an MCP server, so people in Rovo Chat and coding agents get the same answer.

**Best-before stamp.** Every answer says when the page was checked, until when that check can be trusted (15 minutes), how often it is re-checked, and since when the rule has been in its current state.
After 15 minutes without a check, Plumbline stops vouching for a page.

**Truth coverage.** `get-page-truth` also reads the page as it is now and sorts its sentences with fixed word rules, never AI:

- **Tested**: a Plumbline rule checks it. A failing rule is still tested, and the rule's own state says whether it passes.
- **Partly tested**: a rule covers less than 80% of the sentence.
- **Judgment**: soft or opinion sentences ("should", "ideally", "the design is clear").
- **Untested**: a hard promise ("must", "every", "never") that no rule checks.

Coverage never changes `safe_to_trust`.
If the page cannot be read, coverage says "unavailable" and never reports zeros.

**Mirror Shield.** Plumbline's checks run as the app, which can see more than some viewers can.
When a viewer asks for a rule's details, Plumbline checks again as that viewer.
Issues the viewer cannot see are counted but never named, and if the viewer check fails, it fails closed.

**Zero-Burn counter.** The macro shows how many checks ran, with 0 Rovo credits and 0 Automation steps per check.

**Development data guard.** A rule that reads Jira's development panel (open pull requests) and finds nothing is not a pass on a site where Jira has no linked commits.
It reports an error that says development data is missing.

## Use it with Claude Code

You do not need to clone this repository to use Plumbline.
The MCP server is hosted by Atlassian, and the plugin below only adds the skill and the connection.

### What you need first

1. The Plumbline app installed on your Atlassian site, on both Jira and Confluence.
2. A site admin enabling Plumbline's tools. In admin.atlassian.com open Apps, then Sites, then your site, then Connected apps. Open the Plumbline entry that is connected to Confluence, then Details, then Enable tools. Tools are off by default.
3. At least one Plumbline rule on a Confluence page you want to check.

### Install the plugin

Run these inside Claude Code.
They install the skill and the connection together.

```
/plugin marketplace add bytekandy/plumbline
/plugin install plumbline@plumbline
```

Then run `/mcp`, pick `plumbline`, and sign in to your Atlassian site.
Claude Code downloads everything itself from this public repository.

### Without the plugin

One command installs the skill and one connects the tools.

```
curl -fsSL https://raw.githubusercontent.com/bytekandy/plumbline/main/install.sh | sh
claude mcp add --transport http plumbline https://mcp.atlassian.com/forge/3cb9ec4c-a76d-4ef9-a115-44721d251471
```

Use `sh -s -- --global` after the pipe to install the skill for every project instead of the current folder.
Prefer to do it by hand?
Save [skills/plumbline/SKILL.md](skills/plumbline/SKILL.md) as `.claude/skills/plumbline/SKILL.md`.
The file must be named `SKILL.md`, in a folder named `plumbline`.

### Try it

Ask Claude: "Before I follow the Confluence page 12345, is it still accurate?"
Claude should call `get-page-truth`, then tell you whether the page is safe to trust, when that was checked, which rules fail, and which promises on the page nobody tests.
Ask it to write a Python function instead, and Plumbline should stay out of the way.

The skill is what makes Claude reach for the tools at the right moment.
The MCP connection is what gives it the tools.
You need both.

## Use it with Rovo

On a site where Rovo is available, the Plumbline agent answers the same questions in Rovo Chat, for example "Can I trust this page?"
It uses the same three actions as the MCP server.

## Privacy and permissions

Plumbline asks for four scopes:

- `read:jira-work` to run the approved queries.
- `read:page:confluence` and `read:content-details:confluence` to read the page the rule belongs to.
- `storage:app` to keep rules, run history and the evidence ledger inside Forge storage.

It writes nothing to Jira or Confluence pages.
The only AI use is the one-time query suggestion, through the Forge LLM, and a human approves its output.
See [PRIVACY.md](PRIVACY.md) for details.

## For developers

You only need this section to change Plumbline or run your own copy.

```
git clone https://github.com/bytekandy/plumbline.git
cd plumbline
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
- `src/lib/truth.js`, `coverage.js` and `shield.js` build the answers, the coverage score and the viewer-permission check.
- `src/lib/actions.js` holds the three Truth Gate actions, and `src/truth.js` wires them to Forge.
- `src/frontend/main-ui-kit/` is the macro, written with Forge UI Kit.
- `skills/plumbline/SKILL.md` and `.claude-plugin/` are what Claude Code installs.

## License

Plumbline is released under the [MIT License](LICENSE).
The skill file is covered by the same license, so you can copy it into your own agent setup.
