/**
 * `claudinho doctor`: the checks, one row each, and how a row is printed.
 *
 * It writes nothing itself and asks no provider. The config file, the saved scores and the editors' settings
 * go through the readers the product itself uses (`readUserConfig`,
 * `readCurrentState` with `scheduleView` and `backoffInEffect`,
 * `lookAtSettings`), so doctor cannot say a file is fine that the product
 * refuses. No refresher is started and no folder is probed by writing in it.
 * Codex, when it is on the PATH, is started and asked for its settings as
 * `init codex` asks: what Codex does when it starts (its own files, its own
 * connections) is Codex's.
 *
 * A row's mark: `ok` is set up, with nothing wrong that doctor sees; `warn` is
 * to look at (part of it does not work, or doctor cannot tell); `fail` was set
 * up and is broken (the only mark that makes the exit nonzero); `off` is not
 * set up, or not checked (a command of the user's own), which is never a
 * problem. It says only what it can know: where a program is, never what a
 * running editor sees.
 *
 * What it prints is meant to be pasted in an issue: the home folder prints as
 * `~`, and of an editor's settings nothing is printed but where they are.
 */
import { accessSync, constants, existsSync, lstatSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import {
  BUNDLE_COMPETITION,
  cacheDirFor,
  competitionLabel,
  configPath,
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
import { ageMs, backoffInEffect, cachePath, isLockFresh, readCurrentState } from './cache';
import type { CliConfig, readSavedChoice } from './config';
import { isKnownSource, KNOWN_SOURCES } from './data';
import type { Painter } from './format';
import { real, tilde } from './home';
import type { Translator } from './i18n';
import {
  claudeSettingsPath,
  cursorCliConfigPath,
  DEFAULT_PROMPT_COMMAND,
  type EditorSettings,
  HOOK_COMMAND,
  isInitHook,
  isInitLine,
  lookAtSettings,
  promptHooks,
  RUNS_CLAUDINHO,
  wordsOf,
} from './install';
import { readSmallFile, tempOf } from './paths';
import { scheduleView } from './scheduleSlice';
import { wrap } from './wrap';

export type DoctorStatus = 'ok' | 'warn' | 'fail' | 'off';

/** What to do about a row: words, a command to type and the one to type after it (neither broken across lines), a remark. */
interface Fix {
  readonly text?: string;
  readonly command?: string;
  readonly after?: string;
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
/** The first CLI the plugin can read (its README, "Which CLI it needs"), as major and minor. */
const PLUGIN_NEEDS = [0, 12] as const;
/** A live read that failed longer ago than this says nothing of now. */
const RECENT_MS = 60 * 60_000;
/** A manifest of ours is a few KiB, and so is a shim. */
const MAX_MANIFEST_BYTES = 64 * 1024;

// ---- This machine ----

/** A path as a person reads it. */
const shown = tilde;

/** A name with what Windows adds to a program's; one that has it already is looked for as it is. */
const fileNames = (name: string): string[] => (WINDOWS && !/\.(exe|cmd|bat)$/i.test(name) ? [`${name}.cmd`, `${name}.exe`, `${name}.bat`] : [name]);

/** A file, not a folder, that may be read or run; false for one that cannot be looked at. */
function usable(path: string, mode: number): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, WINDOWS ? constants.F_OK : mode);
    return true;
  } catch {
    return false;
  }
}

/** Every folder the plugin runs one from, in its order: this terminal's PATH, then the installers'. */
const everyFolder = (): string[] => [...installFolders(), ...pluginFolders()];

