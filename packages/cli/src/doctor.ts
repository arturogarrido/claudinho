/**
 * `claudinho doctor`: the checks, one row each, and how a row is printed.
 *
 * It ONLY READS. The config file, the saved scores and the editors' settings
 * go through the readers the product itself uses (`readUserConfig`,
 * `readCurrentState` with `scheduleView` and `backoffInEffect`,
 * `lookAtSettings`), so doctor cannot say a file is fine that the product
 * refuses; Codex is asked for its settings as `init codex` asks. No request to
 * a provider, no refresher, no file changed, not even a probe.
 *
 * A row's mark: `ok` works; `warn` works, but look at it; `fail` was set up and
 * is broken (the only one that makes the exit nonzero); `off` is not set up,
 * which is never a problem. It says only what it can know: where a program is,
 * never what a running editor sees.
 *
 * What it prints is meant to be pasted in an issue: the home folder prints as
 * `~`, and of an editor's settings nothing is printed but the path of a script
 * whose own path names Claudinho.
 */
import { accessSync, constants, existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join } from 'node:path';
import {
  BUNDLE_COMPETITION,
  competitionLabel,
  displayWidth,
  entryOf,
  type FollowedTeam,
  followedTeamsLabel,
  humanLabel,
  liveSourceLabel,
  type NoConfigReason,
  type Pin,
  resolveTz,
  savedSlug,
  suggestCompetitions,
  SUPPORTED,
  type UserConfig,
} from '@claudinho/core';
import { ageMs, backoffInEffect, cacheDir, readCurrentState } from './cache';
import type { CliConfig, readSavedChoice } from './config';
import { isKnownSource, KNOWN_SOURCES } from './data';
import type { Painter } from './format';
import type { Translator } from './i18n';
import {
  claudeSettingsPath,
  cursorCliConfigPath,
  DEFAULT_PROMPT_COMMAND,
  type EditorSettings,
  HOOK_COMMAND,
  lookAtSettings,
  promptHookCommands,
  RUNS_CLAUDINHO,
} from './install';
import { readSmallFile } from './paths';
import { scheduleView } from './scheduleSlice';
import { wrap } from './wrap';

export type DoctorStatus = 'ok' | 'warn' | 'fail' | 'off';

/** What to do about a row: words, a command to type (never broken across lines), a remark on it. */
interface Fix {
  readonly text?: string;
  readonly command?: string;
  readonly note?: string;
}

export interface DoctorRow {
  readonly id: 'following' | 'scores' | 'claude' | 'cursor' | 'codex';
  readonly status: DoctorStatus;
  /** What it says, a paragraph each. */
  readonly says: readonly string[];
  readonly fix?: Fix;
}

export interface DoctorInput {
  readonly cfg: CliConfig;
  readonly t: Translator;
  readonly now: Date;
  /** `CLAUDINHO_TEAM`: unset, set with a readable label, or set with nothing readable. */
  readonly teamEnv: 'unset' | 'set' | 'refused';
  /** The extra saved teams in effect. */
  readonly also: readonly FollowedTeam[];
  /** The config file as the edge read it. */
  readonly read: ReturnType<typeof readSavedChoice>;
}

const WINDOWS = process.platform === 'win32';
const INSTALL = 'npm i -g @claudinho/cli';
/** The first CLI the plugin can read (its README, "Which CLI it needs"), as major and minor. */
const PLUGIN_NEEDS = [0, 12] as const;
/** A live read that failed longer ago than this says nothing of now. */
const RECENT_MS = 60 * 60_000;
/** A manifest of ours is a few KiB. */
const MAX_MANIFEST_BYTES = 64 * 1024;

// ---- This machine ----

