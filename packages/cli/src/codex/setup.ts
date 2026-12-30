import { isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import type { InitResult } from '../install';
import { openCodexRpc, REPLY_BYTES, REPLY_LIMIT, ReplyTooLarge, type CodexRequest } from './rpc';

export const CODEX_ENV = [
  'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'APPDATA', 'LOCALAPPDATA', 'USERPROFILE',
  'CLAUDINHO_COMPETITION', 'CLAUDINHO_TEAM', 'CLAUDINHO_LANG', 'CLAUDINHO_TZ',
  'CLAUDINHO_SOURCE', 'CLAUDINHO_FLAGS', 'CLAUDINHO_COMPACT', 'CLAUDINHO_MAX',
  'CLAUDINHO_FLAVOR', 'CLAUDINHO_MARKETS',
  'LANG', 'LC_ALL', 'LC_MESSAGES', 'TZ', 'TERM_PROGRAM',
];
export interface Registration { command: string; args: string[]; env_vars: string[]; enabled: boolean }
interface Edit { keyPath: string; value: unknown; mergeStrategy: 'replace' }
interface SetupPlan { filePath: string; expectedVersion: string; edits: Edit[] }
export interface CodexSetupOptions { print?: boolean; remove?: boolean }
type Obj = Record<string, unknown>;
const isTable = (x: unknown): x is Obj => x !== null && typeof x === 'object' && !Array.isArray(x);
const obj = (x: unknown): Obj => isTable(x) ? x : {};
const PROVIDER_KEY = 'mcp_servers.claudinho-footer';
const FEATURE_KEY = 'features.tui_extensions_statusline';
/** The provider's one tool (`TOOL_NAME` in `./server.ts`): the picker lists Claudinho only while Codex exposes it. */
const TOOL_NAME = 'football_footer';
const steps = 'Restart Codex, then /statusline → Choose a status line provider → Claudinho. To switch back, choose Default status line.';
/** The first Codex release with the custom statusline provider (`codex-rs/tui/src/statusline_provider.rs`, tag `rust-v0.171.0`). */
const MIN_CODEX: readonly [number, number, number] = [0, 171, 0];
/**
 * What an install keeps free under the transport's per-reply bound (`REPLY_LIMIT`), so its own read-back and every
 * later run can still read the config. Measured: an install grew Codex 0.174.0's `config/read` reply by 7,339 bytes
 * with a 90-byte config path, because the reply's `origins` repeat the file path for each key and list element of the
 * entry; the headroom covers paths up to Linux's PATH_MAX.
 */
export const WRITE_HEADROOM = 256 * 1024;
/** The install refusal: the rule it applied, from the reply's counted bytes (rounded up to KiB) and the two bounds. */
const tooLarge = (bytes: number): string =>
  `Nothing was changed: the config Codex returned is ${Math.ceil(bytes / 1024)} KiB, and setup keeps ${WRITE_HEADROOM / 1024} KiB free under its ${REPLY_LIMIT / 1024 / 1024} MiB read limit so it can read its own write back. claudinho init codex --print prints the entry to write by hand.`;
const UNCERTAIN = 'Codex accepted the change, but the configuration read back does not confirm it: another setup may have run at the same time. Inspect it with codex mcp get claudinho-footer, then rerun the same claudinho init codex command.';
const READ_BACK_TOO_LARGE = 'Codex accepted the change, but its config is now too large for setup to read back within its limit, so setup cannot confirm it. claudinho init codex --print (or --print --remove) prints the manual steps.';

export function codexRegistration(): Registration {
  // tsup emits the setup code beside both entrypoints, including shared chunks.
  return { command: process.execPath, args: [fileURLToPath(new URL('./codex-footer.js', import.meta.url))], env_vars: [...CODEX_ENV], enabled: true };
}

/** Printed configuration is for review/manual merging; normal setup uses Codex's TOML editor. */
export function codexSnippet(registration: Registration): string {
  return ['[features]', 'tui_extensions_statusline = true', '', '[mcp_servers.claudinho-footer]',
    `command = ${JSON.stringify(registration.command)}`, `args = ${JSON.stringify(registration.args)}`,
    `env_vars = ${JSON.stringify(registration.env_vars)}`, 'enabled = true'].join('\n');
}

/**
 * Printed removal: the ownership-checked command first; then, by hand, the registration it owns, the check, the removal.
 * The removal is a hand edit of the user config, the file the check reads, and runs no Codex command: at rust-v0.171.0
 * to 0.173.0, `codex mcp remove` (and `add`) rewrite every MCP server and omit an empty `enabled_tools`, so another
 * server limited to no tools would get all of them. Nor is `codex mcp get` the check: it shows the merged entry, which
 * a trusted project layer can supply (and its plain display joins args with spaces, so two lists look alike there).
 */
function codexRemovalSteps(registration: Registration): string {
  return ['# To remove it with the ownership check, run: claudinho init codex --remove',
    '# Or by hand: this installation registers claudinho-footer as:',
    `#   command = ${JSON.stringify(registration.command)}`, `#   args = ${JSON.stringify(registration.args)}`,
    '# 1) In $CODEX_HOME/config.toml (by default ~/.codex/config.toml), its entry is the key',
    '#    claudinho-footer under mcp_servers. Setup writes it as a [mcp_servers.claudinho-footer]',
    '#    table; an edited file can hold it as an inline table or as dotted keys. Compare its',
    '#    command and args with those above by value, not by quoting: Codex may write a string in',
    '#    single quotes, each backslash once.',
    '# 2) If there is no such entry in any form, there is nothing to remove. If its command or',
    '#    args differ, it is not this installation\'s: leave it.',
    '# 3) Only if they match, delete that entry alone, and whole: the table with its header, or',
    '#    the whole inline assignment, or every claudinho-footer dotted key. In every form, delete',
    '#    any [mcp_servers.claudinho-footer.…] or [[mcp_servers.claudinho-footer.…]] table too.',
    '#    Keep what follows it, a comment that introduces the next table included.',
    '#    Then save the file.'].join('\n');
}

/**
 * The bytes of the reply a result came in: the transport's count of its line (`REPLY_BYTES`), else, for a result that
 * did not come from the transport, its JSON text.
 */
function replyBytes(result: unknown): number {
  const counted = result !== null && typeof result === 'object' ? (result as Record<PropertyKey, unknown>)[REPLY_BYTES] : undefined;
  return typeof counted === 'number' ? counted : Buffer.byteLength(JSON.stringify(result));
}

/** The base user layer: exactly one, of type user with no profile. */
function userLayer(layers: unknown[]): Obj | undefined {
  const users = layers.filter((x) => obj(obj(x).name).type === 'user' && obj(obj(x).name).profile == null);
  return users.length === 1 ? obj(users[0]) : undefined;
}

/** `mcp_servers` and `features`, where a layer has them, must be tables: setup reads both. */
function requireTables(config: Obj, where: string): void {
  for (const key of ['mcp_servers', 'features']) {
    if (config[key] !== undefined && !isTable(config[key])) {
      throw new Error(`Codex config key ${key} in ${where} is not a table. Fix it in Codex before setup.`);
    }
  }
}

/** This installation's entry: the same command and the same args. */
const isOurs = (entry: unknown, registration: Registration) =>
  isTable(entry) && entry.command === registration.command && isDeepStrictEqual(entry.args, registration.args);

/** Every entry the user wrote, verbatim, then the names setup forwards that none of them holds. */
function mergedEnvVars(value: unknown, wanted: readonly string[]): unknown[] {
  if (value === undefined) return [...wanted];
  if (!Array.isArray(value)) throw new Error('Codex config key env_vars of claudinho-footer is not a list. Fix it in Codex before setup.');
  const names = new Set<string>();
  for (const entry of value) {
    if (typeof entry === 'string') names.add(entry);
    else if (isTable(entry) && typeof entry.name === 'string') names.add(entry.name);
    else throw new Error('Codex config key env_vars of claudinho-footer holds an entry that is neither a name nor a table with a name. Fix it in Codex before setup.');
  }
  return [...value, ...wanted.filter((name) => !names.has(name))];
}

const isNames = (x: unknown): x is string[] => Array.isArray(x) && x.every((name) => typeof name === 'string');

/** Our entry's tool filters must let Codex expose the footer's tool; setup never rewrites them. */
function requireToolAllowed(entry: Obj): void {
  const hidden = (key: string, what: string) => new Error(`Codex config key ${key} of claudinho-footer ${what}, so the Codex status line picker cannot list Claudinho while that setting holds. Setup leaves ${key} as you wrote it: change it in Codex, then retry.`);
  const { disabled_tools: disabled, enabled_tools: enabled } = entry;
  if (disabled !== undefined && !isNames(disabled)) throw hidden('disabled_tools', 'is not a list of tool names');
  if (disabled?.includes(TOOL_NAME)) throw hidden('disabled_tools', `lists ${TOOL_NAME}`);
  if (enabled !== undefined && !isNames(enabled)) throw hidden('enabled_tools', 'is not a list of tool names');
  if (enabled !== undefined && !enabled.includes(TOOL_NAME)) throw hidden('enabled_tools', `does not list ${TOOL_NAME}`);
}

/** Only the versioned base-user layer is edited. Never take ownership by name alone. */
export function planCodexSetup(reply: unknown, registration: Registration, remove = false): SetupPlan {
  const layers = obj(reply).layers;
  if (!Array.isArray(layers)) throw new Error('Unsupported Codex config response. Update Codex and retry.');
  const user = userLayer(layers);
  if (!user) throw new Error('Could not identify the base user config. Update Codex and retry.');
  const filePath = obj(user.name).file;
  if (typeof filePath !== 'string' || typeof user.version !== 'string' || !user.version || !isTable(user.config) || user.disabledReason) {
    throw new Error('Unreadable or disabled Codex user config. Fix it with Codex before retrying.');
  }
  const config = user.config;
  requireTables(config, 'the user config');
  for (const raw of layers) {
    const layer = obj(raw);
    if (layer === user || layer.disabledReason) continue;
    const other = obj(layer.config);
    requireTables(other, 'another config layer');
    // A layer that defines the provider controls it either way; one that turns the feature off only blocks install.
    if (obj(other.mcp_servers)['claudinho-footer'] !== undefined || (!remove && obj(other.features).tui_extensions_statusline === false)) {
      throw new Error('Claudinho footer is controlled by another config layer. Review that layer in Codex before setup.');
    }
  }
  const raw = obj(config.mcp_servers)['claudinho-footer'];
  const existing = obj(raw);
  if (raw !== undefined && !isOurs(raw, registration)) {
    throw new Error('Codex already has a claudinho-footer with a different command. Inspect its entry, the key claudinho-footer under mcp_servers (setup writes it as a [mcp_servers.claudinho-footer] table), in $CODEX_HOME/config.toml (by default ~/.codex/config.toml); delete it by hand only if you intend to replace it, then retry.');
  }
  const edits: Edit[] = [];
  if (remove) {
    if (raw !== undefined) edits.push({ keyPath: PROVIDER_KEY, value: null, mergeStrategy: 'replace' });
  } else {
    if (raw !== undefined) requireToolAllowed(existing);
    const next = { ...existing, ...registration, env_vars: mergedEnvVars(existing.env_vars, registration.env_vars) };
    if (!isDeepStrictEqual(existing, next)) edits.push({ keyPath: PROVIDER_KEY, value: next, mergeStrategy: 'replace' });
    if (obj(config.features).tui_extensions_statusline !== true) edits.push({ keyPath: FEATURE_KEY, value: true, mergeStrategy: 'replace' });
  }
  return { filePath, expectedVersion: user.version, edits };
}

/**
 * The footer as `doctor` reads it from a `config/read` reply. No value of an entry leaves here but two paths of ours.
 * `refused`: `init codex` would refuse with no entry there too (Codex's version, another layer, no room left).
 */
export type FooterLook =
  | { readonly kind: 'unreadable' }
  | { readonly kind: 'none'; readonly refused: boolean }
  /** An entry that does not run a Node on our provider's file, as setup starts it: not one setup wrote. */
  | { readonly kind: 'foreign'; readonly refused: boolean; readonly file: string }
  | {
      readonly kind: 'entry';
      readonly refused: boolean;
      /** The user config that holds it. */
      readonly file: string;
      /** What it runs: a Node, and the provider's file. */
      readonly command: string;
      readonly script: string;
      /** It holds more than setup writes: the user's, and lost where it is deleted. */
      readonly added: boolean;
      /** It is this installation's, so `init codex` changes it; it refuses any other. */
      readonly ours: boolean;
      /** A setting (its own tool filters among them), or Codex's version, keeps it from working, or from being completed. */
      readonly blocked: boolean;
      /** `init codex` would complete one of this installation's (turned off, the feature off, a name it forwards missing). */
      readonly unfinished: boolean;
    };

/** A name forwarded from this environment; not one from elsewhere, which Codex starts no local footer with, nor a setting for its Node. */
function isForwarded(entry: unknown): boolean {
  const { name, source = 'local' } = typeof entry === 'string' ? { name: entry } : obj(entry);
  return typeof name === 'string' && source === 'local' && !/^NODE_/i.test(name);
}

/**
 * Whether Codex starts an entry as setup wrote it. The user may set what the footer shows (the names setup forwards)
 * and forward more; a folder of its own, or a variable that decides which program runs or how, makes it another one.
 */
const startsAsWritten = ({ cwd, env = {}, env_vars: names }: Obj): boolean =>
  cwd === undefined &&
  isTable(env) && Object.entries(env).every(([name, value]) => CODEX_ENV.includes(name) && typeof value === 'string') &&
  (!Array.isArray(names) || names.every(isForwarded));

/** Whether an entry holds a key, a variable or a forwarded name that setup does not write. */
const holdsMore = ({ command: _command, args: _args, enabled: _enabled, env = {}, env_vars: names = [], ...more }: Obj): boolean =>
  Object.keys({ ...more, ...obj(env) }).length > 0 || (Array.isArray(names) && names.some((name) => !(CODEX_ENV as readonly unknown[]).includes(name)));

/** The two paths setup writes, each absolute: anything else there is not ours to print. */
const isNode = (command: string) => isAbsolute(command) && /[\\/]node(js)?[\d.]*(\.exe)?$/i.test(command);
const isProvider = (script: string) => isAbsolute(script) && /[\\/]codex-footer\.js$/.test(script);

/**
 * Look at the footer the user config registers, whoever's it is: the entry's own command and args stand in for this
 * installation's, so the planner answers for the rest of it (the feature flag, `enabled`, the names, the tool
 * filters, another layer). `info` is the initialize result, for Codex's version; `registration` is this installation's.
 */
export function lookAtFooter(reply: unknown, info: unknown, registration: Registration): FooterLook {
  const layers = obj(reply).layers;
  const user = Array.isArray(layers) ? userLayer(layers) : undefined;
  const file = obj(user?.name).file;
  if (!Array.isArray(layers) || !user || !isTable(user.config) || typeof file !== 'string') return { kind: 'unreadable' };
  const room = replyBytes(reply) <= REPLY_LIMIT - WRITE_HEADROOM;
  /** The planner's edits for this registration, or undefined where setup would refuse. */
  const edits = (from: unknown, as: Registration): number | undefined => {
    try {
      requireStatuslineCodex(info);
      const { length } = planCodexSetup(from, as).edits;
      return length > 0 && !room ? undefined : length;
    } catch {
      return undefined;
    }
  };
  const { config } = user;
  const { 'claudinho-footer': raw, ...others } = obj(config.mcp_servers);
  const without = isTable(config.mcp_servers) ? { ...config, mcp_servers: others } : config;
  const refused = edits({ layers: layers.map((layer) => (layer === user ? { ...user, config: without } : layer)) }, registration) === undefined;
  if (raw === undefined) return { kind: 'none', refused };
  const { command, args } = obj(raw);
  const script = isNames(args) && args.length === 1 ? args[0] : undefined;
  const ours = isOurs(raw, registration);
  if (typeof command !== 'string' || script === undefined || !startsAsWritten(obj(raw)) || !(ours || (isNode(command) && isProvider(script)))) return { kind: 'foreign', refused, file };
  const found = edits(reply, { ...registration, command, args: [script] });
  return { kind: 'entry', refused, file, command, script, added: holdsMore(obj(raw)), ours, blocked: found === undefined, unfinished: (found ?? 0) > 0 };
}

/** Whether a removal's read-back shows ours gone (no entry, or one that is not ours). */
function removalShown(reply: unknown, registration: Registration): boolean {
  const layers = obj(reply).layers;
  if (!Array.isArray(layers)) return false;
  const user = userLayer(layers);
  if (!user || !isTable(user.config)) return false;
  const servers = user.config.mcp_servers;
  if (servers !== undefined && !isTable(servers)) return false;
  const entry = obj(servers)['claudinho-footer'];
  return entry === undefined || !isOurs(entry, registration);
}

/** Whether an install's read-back is one the next run would leave as it is: the planner changes and refuses nothing. */
function installShown(reply: unknown, registration: Registration): boolean {
  try { return planCodexSetup(reply, registration, false).edits.length === 0; } catch { return false; }
}

export async function configureCodex(opts: CodexSetupOptions, registration: Registration, request: CodexRequest): Promise<InitResult> {
  if (opts.print) return { action: 'printed', path: '', message: opts.remove ? codexRemovalSteps(registration) : codexSnippet(registration) };
  const remove = opts.remove === true;
  // The layers Codex applies in this directory (a trusted project's among them).
  const params = { includeLayers: true, cwd: process.cwd() };
  const read = await request('config/read', params);
  const plan = planCodexSetup(read, registration, remove);
  if (plan.edits.length) {
    // An install grows the reply; one planned from a reply without the headroom could not read its own write back.
    if (!remove && replyBytes(read) > REPLY_LIMIT - WRITE_HEADROOM) throw new Error(tooLarge(replyBytes(read)));
    const result = obj(await request('config/batchWrite', { ...plan, reloadUserConfig: false }));
    if (result.status !== 'ok' || result.overriddenMetadata != null) {
      throw new Error('Codex did not confirm an effective config update. Settings may have been saved but overridden; inspect Codex configuration before retrying.');
    }
    let back: unknown;
    // A read-back over the limit cannot confirm the change; it is no sign of another setup.
    try { back = await request('config/read', params); } catch (error) { throw new Error(error instanceof ReplyTooLarge ? READ_BACK_TOO_LARGE : UNCERTAIN); }
    if (!(remove ? removalShown(back, registration) : installShown(back, registration))) throw new Error(UNCERTAIN);
  }
  return { action: plan.edits.length ? 'written' : 'already', path: plan.filePath,
    message: remove
      ? 'Claudinho footer registration removed (or already absent). Choose Default status line in Codex and restart. The shared custom-statusline feature setting is left as it was.'
      : `Claudinho footer ${plan.edits.length ? 'configured' : 'already configured'}. ${steps}` };
}

/**
 * The Codex version from the initialize result's `userAgent` (`<client>/<major>.<minor>.<patch>`, then a space or
 * nothing; a pre-release sorts before its release). The client is one line and may hold spaces: started from Codex
 * Desktop, Codex 0.174.0 answers `Codex Desktop/0.174.0 (…)`. Refuses one older than 0.171.0, and one it cannot read.
 */
function requireStatuslineCodex(info: unknown): void {
  const agent = obj(info).userAgent;
  const match = typeof agent === 'string' ? /^[^/\r\n]+\/(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?(?=\s|$)/.exec(agent) : null;
  if (!match) throw new Error('Could not read the Codex version. Update Codex CLI to 0.171.0 or later, then retry.');
  const found = [Number(match[1]), Number(match[2]), Number(match[3])];
  let order = 0;
  for (let i = 0; i < 3 && order === 0; i++) order = Math.sign((found[i] ?? 0) - (MIN_CODEX[i] ?? 0));
  if (order < 0 || (order === 0 && match[4] !== undefined)) {
    throw new Error(`Codex ${found.join('.')}${match[4] ?? ''} has no custom status line. Update Codex CLI to 0.171.0 or later, then retry.`);
  }
}

export async function initCodex(opts: CodexSetupOptions) {
  const registration = codexRegistration();
  if (opts.print) return configureCodex(opts, registration, async () => { throw new Error('Print mode must not call Codex'); });
  const rpc = await openCodexRpc();
  try {
    // Install needs the statusline provider API; removal works on any Codex.
    if (!opts.remove) requireStatuslineCodex(rpc.info);
    return await configureCodex(opts, registration, rpc.request);
  } finally { await rpc.close(); }
}
