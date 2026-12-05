/** Isolated fixture controller. No changes to the normal Codex or Claudinho profile. */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const SCENARIOS = ['countdown', 'live', 'goal', 'cold', 'none', 'slow', 'failed'];
export const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const script = (name) => fileURLToPath(new URL(name, import.meta.url));

export function setScenario(dir, scenario) {
  if (!SCENARIOS.includes(scenario) || readFileSync(join(dir, 'footer-demo'), 'utf8') !== 'isolated-demo-v1') {
    throw new Error('Expected a demo directory and a known scenario');
  }
  writeFileSync(join(dir, 'scenario.next'), scenario);
  renameSync(join(dir, 'scenario.next'), join(dir, 'scenario'));
}

export function createDemo() {
  if (!existsSync(join(ROOT, 'packages/cli/dist/index.js'))) throw new Error('Run pnpm -r build first');
  const dir = mkdtempSync(join(tmpdir(), 'claudinho-codex-demo-'));
  for (const part of ['codex', 'config', 'cache', 'home']) mkdirSync(join(dir, part));
  writeFileSync(join(dir, 'footer-demo'), 'isolated-demo-v1');
  setScenario(dir, 'countdown');
  // JSON strings/arrays are also valid TOML basic strings/arrays here.
  const config = [
    '[features]', 'tui_extensions_statusline = true',
    '[mcp_servers.claudinho-footer]',
    `command = ${JSON.stringify(process.execPath)}`,
    `args = ${JSON.stringify([script('provider.mjs'), '--demo', '--', process.execPath, script('demo-cli.mjs'), dir])}`,
    '[mcp_servers.claudinho-footer.env]',
    'NODE_OPTIONS = ""', 'NODE_PATH = ""',
    `HOME = ${JSON.stringify(join(dir, 'home'))}`,
    `XDG_CONFIG_HOME = ${JSON.stringify(join(dir, 'config'))}`,
    `XDG_CACHE_HOME = ${JSON.stringify(join(dir, 'cache'))}`,
  ].join('\n');
  writeFileSync(join(dir, 'codex', 'config.toml'), `${config}\n`, { mode: 0o600 });
  return dir;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [action, dir, scenario] = process.argv.slice(2);
  if (action === 'create') console.log(createDemo());
  else if (action === 'set' && dir && scenario) setScenario(resolve(dir), scenario);
  else throw new Error(`Usage: demo.mjs create | set <demo-dir> <${SCENARIOS.join('|')}>`);
}