/** Text with the home folder as `~`, so what is pasted in an issue does not name the user. */
function tilde(text: string): string {
  const homes = new Set([homedir()]);
  try {
    homes.add(realpathSync(homedir()));
  } catch {
    /* a home that is not there has one spelling */
  }
  let said = text;
  for (const home of [...homes].filter((h) => h.length > 1).sort((a, b) => b.length - a.length)) {
    const literal = home.replace(/[\\/]+$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    said = said.replace(new RegExp(`${literal}(?=[\\\\/"'\\s:]|$)`, WINDOWS ? 'gi' : 'g'), '~');
  }
  return said;
}

/** A path as a person reads it, on one line. */
const shown = (path: string): string => humanLabel(tilde(path), 400);

/** A name with what Windows adds to a program's. */
const fileNames = (name: string): string[] => (WINDOWS ? [`${name}.cmd`, `${name}.exe`, `${name}.bat`] : [name]);

/** The first program of that name in these folders, as a shell finds it. */
function findProgram(name: string, folders: readonly string[]): string | undefined {
  for (const folder of folders) {
    for (const file of fileNames(name)) {
      const path = join(folder, file);
      try {
        if (!statSync(path).isFile()) continue;
        accessSync(path, WINDOWS ? constants.F_OK : constants.X_OK);
        return path;
      } catch {
        /* not there, or not a program */
      }
    }
  }
  return undefined;
}

/** This terminal's PATH, its absolute folders. */
const pathFolders = (): string[] => (process.env.PATH ?? process.env.Path ?? '').split(delimiter).filter((f) => isAbsolute(f));

/**
 * The folders an INSTALLED program can be in: not a `node_modules/.bin`, which
 * npx, a package manager's `dlx` or a script puts on the PATH for the one
 * command it runs (doctor itself can be running from one).
 */
const installFolders = (): string[] => pathFolders().filter((f) => !/[\\/]node_modules[\\/]\.bin[\\/]*$/.test(f));

/** nvm's version folders' `bin`, the newest eight, as the plugin looks (`nvmLookup`). */
function nvmFolders(): string[] {
  const nvm = join(homedir(), '.nvm', 'versions', 'node');
  let names: string[];
  try {
    names = readdirSync(nvm);
  } catch {
    return [];
  }
  return names
    .flatMap((name) => {
      const v = /^v(\d+)\.(\d+)\.(\d+)$/.exec(name);
      return v ? [{ name, parts: v.slice(1).map(Number) as [number, number, number] }] : [];
    })
    .sort(({ parts: a }, { parts: b }) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2])
    .slice(0, 8)
    .map(({ name }) => join(nvm, name, 'bin'));
}

/** Where the plugin looks past the PATH (`packages/plugin/README.md`, "Finding the CLI"); on Windows, nowhere. */
function pluginFolders(): string[] {
  if (WINDOWS) return [];
  const home = homedir();
  const own = ['.volta/bin', '.local/share/pnpm', 'Library/pnpm', '.bun/bin', '.npm-global/bin', '.local/bin'].map((f) => join(home, f));
  return [...nvmFolders(), ...own, '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'];
}

/** The version of the `@claudinho/cli` a program is, from the manifest beside it; undefined for a shim that is no link to it. */
function cliVersion(program: string): string | undefined {
  try {
    const bytes = readSmallFile(join(dirname(realpathSync(program)), '..', 'package.json'), MAX_MANIFEST_BYTES);
    const manifest = bytes ? (JSON.parse(bytes.toString('utf8')) as { name?: unknown; version?: unknown } | null) : null;
    return manifest?.name === '@claudinho/cli' && typeof manifest.version === 'string' ? humanLabel(manifest.version, 20) : undefined;
  } catch {
    return undefined;
  }
}

function tooOldForPlugin(version: string): boolean {
  const v = /^(\d+)\.(\d+)\./.exec(version);
  if (!v) return false;
  const [major, minor] = [Number(v[1]), Number(v[2])];
  return major < PLUGIN_NEEDS[0] || (major === PLUGIN_NEEDS[0] && minor < PLUGIN_NEEDS[1]);
}

