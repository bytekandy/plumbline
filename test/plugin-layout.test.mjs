import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const json = (...parts) => JSON.parse(readFileSync(join(root, ...parts), 'utf8'));
const entry = json('.claude-plugin', 'marketplace.json').plugins[0];
const dir = join(root, entry.source);

test('the plugin folder has no package.json, so installing it downloads no dependencies', () => {
  assert.equal(existsSync(join(dir, 'package.json')), false);
});

test('the plugin folder holds the manifest, the connection and the skill', () => {
  assert.equal(json(entry.source, '.claude-plugin', 'plugin.json').name, entry.name);
  assert.ok(json(entry.source, '.mcp.json').mcpServers.plumbline.url);
  assert.ok(existsSync(join(dir, 'skills', 'plumbline', 'SKILL.md')));
});

test('install.sh downloads the skill from where it really is', () => {
  const path = /main\/(\S+SKILL\.md)"/.exec(readFileSync(join(root, 'install.sh'), 'utf8'))[1];
  assert.ok(existsSync(join(root, path)), `${path} does not exist`);
});
