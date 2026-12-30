import { constants, statSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import type { InitResult } from '../install';
import { askFooter, CLI_PACKAGE, installAgain, isTemporary, ownVersion, packageOf } from '../installed';
import { lookAtSmallFile, usable } from '../paths';
import { inlineTables } from './form';
import { CodexRejected, openCodexRpc, REPLY_BYTES, REPLY_LIMIT, ReplyTooLarge, type CodexRequest } from './rpc';
import { AGAIN, ByHand, inspectCommand, SMALLER, sameHome } from './typed';

export const CODEX_ENV = [
  'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'APPDATA', 'LOCALAPPDATA', 'USERPROFILE',
  'CLAUDINHO_COMPETITION', 'CLAUDINHO_TEAM', 'CLAUDINHO_LANG', 'CLAUDINHO_TZ',
  'CLAUDINHO_SOURCE', 'CLAUDINHO_FLAGS', 'CLAUDINHO_COMPACT', 'CLAUDINHO_MAX',
  'CLAUDINHO_FLAVOR', 'CLAUDINHO_MARKETS',
  'LANG', 'LC_ALL', 'LC_MESSAGES', 'TZ', 'TERM_PROGRAM',
];
export interface Registration { command: string; args: string[]; env_vars: string[]; enabled: boolean }
interface Edit { keyPath: string; value: unknown; mergeStrategy: 'replace' }
interface SetupPlan {
  filePath: string;
  expectedVersion: string;
  edits: Edit[];
  /** The entry is another copy's of Claudinho, which an install makes this one's. */
  takesOver: boolean;
  /** The entry is this copy's, and what the user set in it makes it start another way (`startsAsWritten`). */
  custom: boolean;
}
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
  `Nothing was changed: the config Codex returned is ${Math.ceil(bytes / 1024)} KiB, and setup keeps ${WRITE_HEADROOM / 1024} KiB free under its ${REPLY_LIMIT / 1024 / 1024} MiB read limit so it can read its own write back. ${SMALLER}`;
/** The refusal of a copy, or a Node, that is gone, or may be, once npx or the like has run it: the entry it would take over outlives it. */
const temporary = (): string => `Nothing was changed: the Codex footer is registered to another copy of Claudinho, and this one is temporary (npx, or the like, runs it once). Install it first, npm i -g ${CLI_PACKAGE}, then run: claudinho init codex${sameHome()}`;
/** The refusal of a Node that is: the copy is installed, and installing it again would change nothing. */
const temporaryNode = (): string => `Nothing was changed: the Codex footer is registered to another copy of Claudinho, or to another Node, and the Node this one runs with is temporary (npx, or the like, runs it once). In a terminal with the Node you have installed, run: claudinho init codex${sameHome()}`;
/** The refusal of a copy that has no provider to register: an entry that works would be changed for one that cannot. */
const notWhole = (script: string): string => {
  // By the folder it is in: the file itself may be a link to another's.
  const again = installAgain(dirname(script));
  return `Nothing was changed: a file of this copy of Claudinho, the footer's own, is missing, does not start, or is another version's. Install it again${again ? `, ${again}` : ' with what installed it'}, then ${AGAIN}.`;
};
/** The refusal where they said nothing in the time they have: an entry that works is not changed for one nobody saw start. */
const UNANSWERED = `Nothing was changed: the footer of this copy of Claudinho did not answer in time, so setup does not know that it starts. To try once more, ${AGAIN}.`;
/** The refusal of a file that cannot be looked at (`./form`): what Codex's editor would do to it is not known. */
const UNSEEN = `Nothing was changed: setup could not look at the whole Codex config file (it reads up to ${REPLY_LIMIT / 1024 / 1024} MiB). Where it is larger: ${SMALLER.charAt(0).toLowerCase()}${SMALLER.slice(1)}`;
/** The refusal where Codex's editor would leave the file unreadable (`./form`), for a table that holds others beside ours. */
const inlineTable = (key: string): string =>
  `Nothing was changed: ${key} in the Codex config is an inline table, and with a comment or an empty line above one Codex's own editor leaves the file unreadable. Write it as a [${key}] table, then run it again.`;
/** Beside a success: what setup kept decides whether the footer starts, and setup started it without. */
const CUSTOM = 'What you set in its entry makes it start another way (a cwd, or a name in env or env_vars that setup does not write): setup kept that and did not check that the footer starts with it. If it does not show, take that out.';
const uncertain = (): string => `Codex accepted the change, but the configuration read back does not confirm it: another setup may have run at the same time. Inspect it with ${inspectCommand()}, then ${AGAIN}.`;
const READ_BACK_REFUSED = `Codex accepted the change, but can no longer read its config. Open Codex: it says where the file is wrong. Correct that by hand, then ${AGAIN}.`;
const READ_BACK_TOO_LARGE = 'Codex accepted the change, but its config is now too large for setup to read back within its limit, so setup cannot confirm it.';
/** An install's end there: the write was accepted, so nothing is to be written again. */
const unconfirmed = (): string => `${READ_BACK_TOO_LARGE} See that the entry is there with ${inspectCommand()}.`;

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
 * A removal by hand: the registration this copy owns, the check, the removal. Printed, the ownership-checked command is above it.
 * The removal is a hand edit of the user config, the file the check reads, and runs no Codex command: at rust-v0.171.0
 * to 0.173.0, `codex mcp remove` (and `add`) rewrite every MCP server and omit an empty `enabled_tools`, so another
 * server limited to no tools would get all of them. Nor is `codex mcp get` the check: it shows the merged entry, which
 * a trusted project layer can supply (and its plain display joins args with spaces, so two lists look alike there).
 */
function codexRemovalSteps(registration: Registration): string {
  return ['# By hand: this installation registers claudinho-footer as:',
    `#   command = ${JSON.stringify(registration.command)}`, `#   args = ${JSON.stringify(registration.args)}`,
    '# 1) In $CODEX_HOME/config.toml (by default ~/.codex/config.toml), its entry is the key',
    '#    claudinho-footer under mcp_servers. Setup writes it as a [mcp_servers.claudinho-footer]',
    '#    table; an edited file can hold it as an inline table or as dotted keys. Compare its',
    '#    command and args with those above by value, not by quoting: Codex may write a string in',
    '#    single quotes, each backslash once.',
    '# 2) If there is no such entry in any form, there is nothing to remove. If its command or',
    '#    args differ, another copy of Claudinho wrote it only where the command is the full path',
    '#    of a Node and its one argument that of the dist/codex-footer.js of a package named',
    `#    ${CLI_PACKAGE}, and where it has no cwd,`,
    '#    no name in env but',
    ...`${CODEX_ENV.join(', ')},`.match(/.{1,80}(?: |$)/g)?.map((names) => `#      ${names.trim()}`) ?? [],
    '#    and no name in env_vars that starts with NODE_ or has another source than local; otherwise',
    '#    leave it.',
    '# 3) Only if Claudinho wrote it, delete that entry alone, and whole: the table with its header,',
    '#    or the whole inline assignment, or every claudinho-footer dotted key. In every form, delete',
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

const isNames = (x: unknown): x is string[] => Array.isArray(x) && x.every((name) => typeof name === 'string');

/** This installation's entry: the same command and the same args. */
const isOurs = (entry: unknown, registration: Registration) =>
  isTable(entry) && entry.command === registration.command && isDeepStrictEqual(entry.args, registration.args);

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

/** The two paths setup writes, each absolute; the second is where a package of ours has it. */
const isNode = (command: string) => isAbsolute(command) && /[\\/]node(js)?[\d.]*(\.exe)?$/i.test(command);
const isProvider = (script: string) => isAbsolute(script) && /[\\/]dist[\\/]codex-footer\.js$/i.test(normalize(script));

function isFolder(path: string): boolean {
  try { return statSync(path).isDirectory(); } catch { return false; }
}

/**
 * Whether a provider's file is some copy of Claudinho's: the package it is in says so (`packageOf`). Where nothing names a package, only a file that is gone, or cannot be read, may
 * be one (an update removed the folder): it runs nothing anybody would lose. Node does start what a folder names.
 */
function isClaudinhos(script: string): boolean {
  const name = packageOf(script);
  return name === undefined ? !usable(script, constants.R_OK) && !isFolder(script) : name === CLI_PACKAGE;
}

/** What an entry runs, a Node and the provider's file. */
interface Runs { readonly command: string; readonly script: string }

/**
 * What an entry that setup wrote runs, this copy of Claudinho or another (one an update moved, one of another Node);
 * undefined for any other. The one rule of whose an entry is: setup changes and removes these alone, and `doctor`
 * judges these alone.
 */
function runsOfOurs(entry: unknown, registration: Registration): Runs | undefined {
  const { command, args } = obj(entry);
  const script = isNames(args) && args.length === 1 ? args[0] : undefined;
  if (typeof command !== 'string' || script === undefined || !startsAsWritten(obj(entry))) return undefined;
  return (isOurs(entry, registration) || (isNode(command) && isProvider(script))) && isClaudinhos(script) ? { command, script } : undefined;
}

/** Whether setup may change and remove an entry. Its own is its own whatever else the user wrote in it. */
const isSetups = (entry: unknown, registration: Registration): boolean => isOurs(entry, registration) || runsOfOurs(entry, registration) !== undefined;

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

/** Our entry's tool filters must let Codex expose the footer's tool; setup never rewrites them. */
function requireToolAllowed(entry: Obj): void {
  const hidden = (key: string, what: string) => new Error(`Codex config key ${key} of claudinho-footer ${what}, so the Codex status line picker cannot list Claudinho while that setting holds. Setup leaves ${key} as you wrote it: change it in Codex, then retry.`);
  const { disabled_tools: disabled, enabled_tools: enabled } = entry;
  if (disabled !== undefined && !isNames(disabled)) throw hidden('disabled_tools', 'is not a list of tool names');
  if (disabled?.includes(TOOL_NAME)) throw hidden('disabled_tools', `lists ${TOOL_NAME}`);
  if (enabled !== undefined && !isNames(enabled)) throw hidden('enabled_tools', 'is not a list of tool names');
  if (enabled !== undefined && !enabled.includes(TOOL_NAME)) throw hidden('enabled_tools', `does not list ${TOOL_NAME}`);
}

/**
 * The edits, as Codex's editor can make them and leave the file readable (`./form`): an entry of ours so
 * written, or a table in it, is taken out and written again in the same edit, which costs the comments in it; a table
 * that holds others is not ours to write again. `deleted`: the edits are for once the user deleted an entry by hand,
 * which can leave a comment or an empty line above any of them.
 */
function safeEdits(edits: Edit[], filePath: string, deleted: boolean): Edit[] {
  if (!edits.length) return edits;
  const file = lookAtSmallFile(filePath, REPLY_LIMIT);
  if (file.kind !== 'read' && file.kind !== 'absent') throw new ByHand(UNSEEN);
  const inline = inlineTables(file.kind === 'read' ? file.bytes.toString('utf8') : '').flatMap(({ key, gap }) => (gap || deleted ? [key] : []));
  const shared = inline.find((key) => edits.some(({ keyPath }) => keyPath.startsWith(`${key}.`)));
  if (shared !== undefined) throw new Error(inlineTable(shared));
  const again = inline.some((key) => key === PROVIDER_KEY || key.startsWith(`${PROVIDER_KEY}.`));
  return edits.flatMap((edit) => (again && edit.keyPath === PROVIDER_KEY && edit.value !== null ? [{ ...edit, value: null }, edit] : [edit]));
}

/** The reply as it would be with the user's entry deleted. */
function withoutFooter(reply: unknown): unknown {
  const layers = obj(reply).layers;
  const user = Array.isArray(layers) ? userLayer(layers) : undefined;
  if (!Array.isArray(layers) || !user) return reply;
  const config = obj(user.config);
  const { 'claudinho-footer': _entry, ...others } = obj(config.mcp_servers);
  return { [REPLY_BYTES]: replyBytes(reply), layers: layers.map((layer) => (layer === user ? { ...user, config: { ...config, mcp_servers: others } } : layer)) };
}

/** Only the versioned base-user layer is edited, and of `claudinho-footer` entries only one setup wrote (`isSetups`), never by its name alone. */
export function planCodexSetup(reply: unknown, registration: Registration, remove = false, deleted = false): SetupPlan {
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
  if (raw !== undefined && !isSetups(raw, registration)) {
    // Where setup would refuse with the entry deleted too, that comes first: nobody deletes what cannot be written again.
    if (!remove) planCodexSetup(withoutFooter(reply), registration, false, true);
    throw new Error('Codex already has a claudinho-footer entry that claudinho init codex did not write, or that was changed to start another way. Inspect its entry, the key claudinho-footer under mcp_servers (setup writes it as a [mcp_servers.claudinho-footer] table), in $CODEX_HOME/config.toml (by default ~/.codex/config.toml); delete it by hand only if you intend to replace it (note first what you added to it), then retry.');
  }
  const edits: Edit[] = [];
  if (remove) {
    if (raw !== undefined) edits.push({ keyPath: PROVIDER_KEY, value: null, mergeStrategy: 'replace' });
  } else {
    if (raw !== undefined) requireToolAllowed(existing);
    const next = { ...existing, ...registration, env_vars: mergedEnvVars(existing.env_vars, registration.env_vars) };
    if (!isDeepStrictEqual(existing, next)) edits.push({ keyPath: PROVIDER_KEY, value: next, mergeStrategy: 'replace' });
    if (obj(config.features).tui_extensions_statusline !== true) edits.push({ keyPath: FEATURE_KEY, value: true, mergeStrategy: 'replace' });
    // An install grows the reply; one planned from a reply without the headroom could not read its own write back.
    if (edits.length && replyBytes(reply) > REPLY_LIMIT - WRITE_HEADROOM) throw new Error(tooLarge(replyBytes(reply)));
  }
  return { filePath, expectedVersion: user.version, edits: safeEdits(edits, filePath, deleted), takesOver: raw !== undefined && !isOurs(raw, registration), custom: raw !== undefined && !startsAsWritten(existing) };
}

/**
 * The footer as `doctor` reads it from a `config/read` reply. No value of an entry leaves here but two paths of ours.
 * `blocked`: a setting (another layer, the entry's own tool filters), Codex's version, the file's form or its size keeps
 * the footer from working, or from being set up or completed.
 */
export type FooterLook =
  | { readonly kind: 'unreadable' }
  | { readonly kind: 'none'; readonly blocked: boolean }
  /** An entry setup did not write, or that starts another way (`runsOfOurs`). */
  | { readonly kind: 'foreign' }
  | {
      readonly kind: 'entry';
      /** What it runs: a Node, and the provider's file. */
      readonly command: string;
      readonly script: string;
      readonly blocked: boolean;
      /** `init codex` would complete it, whichever copy it runs (turned off, the feature off, a name it forwards missing). */
      readonly unfinished: boolean;
    };

/**
 * Look at the footer the user config registers, whichever copy of Claudinho wrote it: the entry's own command and args
 * stand in for this installation's, so the planner answers for the rest of it (the feature flag, `enabled`, the names,
 * the tool filters, another layer). `info` is the initialize result, for Codex's version; `registration` is this installation's.
 */
export function lookAtFooter(reply: unknown, info: unknown, registration: Registration): FooterLook {
  const layers = obj(reply).layers;
  const user = Array.isArray(layers) ? userLayer(layers) : undefined;
  if (!user || !isTable(user.config) || typeof obj(user.name).file !== 'string') return { kind: 'unreadable' };
  /** The planner's edits for this registration, or undefined where setup would refuse. */
  const edits = (as: Registration): number | undefined => {
    try {
      requireStatuslineCodex(info);
      return planCodexSetup(reply, as).edits.length;
    } catch {
      return undefined;
    }
  };
  const raw = obj(user.config.mcp_servers)['claudinho-footer'];
  if (raw === undefined) return { kind: 'none', blocked: edits(registration) === undefined };
  const runs = runsOfOurs(raw, registration);
  if (!runs) return { kind: 'foreign' };
  const found = edits({ ...registration, command: runs.command, args: [runs.script] });
  return { kind: 'entry', ...runs, blocked: found === undefined, unfinished: (found ?? 0) > 0 };
}

/** Whether a removal's read-back shows ours gone: no entry, or one that setup did not write. */
function removalShown(reply: unknown, registration: Registration): boolean {
  const layers = obj(reply).layers;
  if (!Array.isArray(layers)) return false;
  const user = userLayer(layers);
  if (!user || !isTable(user.config)) return false;
  const servers = user.config.mcp_servers;
  if (servers !== undefined && !isTable(servers)) return false;
  const entry = obj(servers)['claudinho-footer'];
  return entry === undefined || !isSetups(entry, registration);
}

/** Whether an install's read-back is one the next run would leave as it is: the planner changes and refuses nothing. */
function installShown(reply: unknown, registration: Registration): boolean {
  try { return planCodexSetup(reply, registration, false).edits.length === 0; } catch { return false; }
}

export async function configureCodex(opts: CodexSetupOptions, registration: Registration, request: CodexRequest): Promise<InitResult> {
  if (opts.print) return { action: 'printed', path: '', message: opts.remove ? `# To remove it with the ownership check, run the same command, as you ran it, without --print.\n${codexRemovalSteps(registration)}` : codexSnippet(registration) };
  const remove = opts.remove === true;
  // The layers Codex applies in this directory (a trusted project's among them).
  const params = { includeLayers: true, cwd: process.cwd() };
  const read = await request('config/read', params);
  const { takesOver, custom, ...plan } = planCodexSetup(read, registration, remove);
  // Beside every install Codex accepted, read back or not.
  const next = `${takesOver ? ' It ran another copy of Claudinho; the change makes it run this one.' : ''}${custom ? ` ${CUSTOM}` : ''} ${steps}`;
  if (plan.edits.length) {
    // Last: what else keeps it from being written is said first. How it was started counts too: pnpm can keep what
    // `dlx` runs in its store, linked from the temporary folder.
    if (!remove && takesOver) {
      if ([registration.args[0], process.argv[1]].some((path) => path !== undefined && isTemporary(path))) throw new Error(temporary());
      if (isTemporary(registration.command)) throw new Error(temporaryNode());
    }
    const result = obj(await request('config/batchWrite', { ...plan, reloadUserConfig: false }));
    if (result.status !== 'ok' || result.overriddenMetadata != null) {
      throw new Error('Codex did not confirm an effective config update. Settings may have been saved but overridden; inspect Codex configuration before retrying.');
    }
    let back: unknown;
    // A read-back over the limit, or one Codex refuses, cannot confirm the change; it is no sign of another setup.
    try { back = await request('config/read', params); } catch (error) {
      if (error instanceof ReplyTooLarge) throw remove ? new ByHand(READ_BACK_TOO_LARGE) : new Error(`${unconfirmed()}${next}`);
      throw new Error(error instanceof CodexRejected ? READ_BACK_REFUSED : uncertain());
    }
    if (!(remove ? removalShown(back, registration) : installShown(back, registration))) throw new Error(uncertain());
  }
  return { action: plan.edits.length ? 'written' : 'already', path: plan.filePath,
    message: remove
      ? 'Claudinho footer registration removed (or already absent). Choose Default status line in Codex and restart. The shared custom-statusline feature setting is left as it was.'
      : `Claudinho footer ${plan.edits.length ? 'configured' : 'already configured'}.${next}` };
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

/** Whether an installation has the provider it registers, its own: one whose installer was stopped may not. */
const isWhole = ({ args }: Registration): boolean => args.every((script) => usable(script, constants.R_OK) && isClaudinhos(script));

export async function initCodex(opts: CodexSetupOptions, registration = codexRegistration()) {
  if (!opts.remove) {
    // What it is about to register is started once, as Codex will start it.
    const [script = ''] = registration.args;
    const answer = isWhole(registration) ? await askFooter(registration.command, script, (process.env.PATH ?? process.env.Path ?? '').split(delimiter)) : 'failed';
    if (answer === 'unknown') throw new Error(UNANSWERED);
    // Another version's in its place is an entry no setup would mend: it would be written as it is.
    if (answer === 'failed' || answer.version !== ownVersion()) throw new Error(notWhole(script));
  }
  if (opts.print) return configureCodex(opts, registration, async () => { throw new Error('Print mode must not call Codex'); });
  try {
    return await throughCodex(opts, registration);
  } catch (error) {
    if (!opts.remove || !(error instanceof ByHand)) throw error;
    throw new Error(`${error.message} The steps by hand:\n\n${codexRemovalSteps(registration)}`);
  }
}

async function throughCodex(opts: CodexSetupOptions, registration: Registration): Promise<InitResult> {
  const rpc = await openCodexRpc();
  try {
    // Install needs the statusline provider API; removal works on any Codex.
    if (!opts.remove) requireStatuslineCodex(rpc.info);
    return await configureCodex(opts, registration, rpc.request);
  } finally { await rpc.close(); }
}