/** Whether files can be made in a folder, or in the nearest one above it that exists: its permission bits, never a probe. */
function writable(folder: string): boolean {
  try {
    for (let at = folder; ; at = dirname(at)) {
      const entry = statSync(at, { throwIfNoEntry: false });
      if (entry) {
        if (!entry.isDirectory()) return false;
        accessSync(at, constants.W_OK | constants.X_OK);
        return true;
      }
      if (dirname(at) === at) return false;
    }
  } catch {
    return false;
  }
}

/** A command that can be typed on this machine: through npx while no Claudinho is installed. */
const typed = (command: string, installed: boolean): string => (installed ? command : command.replace(/^claudinho /, 'npx -y @claudinho/cli '));

/** The fix of an editor not set up: its `init`, after the install it needs. */
function setUp(command: string, installed: boolean, t: Translator): Fix {
  return installed ? { command } : { command: INSTALL, note: t('doctor.fix.then', { command }) };
}

// ---- What you follow ----

const LOST: Record<Exclude<NoConfigReason, 'absent'>, string> = {
  symlink: 'doctor.following.symlink',
  unreadable: 'doctor.following.unreadable',
  malformed: 'doctor.following.malformed',
  version: 'doctor.following.version',
  competition: 'doctor.following.competition',
};

/** `Liga MX, with Guadalajara` */
function named(slug: string, team: Pin | undefined, t: Translator): string {
  const competition = competitionLabel(slug);
  return team ? t('doctor.following.with', { competition, team: team.name }) : competition;
}

function following({ cfg, t, teamEnv, also, read }: DoctorInput, installed: boolean): DoctorRow {
  const id = 'following';
  const { selection } = cfg;
  const config: UserConfig | undefined = read.read.kind === 'read' ? read.read.config : undefined;
  if (selection.kind === 'refused') {
    const [nearest] = suggestCompetitions(selection.value);
    return {
      id,
      status: 'fail',
      says: [t('doctor.following.refused', { value: humanLabel(selection.value, 40) })],
      fix: { text: nearest === undefined ? t('doctor.fix.unset') : t('doctor.fix.unsetOr', { alias: nearest }) },
    };
  }
  if (selection.kind === 'none') {
    const reason = read.read.kind === 'none' ? read.read.reason : 'absent';
    if (reason === 'absent') {
      return {
        id,
        status: 'off',
        says: [t('doctor.following.none')],
        fix: { command: typed('claudinho follow premier-league', installed), note: t('doctor.fix.list', { n: String(SUPPORTED.length) }) },
      };
    }
    return {
      id,
      status: 'fail',
      says: [t(LOST[reason]), shown(read.path)],
      fix: { command: typed('claudinho follow <competition>', installed), note: t('doctor.fix.rewrites') },
    };
  }
  const pin = teamEnv === 'unset' ? cfg.pin : undefined;
  const says = [named(selection.slug, pin, t)];
  let status: DoctorStatus = 'ok';
  const saved = config && savedSlug(config.competition);
  if (selection.chosenBy === 'flag') says.push(t('doctor.following.flag'));
  if (selection.chosenBy === 'env') {
    if (config && saved !== undefined && (saved !== selection.slug || config.also)) {
      status = 'warn';
      const whole = [named(saved, config.team, t), ...(config.also ? [t('doctor.following.also', { teams: followedTeamsLabel(config.also) })] : [])].join('; ');
      says[0] = t('doctor.following.envWins', { competition: says[0] as string, saved: whole });
    } else says.push(t('doctor.following.env'));
  }
  if (also.length > 0) says.push(t('doctor.following.also', { teams: followedTeamsLabel(also) }));
  if (teamEnv === 'refused' || (teamEnv === 'set' && (config?.team || config?.also))) {
    status = 'warn';
    says.push(t(teamEnv === 'refused' ? 'follow.teamEnvRefused' : 'follow.teamEnvWins'));
  } else if (teamEnv === 'set') says.push(t('follow.teamEnv'));
  return { id, status, says };
}

// ---- The saved scores ----

