/** Isolated fixture controller. No changes to the normal Codex or Claudinho profile. */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const SCENARIOS = ['countdown', 'live', 'goal', 'cold', 'none', 'slow', 'failed'];
export const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const PROVIDER = join(ROOT, 'packages/cli/dist/codex-footer.js');
const script = (name) => fileURLToPath(new URL(name, import.meta.url));

export function setScenario(dir, scenario) {
  if (!SCENARIOS.includes(scenario)) throw new Error(`Unknown scenario: ${scenario}. Choose ${SCENARIOS.join(', ')}. Run one command at a time.`);
  if (!existsSync(join(dir, 'footer-demo')) || readFileSync(join(dir, 'footer-demo'), 'utf8') !== 'isolated-demo-v1') {
    throw new Error('No footer demo at that path. Run node scripts/codex-footer/demo.mjs control to create one and avoid copying directory placeholders.');
  }
  writeFileSync(join(dir, 'scenario.next'), scenario);
  renameSync(join(dir, 'scenario.next'), join(dir, 'scenario'));
}

export function createDemo() {
  if (!existsSync(PROVIDER) || !existsSync(join(ROOT, 'packages/cli/dist/index.js'))) throw new Error('Run pnpm -r build first');
  const dir = mkdtempSync(join(tmpdir(), 'claudinho-codex-demo-'));
  for (const part of ['codex', 'config', 'cache', 'home']) mkdirSync(join(dir, part));
  writeFileSync(join(dir, 'footer-demo'), 'isolated-demo-v1');
  setScenario(dir, 'countdown');
  // JSON strings/arrays are also valid TOML basic strings/arrays here.
  const config = [
    '[features]', 'tui_extensions_statusline = true',
    '[mcp_servers.claudinho-footer]',
    `command = ${JSON.stringify(process.execPath)}`,
    `args = ${JSON.stringify([PROVIDER, '--demo', '--', process.execPath, script('demo-cli.mjs'), dir])}`,
    '[mcp_servers.claudinho-footer.env]',
    'NODE_OPTIONS = ""', 'NODE_PATH = ""',
    `HOME = ${JSON.stringify(join(dir, 'home'))}`,
    `XDG_CONFIG_HOME = ${JSON.stringify(join(dir, 'config'))}`,
    `XDG_CACHE_HOME = ${JSON.stringify(join(dir, 'cache'))}`,
  ].join('\n');
  writeFileSync(join(dir, 'codex', 'config.toml'), `${config}\n`, { mode: 0o600 });
  return dir;
}

const shellQuote = (value) => "'" + value.replaceAll("'", "'\"'\"'") + "'";

/** One persistent controller: no cross-terminal variables or placeholder directories. */
async function control() {
  const dir = createDemo();
  console.log(`DEMO only. In a second terminal, run this exact command:

CODEX_HOME=${shellQuote(join(dir, 'codex'))} codex --no-alt-screen -C ${shellQuote(dir)}
`);
  console.log('In Codex: /statusline → Choose a status line provider → Claudinho (DEMO).');
  console.log(`Here, type one state at a time: ${SCENARIOS.join(', ')}. Wait two polls between states. Type quit to stop the controller.`);
  const input = createInterface({ input: process.stdin, output: process.stdout, prompt: 'demo> ' });
  input.prompt();
  for await (const line of input) {
    const state = line.trim();
    if (state === 'quit') break;
    try { setScenario(dir, state); console.log(`DEMO: ${state}`); }
    catch (error) { console.error(error.message); }
    input.prompt();
  }
  input.close();
  console.log(`After exiting the disposable Codex session, stop its daemon and clean up with:
CODEX_HOME=${shellQuote(join(dir, 'codex'))} codex app-server daemon stop && rm -rf -- ${shellQuote(dir)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [action, dir, scenario, ...extra] = process.argv.slice(2);
    if (action === 'control' && !dir) await control();
    else if (action === 'create' && !dir) console.log(createDemo());
    else if (action === 'set' && dir && scenario && !extra.length) setScenario(resolve(dir), scenario);
    else throw new Error(`Usage: demo.mjs control | create | set <demo-dir> <${SCENARIOS.join('|')}>. Run one command at a time.`);
  } catch (error) { console.error(`Footer demo: ${error.message}`); process.exitCode = 1; }
}