/** The first program of that name in these folders, as a shell finds it: `gone/../bin` is not `bin`, which `join` makes of it. */
function findProgram(name: string, folders: readonly string[]): string | undefined {
  for (const folder of folders) {
    for (const file of fileNames(name)) {
      const path = `${folder.replace(WINDOWS ? /[\\/]+$/ : /\/+$/, '')}${sep}${file}`;
      if (usable(path, constants.X_OK)) return path;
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
const PROJECT_BIN = /[\\/]node_modules[\\/]\.bin[\\/]*$/;
const installFolders = (): string[] => pathFolders().filter((f) => !PROJECT_BIN.test(f));
/** A project's own `node_modules/.bin` on the PATH; not the throwaway one of npx, `dlx` or bunx. */
const projectFolders = (): string[] => pathFolders().filter((f) => PROJECT_BIN.test(f) && !/[\\/](_npx|bunx-[^\\/]*|[^\\/]*dlx[^\\/]*)[\\/]/.test(f));

/** nvm's version folders' `bin`, the newest eight of the first 256 entries, as the plugin looks (`nvmLookup`). */
function nvmFolders(): string[] {
  const nvm = join(homedir(), '.nvm', 'versions', 'node');
  let names: string[];
  try {
    names = readdirSync(nvm, { withFileTypes: true }).slice(0, 256).flatMap((entry) => (entry.isDirectory() ? [entry.name] : []));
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

/**
 * What a shim runs: our package's program, or (yarn's, on Windows) the shim of that program beside the package. It is
 * named from the shim's own folder (`%~dp0`, `%dp0%` or a `$basedir`), or whole where it is on another drive.
 */
const SHIM = /"(?:(?:%~dp0|%dp0%|\$basedir(?:_abs)?)[\\/]+|(?=[A-Za-z]:[\\/]))([^"%$]*[\\/](?:@claudinho[\\/]cli[\\/]dist[\\/]index\.js|\.bin[\\/]claudinho(?:\.cmd)?))"/;

/** What updates a global package, by the folder it is in: each installer has its own, and npm's copy would leave the others' first on the PATH. */
const UPDATES: ReadonlyArray<readonly [RegExp, string]> = [
  [/[\\/]\.bun[\\/]install[\\/]global[\\/]/, 'bun add -g'],
  [/[\\/]yarn[\\/](?:data[\\/])?global[\\/]/i, 'yarn global add'],
  [/[\\/]pnpm[\\/]global[\\/]/, 'pnpm add -g'],
];

/** What installs or updates the package in this folder: the installer the folder is of, else this one. */
const installer = (folder: string, otherwise: string): string => `${UPDATES.find(([where]) => where.test(folder))?.[1] ?? otherwise} @claudinho/cli@latest`;

interface Target {
  readonly runs: string;
  /** What installs its package. */
  readonly install: string;
}

/** The program of ours a shim runs, through the shims between (two at most), there or gone; undefined for what is no shim of ours. */
function targetOf(program: string, shims = 2): Target | undefined {
  const text = readSmallFile(program, MAX_MANIFEST_BYTES)?.toString('utf8') ?? '';
  const named = SHIM.exec(text)?.[1]?.replaceAll('\\', '/');
  if (named === undefined) return undefined;
  // Run through a link, a shim that reads links looks beside itself; any other, beside the link.
  const from = text.includes('readlink') ? (real(program) ?? program) : program;
  const runs = /^[A-Za-z]:/.test(named) ? named : join(dirname(from), named);
  const next = shims > 1 && !runs.endsWith('.js') ? targetOf(runs, shims - 1) : undefined;
  // npm's names a `node_modules` beside itself, and no pnpm's does.
  return next ?? { runs, install: installer(runs, named.startsWith('node_modules/@') ? 'npm i -g' : 'pnpm add -g') };
}

interface OwnPackage {
  readonly folder: string;
  readonly version: string;
  readonly update: string;
}

/**
 * The `@claudinho/cli` package a program runs, by its manifest, and what updates it: the folder the program is linked
 * into, or the one its shim names. Undefined for a program that tells neither (Volta's, which is one program for every package).
 */
function packageOf(program: string): OwnPackage | undefined {
  const linked = real(program);
  const folder = linked && join(dirname(linked), '..');
  const own = folder && packageAt(folder, installer(folder, 'npm i -g'));
  if (own) return own;
  const target = targetOf(program);
  return target && packageAt(join(dirname(target.runs), '..'), target.install);
}

function packageAt(folder: string, update: string): OwnPackage | undefined {
  try {
    const bytes = readSmallFile(join(folder, 'package.json'), MAX_MANIFEST_BYTES);
    const manifest = bytes ? (JSON.parse(bytes.toString('utf8')) as { name?: unknown; version?: unknown } | null) : null;
    if (manifest?.name !== '@claudinho/cli' || typeof manifest.version !== 'string') return undefined;
    return { folder, version: humanLabel(manifest.version, 20), update };
  } catch {
    return undefined;
  }
}

/** What installs Claudinho again where the first one found is a shim whose program is gone; undefined where it is not. */
function lostInstall(folders: readonly string[]): string | undefined {
  const first = findProgram('claudinho', folders);
  const target = first === undefined ? undefined : targetOf(first);
  return target && !usable(target.runs, constants.R_OK) ? target.install : undefined;
}

/** The installed Claudinho these folders run: the first, and none where that one's program is gone, whatever comes after it. */
const findCli = (folders: readonly string[]): string | undefined => (lostInstall(folders) === undefined ? findProgram('claudinho', folders) : undefined);

/** What installs Claudinho here: npm, or what left a shim behind, since npm's copy would come after that one. */
const install = (): string => lostInstall(everyFolder()) ?? 'npm i -g @claudinho/cli';

function tooOldForPlugin(version: string): boolean {
  const v = /^(\d+)\.(\d+)\./.exec(version);
  if (!v) return false;
  const [major, minor] = [Number(v[1]), Number(v[2])];
  return major < PLUGIN_NEEDS[0] || (major === PLUGIN_NEEDS[0] && minor < PLUGIN_NEEDS[1]);
}

/** What keeps files from being made in a folder, and where: a permission, something in a folder's place, or a path too long. */
interface Barrier {
  readonly at: string;
  readonly why: 'denied' | 'place' | 'long';
}

/** Whether the system refuses a path for its length alone, or that of a name in it. */
function tooLong(path: string): boolean {
  try {
    lstatSync(path, { throwIfNoEntry: false });
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENAMETOOLONG';
  }
}

/**
 * What keeps this file from being written, undefined when nothing does: its path is too long (the name it is first
 * written under is the longest), or its folder, or the nearest one above it that exists, is a file, a link to nothing,
 * or one with no permission to write. Its permission bits are read, never a probe.
 */
function barrierTo(file: string): Barrier | undefined {
  const folder = dirname(file);
  const temp = tempOf(file);
  const long: Barrier = { at: folder, why: 'long' };
  if (tooLong(temp)) return long;
  const toMake: string[] = [];
  for (let at = folder; ; at = dirname(at)) {
    let there = dirname(at) === at;
    try {
      there ||= lstatSync(at, { throwIfNoEntry: false }) !== undefined;
    } catch (error) {
      // Below a file, or a link that goes round: that one is the one to name.
      const { code } = error as NodeJS.ErrnoException;
      if (code !== 'ENOTDIR' && code !== 'ELOOP') return { at, why: 'denied' };
    }
    if (!there) {
      toMake.push(basename(at));
      continue;
    }
    try {
      if (!statSync(at).isDirectory()) return { at, why: 'place' };
      accessSync(at, constants.W_OK | constants.X_OK);
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      return { at, why: code === 'ENOENT' || code === 'ELOOP' ? 'place' : 'denied' };
    }
    // The system judges a name only in a folder that is there.
    return toMake.some((name) => tooLong(join(at, name))) ? long : undefined;
  }
}

/** A folder itself, not a link to one; false for what cannot be looked at. */
function isFolder(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Where the config file and the saved scores are: the variables that say it, the one that wins first, and the place with an environment of those. */
const CONFIG_BASE = {
  variables: ['XDG_CONFIG_HOME', ...(WINDOWS ? ['APPDATA'] : [])],
  file: (env: NodeJS.ProcessEnv): string => configPath(env, process.platform, homedir()),
};
const CACHE_BASE = {
  variables: ['XDG_CACHE_HOME', ...(WINDOWS ? ['LOCALAPPDATA'] : [])],
  file: (env: NodeJS.ProcessEnv): string => join(cacheDirFor(env, process.platform, homedir()), 'state.json'),
};

/** Whether two paths name one entry, a link itself and not what it leads to, however each is written. */
function sameEntry(a: string | undefined, b: string): boolean {
  if (a === undefined || a === b) return a === b;
  try {
    return oneFile(lstatSync(a, { bigint: true }), lstatSync(b, { bigint: true })) ?? false;
  } catch {
    return false;
  }
}

/**
 * How to mend a barrier that is no permission. Where a variable names that place, or one below it, the variable is what
 * to correct, never the file; but not where the same thing is in the way of the place used without the variable.
 */
function mend({ at, why }: Barrier, { variables, file }: typeof CONFIG_BASE, t: Translator): Fix {
  const variable = variables.find((name) => isAbsolute(process.env[name] ?? ''));
  if (why === 'long') return { text: t('doctor.fix.tooLong', { variable: variable ?? (WINDOWS ? 'USERPROFILE' : 'HOME') }) };
  const named =
    variable !== undefined &&
    `${resolve(process.env[variable] ?? '')}${sep}`.startsWith(`${at}${sep}`) &&
    !sameEntry(barrierTo(file({ ...process.env, [variable]: undefined }))?.at, at);
  return { text: named ? t('doctor.fix.variable', { variable }) : t('doctor.fix.notFolder') };
}

/** A command that can be typed on this machine: through npx while no Claudinho is installed. */
const typed = (command: string, installed: boolean): string => (installed ? command : command.replace(/^claudinho /, 'npx -y @claudinho/cli '));

/** The fix of an editor not set up: its `init`, after the install it needs. */
function setUp(command: string, installed: boolean, t: Translator): Fix {
  return installed ? { command } : { command: install(), after: t('doctor.fix.then', { command }) };
}

/** Run doctor again, once something was corrected by hand; `flags` as it was asked. */
const again = (text: string, installed: boolean, flags = ''): Fix => ({ text, command: typed(`claudinho doctor${flags}`, installed) });

/** A value that was refused, as it may be printed. */
const refused = (value: string): string => humanLabel(tilde(value), 40);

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

/** The saved choice that is lost, what it says and what writes it again; undefined while there is none to lose. */
function lostChoice({ read, t }: DoctorInput, installed: boolean): { says: string[]; fix: Fix } | undefined {
  if (read.read.kind !== 'none' || read.read.reason === 'absent') return undefined;
  const lost = t(LOST[read.read.reason]);
  const barrier = barrierTo(read.path);
  if (barrier && barrier.why !== 'denied') {
    // No file can be there, so none was: nothing is lost.
    if (real(read.path) === undefined) return undefined;
    return { says: [lost, shown(barrier.at)], fix: mend(barrier, CONFIG_BASE, t) };
  }
  const folder = !barrier && isFolder(read.path);
  const first = barrier ? 'doctor.fix.folderFirst' : folder ? 'doctor.fix.delete' : undefined;
  return { says: [lost, shown(read.path)], fix: { ...(first ? { text: t(first) } : {}), command: typed('claudinho follow premier-league', installed), note: t('doctor.fix.rewrites') } };
}

function following(input: DoctorInput, installed: boolean): DoctorRow {
  const { cfg, t, teamEnv, also, read } = input;
  const id = 'following';
  const { selection } = cfg;
  const config: UserConfig | undefined = read.read.kind === 'read' ? read.read.config : undefined;
  if (selection.kind === 'refused') {
    const [nearest] = suggestCompetitions(selection.value);
    return {
      id,
      status: 'fail',
      says: [t('doctor.following.refused', { value: refused(selection.value) })],
      fix: { text: nearest === undefined ? t('doctor.fix.unset') : t('doctor.fix.unsetOr', { alias: nearest }) },
    };
  }
  const lost = lostChoice(input, installed);
  if (selection.kind === 'none') {
    if (lost) return { id, status: 'fail', ...lost };
    // Nothing to lose yet, and `follow` could not write it.
    const barrier = barrierTo(read.path);
    if (barrier) {
      const fix = barrier.why === 'denied' ? { text: t('doctor.fix.thereFirst'), command: typed('claudinho follow premier-league', installed) } : mend(barrier, CONFIG_BASE, t);
      return { id, status: 'warn', says: [t('doctor.following.unsavable'), shown(barrier.at)], fix };
    }
    return {
      id,
      status: 'off',
      says: [t('doctor.following.none')],
      fix: { command: typed('claudinho follow premier-league', installed), note: t('doctor.fix.list', { n: String(SUPPORTED.length) }) },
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
  // Hidden while the flag or the environment chooses, and lost all the same.
  if (lost) return { id, status: 'warn', says: [...says, ...lost.says], fix: lost.fix };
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
    return { id, status: 'fail', says: [t('err.source', { source: refused(cfg.source), sources: KNOWN_SOURCES.join(', ') })], ...(process.env.CLAUDINHO_SOURCE === cfg.source ? { fix: { text: t('doctor.fix.source') } } : {}) };
  }
  const barrier = barrierTo(cachePath(cfg.source, cfg.competition || BUNDLE_COMPETITION));
  if (barrier) return { id, status: 'fail', says: [t('doctor.scores.folder'), shown(barrier.at)], fix: barrier.why === 'denied' ? { text: t('doctor.fix.folder') } : mend(barrier, CACHE_BASE, t) };
  if (cfg.selection.kind !== 'selected') return { id, status: 'off', says: [t('doctor.scores.none')] };
  const at = now.getTime();
  const source = liveSourceLabel(cfg.source);
  const scopes = [cfg.competition, ...also.map((e) => e.competition)].map((slug) => {
    const state = readCurrentState(cfg.source, slug);
    const view = scheduleView(state?.schedule, at);
    return { slug, state, view, failures: view.failures, backoff: backoffInEffect(state, cfg.source, slug, at) };
  });
  // One host serves them all: a throttle met for one holds every read.
  const until = Math.max(...scopes.map((s) => s.backoff ?? 0));
  if (until > 0) {
    const time = new Intl.DateTimeFormat(cfg.lang, { timeStyle: 'short', timeZone: resolveTz(cfg.tz) }).format(new Date(until));
    return { id, status: 'warn', says: [t('doctor.scores.wait', { source, time })] };
  }
  const main = scopes[0] as (typeof scopes)[number];
  const flagged = cfg.selection.chosenBy === 'flag';
  const since = (stamp: string): string => span(at - Date.parse(stamp), t);
  // The competition that failed most often in a row is the one said, by its name when it is an extra team's.
  const failing = scopes.reduce((worst, s) => (s.failures > worst.failures ? s : worst), main);
  const { failures, view: { updatedAt } } = failing;
  const own = (s: typeof main, said: string): string => (s === main ? said : `${competitionLabel(s.slug)}: ${said}`);
  // What a command answers for by itself is the main choice, unless the flag made it.
  const of = (s: typeof main): string => (s === main && !flagged ? '' : ` --competition ${entryOf(s.slug)?.alias ?? s.slug}`);
  const today = (s: typeof main): Fix => ({
    command: typed(`claudinho today${of(s)}`, installed),
    note: t('doctor.fix.asks', { source }),
  });
  // The refresher counts a try as failed BEFORE it asks, and one lock serves every competition: while it is held, the
  // last one counted may still be in flight. The ones before it did fail: two of those are a failure, lock or no lock.
  const locked = isLockFresh(at);
  if (locked && failures > 0 && failures < 3) return { id, status: 'warn', says: [t('doctor.scores.reading')], fix: again(t('doctor.fix.minute'), installed, of(main)) };
  if (failures > 0) {
    const last = updatedAt ? t('doctor.scores.lastGood', { ago: since(updatedAt) }) : t('doctor.scores.neverGood');
    const said = failures === 1 ? t('doctor.scores.failedOnce') : t('doctor.scores.failed', { n: String(locked ? failures - 1 : failures) });
    return { id, status: failures === 1 ? 'warn' : 'fail', says: [own(failing, `${said}; ${last}`)], fix: today(failing) };
  }
  const cut = scopes.find((s) => s.state?.degraded === true && ageMs(s.state, at) < RECENT_MS);
  if (cut?.state) return { id, status: 'warn', says: [own(cut, t('doctor.scores.live', { ago: since(cut.state.updatedAt) }))], fix: today(cut) };
  if (main.slug === BUNDLE_COMPETITION) return { id, status: 'ok', says: [t('doctor.scores.bundled')] };
  // The main competition's read, else an extra team's, by its name.
  const read = scopes.find((s) => s.view.updatedAt !== undefined);
  if (!read?.view.updatedAt) return { id, status: 'off', says: [t('doctor.scores.none')] };
  return { id, status: 'ok', says: [own(read, t('doctor.scores.read', { source, ago: since(read.view.updatedAt) }))] };
}

// ---- The editors ----

/** A settings file the product will not touch, as a row; undefined for one it reads. */
function refusedSettings(id: 'claude' | 'cursor', look: EditorSettings, path: string, installed: boolean, t: Translator): DoctorRow | undefined {
  if (look.kind === 'read') return undefined;
  // A permission says nothing of what is set up behind it.
  if (look.kind === 'unread' || look.kind === 'unreached') {
    return { id, status: 'warn', says: [t('doctor.settings.denied'), shown(path)], fix: again(t('doctor.fix.permission'), installed) };
  }
  return {
    id,
    status: 'fail',
    says: [t(look.kind === 'link' ? 'doctor.settings.link' : 'doctor.settings.unread'), shown(path)],
    fix: again(t('doctor.fix.settings'), installed),
  };
}

/**
 * A `claudinho` an editor is to run, when this terminal's PATH holds none that was installed: one in an installer's
 * folder or in a project's own is to look at (the editor may have another PATH), none at all is broken.
 */
function noCli(id: 'claude' | 'cursor', what: string, t: Translator): DoctorRow {
  const elsewhere = findCli(everyFolder());
  if (elsewhere !== undefined) return { id, status: 'warn', says: [t('doctor.offPath', { what }), shown(dirname(elsewhere))], fix: { text: t('doctor.fix.path') } };
  return inProject(id, what, t) ?? { id, status: 'fail', says: [t('doctor.notInstalled', { what })], fix: { command: install() } };
}

/** The only one is a project's own: found from this terminal, maybe not by an editor. */
function inProject(id: 'claude' | 'cursor', what: string, t: Translator): DoctorRow | undefined {
  const local = findProgram('claudinho', projectFolders());
  if (local === undefined) return undefined;
  return { id, status: 'warn', says: [t('doctor.inProject', { what }), shown(dirname(local))], fix: { command: install() } };
}

/** What runs it, by name. */
const runs = (command: string, t: Translator): string =>
  t(command === HOOK_COMMAND ? 'doctor.runs.hook' : 'doctor.runs.line', { command: command === HOOK_COMMAND ? HOOK_COMMAND : DEFAULT_PROMPT_COMMAND });

/**
 * The `statusLine` of a settings object: ours as `init` writes it, one of the user's own that names Claudinho, another
 * program's, or none. Under a type that runs no command, the text is not one to read as a command.
 */
function statusLineIn(settings: Record<string, unknown>): { kind: 'ours' | 'other' | 'none' } | { kind: 'own'; command: string } {
  const line = settings.statusLine;
  if (line === undefined || line === null) return { kind: 'none' };
  const command = typeof line === 'object' ? (line as { command?: unknown }).command : undefined;
  if (typeof command !== 'string') return { kind: 'other' };
  if (isInitLine(line as Record<string, unknown>)) return { kind: 'ours' };
  return RUNS_CLAUDINHO.test(command) ? { kind: 'own', command: (line as { type?: unknown }).type === 'command' ? command : '' } : { kind: 'other' };
}

/**
 * One line of plain words: letters, digits and the marks of a path or an option, with spaces and tabs between them. An
 * allowlist: what is not on it (a newline, a quote, a pasted wide space) can end a word for a shell and not here, and a
 * file nobody runs would be said to be gone.
 */
const PLAIN = /^[\p{L}\p{M}\p{N}_./~@+%:,= \t-]*$/u;

/** Programs that run the file named after them. */
const INTERPRETER = /^(node|bash|sh|zsh)$/;

/** Where Git Bash, which runs an editor's commands on Windows, has a path: `C:/…` and `/c/…` are the drive's. Undefined for a place of its own. */
const onDrive = (path: string): string | undefined => (/^[a-z]:\//i.test(path) ? path : /^\/[a-z]\//i.test(path) ? `${path.charAt(1).toUpperCase()}:${path.slice(2)}` : undefined);

/** The files a word can name, none for one that is no path or that only its shell can place. As a shell opens it: joined, `~/gone/../there` would lose the folder that is gone. */
function placesOf(word: string, windows: boolean): string[] {
  if (!word.startsWith('~/')) {
    const path = windows ? onDrive(word) : word.startsWith('/') ? word : undefined;
    return path === undefined ? [] : [path];
  }
  if (!windows) return [`${homedir()}${word.slice(1)}`];
  // Git Bash reads `~` in HOME, else in the drive's own variables; PowerShell, in the profile.
  const { HOME, HOMEDRIVE = '', HOMEPATH = '' } = process.env;
  const homes = [homedir(), HOME, `${HOMEDRIVE}${HOMEPATH}`].flatMap((home) => (home ? [onDrive(home.replaceAll('\\', '/'))] : []));
  return homes.some((home) => home === undefined) ? [] : homes.map((home) => `${home}${word.slice(1)}`);
}

/**
 * Whether a command's first word, or the file a Node or a shell named there runs, plainly names a file that is gone or
 * cannot be run. A word that is no path is not judged, nor one this machine cannot place.
 */
export function plainlyGone(first: string, second: string, windows = WINDOWS): boolean {
  const gone = (word: string, mode: number, endings: readonly string[], node = false): boolean => {
    const places = placesOf(word, windows).map((place) => (node ? resolve(place) : place));
    return places.length > 0 && !places.some((place) => (node && isFolder(real(place) ?? place)) || endings.some((ending) => usable(`${place}${ending}`, windows ? constants.F_OK : mode)));
  };
  if (gone(first, constants.X_OK, windows ? ['', '.exe', '.cmd', '.bat', '.com', '.ps1'] : [''])) return true;
  const isPath = /^~?\//.test(first) || (windows && onDrive(first) !== undefined);
  const named = isPath ? basename(first) : first;
  const program = windows ? named.toLowerCase().replace(/\.exe$/, '') : named;
  if (!INTERPRETER.test(program)) return false;
  // A Node finds `line.js` by `line`, and what a folder holds by the folder; `gone/../line.js` it puts together first.
  return program === 'node' ? gone(second, constants.R_OK, ['', '.js', '.json', '.node'], true) : gone(second, constants.R_OK, ['']);
}

/**
 * A command of the user's own. It is never `ok`: whether it works is for a shell to say, and doctor runs none. What
 * can be seen to be broken is `fail`. For that it is read as words only when it is {@link PLAIN} ones (a
 * `NAME=value` before them is passed over): then the file it runs, and the file a Node or a shell runs, are
 * looked for as written, and a bare `claudinho` as `init`'s own is, unless the command has a PATH of its own. A first
 * word that is neither a path nor a Node's or a shell's bare name says nothing of the next one. The rest is `off`, not
 * checked. Nothing of the command is printed, its file's path included: it can carry anything.
 */
function ownCommand(id: 'claude' | 'cursor', command: string, init: string, cli: string | undefined, t: Translator): DoctorRow {
  const words = PLAIN.test(command) ? command.split(/[ \t]+/).filter(Boolean) : [];
  let ownPath = false;
  while (/^[A-Za-z_]\w*=/.test(words[0] ?? '')) ownPath = words.shift()?.startsWith('PATH=') || ownPath;
  const [first = '', second = ''] = words;
  if (first === 'claudinho' && cli === undefined && !ownPath) return noCli(id, runs(DEFAULT_PROMPT_COMMAND, t), t);
  if (plainlyGone(first, second)) return { id, status: 'fail', says: [t('doctor.own.gone')], fix: setUp(init, cli !== undefined, t) };
  return { id, status: 'off', says: [t('doctor.own.command'), t('doctor.own.notRun')] };
}

/** Claude Code's row: what is set up there, unless one setting turns all of it off. */
function claude(input: DoctorInput, cli: string | undefined): DoctorRow {
  const row = claudeSetUp(input, cli);
  const path = claudeSettingsPath();
  const look = lookAtSettings(path);
  if (row.status !== 'ok' || look.kind !== 'read' || look.settings.disableAllHooks !== true) return row;
  return { id: row.id, status: 'warn', says: [input.t('doctor.claude.disabled')], fix: { text: input.t('doctor.fix.disabled', { path: shown(path) }) } };
}

function claudeSetUp({ t }: DoctorInput, cli: string | undefined): DoctorRow {
  const id = 'claude';
  const path = claudeSettingsPath();
  const look = lookAtSettings(path);
  if (look.kind !== 'read') return refusedSettings(id, look, path, cli !== undefined, t) as DoctorRow;
  const { settings, there } = look;
  const hooks = promptHooks(settings);
  if (hooks === undefined) return { id, status: 'warn', says: [t('doctor.settings.hooks'), shown(path)], fix: again(t('doctor.fix.settings'), cli !== undefined) };
  const line = statusLineIn(settings);
  // Exactly the entry `init claude` writes: any field more can keep it from running (`if`, `args`), or change how it does.
  const isOurs = (h: Record<string, unknown>): boolean => h.type === 'command' && h.command === HOOK_COMMAND && Object.keys(h).length === 2;
  const ourHook = hooks.some(isOurs);
  // `init claude` leaves one of the user's own beside its own: that one is still there to be said.
  const ownHook = hooks.some((h) => !isOurs(h) && RUNS_CLAUDINHO.test(wordsOf(h).join(' ')));
  const plugins = settings.enabledPlugins;
  // Whatever the marketplace that installed it is named.
  const plugin = plugins !== null && typeof plugins === 'object' && Object.entries(plugins).some(([key, on]) => key.startsWith('claudinho@') && on === true);

  if (plugin) {
    const run = findCli(everyFolder());
    if (run === undefined) return inProject(id, t('doctor.runs.plugin'), t) ?? { id, status: 'fail', says: [t('doctor.claude.pluginNoCli')], fix: { command: install() } };
    const pkg = packageOf(run);
    if (pkg && tooOldForPlugin(pkg.version)) {
      return { id, status: 'fail', says: [t('doctor.claude.pluginOldCli', { version: pkg.version })], fix: { command: pkg.update } };
    }
    const undo: Fix = { command: typed('claudinho init plugin', cli !== undefined) };
    if (line.kind === 'ours') return { id, status: 'warn', says: [t('doctor.claude.twice')], fix: undo };
    // `init plugin` leaves a command it did not write, so it is not the fix of one.
    if (line.kind === 'own') return { id, status: 'warn', says: [t('doctor.claude.twiceOwn')], fix: { text: t('doctor.fix.statusLine', { path: shown(path) }) } };
    if (ourHook || ownHook) {
      return { id, status: 'warn', says: [t('doctor.claude.hookTwice')], fix: hooks.some(isInitHook) ? undo : { text: t('doctor.fix.hook', { path: shown(path) }) } };
    }
    return { id, status: 'ok', says: [t('doctor.claude.plugin')] };
  }
  const init = typed('claudinho init claude', cli !== undefined);
  // Before a line of the user's own: that one can run another way, the hook cannot.
  if ((line.kind === 'ours' || ourHook) && cli === undefined) return noCli(id, runs(line.kind === 'ours' ? DEFAULT_PROMPT_COMMAND : HOOK_COMMAND, t), t);
  if (line.kind === 'own') return ownCommand(id, line.command, 'claudinho init claude', cli, t);
  if (line.kind === 'ours') {
    if (ownHook) return { id, status: 'off', says: [t('doctor.cursor.on'), t('doctor.own.hook'), t('doctor.own.notRun')] };
    return ourHook ? { id, status: 'ok', says: [t('doctor.claude.both')] } : { id, status: 'warn', says: [t('doctor.claude.noHook')], fix: { command: init } };
  }
  if (ownHook) return { id, status: 'off', says: [t('doctor.own.hook'), t('doctor.own.notRun')] };
  if (ourHook) {
    // Beside another program's status line the hook alone is a choice: `init claude` would replace that line.
    return line.kind === 'none'
      ? { id, status: 'warn', says: [t('doctor.claude.noLine')], fix: { command: init } }
      : { id, status: 'ok', says: [t('doctor.claude.hook')] };
  }
  if (line.kind === 'other') return { id, status: 'off', says: [t('doctor.otherLine')] };
  const found = there || existsSync(dirname(path)) || findProgram('claude', pathFolders()) !== undefined;
  return found ? { id, status: 'off', says: [t('doctor.notSetUp')], fix: setUp('claudinho init claude', cli !== undefined, t) } : { id, status: 'off', says: [t('doctor.notFound')] };
}

/** The full command for an editor that may not find nvm's Node: nvm's folders are on a terminal's PATH alone. */
function nvmCommand(cli: string): string | undefined {
  const home = `${homedir()}/`;
  // `~` stands for that folder alone, as a shell reads it: any other way there is left to the person.
  if (!cli.startsWith(`${home}.nvm/versions/node/`) || cli.includes('/../')) return undefined;
  const node = findProgram('node', [dirname(cli)]);
  const command = node && `~/${node.slice(home.length)} ~/${cli.slice(home.length)} prompt`;
  // So is a path that would need quoting.
  return command && /^[\w./~@+ -]+$/.test(command) && command.split(' ').length === 3 ? command : undefined;
}

function cursor({ t }: DoctorInput, cli: string | undefined): DoctorRow {
  const id = 'cursor';
  const path = cursorCliConfigPath();
  const look = lookAtSettings(path);
  if (look.kind !== 'read') return refusedSettings(id, look, path, cli !== undefined, t) as DoctorRow;
  const line = statusLineIn(look.settings);
  // The full command this row gives for nvm, as it gives it now, is not one of the user's own.
  if (line.kind === 'own' && cli !== undefined && line.command === nvmCommand(cli)) return { id, status: 'ok', says: [t('doctor.cursor.on')] };
  if (line.kind === 'own') return ownCommand(id, line.command, 'claudinho init cursor', cli, t);
  if (line.kind === 'ours') {
    if (cli === undefined) return noCli(id, runs(DEFAULT_PROMPT_COMMAND, t), t);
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

/** Whether two entries are one file, by its disk and its number there; undefined where the file system numbers none (it says 0). */
export function oneFile(one: FileId, other: FileId): boolean | undefined {
  return one.ino === 0n || other.ino === 0n ? undefined : one.dev === other.dev && one.ino === other.ino;
}
interface FileId {
  readonly dev: bigint;
  readonly ino: bigint;
}

/** Whether two paths are one file, however each is written: a disk can be mounted in two places, and a file have two names. */
function sameFile(a: string, b: string): boolean {
  try {
    return oneFile(statSync(a, { bigint: true }), statSync(b, { bigint: true })) ?? real(a) === real(b);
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
  const { CodexRejected, openCodexRpc } = await import('./codex/rpc');
  let look: ReturnType<typeof lookAtFooter>;
  try {
    const rpc = await openCodexRpc();
    try {
      look = lookAtFooter(await rpc.request('config/read', { includeLayers: true, cwd: process.cwd() }), rpc.info, codexRegistration());
    } catch (error) {
      // Codex's own file: with it unread, nothing is known of a footer.
      return error instanceof CodexRejected ? { id, status: 'warn', says: [t('doctor.codex.rejected')], fix: { text: t('doctor.fix.codexSettings') } } : silent;
    } finally {
      await rpc.close();
    }
  } catch {
    // It did not start a session, or refused to.
    return silent;
  }
  if (look.kind === 'unreadable') return silent;
  // `init codex` refuses before it writes, and says which setting, or that Codex is too old. Where it would refuse with
  // the entry deleted too, that comes first: nobody deletes what cannot be written again.
  const why: Fix = { command: init, note: t('doctor.fix.why') };
  if (look.kind === 'none') {
    if (look.refused) return { id, status: 'warn', says: [t('doctor.codex.blocked')], fix: why };
    return { id, status: 'off', says: [t('doctor.notSetUp')], fix: setUp('claudinho init codex', cli !== undefined, t) };
  }
  const file = shown(look.file);
  // `init codex` refuses an entry that is not its own: one that works for its owner is theirs to replace.
  const replace: Fix = look.refused ? why : { text: t('doctor.fix.codexReplace', { file }), command: init };
  if (look.kind === 'foreign') return { id, status: 'warn', says: [t('doctor.codex.foreign')], fix: replace };
  const { command, script } = look;
  const anew: Fix = look.refused ? why : { text: t('doctor.fix.codexEntry', { file }), command: init };
  const nodeRuns = isAbsolute(command) ? usable(command, constants.X_OK) : findProgram(command, pathFolders()) !== undefined;
  if (!nodeRuns) return { id, status: 'fail', says: [t('doctor.codex.noNode')], fix: anew };
  if (!usable(script, constants.R_OK)) return { id, status: 'fail', says: [t('doctor.codex.noCli')], fix: anew };
  if (look.blocked) return { id, status: 'warn', says: [t('doctor.codex.blocked')], fix: look.ours ? why : replace };
  const installed = cli && real(cli);
  const pkg = cli && packageOf(cli)?.folder;
  const mine = [codexRegistration().args[0], ...(installed ? [join(dirname(installed), 'codex-footer.js')] : []), ...(pkg ? [join(pkg, 'dist', 'codex-footer.js')] : [])];
  // Judged only against a provider that is there: a program that does not say where its package is leaves none.
  const known = mine.filter((path): path is string => path !== undefined && existsSync(path));
  if (known.length > 0 && !known.some((path) => sameFile(path, script))) return { id, status: 'warn', says: [t('doctor.codex.other')], fix: replace };
  if (look.unfinished) return { id, status: 'warn', says: [t('doctor.codex.incomplete')], fix: look.ours ? { command: init } : replace };
  return { id, status: 'ok', says: [t('doctor.codex.on')] };
}

/** Every row: the four read here, at once, and Codex's, which waits for Codex (at most its session's 15 seconds). */
export function doctorChecks(input: DoctorInput): { here: DoctorRow[]; codex: () => Promise<DoctorRow> } {
  const cli = findCli(installFolders());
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

/** A row for a program: what it says on one line, what to type when there is something, and the remark on that. */
export function doctorJson({ id, status, says, fix }: DoctorRow): { id: string; status: DoctorStatus; message: string; fix?: string; note?: string } {
  const message = says.reduce((said, next) => `${said}${said.endsWith(':') || next.startsWith('(') ? ' ' : '; '}${next}`);
  const line = [fix?.text, fix?.command, fix?.after && `(${fix.after})`].filter(Boolean).join(' ');
  return { id, status, message, ...(line ? { fix: line } : {}), ...(fix?.note ? { note: fix.note } : {}) };
}

/** Where what a row says starts. */
const TEXT_COLUMN = 18;
/** The widest it prints, whatever the terminal. */
const MAX_WIDTH = 80;
/** Stands for a space inside backticks, or before a French colon or semicolon, while a text is wrapped: no line breaks there. */
const HELD = '\uE000';

const wrapped = (text: string, width: number): string[] =>
  wrap(text.replace(/`[^`]*`| (?=[:;])/g, (held) => held.replaceAll(' ', HELD)), width).map((l) => l.replaceAll(HELD, ' '));

function fixLines(fix: Fix, width: number): string[] {
  const lines = fix.text ? wrapped(fix.text, width - 2) : [];
  /** On the last line when it fits beside it, else `alone`: whole, unless told otherwise. */
  const add = (part: string, gap: string, alone = [part]): void => {
    const last = lines.at(-1);
    if (last !== undefined && displayWidth(last + gap + part) + 2 <= width) lines[lines.length - 1] = last + gap + part;
    else lines.push(...alone);
  };
  if (fix.command) add(fix.command, ' ');
  if (fix.after) add(`(${fix.after})`, '   ');
  // A remark is words, not something to type: it is wrapped.
  if (fix.note) add(`(${fix.note})`, '   ', wrapped(`(${fix.note})`, width - 2));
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
    if (row.status === 'off' && body.length === 1 && fix.length === 1 && !row.fix.after && !row.fix.note && displayWidth(beside) <= width) body[0] = beside;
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