/** `28 min`, `3 h`, `5 d`: a length of time, the largest unit alone. */
function span(ms: number, t: Translator): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return '<1 min';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours} h` : t('doctor.days', { n: String(Math.floor(hours / 24)) });
}

function scores({ cfg, t, now, also }: DoctorInput, installed: boolean): DoctorRow {
  const id = 'scores';
  if (!isKnownSource(cfg.source)) {
    return { id, status: 'fail', says: [t('err.source', { source: humanLabel(cfg.source, 40), sources: KNOWN_SOURCES.join(', ') })], fix: { text: t('doctor.fix.source') } };
  }
  const dir = cacheDir();
  if (!writable(dir)) return { id, status: 'fail', says: [t('doctor.scores.folder'), shown(dir)], fix: { text: t('doctor.fix.folder') } };
  if (cfg.selection.kind !== 'selected') return { id, status: 'off', says: [t('doctor.scores.none')] };
  const at = now.getTime();
  const source = liveSourceLabel(cfg.source);
  const scopes = [cfg.competition, ...also.map((e) => e.competition)].map((slug) => {
    const state = readCurrentState(cfg.source, slug);
    return { slug, state, view: scheduleView(state?.schedule, at), backoff: backoffInEffect(state, cfg.source, slug, at) };
  });
  // One host serves them all: a throttle met for one holds every read.
  const until = Math.max(...scopes.map((s) => s.backoff ?? 0));
  if (until > 0) {
    const time = new Intl.DateTimeFormat(cfg.lang, { timeStyle: 'short', timeZone: resolveTz(cfg.tz) }).format(new Date(until));
    return { id, status: 'warn', says: [t('doctor.scores.wait', { source, time })] };
  }
  const main = scopes[0] as (typeof scopes)[number];
  const since = (stamp: string): string => span(at - Date.parse(stamp), t);
  // The competition that failed most often in a row is the one said, by its name when it is an extra team's.
  const failing = scopes.reduce((worst, s) => (s.view.failures > worst.view.failures ? s : worst), main);
  const { failures, updatedAt } = failing.view;
  const own = (s: typeof main, said: string): string => (s === main ? said : `${competitionLabel(s.slug)}: ${said}`);
  const today = (s: typeof main): Fix => ({
    command: typed(s === main ? 'claudinho today' : `claudinho today --competition ${entryOf(s.slug)?.alias ?? s.slug}`, installed),
    note: t('doctor.fix.asks', { source }),
  });
  if (failures > 0) {
    const last = updatedAt ? t('doctor.scores.lastGood', { ago: since(updatedAt) }) : t('doctor.scores.neverGood');
    const said = failures === 1 ? t('doctor.scores.failedOnce') : t('doctor.scores.failed', { n: String(failures) });
    return { id, status: failures === 1 ? 'warn' : 'fail', says: [own(failing, `${said}; ${last}`)], fix: today(failing) };
  }
  const cut = scopes.find((s) => s.state?.degraded === true && ageMs(s.state, at) < RECENT_MS);
  if (cut?.state) return { id, status: 'warn', says: [own(cut, t('doctor.scores.live', { ago: since(cut.state.updatedAt) }))], fix: today(cut) };
  if (main.slug === BUNDLE_COMPETITION) return { id, status: 'ok', says: [t('doctor.scores.bundled')] };
  if (!main.view.updatedAt) return { id, status: 'off', says: [t('doctor.scores.none')] };
  return { id, status: 'ok', says: [t('doctor.scores.read', { source, ago: since(main.view.updatedAt) })] };
}

// ---- The editors ----

/** A settings file the product will not touch, as a row; undefined for one it reads. */
function refusedSettings(id: 'claude' | 'cursor', look: EditorSettings, path: string, t: Translator): DoctorRow | undefined {
  if (look.kind === 'read') return undefined;
  return {
    id,
    status: 'fail',
    says: [t(look.kind === 'link' ? 'doctor.settings.link' : 'doctor.settings.unread'), shown(path)],
    fix: { text: t('doctor.fix.settings') },
  };
}

/**
 * What `init` wrote runs `claudinho`, and this terminal's PATH holds none that was installed: broken when none is
 * anywhere an installer puts one; else to look at, since the editor may have another PATH.
 */
function noCli(id: 'claude' | 'cursor', command: string, t: Translator): DoctorRow {
  const what = t(command === HOOK_COMMAND ? 'doctor.what.hook' : 'doctor.what.line');
  const elsewhere = findProgram('claudinho', pluginFolders());
  if (elsewhere !== undefined) return { id, status: 'warn', says: [t('doctor.offPath', { what, command }), shown(dirname(elsewhere))], fix: { text: t('doctor.fix.path') } };
  return { id, status: 'fail', says: [t('doctor.notInstalled', { what, command })], fix: { command: INSTALL } };
}

/** The `statusLine` command of a settings object: ours as `init` writes it, one of the user's own that names Claudinho, another program's, or none. */
function statusLineIn(settings: Record<string, unknown>): { kind: 'ours' | 'other' | 'none' } | { kind: 'own'; command: string } {
  const line = settings.statusLine;
  if (line === undefined || line === null) return { kind: 'none' };
  const command = typeof line === 'object' ? (line as { command?: unknown }).command : undefined;
  if (typeof command !== 'string') return { kind: 'other' };
  if (command === DEFAULT_PROMPT_COMMAND) return { kind: 'ours' };
  return RUNS_CLAUDINHO.test(command) ? { kind: 'own', command } : { kind: 'other' };
}

/**
 * A command of the user's own. Read as words only when it is plain ones (no
 * quote, no shell syntax): then the file it runs, and the program a Node
 * runs, are looked for. Printed only as the path of a script that names
 * Claudinho: a command can carry anything.
 */
function ownCommand(id: 'claude' | 'cursor', command: string, init: string, t: Translator): DoctorRow {
  const words = /["'`$\\|;&<>()*?=]/.test(command) ? [] : command.trim().split(/\s+/);
  const isPath = (word: string | undefined): word is string => word !== undefined && (word.startsWith('/') || word.startsWith('~/'));
  const [first, second] = words;
  const files = isPath(first) ? [first, ...(basename(first) === 'node' && isPath(second) ? [second] : [])] : [];
  const gone = files.find((f) => !existsSync(f.startsWith('~/') ? join(homedir(), f.slice(2)) : f));
  if (gone !== undefined) return { id, status: 'fail', says: [t('doctor.own.gone'), shown(gone)], fix: { command: init } };
  const script = isPath(first) && RUNS_CLAUDINHO.test(first) ? first : undefined;
  return { id, status: 'ok', says: [script ? t('doctor.own.script', { path: shown(script) }) : t('doctor.own.command'), t('doctor.own.notRun')] };
}

