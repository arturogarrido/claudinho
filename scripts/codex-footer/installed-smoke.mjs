/** Install the CLI tarball outside the workspace and exercise its own provider and setup. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { seedClub } from '../statusline-seed.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'claudinho-codex-installed-'));
let client;
try {
  const pack = JSON.parse(execFileSync('npm', ['pack', '--json', '--pack-destination', dir], { cwd: join(root, 'packages/cli'), encoding: 'utf8' }))[0];
  writeFileSync(join(dir, 'package.json'), '{"private":true,"type":"module"}');
  execFileSync('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--no-package-lock', join(dir, pack.filename)], { cwd: dir, stdio: 'pipe', timeout: 120_000 });
  const installed = join(dir, 'node_modules/@claudinho/cli/dist');
  // The installed CLI brings no MCP SDK and no zod; the client is the SDK's, from this checkout's MCP package.
  for (const name of ['@modelcontextprotocol/sdk', 'zod']) assert.ok(!existsSync(join(dir, 'node_modules', name)), `installed CLI pulled ${name}`);
  const require = createRequire(join(root, 'packages/mcp/package.json'));
  const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
  for (const name of ['home', 'cache', 'config/claudinho']) mkdirSync(join(dir, name), { recursive: true });
  writeFileSync(join(dir, 'config/claudinho/config.json'), JSON.stringify({ version: 1, competition: 'premier-league' }));
  seedClub(join(dir, 'cache'), 'eng.1');
  // Fresh fixtures avoid a refresher; this is the production entrypoint with no demo override.
  const env = { HOME: join(dir, 'home'), XDG_CONFIG_HOME: join(dir, 'config'), XDG_CACHE_HOME: join(dir, 'cache'), APPDATA: join(dir, 'config'), LOCALAPPDATA: join(dir, 'cache'), CLAUDINHO_LANG: 'en', CLAUDINHO_FLAGS: '0', NO_COLOR: '1' };
  client = new Client({ name: 'installed-footer-smoke', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(installed, 'codex-footer.js')], cwd: dir, env, stderr: 'pipe' }));
  const tools = await client.listTools(); assert.equal(tools.tools.length, 1); assert.equal(tools.tools[0].title, 'Claudinho');
  const uri = tools.tools[0]._meta['openai/ui'].entrypoints[0].resourceUri;
  let line;
  for (let i = 0; i < 5; i++) {
    const start = performance.now(); const result = await client.readResource({ uri }); assert.ok(performance.now() - start < 1000);
    line = JSON.parse(result.contents[0].text); if (line.includes('ARS 2–1 CHE')) break; await delay(250);
  }
  assert.match(line, /ARS 2–1 CHE 50'/); assert.ok(!line.includes('[DEMO]'));
  await client.close(); client = undefined;
  console.log(`ok installed tarball outside checkout; production sibling CLI: ${line}`);
  if (process.argv.includes('--codex')) {
    console.log(execFileSync(process.execPath, [join(root, 'scripts/codex-footer/setup-smoke.mjs'), join(installed, 'index.js')], { cwd: dir, encoding: 'utf8', timeout: 120_000 }));
  }
} finally { await client?.close(); rmSync(dir, { recursive: true, force: true }); }
