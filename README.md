# Plumbline

Unit tests for your wiki and your AI's brain.
Plumbline turns sentences on a Confluence page into live tests against Jira.
A person approves each test once, and Jira itself gives the verdict, never an AI.

## Let Claude Code check your pages

Claude Code can ask Plumbline whether a Confluence page is still true before it trusts the page.
You need the Plumbline Forge app installed on your Atlassian site, and an admin must enable its tools under Rovo MCP settings.

### Easiest: install the plugin

Run these inside Claude Code.
They install the skill and the connection together.

```
/plugin marketplace add bytekandy/plumbline
/plugin install plumbline@plumbline
```

Then run `/mcp`, pick `plumbline`, and sign in to your Atlassian site.

### Without the plugin

One command installs the skill, and one connects the tools.

```
curl -fsSL https://raw.githubusercontent.com/bytekandy/plumbline/main/install.sh | sh
claude mcp add --transport http plumbline https://mcp.atlassian.com/forge/3cb9ec4c-a76d-4ef9-a115-44721d251471
```

Use `sh -s -- --global` after the pipe to install the skill for every project instead of the current folder.
Then run `/mcp` inside Claude Code and sign in.

Prefer to do it by hand?
Save [skills/plumbline/SKILL.md](skills/plumbline/SKILL.md) as `.claude/skills/plumbline/SKILL.md`.
The file must be named `SKILL.md`, in a folder named `plumbline`.

### Try it

Ask: "Before I follow the Confluence page 12345, is it still accurate?"
Claude should call `get-page-truth` and tell you whether the page is safe to trust, when that was checked, and which promises on it nobody tests.

## Privacy

See [PRIVACY.md](PRIVACY.md).