function claude({ t }: DoctorInput, cli: string | undefined): DoctorRow {
  const id = 'claude';
  const path = claudeSettingsPath();
  const look = lookAtSettings(path);
  if (look.kind !== 'read') return refusedSettings(id, look, path, t) as DoctorRow;
  const { settings, there } = look;
  const commands = promptHookCommands(settings);
  if (commands === undefined) return { id, status: 'warn', says: [t('doctor.settings.hooks'), shown(path)], fix: { text: t('doctor.fix.settings') } };
  const line = statusLineIn(settings);
  const hook = commands.includes(HOOK_COMMAND) ? 'ours' : commands.some((c) => RUNS_CLAUDINHO.test(c)) ? 'own' : 'none';
  const plugins = settings.enabledPlugins;
  // Whatever the marketplace that installed it is named.
  const plugin = plugins !== null && typeof plugins === 'object' && Object.entries(plugins).some(([key, on]) => key.startsWith('claudinho@') && on === true);

  if (plugin) {
    const runs = cli ?? findProgram('claudinho', pluginFolders());
    if (runs === undefined) return { id, status: 'fail', says: [t('doctor.claude.pluginNoCli')], fix: { command: INSTALL } };
    const version = cliVersion(runs);
    if (version !== undefined && tooOldForPlugin(version)) {
      return { id, status: 'fail', says: [t('doctor.claude.pluginOldCli', { version })], fix: { command: `${INSTALL}@latest` } };
    }
    const undo: Fix = { command: typed('claudinho init plugin', cli !== undefined) };
    if (line.kind === 'ours') return { id, status: 'warn', says: [t('doctor.claude.twice')], fix: undo };
    // `init plugin` leaves a command it did not write, so it is not the fix of one.
    if (line.kind === 'own') return { id, status: 'warn', says: [t('doctor.claude.twiceOwn')], fix: { text: t('doctor.fix.statusLine', { path: shown(path) }) } };
    if (hook !== 'none') {
      return { id, status: 'warn', says: [t('doctor.claude.hookTwice')], fix: hook === 'ours' ? undo : { text: t('doctor.fix.hook', { path: shown(path) }) } };
    }
    return { id, status: 'ok', says: [t('doctor.claude.plugin')] };
  }
  const init = typed('claudinho init claude', cli !== undefined);
  if (line.kind === 'own') return ownCommand(id, line.command, init, t);
  if ((line.kind === 'ours' || hook === 'ours') && cli === undefined) {
    return noCli(id, line.kind === 'ours' ? DEFAULT_PROMPT_COMMAND : HOOK_COMMAND, t);
  }
  if (line.kind === 'ours') {
    return hook === 'none'
      ? { id, status: 'warn', says: [t('doctor.claude.noHook')], fix: { command: init } }
      : { id, status: 'ok', says: [t('doctor.claude.both')] };
  }
  if (hook === 'ours') {
    // Beside another program's status line the hook alone is a choice: `init claude` would replace that line.
    return line.kind === 'none'
      ? { id, status: 'warn', says: [t('doctor.claude.noLine')], fix: { command: init } }
      : { id, status: 'ok', says: [t('doctor.claude.hook')] };
  }
  if (hook === 'own') return { id, status: 'ok', says: [t('doctor.own.command'), t('doctor.own.notRun')] };
  if (line.kind === 'other') return { id, status: 'off', says: [t('doctor.otherLine')] };
  const found = there || existsSync(dirname(path)) || findProgram('claude', pathFolders()) !== undefined;
  return found ? { id, status: 'off', says: [t('doctor.notSetUp')], fix: setUp('claudinho init claude', cli !== undefined, t) } : { id, status: 'off', says: [t('doctor.notFound')] };
}

