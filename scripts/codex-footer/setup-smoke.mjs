/** Real Codex config API acceptance. Every invocation targets a disposable profile. */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = process.argv[2] ? resolve(process.argv[2]) : fileURLToPath(new URL('../../packages/cli/dist/index.js', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'claudinho-codex-setup-'));
for (const name of ['codex', 'config', 'cache']) mkdirSync(join(dir, name));
const env = { ...process.env, CODEX_HOME: join(dir, 'codex'), XDG_CONFIG_HOME: join(dir, 'config'), XDG_CACHE_HOME: join(dir, 'cache'), CLAUDINHO_NO_STAR: '1', NO_COLOR: '1' };
const path = join(dir, 'codex', 'config.toml');
const initial = '# keep this comment\nmodel = "keep-this-model"\n\n[mcp_servers.other]\ncommand = "keep-this-command"\nenabled = false\n';
const run = (...args) => spawnSync(process.execPath, [cli, 'init', 'codex', ...args], { cwd: dir, env, encoding: 'utf8', timeout: 20_000 });
const ok = (...args) => { const res = run(...args); assert.equal(res.status, 0, res.stderr); return res.stdout; };
try {
  console.log(execFileSync('codex', ['--version'], { env, encoding: 'utf8' }).trim());
  writeFileSync(path, initial);
  const printed = ok('--print'); assert.match(printed, /codex-footer\.js/); assert.equal(readFileSync(path, 'utf8'), initial);
  assert.match(ok(), /configured/);
  const saved = readFileSync(path, 'utf8');
  for (const text of ['# keep this comment', 'model = "keep-this-model"', '[mcp_servers.other]', 'command = "keep-this-command"', 'tui_extensions_statusline = true', 'CLAUDINHO_COMPETITION', 'CLAUDINHO_LANG', 'XDG_CACHE_HOME']) assert.ok(saved.includes(text), text);
  assert.match(ok(), /already configured/); assert.equal(readFileSync(path, 'utf8'), saved);
  assert.match(ok('--remove'), /registration removed/);
  const removed = readFileSync(path, 'utf8'); assert.ok(!removed.includes('[mcp_servers.claudinho-footer]')); assert.ok(removed.includes('tui_extensions_statusline = true')); assert.ok(removed.includes('[mcp_servers.other]'));
  ok('--remove'); assert.equal(readFileSync(path, 'utf8'), removed);
  const collision = `${initial}\n[mcp_servers.claudinho-footer]\ncommand = "somebody-else"\nargs = []\n`;
  writeFileSync(path, collision);
  for (const args of [[], ['--remove']]) { const res = run(...args); assert.equal(res.status, 1); assert.match(res.stderr, /different command/); assert.equal(readFileSync(path, 'utf8'), collision); }
  writeFileSync(path, 'not valid = [');
  assert.equal(run().status, 1); assert.equal(readFileSync(path, 'utf8'), 'not valid = [');
  // A missing file is a normal first-time install, not an unsupported layer response.
  rmSync(path); assert.match(ok(), /configured/); ok('--remove');
  console.log('ok print, native atomic setup, comments/unrelated settings, idempotence, removal, ownership refusal, malformed config, first-time install');
} finally { rmSync(dir, { recursive: true, force: true }); }
