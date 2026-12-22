#!/bin/sh
# Installs the Plumbline skill for Claude Code in the current folder, or globally with --global.
# It only downloads one text file. Read it first: https://github.com/bytekandy/plumbline/blob/main/plugin/skills/plumbline/SKILL.md
set -eu
URL="https://raw.githubusercontent.com/bytekandy/plumbline/main/plugin/skills/plumbline/SKILL.md"
if [ "${1:-}" = "--global" ]; then DIR="$HOME/.claude/skills/plumbline"; else DIR=".claude/skills/plumbline"; fi
mkdir -p "$DIR"
curl -fsSL "$URL" -o "$DIR/SKILL.md"
echo "Installed the Plumbline skill to $DIR/SKILL.md"
echo "Next, connect the tools:"
echo "  claude mcp add --transport http plumbline https://mcp.atlassian.com/forge/3cb9ec4c-a76d-4ef9-a115-44721d251471"
echo "Then run /mcp inside Claude Code and sign in to your Atlassian site."