/** The full command for an editor that may not find nvm's Node: nvm's folders are on a terminal's PATH alone. */
function nvmCommand(cli: string): string | undefined {
  if (!cli.includes('/.nvm/versions/node/')) return undefined;
  const node = findProgram('node', [dirname(cli)]);
  const command = node && tilde(`${node} ${cli} prompt`);
  // A path that would need quoting is left to the person.
  return command && /^[\w./~@+ -]+$/.test(command) && command.split(' ').length === 3 ? command : undefined;
}

function cursor({ t }: DoctorInput, cli: string | undefined): DoctorRow {
  const id = 'cursor';
  const path = cursorCliConfigPath();
  const look = lookAtSettings(path);
  if (look.kind !== 'read') return refusedSettings(id, look, path, t) as DoctorRow;
  const line = statusLineIn(look.settings);
  if (line.kind === 'own') return ownCommand(id, line.command, typed('claudinho init cursor', cli !== undefined), t);
  if (line.kind === 'ours') {
    if (cli === undefined) return noCli(id, DEFAULT_PROMPT_COMMAND, t);
    const command = nvmCommand(cli);
    return {
      id,
      status: 'ok',
      says: [t('doctor.cursor.on'), ...(command ? [t('doctor.cursor.blank')] : [])],
      ...(command ? { fix: { command: `claudinho init-cursor-statusline --command "${command}"` } } : {}),
    };
  }
  if (line.kind === 'other') return { id, status: 'off', says: [t('doctor.otherLine')] };
  if (!look.there && findProgram('cursor-agent', pathFolders()) === undefined) return { id, status: 'off', says: [t('doctor.notFound')] };
  return { id, status: 'off', says: [t('doctor.notSetUp')], fix: setUp('claudinho init cursor', cli !== undefined, t) };
}

/** Whether two paths are one file. */
function sameFile(a: string, b: string): boolean {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return false;
  }
}

async function codex({ t }: DoctorInput, cli: string | undefined): Promise<DoctorRow> {
  const id = 'codex';
  if (findProgram('codex', pathFolders()) === undefined) return { id, status: 'off', says: [t('doctor.notFound')] };
  const init = typed('claudinho init codex', cli !== undefined);
  const silent: DoctorRow = { id, status: 'warn', says: [t('doctor.codex.silent')] };
  const { codexRegistration, lookAtFooter } = await import('./codex/setup');
  let look: ReturnType<typeof lookAtFooter>;
  try {
    const { openCodexRpc } = await import('./codex/rpc');
    const rpc = await openCodexRpc();
    try {
      look = lookAtFooter(await rpc.request('config/read', { includeLayers: true, cwd: process.cwd() }), rpc.info);
    } finally {
      await rpc.close();
    }
  } catch {
    return silent;
  }
  if (look.kind === 'unreadable') return silent;
  if (look.kind === 'none') return { id, status: 'off', says: [t('doctor.notSetUp')], fix: setUp('claudinho init codex', cli !== undefined, t) };
  // `init codex` refuses an entry that is not its own, so that one is deleted by hand first.
  const anew: Fix = { text: t('doctor.fix.codexEntry', { file: shown(look.file) }), command: init };
  const gone = (path: string): boolean => isAbsolute(path) && !existsSync(path);
  if (gone(look.command)) return { id, status: 'fail', says: [t('doctor.codex.noNode'), shown(look.command)], fix: anew };
  if (gone(look.script)) return { id, status: 'fail', says: [t('doctor.codex.noCli'), shown(look.script)], fix: anew };
  if (look.refused !== undefined) return { id, status: 'warn', says: [t('doctor.codex.refused'), tilde(look.refused)] };
  const mine = [codexRegistration().args[0], ...(cli ? [join(dirname(realpathSync(cli)), 'codex-footer.js')] : [])];
  const { script } = look;
  // Judged only against a provider that is there: a shim that is no link leaves nothing to compare with.
  const known = mine.filter((path): path is string => path !== undefined && existsSync(path));
  if (known.length > 0 && !known.some((path) => sameFile(path, script))) return { id, status: 'warn', says: [t('doctor.codex.other'), shown(script)], fix: anew };
  if (look.unfinished) return { id, status: 'warn', says: [t('doctor.codex.incomplete')], fix: { command: init } };
  return { id, status: 'ok', says: [t('doctor.codex.on')] };
}

/** Every row: the four read here, at once, and Codex's, which waits for Codex (at most its session's 15 seconds). */
export function doctorChecks(input: DoctorInput): { here: DoctorRow[]; codex: () => Promise<DoctorRow> } {
  const cli = findProgram('claudinho', installFolders());
  const installed = cli !== undefined;
  return {
    here: [following(input, installed), scores(input, installed), claude(input, cli), cursor(input, cli)],
    codex: () => codex(input, cli),
  };
}

// ---- What is printed ----

/** Nothing that was set up is broken. */
export const doctorOk = (rows: readonly DoctorRow[]): boolean => rows.every((r) => r.status !== 'fail');

export function doctorAbout(): { version: string; node: string; platform: string } {
  return { version: process.env.CLAUDINHO_VERSION ?? '0.0.0-dev', node: process.versions.node, platform: process.platform };
}

export function platformName(platform: string): string {
  const names: Record<string, string> = { darwin: 'macOS', linux: 'Linux', win32: 'Windows' };
  return names[platform] ?? platform;
}

/** A row for a program: what it says on one line, and the line to type when there is one. */
export function doctorJson({ id, status, says, fix }: DoctorRow): { id: string; status: DoctorStatus; message: string; fix?: string } {
  const message = says.reduce((said, next) => `${said}${said.endsWith(':') || next.startsWith('(') ? ' ' : '; '}${next}`);
  const line = [fix?.text, fix?.command].filter((s) => s !== undefined).join(' ');
  return { id, status, message, ...(line ? { fix: line } : {}) };
}

/** Where what a row says starts. */
const TEXT_COLUMN = 18;
/** The widest it prints, whatever the terminal. */
const MAX_WIDTH = 80;
/** Stands for a space inside backticks while a text is wrapped, so a command in it is never broken. */
const HELD = '\uE000';

const wrapped = (text: string, width: number): string[] =>
  wrap(text.replace(/`[^`]*`/g, (quoted) => quoted.replaceAll(' ', HELD)), width).map((l) => l.replaceAll(HELD, ' '));

function fixLines(fix: Fix, width: number): string[] {
  const lines = fix.text ? wrapped(fix.text, width - 2) : [];
  /** On the last line when it fits beside it, else on its own, whole. */
  const add = (part: string, gap: string): void => {
    const last = lines.at(-1);
    if (last !== undefined && displayWidth(last + gap + part) + 2 <= width) lines[lines.length - 1] = last + gap + part;
    else lines.push(part);
  };
  if (fix.command) add(fix.command, ' ');
  if (fix.note) add(`(${fix.note})`, '   ');
  return lines.map((l, i) => `${i === 0 ? '→' : ' '} ${l}`);
}

/** A row as its lines: the mark, the label, what it says, then what to type under it. */
export function doctorLines(row: DoctorRow, t: Translator, c: Painter, columns: number | undefined): string[] {
  const labels: Record<DoctorRow['id'], string> = {
    following: t('doctor.label.following'),
    scores: t('doctor.label.scores'),
    claude: 'Claude Code',
    cursor: 'Cursor CLI',
    codex: 'Codex CLI',
  };
  const marks: Record<DoctorStatus, string> = { ok: c.green('✓'), warn: c.yellow('!'), fail: c.red('✗'), off: c.dim('-') };
  const width = Math.max(20, Math.min(columns !== undefined && columns > 0 ? columns : MAX_WIDTH, MAX_WIDTH) - TEXT_COLUMN);
  const body = row.says.flatMap((s) => wrapped(s, width));
  if (row.fix) {
    const fix = fixLines(row.fix, width);
    const [only] = fix;
    // A thing not set up is one short line, its command beside it.
    const beside = `${body[0]}   ${only}`;
    if (row.status === 'off' && body.length === 1 && fix.length === 1 && !row.fix.note && displayWidth(beside) <= width) body[0] = beside;
    else body.push(...fix);
  }
  const label = labels[row.id];
  const head = `  ${marks[row.status]} ${label}${' '.repeat(Math.max(1, TEXT_COLUMN - 4 - displayWidth(label)))}`;
  return body.map((l, i) => (i === 0 ? head : ' '.repeat(TEXT_COLUMN)) + l);
}

/** The last line: how many problems, how many things to look at, and the first step while nothing is followed. */
export function doctorSummary(rows: readonly DoctorRow[], nothingChosen: boolean, t: Translator): string {
  const count = (status: DoctorStatus): number => rows.filter((r) => r.status === status).length;
  const [fails, warns] = [count('fail'), count('warn')];
  const problems = fails === 0 ? t('doctor.sum.none') : t(fails === 1 ? 'doctor.sum.problem' : 'doctor.sum.problems', { n: String(fails) });
  const looks = warns === 0 ? '' : `, ${t(warns === 1 ? 'doctor.sum.look' : 'doctor.sum.looks', { n: String(warns) })}`;
  const next = nothingChosen && fails === 0 ? ` ${t('doctor.sum.next')}` : '';
  return `${problems}${looks}.${next}`;
}
