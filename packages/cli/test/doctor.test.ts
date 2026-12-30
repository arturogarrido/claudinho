/**
 * `claudinho doctor`: is Claudinho set up right on this machine, and what to
 * type when it is not. Held here: what each row says in each state it can
 * tell, its mark (`✓` set up, with nothing wrong seen, `!` look at it, `✗` was set up and is broken, `-`
 * not set up), the exit (of its rows, nonzero only with a `✗`), and what it must never do:
 * change a file, ask the network, start a refresher, print the home folder or
 * what an editor's settings run, or say a thing it cannot know.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DISCLAIMER, displayWidth } from '@claudinho/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock('../src/codex/rpc', async (original) => ({ ...(await original<typeof import('../src/codex/rpc')>()), openCodexRpc: rpc.open }));
const setup = vi.hoisted(() => ({ registration: vi.fn() }));
vi.mock('../src/codex/setup', async (original) => ({ ...(await original<typeof import('../src/codex/setup')>()), codexRegistration: setup.registration }));
const installed = vi.hoisted(() => ({ ask: vi.fn(), footer: vi.fn(), setup: vi.fn() }));
vi.mock('../src/installed', async (original) => ({ ...(await original<typeof import('../src/installed')>()), askVersion: installed.ask, askFooter: installed.footer, askSetup: installed.setup }));
vi.mock('node:child_process', async (original) => {
  const real = await original<typeof import('node:child_process')>();
  return { ...real, spawn: vi.fn(() => ({ unref: vi.fn(), on: vi.fn() })) };
});
import { spawn } from 'node:child_process';
import { CACHE_VERSION, cachePath, claimLock, releaseLock, writeBackoffNote } from '../src/cache';
import { CodexRejected, REPLY_BYTES, REPLY_LIMIT } from '../src/codex/rpc';
import { runRefresh } from '../src/refresh';
import { CODEX_ENV } from '../src/codex/setup';
import { cmdDoctor, cmdPrompt } from '../src/commands';
import { resolveConfig, type RawGlobalOpts } from '../src/config';
import { oneFile, plainlyGone } from '../src/doctor';
import { tilde } from '../src/home';
import { makeT } from '../src/i18n';
import { initPlugin } from '../src/install';

const NOW = new Date('2026-12-28T20:00:00.000Z');
const ago = (min: number): string => new Date(NOW.getTime() - min * 60_000).toISOString();
const WIN = process.platform === 'win32';
const CLI = fileURLToPath(new URL('../dist/index.js', import.meta.url));

const ENV = ['HOME', 'USERPROFILE', 'PATH', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'CODEX_HOME', 'LANG', 'CLAUDINHO_LANG', 'CLAUDINHO_TZ', 'CLAUDINHO_TEAM', 'CLAUDINHO_COMPETITION', 'CLAUDINHO_SOURCE', 'APPDATA', 'LOCALAPPDATA', 'CLAUDINHO_VERSION'] as const;
const saved: Record<string, string | undefined> = {};
let root: string;
let home: string;
let bin: string;
let writes: string[] = [];
const outSpy = vi.spyOn(process.stdout, 'write');
const errSpy = vi.spyOn(process.stderr, 'write');
const fetchSpy = vi.spyOn(globalThis, 'fetch');

/** A file under a folder, its parents made. */
function put(path: string, text: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}
/** A program of that name in a folder, as an installer leaves one there. */
function program(name: string, folder = bin): string {
  const path = put(join(folder, WIN ? `${name}.cmd` : name), '#!/bin/sh\n');
  if (!WIN) chmodSync(path, 0o755);
  return path;
}
/** A script of the user's own, one that may be run. */
function script(path: string): string {
  put(path, '#!/bin/sh\n');
  chmodSync(path, 0o755);
  return path;
}
const claudeSettings = (value: unknown): string => put(join(home, '.claude', 'settings.json'), typeof value === 'string' ? value : JSON.stringify(value));
const cursorSettings = (value: unknown): string => put(join(home, '.cursor', 'cli-config.json'), typeof value === 'string' ? value : JSON.stringify(value));
const follow = (value: unknown): string => put(join(home, '.config', 'claudinho', 'config.json'), typeof value === 'string' ? value : JSON.stringify(value));
/** A snapshot of one competition, as the refresher writes one. */
function snapshot(competition: string, rest: Record<string, unknown> = {}): void {
  put(cachePath('espn', competition), JSON.stringify({ version: CACHE_VERSION, updatedAt: ago(28), live: [], degraded: false, source: 'espn', competition, ...rest }));
}
const LIGA = { version: 1, competition: 'mex.1', team: { id: 'espn:219', code: 'GDL', name: 'Guadalajara' } };
const ALSO = [
  { competition: 'eng.1', team: { id: 'espn:367', code: 'TOT', name: 'Tottenham Hotspur' } },
  { competition: 'esp.1', team: { id: 'espn:97', code: 'OSA', name: 'Osasuna' } },
];
const STATUS = { type: 'command', command: 'claudinho prompt' };
const HOOK = { UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'claudinho hook' }] }] };
const PLUGIN = { 'claudinho@claudinho': true };

/** Codex installed, answering `config/read` with this footer entry (none: nothing registered) and this feature flag. */
function codex(entry?: Record<string, unknown>, more: { feature?: boolean; userAgent?: string; project?: unknown; bytes?: number } = {}): { request: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> } {
  program('codex');
  const file = join(home, '.codex', 'config.toml');
  const config = { features: { tui_extensions_statusline: more.feature ?? true }, ...(entry ? { mcp_servers: { 'claudinho-footer': entry } } : {}) };
  const request = vi.fn(async () => ({ layers: [{ name: { type: 'user', file, profile: null }, version: 'v1', config }, ...(more.project ? [{ name: { type: 'project' }, version: 'v1', config: more.project }] : [])], ...(more.bytes ? { [REPLY_BYTES]: more.bytes } : {}) }));
  const close = vi.fn(async () => {});
  rpc.open.mockResolvedValue({ request, close, info: { userAgent: more.userAgent ?? 'codex/0.174.0 (x)' } });
  return { request, close };
}
/** What this installation registers, its two paths being files that exist. */
type Entry = { command: string; args: string[]; env_vars: string[]; enabled: boolean };
const once = (path: string): string => (existsSync(path) ? path : put(path, ''));
function runnable(path: string): string {
  chmodSync(path, 0o755);
  return path;
}
/** The package a program or a provider of ours is in. */
const ours = (folder: string): string => (existsSync(join(folder, 'package.json')) ? '' : put(join(folder, 'package.json'), JSON.stringify({ name: '@claudinho/cli' })));
function registered(): Entry {
  ours(join(root, 'cli'));
  return { command: runnable(once(join(root, 'cli', 'bin', WIN ? 'node.exe' : 'node'))), args: [once(join(root, 'cli', 'dist', 'codex-footer.js'))], env_vars: [...CODEX_ENV], enabled: true };
}

interface Row { id: string; status: string; message: string; fix?: string; note?: string }
async function run(opts: RawGlobalOpts = {}): Promise<{ text: string; ok: boolean }> {
  writes = [];
  const cfg = resolveConfig(opts);
  const ok = await cmdDoctor({ cfg, t: makeT(cfg.lang), now: NOW });
  return { text: writes.join(''), ok };
}
async function rows(opts: RawGlobalOpts = {}): Promise<Record<string, Row> & { all: { ok: boolean; line: string | null; checks: Row[] } }> {
  const { text } = await run({ ...opts, json: true });
  const all = JSON.parse(text) as { ok: boolean; line: string | null; checks: Row[] };
  return Object.assign(Object.fromEntries(all.checks.map((c) => [c.id, c])), { all }) as never;
}
/** Every file under a folder with its bytes and its times, to prove none changed. */
function tree(dir: string): string[] {
  return readdirSync(dir, { recursive: true }).map(String).sort().map((name) => {
    const path = join(dir, name);
    const s = statSync(path, { throwIfNoEntry: false });
    return `${name} ${s?.isFile() ? `${s.mtimeMs} ${readFileSync(path, 'utf8')}` : 'dir'}`;
  });
}

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'cdoctor-'))); // on Windows, its long name
  home = join(root, 'arturo-home');
  bin = join(root, 'bin');
  mkdirSync(home);
  mkdirSync(bin);
  for (const k of ENV) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  process.env.PATH = bin;
  process.env.XDG_CONFIG_HOME = join(home, '.config');
  process.env.XDG_CACHE_HOME = join(home, '.cache');
  process.env.CLAUDINHO_VERSION = '0.19.0';
  outSpy.mockImplementation((s) => writes.push(String(s)) > 0);
  errSpy.mockImplementation(() => true);
  fetchSpy.mockRejectedValue(new Error('doctor asked the network'));
  vi.mocked(spawn).mockClear();
  installed.ask.mockReset();
  installed.ask.mockResolvedValue({ version: '0.19.0' });
  installed.footer.mockReset();
  // A footer answers as the program beside it does, unless a case says other.
  installed.footer.mockImplementation((node: string, script: string, folders: string[]) => installed.ask(join(dirname(existsSync(script) ? realpathSync(script) : script), 'index.js'), folders, { node }));
  installed.setup.mockReset();
  installed.setup.mockResolvedValue({ version: 'printed' });
  rpc.open.mockReset();
  rpc.open.mockRejectedValue(new Error('Could not start Codex.'));
  setup.registration.mockImplementation(registered);
});
afterEach(() => {
  outSpy.mockReset();
  errSpy.mockReset();
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  rmSync(root, { recursive: true, force: true });
});

describe('a machine where everything works', () => {
  beforeEach(() => {
    program('claudinho');
    follow({ ...LIGA, also: ALSO });
    for (const slug of ['mex.1', 'eng.1', 'esp.1']) snapshot(slug, { schedule: { index: [], updatedAt: ago(28), attemptedAt: ago(28), failures: 0, complete: true } });
    claudeSettings({ enabledPlugins: PLUGIN });
    cursorSettings({ statusLine: { type: 'command', command: '~/.cursor/claudinho-dev-prompt.sh' } });
    script(join(home, '.cursor', 'claudinho-dev-prompt.sh'));
    codex(registered());
  });

  it('prints the checklist whole, and exits 0', async () => {
    const { text, ok } = await run();
    expect(ok).toBe(true);
    const lines = text.split('\n');
    expect(lines[1]).toMatch(/^ {2}Claudinho \S+ · Node \d+\.\d+\.\d+ · \S+$/);
    expect(lines.slice(3).join('\n')).toBe(
      [
        '  ✓ Following     Liga MX, with Guadalajara',
        '                  also Tottenham Hotspur (Premier League), Osasuna (LALIGA)',
        '  ✓ Scores        fixtures read from ESPN 28 min ago',
        '  ✓ Claude Code   the plugin is on',
        '  - Cursor CLI    a command of your own runs Claudinho',
        '                  (doctor does not run it)',
        '  ✓ Codex CLI     the footer is set up',
        '',
        '  Status line now: ⚽ —',
        '',
        '  No problems found.',
        '',
        DISCLAIMER,
        '',
      ].join('\n'),
    );
  });

  it('only reads: no file changed, nothing asked of the network, no refresher started, the installed Claudinho asked for its version and Codex for its settings alone, and let go', async () => {
    const { request, close } = codex(registered());
    const before = tree(root);
    await run();
    expect(tree(root)).toEqual(before);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(vi.mocked(spawn)).not.toHaveBeenCalled();
    expect(installed.ask.mock.calls.map(([path]) => path)).toEqual([join(bin, WIN ? 'claudinho.cmd' : 'claudinho'), join(root, 'cli', 'dist', 'index.js')]);
    expect(request.mock.calls.map(([method]) => method)).toEqual(['config/read']);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('shows the line `prompt` prints, a live score included, and starts nothing where `prompt` starts a refresher', async () => {
    const side = (id: string, code: string, name: string) => ({ id: `espn:${id}`, code, name });
    const at = ago(0.1);
    snapshot('eng.1', {
      updatedAt: at,
      liveComplete: true,
      live: [{ id: '900002', stage: 'REGULAR', kickoff: ago(50), venue: 'x', home: side('367', 'TOT', 'Tottenham Hotspur'), away: side('363', 'CHE', 'Chelsea'), status: 'LIVE', minute: 50, score: { home: 2, away: 1 }, updatedAt: at }],
      schedule: { index: [], updatedAt: at, attemptedAt: at, failures: 0, complete: true },
    });
    rmSync(cachePath('espn', 'esp.1')); // never read: a read is due
    const { all } = await rows();
    expect(vi.mocked(spawn)).not.toHaveBeenCalled();
    expect(all.line).toMatch(/TOT.*2–1.*CHE/);
    expect((await run()).text).toContain(`  Status line now: ${all.line}\n`);
    writes = [];
    const cfg = resolveConfig({});
    cmdPrompt({ cfg, t: makeT(cfg.lang), now: NOW }, { cursor: undefined }); // given, so standard input is not read: on Windows that waits for ever
    expect(writes.join('')).toBe(`${all.line}\n`);
    expect(vi.mocked(spawn)).toHaveBeenCalledTimes(1);
  });

  it('`--json` says the same: the versions, every row in order, the status line', async () => {
    const { all } = await rows();
    expect(all).toMatchObject({ ok: true, disclaimer: DISCLAIMER, node: process.versions.node, platform: process.platform, line: '⚽ —' });
    expect(all.checks.map((c) => [c.id, c.status])).toEqual([['following', 'ok'], ['scores', 'ok'], ['claude', 'ok'], ['cursor', 'off'], ['codex', 'ok']]);
    for (const c of all.checks) expect(Object.keys(c).every((k) => ['id', 'status', 'message', 'fix'].includes(k)), c.id).toBe(true);
  });
});

describe('just installed', () => {
  it('nothing is a problem: every row is `-`, the next step is said, and it exits 0', async () => {
    program('claudinho');
    program('claude');
    const { text, ok } = await run();
    expect(ok).toBe(true);
    expect(text).toContain('  - Following     nothing yet\n                  → claudinho follow premier-league   (--list shows all 16)');
    expect(text).toContain('  - Scores        nothing read yet');
    expect(text).toContain('  - Claude Code   not set up   → claudinho init claude');
    expect(text).toContain('  - Cursor CLI    not found');
    expect(text).toContain('  - Codex CLI     not found');
    expect(text).toContain('  No problems found. Next: choose what to follow.');
    expect(text).not.toContain('Status line now');
    expect((await rows()).all.line).toBeNull();
  });

  it('run through npx (no installed `claudinho`), every line it gives can be typed', async () => {
    program('claudinho', join(root, '_npx', 'abc', 'node_modules', '.bin'));
    process.env.PATH = [join(root, '_npx', 'abc', 'node_modules', '.bin'), bin].join(delimiter);
    program('claude');
    const { following, claude } = await rows();
    expect(following?.fix).toBe('npx -y @claudinho/cli@latest follow premier-league');
    expect(claude?.fix).toBe('npm i -g @claudinho/cli (then: claudinho init claude)');
    expect((await run()).text).toContain('→ npm i -g @claudinho/cli   (then: claudinho init claude)');
  });
});

describe('Following', () => {
  it('the environment that wins over the saved choice is `!`, naming both', async () => {
    follow(LIGA);
    process.env.CLAUDINHO_COMPETITION = 'champions-league';
    const { following } = await rows();
    expect(following).toMatchObject({ status: 'warn', message: 'Champions League: CLAUDINHO_COMPETITION is set, and it wins over your saved choice (Liga MX, with Guadalajara)' });
  });
  it('the environment naming the saved competition is `!` only while it hides extra teams', async () => {
    process.env.CLAUDINHO_COMPETITION = 'liga-mx';
    follow(LIGA);
    expect((await rows()).following?.status).toBe('ok');
    follow({ ...LIGA, also: ALSO });
    const { following } = await rows();
    expect(following?.status).toBe('warn');
    expect(following?.message).toContain('Osasuna (LALIGA)');
  });
  it('the environment with nothing saved is what is followed', async () => {
    process.env.CLAUDINHO_COMPETITION = 'laliga';
    expect((await rows()).following).toMatchObject({ status: 'ok', message: 'LALIGA; CLAUDINHO_COMPETITION chooses it' });
  });
  it('a value that is no competition is `✗`, with the nearest one', async () => {
    process.env.CLAUDINHO_COMPETITION = 'premier';
    expect((await rows()).following).toEqual({ id: 'following', status: 'fail', message: 'CLAUDINHO_COMPETITION is "premier", which is no competition', fix: 'unset it, or use premier-league' });
    process.env.CLAUDINHO_COMPETITION = 'zzzzzz';
    expect((await rows()).following?.fix).toBe('unset it');
  });
  it.each([
    ['not JSON', '{', /cannot be read as JSON/],
    ['another version', JSON.stringify({ version: 2, competition: 'eng.1' }), /version/],
    ['no competition it knows', JSON.stringify({ version: 1, competition: 'nope' }), /names no competition/],
  ])('a saved choice that is lost (%s) is `✗`, with the file and the command that writes it again', async (_label, text, said) => {
    follow(text);
    const { following, all } = await rows();
    expect(following).toMatchObject({ status: 'fail', fix: 'npx -y @claudinho/cli@latest follow premier-league' });
    expect((await run()).text).toContain('(or the one you followed; it writes the file again)\n');
    expect(following?.message).toMatch(said);
    expect(following?.message).toContain(join('~', '.config', 'claudinho', 'config.json'));
    expect(all.ok).toBe(false);
  });
  it.skipIf(WIN)('a config file that is a link, or a folder, is `✗` too', async () => {
    mkdirSync(join(home, '.config', 'claudinho'), { recursive: true });
    symlinkSync(join(root, 'elsewhere.json'), join(home, '.config', 'claudinho', 'config.json'));
    expect((await rows()).following?.message).toMatch(/link/);
    rmSync(join(home, '.config', 'claudinho', 'config.json'));
    mkdirSync(join(home, '.config', 'claudinho', 'config.json'));
    expect((await rows()).following).toMatchObject({ status: 'fail', fix: 'it is a folder: delete it, then run: npx -y @claudinho/cli@latest follow premier-league' });
  });
  it('CLAUDINHO_TEAM over a saved team is `!`, and so is one that names no team; with no saved team it is said, and works', async () => {
    follow(LIGA);
    process.env.CLAUDINHO_TEAM = 'AME';
    let { following } = await rows();
    expect(following?.status).toBe('warn');
    expect(following?.message).toBe('Liga MX; CLAUDINHO_TEAM is set, and it wins over the saved team while it is.');
    process.env.CLAUDINHO_TEAM = ' ';
    ({ following } = await rows());
    expect(following?.status).toBe('warn');
    process.env.CLAUDINHO_TEAM = 'AME';
    follow({ version: 1, competition: 'mex.1' });
    ({ following } = await rows());
    expect(following?.status).toBe('ok');
  });
  it('a saved choice that is lost is said while the environment hides it', async () => {
    follow('{');
    process.env.CLAUDINHO_COMPETITION = 'premier-league';
    const { following } = await rows();
    expect(following?.status).toBe('warn');
    expect(following?.message).toMatch(/^Premier League; .*cannot be read as JSON/);
    expect(following?.fix).toMatch(/follow premier-league$/);
  });
  it.skipIf(WIN || process.getuid?.() === 0)('a config folder that cannot be written needs the permission first', async () => {
    const dir = dirname(follow('{'));
    chmodSync(dir, 0o500);
    try {
      expect((await rows()).following).toMatchObject({ status: 'fail', fix: 'give your user permission to write in its folder, then run: npx -y @claudinho/cli@latest follow premier-league' });
    } finally {
      chmodSync(dir, 0o700);
    }
  });
  it.skipIf(WIN)('a config folder nobody may enter, or a file in its place, is said, never thrown, and no home folder with it', async () => {
    const dir = dirname(follow('{'));
    if (process.getuid?.() !== 0) {
      chmodSync(dir, 0o000);
      try {
        const { following, all } = await rows();
        expect(following).toMatchObject({ status: 'fail', message: expect.stringContaining('~/.config/claudinho/config.json') });
        expect(all.checks).toHaveLength(5);
      } finally {
        chmodSync(dir, 0o700);
      }
    }
    rmSync(dir, { recursive: true });
    put(dir, '');
    expect((await rows()).following).toEqual({ id: 'following', status: 'warn', message: 'nothing yet, and a choice could not be saved: ~/.config/claudinho', fix: 'it is not a folder, or it is a link to nothing: delete it or move it away' });
    // The variable is blamed only for a place it names, or one it needs; and not where that file is in the way without it too.
    const elsewhere = put(join(home, 'a-file'), '');
    for (const [place, fix] of [[elsewhere, 'XDG_CONFIG_HOME names that place, and it is no folder: correct it or unset it'], [dir, 'it is not a folder, or it is a link to nothing: delete it or move it away']] as const) {
      for (const at of [place, join(place, 'deeper')]) {
        process.env.XDG_CONFIG_HOME = at;
        expect((await rows()).following?.fix, at).toBe(fix);
      }
    }
  });
  it.skipIf(WIN)('a config path too long to look at is said, never thrown', async () => {
    // Its folder's path fits the system's bound, and the file's does not.
    const bound = (process.platform === 'linux' ? 4096 : 1024) - 6 - '/claudinho'.length;
    let folder = home;
    while (bound - folder.length > 202) folder = join(folder, 'n'.repeat(100));
    process.env.XDG_CONFIG_HOME = join(folder, 'n'.repeat(bound - folder.length - 1));
    const { following, all } = await rows();
    expect(following).toMatchObject({ status: 'warn', message: expect.stringMatching(/^nothing yet, and a choice could not be saved: ~\//), fix: 'XDG_CONFIG_HOME names a path that is too long: correct it or unset it' });
    expect(all.checks).toHaveLength(5);
    // The file fits there, and the one `follow` writes beside it first does not.
    process.env.XDG_CONFIG_HOME = join(folder, 'n'.repeat(bound - folder.length - 1 - '/config.json'.length));
    expect((await rows()).following).toMatchObject({ status: 'warn', message: expect.stringMatching(/^nothing yet, and a choice could not be saved: ~\//), fix: 'XDG_CONFIG_HOME names a path that is too long: correct it or unset it' });
    process.env.XDG_CACHE_HOME = join(folder, 'n'.repeat(bound - folder.length - 1));
    expect((await rows()).scores).toMatchObject({ status: 'fail', message: expect.stringMatching(/^the folder for the saved scores cannot be written: ~\//), fix: 'XDG_CACHE_HOME names a path that is too long: correct it or unset it' });
    // One name too long, in a folder that is there or in one still to be made.
    for (const place of [join(home, 'n'.repeat(300)), join(home, 'later', 'n'.repeat(300)), join(home, 'later', 'n'.repeat(300), 'deeper')]) {
      process.env.XDG_CONFIG_HOME = process.env.XDG_CACHE_HOME = place;
      const { following: choice, scores } = await rows();
      expect(choice, place).toMatchObject({ status: 'warn', fix: 'XDG_CONFIG_HOME names a path that is too long: correct it or unset it' });
      expect(scores, place).toMatchObject({ status: 'fail', fix: 'XDG_CACHE_HOME names a path that is too long: correct it or unset it' });
    }
    process.env.XDG_CONFIG_HOME = process.env.XDG_CACHE_HOME = join(home, 'later', 'n'.repeat(200));
    expect(await rows()).toMatchObject({ following: { status: 'off' }, scores: { status: 'off' } });
  });
  it.skipIf(WIN)('a link that goes round is the one named, never a folder below it; and a variable that says the usual place is not to be unset', async () => {
    const loop = join(home, 'loop');
    symlinkSync(loop, loop);
    process.env.XDG_CONFIG_HOME = process.env.XDG_CACHE_HOME = loop;
    expect(await rows()).toMatchObject({
      following: { status: 'warn', message: expect.stringMatching(/: ~\/loop$/), fix: 'XDG_CONFIG_HOME names that place, and it is no folder: correct it or unset it' },
      scores: { status: 'fail', message: expect.stringMatching(/: ~\/loop$/), fix: 'XDG_CACHE_HOME names that place, and it is no folder: correct it or unset it' },
    });
    for (const [variable, usual] of [['XDG_CONFIG_HOME', '.config'], ['XDG_CACHE_HOME', '.cache']] as const) {
      process.env[variable] = join(home, usual);
      symlinkSync(join(root, 'gone'), join(home, usual));
    }
    const fix = 'it is not a folder, or it is a link to nothing: delete it or move it away';
    expect(await rows()).toMatchObject({ following: { message: expect.stringMatching(/: ~\/\.config$/), fix }, scores: { message: expect.stringMatching(/: ~\/\.cache$/), fix } });
  });
  it.skipIf(WIN)('a name that ends with a backslash is a name', async () => {
    const at = put(join(home, 'archives\\'), '');
    process.env.XDG_CONFIG_HOME = join(at, 'config');
    process.env.XDG_CACHE_HOME = join(at, 'cache');
    expect(await rows()).toMatchObject({ following: { fix: expect.stringMatching(/^XDG_CONFIG_HOME names/) }, scores: { fix: expect.stringMatching(/^XDG_CACHE_HOME names/) } });
  });
  it('a variable is to be unset only where that mends it: what stands in the way of the place used without it is to go', async () => {
    const unset = (variable: string) => `${variable} names that place, and it is no folder: correct it or unset it`;
    const remove = 'it is not a folder, or it is a link to nothing: delete it or move it away';
    // A file where Claudinho's own folder goes, and the variable names it.
    for (const [variable, usual] of [['XDG_CONFIG_HOME', '.config'], ['XDG_CACHE_HOME', '.cache']] as const) process.env[variable] = put(join(home, usual, 'claudinho'), '');
    expect(await rows()).toMatchObject({ following: { fix: remove }, scores: { fix: remove } });
    if (!WIN) return;
    // There, the place used without it is the system's own, however its variable is written.
    for (const [app, local] of [['APPDATA', 'LOCALAPPDATA'], ['AppData', 'LocalAppData']] as const) {
      delete process.env.APPDATA;
      delete process.env.LOCALAPPDATA;
      process.env[app] = process.env[local] = join(root, 'appdata');
      expect(await rows(), app).toMatchObject({ following: { fix: unset('XDG_CONFIG_HOME') }, scores: { fix: unset('XDG_CACHE_HOME') } });
    }
    // A path with no drive is on the current one.
    const at = process.env.XDG_CONFIG_HOME as string;
    if (at.slice(0, 2).toLowerCase() === process.cwd().slice(0, 2).toLowerCase()) {
      process.env.XDG_CONFIG_HOME = at.slice(2);
      expect((await rows()).following?.fix).toBe(unset('XDG_CONFIG_HOME'));
    }
    // A drive that is not there.
    process.env.XDG_CONFIG_HOME = `${[...'QRTUVWXYZ'].find((drive) => !existsSync(`${drive}:\\`))}:\\config`;
    expect((await rows()).following?.fix).toBe(unset('XDG_CONFIG_HOME'));
    delete process.env.XDG_CONFIG_HOME;
    delete process.env.XDG_CACHE_HOME;
    expect(await rows()).toMatchObject({ following: { status: 'off' }, scores: { status: 'off' } });
  });
  it.skipIf(WIN)('the usual place is known however the variable writes it', async () => {
    symlinkSync(root, join(root, 'again'));
    const other = join(root, 'again', basename(home));
    for (const usual of ['.config', '.cache']) symlinkSync(join(root, 'gone'), join(home, usual));
    process.env.XDG_CONFIG_HOME = join(other, '.config');
    process.env.XDG_CACHE_HOME = join(other, '.cache');
    const remove = 'it is not a folder, or it is a link to nothing: delete it or move it away';
    expect(await rows()).toMatchObject({ following: { fix: remove }, scores: { fix: remove } });
    // Another link to nothing is not that one.
    symlinkSync(join(root, 'gone'), join(home, 'cfg'));
    process.env.XDG_CONFIG_HOME = join(home, 'cfg');
    expect((await rows()).following?.fix).toBe('XDG_CONFIG_HOME names that place, and it is no folder: correct it or unset it');
  });
  it.skipIf(WIN)('nothing followed yet, and a place where no choice can be saved: `!`, and that is what to mend first', async () => {
    program('claudinho');
    const dir = join(home, '.config', 'claudinho');
    mkdirSync(dirname(dir));
    symlinkSync(join(root, 'gone'), dir);
    expect((await rows()).following).toEqual({ id: 'following', status: 'warn', message: 'nothing yet, and a choice could not be saved: ~/.config/claudinho', fix: 'it is not a folder, or it is a link to nothing: delete it or move it away' });
    // Without the variable that link is in the way still.
    process.env.XDG_CONFIG_HOME = dir;
    expect((await rows()).following?.fix).toBe('it is not a folder, or it is a link to nothing: delete it or move it away');
    process.env.XDG_CONFIG_HOME = dirname(dir);
    rmSync(dir);
    symlinkSync(dir, dir);
    expect((await rows()).following?.fix).toBe('it is not a folder, or it is a link to nothing: delete it or move it away');
    rmSync(dir);
    expect((await rows()).following).toMatchObject({ status: 'off', message: 'nothing yet' });
    // While the environment chooses, nothing is to be saved.
    symlinkSync(join(root, 'gone'), dir);
    process.env.CLAUDINHO_COMPETITION = 'eng.1';
    expect((await rows()).following?.status).toBe('ok');
    delete process.env.CLAUDINHO_COMPETITION;
    rmSync(dir);
    if (process.getuid?.() === 0) return;
    chmodSync(dirname(dir), 0o500);
    try {
      expect((await rows()).following).toEqual({ id: 'following', status: 'warn', message: 'nothing yet, and a choice could not be saved: ~/.config', fix: 'give your user permission to write there, then run: claudinho follow premier-league' });
    } finally {
      chmodSync(dirname(dir), 0o700);
    }
  });
  it('a refused value never prints the home folder', async () => {
    process.env.CLAUDINHO_COMPETITION = home;
    process.env.CLAUDINHO_SOURCE = home;
    const { following, scores } = await rows();
    expect(following?.message).toBe('CLAUDINHO_COMPETITION is "~", which is no competition');
    expect(scores?.message).toBe('Unknown data source ~. Available: espn.');
    const said: string[] = [];
    errSpy.mockImplementation((s) => said.push(String(s)) > 0);
    process.env.CLAUDINHO_TZ = home;
    await rows({ lang: home });
    expect(said).toEqual([expect.stringContaining('language ~;'), expect.stringContaining('timezone ~;')]);
    await expect(run({ competition: home })).rejects.toThrow('"~"');
  });
  it('--competition answers for this command alone, and a value it does not know is the refusal every command gives', async () => {
    follow(LIGA);
    expect((await rows({ competition: 'laliga' })).following).toMatchObject({ status: 'ok', message: 'LALIGA; --competition chooses it, for this command only' });
    await expect(run({ competition: 'nope' })).rejects.toThrow(/nope/);
  });
});

describe('Scores', () => {
  const slice = (more: Record<string, unknown>) => ({ schedule: { index: [], attemptedAt: ago(5), failures: 0, complete: true, ...more } });
  beforeEach(() => follow(LIGA));

  it('several failed tries are `✗`, with their count, the last good one and the command that says what happened', async () => {
    snapshot('mex.1', slice({ failures: 4, updatedAt: ago(185) }));
    expect((await rows()).scores).toMatchObject({ status: 'fail', message: 'the last 4 tries to read the fixtures failed; the last good one was 3 h ago', fix: 'npx -y @claudinho/cli@latest today' });
  });
  it('none ever good says so', async () => {
    snapshot('mex.1', slice({ failures: 3 }));
    expect((await rows()).scores?.message).toBe('the last 3 tries to read the fixtures failed; none has worked yet');
  });
  it('one failed try is `!`', async () => {
    snapshot('mex.1', slice({ failures: 1, updatedAt: ago(70) }));
    expect((await rows()).scores).toMatchObject({ status: 'warn', message: 'the last try to read the fixtures failed; the last good one was 1 h ago' });
  });
  it("an extra team's competition that fails is said, by its name", async () => {
    follow({ ...LIGA, also: ALSO });
    snapshot('mex.1', slice({ updatedAt: ago(28) }));
    snapshot('eng.1', slice({ updatedAt: ago(28) }));
    snapshot('esp.1', slice({ failures: 2, updatedAt: ago(28) }));
    expect((await rows()).scores).toMatchObject({ status: 'fail', message: 'LALIGA: the last 2 tries to read the fixtures failed; the last good one was 28 min ago' });
  });
  it('while the real refresher asks, the tries are not judged: it counts one as failed before it asks; once it has failed it is', async () => {
    snapshot('mex.1', slice({ failures: 1, updatedAt: ago(70), attemptedAt: ago(30) }));
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    try {
      let during: ReturnType<typeof rows> | undefined;
      fetchSpy.mockImplementation(async () => {
        during ??= rows();
        await during;
        throw new Error('the network is down');
      });
      await runRefresh({ source: 'espn', competition: 'mex.1', now: NOW, jitterMs: 0 });
      expect((await during)?.scores).toMatchObject({ status: 'warn', message: 'a read of the fixtures began moments ago, so the last tries were not judged', fix: 'wait a minute, then run: npx -y @claudinho/cli@latest doctor' });
      expect((await rows()).scores).toMatchObject({ status: 'fail', message: expect.stringContaining('the last 2 tries') });
    } finally {
      vi.useRealTimers();
    }
  });
  it('nor while it asks of another competition: one lock serves them all, and no failure is hidden behind it', async () => {
    snapshot('mex.1', slice({ failures: 2, updatedAt: ago(70), attemptedAt: ago(1) }));
    const token = claimLock(NOW.getTime() - 3000);
    expect((await rows()).scores).toMatchObject({ status: 'warn', message: 'a read of the fixtures began moments ago, so the last tries were not judged' });
    // Of three counted, two did fail whoever holds the lock: that is said, and the exit with it.
    snapshot('mex.1', slice({ failures: 3, updatedAt: ago(70), attemptedAt: ago(1) }));
    const { scores, all } = await rows();
    expect(scores).toMatchObject({ status: 'fail', message: 'the last 2 tries to read the fixtures failed; the last good one was 1 h ago' });
    expect(all.ok).toBe(false);
    snapshot('mex.1', slice({ failures: 0, updatedAt: ago(1) }));
    expect((await rows()).scores?.status).toBe('ok');
    if (token) releaseLock(token);
    snapshot('mex.1', slice({ failures: 2, updatedAt: ago(70), attemptedAt: ago(1) }));
    claimLock(NOW.getTime() - 120_000); // a refresher that died holds none
    expect((await rows()).scores?.status).toBe('fail');
  });
  it('the command asks of the competition that failed: the one the flag chose too', async () => {
    snapshot('esp.1', slice({ failures: 3 }));
    expect((await rows({ competition: 'laliga' })).scores?.fix).toBe('npx -y @claudinho/cli@latest today --competition laliga');
    follow({ ...LIGA, also: ALSO });
    expect((await rows()).scores?.fix).toBe('npx -y @claudinho/cli@latest today --competition laliga');
    // To be asked again as it was asked: without the flag it would answer for another competition.
    snapshot('esp.1', slice({ failures: 1 }));
    claimLock(NOW.getTime());
    expect((await rows({ competition: 'laliga' })).scores?.fix).toBe('wait a minute, then run: npx -y @claudinho/cli@latest doctor --competition laliga');
    expect((await rows()).scores?.fix).toBe('wait a minute, then run: npx -y @claudinho/cli@latest doctor');
  });
  it("an extra team's read is said while the main competition has none", async () => {
    follow({ ...LIGA, also: ALSO });
    snapshot('eng.1', slice({ updatedAt: ago(3) }));
    expect((await rows()).scores).toMatchObject({ status: 'ok', message: 'Premier League: fixtures read from ESPN 3 min ago' });
  });
  it('a throttle is `!`, with the time it ends in the zone asked, whatever else is wrong; of any followed competition', async () => {
    follow({ ...LIGA, also: ALSO });
    snapshot('mex.1', slice({ failures: 4 }));
    writeBackoffNote('espn', 'eng.1', NOW.getTime() + 20 * 60_000, NOW.getTime());
    const { scores } = await rows({ tz: 'UTC' });
    expect(scores?.status).toBe('warn');
    expect(scores?.message.replace(/\u202f/g, ' ')).toBe('ESPN asked Claudinho to wait; it reads again after 8:20 PM');
  });
  it('a live read that just failed is `!`; one long past says nothing', async () => {
    snapshot('mex.1', { ...slice({ updatedAt: ago(28) }), degraded: true, updatedAt: ago(2) });
    expect((await rows()).scores).toMatchObject({ status: 'warn', message: 'the last read of the live scores failed, 2 min ago' });
    snapshot('mex.1', { ...slice({ updatedAt: ago(28) }), degraded: true, updatedAt: ago(300) });
    expect((await rows()).scores?.status).toBe('ok');
  });
  it('a snapshot no fixtures were read into, or of another format, is nothing read yet', async () => {
    snapshot('mex.1');
    expect((await rows()).scores).toEqual({ id: 'scores', status: 'off', message: 'nothing read yet' });
    snapshot('mex.1', { version: 1 });
    expect((await rows()).scores?.status).toBe('off');
  });
  it("the World Cup's fixtures are bundled: it never says when they were read", async () => {
    follow({ version: 1, competition: 'fifa.world' });
    snapshot('fifa.world');
    expect((await rows()).scores).toEqual({ id: 'scores', status: 'ok', message: "the World Cup's fixtures come with Claudinho" });
  });
  it('a source that does not exist is `✗`', async () => {
    process.env.CLAUDINHO_SOURCE = 'nope';
    expect((await rows()).scores).toMatchObject({ status: 'fail', message: 'Unknown data source nope. Available: espn.', fix: 'unset CLAUDINHO_SOURCE' });
    delete process.env.CLAUDINHO_SOURCE;
    const { scores } = await rows({ source: 'nope' });
    expect(scores?.status).toBe('fail');
    expect(scores?.fix).toBeUndefined();
  });
  it.skipIf(WIN)('a file, or a link to nothing, in the cache folder\'s place is named, to be moved: no permission helps', async () => {
    delete process.env.XDG_CACHE_HOME;
    const at = async (path: string) => {
      expect((await rows()).scores).toMatchObject({ status: 'fail', message: `the folder for the saved scores cannot be written: ${path}`, fix: 'it is not a folder, or it is a link to nothing: delete it or move it away' });
      rmSync(join(home, '.cache'), { recursive: true });
    };
    symlinkSync(join(root, 'gone'), join(home, '.cache'));
    await at('~/.cache');
    chmodSync(put(join(home, '.cache'), ''), 0o755);
    await at('~/.cache');
    chmodSync(put(join(home, '.cache', 'claudinho'), ''), 0o755);
    await at('~/.cache/claudinho');
    // The place a variable names can be anyone's file: the variable is what to correct.
    process.env.XDG_CACHE_HOME = '/dev/null';
    expect((await rows()).scores).toMatchObject({ status: 'fail', message: 'the folder for the saved scores cannot be written: /dev/null', fix: 'XDG_CACHE_HOME names that place, and it is no folder: correct it or unset it' });
  });
  it.skipIf(WIN || process.getuid?.() === 0)('a folder for the saved scores that cannot be written is `✗`, found without writing', async () => {
    const dir = join(home, '.cache', 'claudinho');
    mkdirSync(dir, { recursive: true });
    chmodSync(dir, 0o500);
    try {
      const { scores } = await rows();
      expect(scores?.status).toBe('fail');
      expect(scores?.message).toContain('~/.cache/claudinho');
    } finally {
      chmodSync(dir, 0o700);
    }
  });
});

describe('Claude Code', () => {
  beforeEach(() => follow(LIGA));

  it('what `init claude` writes, whole, is `✓`', async () => {
    program('claudinho');
    claudeSettings({ statusLine: STATUS, hooks: HOOK });
    expect((await rows()).claude).toEqual({ id: 'claude', status: 'ok', message: 'the status line and the hook are set up' });
  });
  it('half of it is `!`', async () => {
    program('claudinho');
    claudeSettings({ statusLine: STATUS });
    expect((await rows()).claude).toMatchObject({ status: 'warn', fix: 'claudinho init claude' });
    claudeSettings({ hooks: HOOK });
    expect((await rows()).claude).toMatchObject({ status: 'warn', fix: 'claudinho init claude' });
  });
  it('with no installed Claudinho behind it is `✗`: a runner’s own folder on the PATH is not an install', async () => {
    const runner = join(root, '_npx', 'abc', 'node_modules', '.bin');
    program('claudinho', runner);
    process.env.PATH = [runner, bin].join(delimiter);
    claudeSettings({ statusLine: STATUS, hooks: HOOK });
    expect((await rows()).claude).toMatchObject({ status: 'fail', fix: 'npm i -g @claudinho/cli' });
  });
  it('a line of your own does not hide a hook with no Claudinho to run, nor is a bare `claudinho` in one found by itself', async () => {
    script(join(home, 'claudinho-line.sh'));
    claudeSettings({ statusLine: { type: 'command', command: '~/claudinho-line.sh' }, hooks: HOOK });
    expect((await rows()).claude).toMatchObject({ status: 'fail', message: expect.stringContaining('its hook runs `claudinho hook`') });
    claudeSettings({ hooks: HOOK });
    expect((await rows()).claude).toMatchObject({ status: 'fail', fix: 'npm i -g @claudinho/cli' });
    for (const command of ['claudinho prompt --tz Europe/Madrid', 'CLAUDINHO_COMPACT=1 claudinho prompt']) {
      claudeSettings({ statusLine: { type: 'command', command } });
      expect((await rows()).claude, command).toMatchObject({ status: 'fail', fix: 'npm i -g @claudinho/cli' });
    }
  });
  it('a PATH of its own, or shell syntax, leaves a bare `claudinho` of yours unjudged; a file named whole is looked for all the same', async () => {
    claudeSettings({ statusLine: { type: 'command', command: 'PATH=/alt/bin /gone/claudinho prompt' } });
    // On Windows a `/gone` is a place of the shell that runs it: doctor cannot look there.
    expect((await rows()).claude).toMatchObject(WIN ? { status: 'off' } : { status: 'fail', message: 'its status line runs a file that is gone or cannot be run' });
    for (const command of ['PATH=/alt/bin:$PATH claudinho prompt', 'PATH=/alt/bin claudinho prompt', 'PATH=/alt/bin A=1 claudinho prompt', 'A=$(b) claudinho prompt', 'claudinho prompt | cut -c1-40', 'PATH="/alt/bin" /gone/claudinho prompt', 'npx claudinho prompt', 'bash -x claudinho.sh', `PATH=/alt/bin node ${put(join(home, 'claudinho.js'), '')}`, 'bash claudinho']) {
      claudeSettings({ statusLine: { type: 'command', command } });
      expect((await rows()).claude, command).toMatchObject({ status: 'off', message: 'a command of your own runs Claudinho (doctor does not run it)' });
    }
  });
  it.skipIf(WIN)('a wrapper that is there says nothing of the Claudinho it runs, installed or not', async () => {
    for (const installed of [false, true]) {
      if (installed) program('claudinho');
      for (const command of ['/usr/bin/env claudinho prompt', `${script(join(home, 'bin', 'wrap.sh'))} claudinho prompt`, `/bin/sh ${join(home, 'bin', 'wrap.sh')} claudinho prompt`]) {
        claudeSettings({ statusLine: { type: 'command', command } });
        expect((await rows()).claude, command).toMatchObject({ status: 'off', message: 'a command of your own runs Claudinho (doctor does not run it)' });
      }
    }
  });
  it('a hook of your own was not checked either', async () => {
    program('claudinho');
    claudeSettings({ hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: '/gone/claudinho hook' }] }] } });
    expect((await rows()).claude).toMatchObject({ status: 'off', message: 'a hook is a command of your own (doctor does not run it)' });
    // A status line that works does not vouch for it.
    claudeSettings({ statusLine: STATUS, hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: '/gone/claudinho hook' }] }] } });
    expect((await rows()).claude).toMatchObject({ status: 'off', message: 'the status line is set up; a hook is a command of your own (doctor does not run it)' });
  });
  it('nor is one of your own beside the one `init claude` wrote, in either order, in one entry or two', async () => {
    program('claudinho');
    const [ours, own] = ['claudinho hook', '/gone/claudinho hook'].map((command) => ({ type: 'command', command }));
    for (const entries of [[{ hooks: [ours] }, { hooks: [own] }], [{ hooks: [own] }, { hooks: [ours] }], [{ hooks: [ours, own] }], [{ hooks: [own, ours] }]]) {
      claudeSettings({ statusLine: STATUS, hooks: { UserPromptSubmit: entries } });
      expect((await rows()).claude, JSON.stringify(entries)).toMatchObject({ status: 'off', message: 'the status line is set up; a hook is a command of your own (doctor does not run it)' });
      claudeSettings({ hooks: { UserPromptSubmit: entries } });
      expect((await rows()).claude?.status, JSON.stringify(entries)).toBe('off');
    }
  });
  it('a hook entry of any shape is read without a throw', async () => {
    program('claudinho');
    for (const entry of [null, 5, 'claudinho hook', [], {}, { type: 'command' }, { command: 7 }, { hooks: null }]) {
      for (const slot of [[entry], [{ hooks: [entry] }], entry]) {
        claudeSettings({ statusLine: STATUS, hooks: { UserPromptSubmit: slot } });
        const { claude, all } = await rows();
        expect(['warn', 'off'], JSON.stringify(slot)).toContain(claude?.status);
        expect(all.checks).toHaveLength(5);
      }
    }
  });
  it('nor is one written with `args`, whose command is a file name and not a line for a shell, or of another type', async () => {
    program('claudinho');
    const ours = { type: 'command', command: 'claudinho hook' };
    for (const own of [
      { type: 'command', command: 'node', args: ['/gone/claudinho', 'hook'] },
      { type: 'command', command: '/bin/sh', args: ['-c', '/gone/claudinho hook'] },
      { type: 'command', command: 'claudinho hook', args: [] },
      { type: 'prompt', command: 'claudinho hook' },
      { command: 'claudinho hook' },
      { ...ours, if: 'Bash(git *)' },
      { ...ours, async: true },
      { ...ours, timeout: 5 },
    ]) {
      for (const hooks of [[ours, own], [own, ours], [own]]) {
        claudeSettings({ statusLine: STATUS, hooks: { UserPromptSubmit: [{ hooks }] } });
        expect((await rows()).claude?.status, JSON.stringify(hooks)).toBe('off');
      }
    }
    claudeSettings({ statusLine: STATUS, hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'node', args: ['/x/lint.js'] }, ours] }] } });
    expect((await rows()).claude?.status).toBe('ok');
  });
  it('a hook of another program is not read, however deep it is', async () => {
    program('claudinho');
    const deep = `${'['.repeat(20_000)}0${']'.repeat(20_000)}`;
    claudeSettings(`{"statusLine":${JSON.stringify(STATUS)},"hooks":{"UserPromptSubmit":[{"hooks":[{"type":"mcp_tool","input":${deep}},${JSON.stringify(HOOK.UserPromptSubmit[0]?.hooks[0])}]}]}}`);
    expect((await rows()).claude?.status).toBe('ok');
  });
  it('a status line of another type, or of none, is not the one `init` writes', async () => {
    program('claudinho');
    for (const statusLine of [{ type: 'prompt', command: 'claudinho prompt' }, { command: 'claudinho prompt' }, { type: 'prompt', command: '/gone/claudinho prompt' }]) {
      claudeSettings({ statusLine, hooks: HOOK });
      cursorSettings({ statusLine });
      const { claude, cursor } = await rows();
      expect([claude?.status, cursor?.status], JSON.stringify(statusLine)).toEqual(['off', 'off']);
    }
    claudeSettings({ statusLine: { ...STATUS, padding: 2 }, hooks: HOOK });
    expect((await rows()).claude?.status).toBe('ok');
  });
  it('`disableAllHooks` turns the status line, the hook and the plugin off: `!`, and what to remove', async () => {
    program('claudinho');
    for (const settings of [{ statusLine: STATUS, hooks: HOOK }, { enabledPlugins: PLUGIN }]) {
      claudeSettings({ ...settings, disableAllHooks: true });
      expect((await rows()).claude).toEqual({ id: 'claude', status: 'warn', message: '`disableAllHooks` is on, so Claude Code runs no hook and no status line', fix: `remove \`disableAllHooks\` from ${join('~', '.claude', 'settings.json')}` });
      claudeSettings({ ...settings, disableAllHooks: false });
      expect((await rows()).claude?.status).toBe('ok');
    }
    // What is broken, or not set up, is said first.
    for (const [settings, status] of [[{ statusLine: { type: 'command', command: '/gone/claudinho.sh' } }, 'fail'], [{}, 'off']] as const) {
      if (WIN && status === 'fail') continue;
      claudeSettings({ ...settings, disableAllHooks: true });
      expect((await rows()).claude?.status).toBe(status);
    }
  });
  it('a word a shell does not read as an assignment is the command: nothing after it is printed', async () => {
    for (const command of ['1PASSWORD_ACCOUNT=work /bin/sh /private/claudinho/s3cret', '1PASSWORD_ACCOUNT=work /private/claudinho/s3cret', '=x /private/claudinho/s3cret', 'a-b=c /private/claudinho/s3cret', 'é=c /private/claudinho/s3cret', '1PASSWORD_SHELL=/bin/sh /private/claudinho/s3cret', 'BAD-NAME=/usr/local/bin/node /private/claudinho/s3cret', '--shell=/bin/zsh /private/claudinho/s3cret', 'bin/sh /private/claudinho/s3cret']) {
      claudeSettings({ statusLine: { type: 'command', command } });
      const { claude, all } = await rows();
      expect(claude?.status, command).toBe('off');
      expect(JSON.stringify(all), command).not.toContain('s3cret');
    }
  });
  describe.skipIf(WIN)('whatever stands between the words of a command of your own, nothing after its file is printed, and it is never `✓`', () => {
    // One case a file: all of them in one ran past the time limit of a slow runner.
    it.each(['THERE', '~/bin/claudinho.sh', '/gone/claudinho', '~/gone/claudinho', 'sh THERE', 'node /gone/claudinho.js', 'A=1 /gone/claudinho', 'claudinho'])('%s', async (named) => {
      program('claudinho');
      const file = named.replace('THERE', script(join(home, 'bin', 'claudinho.sh')));
      const between = [' ', '\t', '\n', '\r\n', '\r', '\v', '\f', '\u0000', '\u0085', '\u00a0', '\u2009', '\u200b', '\u2028', '\u202f', '\u3000', '\ufeff', ';', '; ', '&', ' && ', '|', '>', '<', '#', '?', '*', '!', '"', "'", '`', '$', '\\', '(', ')', '{', '}', '[', ']', '^'];
      const wrong: string[] = [];
      const seen = new Set<string | undefined>();
      for (const mark of between) {
        for (const command of [`${file}${mark}s3cret`, `${file}${mark}TOKEN=s3cret claudinho prompt`, `${file} prompt${mark}--key=s3cret`, `K=s3cret${mark}${file} prompt`, `s3cret${mark}${file}`]) {
          claudeSettings({ statusLine: { type: 'command', command }, hooks: HOOK });
          cursorSettings({ statusLine: { type: 'command', command } });
          const { claude, cursor, all } = await rows();
          seen.add(claude?.status).add(cursor?.status);
          if (claude?.status === 'ok' || cursor?.status === 'ok' || JSON.stringify(all).includes('s3cret')) wrong.push(JSON.stringify(command));
        }
      }
      expect(wrong).toEqual([]);
      expect([...seen].filter((status) => status !== 'fail')).toEqual(['off']);
    });
  });
  it.skipIf(WIN)('a file that is there and is no program, or a folder, is not `✓`; what a shell runs needs only to be a file', async () => {
    program('claudinho');
    const path = put(join(home, 'bin', 'claudinho.sh'), '');
    const own = async (command: string) => {
      claudeSettings({ statusLine: { type: 'command', command } });
      return (await rows()).claude?.status;
    };
    expect(await own(path)).toBe('fail');
    expect(await own(`PATH=/alt/bin ${path}`)).toBe('fail');
    expect(await own(`bash ${path}`)).toBe('off');
    expect(await own(`PATH=/alt/bin /bin/sh ${path}`)).toBe('off');
    expect(await own(`bash ${dirname(path)} claudinho`)).toBe('fail');
    chmodSync(path, 0o755);
    expect(await own(`PATH=/alt/bin ${path}`)).toBe('off');
    // Looked for as written: a shell cannot pass through a folder that is gone.
    expect(await own('~/bin/claudinho.sh')).toBe('off');
    expect(await own('~/gone/../bin/claudinho.sh')).toBe('fail');
    // Only a space or a tab ends a shell's word.
    expect(await own(script(join(home, 'my\u00a0bin', 'claudinho.sh')))).toBe('off');
    expect(await own(`${dirname(path)} claudinho`)).toBe('fail');
  });
  it('a folder at the settings path is broken, and no permission mends it', async () => {
    mkdirSync(join(home, '.claude', 'settings.json'), { recursive: true });
    expect((await rows()).claude).toMatchObject({ status: 'fail', message: expect.stringContaining('cannot be read as a JSON object') });
  });
  it.skipIf(WIN)("nvm is read as the plugin reads it: folders alone, of its first 256 entries", async () => {
    claudeSettings({ enabledPlugins: PLUGIN });
    const nvm = join(home, '.nvm', 'versions', 'node');
    program('claudinho', join(root, 'elsewhere', 'bin'));
    mkdirSync(nvm, { recursive: true });
    symlinkSync(join(root, 'elsewhere'), join(nvm, 'v22.1.0'));
    expect((await rows()).claude?.status).toBe('fail');
  });
  it("one in a project's own folder is to look at, for the plugin and the status line alike", async () => {
    // Whatever its name: `dlx` alone is not what a runner makes.
    for (const work of ['work', 'mydlx', 'dlx', 'dlx-tools', 'bunx-me']) {
      const own = join(home, work, 'node_modules', '.bin');
      program('claudinho', own);
      process.env.PATH = [own, bin].join(delimiter);
      for (const settings of [{ enabledPlugins: PLUGIN }, { statusLine: STATUS, hooks: HOOK }]) {
        claudeSettings(settings);
        const { claude } = await rows();
        expect(claude, work).toMatchObject({ status: 'warn', fix: 'npm i -g @claudinho/cli' });
        expect(claude?.message).toContain(join('~', work, 'node_modules', '.bin'));
      }
    }
    for (const thrown of [join('xfs-0f2ab1c3', 'dlx-1234'), join('dlx', 'k3v9q1zxw8m2n4b6c7d5f0g1hj'), 'bunx-501-x', '.bunx-501']) {
      const runner = join(root, thrown, 'node_modules', '.bin');
      program('claudinho', runner);
      process.env.PATH = [runner, bin].join(delimiter);
      expect((await rows()).claude?.status, thrown).toBe('fail');
    }
  });
  it('a hook of your own beside the plugin is one `init plugin` leaves: it is not offered; run through npx, it is typed so', async () => {
    program('claudinho');
    claudeSettings({ enabledPlugins: PLUGIN, hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'npx claudinho hook' }] }] } });
    const { claude } = await rows();
    expect(claude?.status).toBe('warn');
    expect(claude?.fix).toMatch(/^remove the hook/);
    expect(claude?.fix).toContain(join('~', '.claude', 'settings.json'));
  });
  it.skipIf(WIN)('off this PATH the plugin finds one, and `init plugin` is typed through npx', async () => {
    program('claudinho', join(home, '.volta', 'bin'));
    claudeSettings({ enabledPlugins: PLUGIN, statusLine: STATUS });
    expect((await rows()).claude?.fix).toBe('npx -y @claudinho/cli@latest init plugin');
  });
  it.skipIf(WIN || process.getuid?.() === 0)('a settings file nobody may read, or in a folder nobody may enter, was not checked: `!`, never "not set up"', async () => {
    const path = claudeSettings({ statusLine: STATUS });
    chmodSync(path, 0o000);
    const denied = { status: 'warn', message: 'its settings file could not be read (permissions), so it was not checked: ~/.claude/settings.json', fix: 'give your user permission to read it, then run: npx -y @claudinho/cli@latest doctor' };
    expect((await rows()).claude).toMatchObject(denied);
    chmodSync(path, 0o600);
    chmodSync(dirname(path), 0o000);
    try {
      expect((await rows()).claude).toMatchObject(denied);
    } finally {
      chmodSync(dirname(path), 0o700);
    }
  });
  it('the plugin and the status line both on is `!`: the score shows twice', async () => {
    program('claudinho');
    claudeSettings({ enabledPlugins: PLUGIN, statusLine: STATUS, hooks: HOOK });
    expect((await rows()).claude).toEqual({ id: 'claude', status: 'warn', message: 'the plugin and the status line from `init claude` are both on, so the score shows twice', fix: 'claudinho init plugin' });
  });
  it('the plugin and the hook both on is `!`', async () => {
    program('claudinho');
    claudeSettings({ enabledPlugins: PLUGIN, hooks: HOOK });
    expect((await rows()).claude).toMatchObject({ status: 'warn', fix: 'claudinho init plugin' });
  });
  it('a hook `init plugin` removes is its to remove, whatever was added to it; one it leaves is yours', async () => {
    program('claudinho');
    const ours = { type: 'command', command: 'claudinho hook' };
    for (const [hook, removed] of [[ours, true], [{ ...ours, timeout: 5 }, true], [{ ...ours, args: [] }, false], [{ ...ours, type: 'prompt' }, false], [{ command: 'claudinho hook' }, false], [{ type: 'command', command: 'node', args: ['/x/claudinho', 'hook'] }, false]] as const) {
      const path = claudeSettings({ enabledPlugins: PLUGIN, hooks: { UserPromptSubmit: [{ hooks: [hook] }] } });
      const { claude } = await rows();
      expect(claude?.status, JSON.stringify(hook)).toBe('warn');
      expect(claude?.fix, JSON.stringify(hook)).toMatch(removed ? /^claudinho init plugin$/ : /^remove the hook/);
      // Its advice, followed, leaves nothing to say.
      const { message } = initPlugin({ path });
      expect((await rows()).claude?.status, JSON.stringify(hook)).toBe(removed ? 'ok' : 'warn');
      if (!removed) expect(message).toContain('Left in place');
    }
  });
  it('the plugin and a status line of your own: `init plugin` would leave it, so it is not offered', async () => {
    program('claudinho');
    claudeSettings({ enabledPlugins: PLUGIN, statusLine: { type: 'command', command: 'npx -y @claudinho/cli prompt' } });
    const { claude } = await rows();
    expect(claude?.status).toBe('warn');
    expect(claude?.fix).toMatch(/statusLine/);
    expect(claude?.fix).toContain(join('~', '.claude', 'settings.json'));
    expect(claude?.fix).not.toMatch(/init plugin/);
  });
  it('the plugin with no Claudinho to run is `✗`', async () => {
    claudeSettings({ enabledPlugins: PLUGIN });
    expect((await rows()).claude).toMatchObject({ status: 'fail', fix: 'npm i -g @claudinho/cli' });
  });
  it.skipIf(WIN)('the plugin finds one where the installers put it, off this PATH', async () => {
    claudeSettings({ enabledPlugins: PLUGIN });
    program('claudinho', join(home, '.volta', 'bin'));
    expect((await rows()).claude?.status).toBe('ok');
    rmSync(join(home, '.volta'), { recursive: true });
    program('claudinho', join(home, '.nvm', 'versions', 'node', 'v22.1.0', 'bin'));
    expect((await rows()).claude?.status).toBe('ok');
  });
  it('the plugin with a Claudinho too old for it is `✗`; a new enough one is `✓`', async () => {
    program('claudinho');
    claudeSettings({ enabledPlugins: PLUGIN });
    for (const [version, status] of [['0.3.0', 'fail'], ['0.11.2', 'fail'], ['0.12.0', 'ok'], ['0.19.0', 'ok'], ['1.0.0', 'ok']] as const) {
      installed.ask.mockResolvedValue({ version });
      const { claude } = await rows();
      expect(claude?.status, version).toBe(status);
      if (status === 'fail') expect(claude?.message).toContain(version);
    }
  });
  it.skipIf(WIN).each([
    ['linked', '.nvm/versions/node/v22.20.0/lib/node_modules/@claudinho/cli/dist/index.js', 'npm i -g'],
    // An npm whose Node pnpm installed.
    ['linked', 'Library/pnpm/nodejs/22.20.0/lib/node_modules/@claudinho/cli/dist/index.js', 'npm i -g'],
    ['linked', '.bun/install/global/node_modules/@claudinho/cli/dist/index.js', 'bun add -g'],
    ['linked', '.config/yarn/global/node_modules/@claudinho/cli/dist/index.js', 'yarn global add'],
    ['linked', 'Library/pnpm/global/5/node_modules/@claudinho/cli/dist/index.js', 'pnpm add -g'],
    ['linked', '.volta/bin/volta-shim', 'volta install'],
    ['itself', 'Library/pnpm', 'pnpm add -g'],
    ['itself', '.local/share/pnpm/bin', 'pnpm add -g'],
    ['itself', 'AppData/Roaming/npm', 'npm i -g'],
    ['itself', 'AppData/Local/Yarn/bin', 'yarn global add'],
    ['itself', 'tools', undefined],
    ['linked', 'tools/claudinho', undefined],
  ])('one too old, or that does not start, is installed again by what installed it: %s %s', async (how, place, by) => {
    if (how === 'linked') {
      chmodSync(put(join(home, place), ''), 0o755);
      symlinkSync(join(home, place), join(bin, 'claudinho'));
    } else {
      program('claudinho', join(home, place));
      process.env.PATH = join(home, place);
    }
    const text = 'install @claudinho/cli@latest again with what installed it';
    claudeSettings({ enabledPlugins: PLUGIN });
    cursorSettings({});
    installed.ask.mockResolvedValue({ version: '0.11.2' });
    expect((await rows()).claude).toMatchObject({ status: 'fail', fix: by ? `${by} @claudinho/cli@latest` : text });
    installed.ask.mockResolvedValue('failed');
    expect(await rows()).toMatchObject({
      claude: { status: 'fail', fix: by ? `${by} @claudinho/cli@latest` : text },
      cursor: { status: 'off', fix: by ? `${by} @claudinho/cli@latest (then: claudinho init cursor)` : `${text}, then run: claudinho init cursor` },
    });
  });
  it('a home folder named like an installer names none', async () => {
    home = process.env.HOME = process.env.USERPROFILE = join(root, 'pnpm', 'yarn');
    program('claudinho', join(home, 'tools'));
    process.env.PATH = join(home, 'tools');
    claudeSettings({ enabledPlugins: PLUGIN });
    installed.ask.mockResolvedValue({ version: '0.11.2' });
    expect((await rows()).claude?.fix).toBe('install @claudinho/cli@latest again with what installed it');
  });
  it('npm on Windows leaves its package beside its shim, wherever that is', async () => {
    program('claudinho');
    put(join(bin, 'node_modules', '@claudinho', 'cli', 'package.json'), '{}');
    claudeSettings({ enabledPlugins: PLUGIN });
    installed.ask.mockResolvedValue({ version: '0.11.2' });
    expect((await rows()).claude?.fix).toBe('npm i -g @claudinho/cli@latest');
  });
  it('one that is there and does not start is `✗` wherever an editor runs it, and no command is typed with it', async () => {
    program('claudinho');
    installed.ask.mockResolvedValue('failed');
    // Its folder is said as every path is.
    const fails = (what: string) => ({ status: 'fail', message: expect.stringMatching(new RegExp(`^${what}.*, but the Claudinho it finds does not start: …?/.*claudinho(\\.cmd)?$`.replace('…?/', WIN ? '.*' : '…?/'))), fix: 'install @claudinho/cli@latest again with what installed it' });
    for (const [settings, what] of [[{ enabledPlugins: PLUGIN }, 'the plugin is on'], [{ statusLine: STATUS, hooks: HOOK }, 'its status line'], [{ hooks: HOOK }, 'its hook']] as const) {
      claudeSettings(settings);
      expect((await rows()).claude, what).toMatchObject(fails(what));
    }
    for (const command of ['claudinho prompt', 'claudinho prompt --lang es']) {
      cursorSettings({ statusLine: { type: 'command', command } });
      expect((await rows()).cursor, command).toMatchObject(fails('its status line'));
    }
    follow('{'); // a choice that is lost: a command writes it again
    expect((await rows()).following?.fix).toContain('npx -y @claudinho/cli@latest follow premier-league');
    codex();
    expect((await rows()).codex).toMatchObject({ status: 'off', fix: 'install @claudinho/cli@latest again with what installed it, then run: claudinho init codex' });
    // One of the user's own with settings of its own for it may work there; another command is not that one's.
    cursorSettings({ statusLine: { type: 'command', command: 'NODE_OPTIONS= claudinho prompt' } });
    expect((await rows()).cursor?.status).toBe('off');
    cursorSettings({ statusLine: { type: 'command', command: 'npx -y @claudinho/cli prompt' } });
    expect((await rows()).cursor?.status).toBe('off');
  });
  it('one that did not say its version is `!`: it may work', async () => {
    program('claudinho');
    installed.ask.mockResolvedValue('unknown');
    const looks = { status: 'warn', message: expect.stringContaining(', but the Claudinho it finds did not say its version, so it was not checked: '), fix: 'claudinho --version' };
    for (const settings of [{ enabledPlugins: PLUGIN }, { statusLine: STATUS, hooks: HOOK }]) {
      claudeSettings(settings);
      expect((await rows()).claude).toMatchObject(looks);
    }
    cursorSettings({ statusLine: STATUS });
    expect((await rows()).cursor).toMatchObject(looks);
    cursorSettings({ statusLine: { type: 'command', command: 'claudinho prompt --lang es' } });
    expect((await rows()).cursor?.status).toBe('off');
    follow('{');
    expect((await rows()).following?.fix).toBe('npx -y @claudinho/cli@latest follow premier-league');
  });
  it.skipIf(WIN)('the plugin runs it with the folders it adds itself, so one whose Node is only there works for it', async () => {
    const path = program('claudinho');
    claudeSettings({ enabledPlugins: PLUGIN });
    installed.ask.mockImplementation(async (_path: string, folders: string[]) => (folders.includes(join(home, '.volta', 'bin')) ? { version: '0.19.0' } : 'failed'));
    expect((await rows()).claude?.status).toBe('ok');
    expect(installed.ask.mock.calls.map(([at]) => at)).toEqual([path, path]);
    // Off this PATH, nothing is typed with it.
    rmSync(path);
    program('claudinho', join(home, '.volta', 'bin'));
    installed.ask.mockResolvedValue('unknown');
    expect((await rows()).claude).toMatchObject({ status: 'warn', fix: 'npx -y @claudinho/cli@latest doctor' });
    // The first one found is the one it runs, whatever works after it.
    program('claudinho');
    installed.ask.mockImplementation(async (at: string) => (at === path ? 'failed' : { version: '0.19.0' }));
    expect((await rows()).claude?.status).toBe('fail');
    // An editor's own line has this PATH alone.
    claudeSettings({ statusLine: STATUS, hooks: HOOK });
    expect((await rows()).claude?.status).toBe('fail');
  });
  it.skipIf(WIN)('one off this PATH that would not start once its folder is added is no installed one', async () => {
    program('claudinho', join(home, '.volta', 'bin'));
    cursorSettings({ statusLine: STATUS });
    expect((await rows()).cursor).toMatchObject({ status: 'warn', fix: 'add that folder to your PATH' });
    expect(installed.ask.mock.lastCall?.[1]).toEqual([bin, join(home, '.volta', 'bin')]);
    installed.ask.mockResolvedValue('failed');
    expect((await rows()).cursor).toMatchObject({ status: 'fail', fix: 'npm i -g @claudinho/cli' });
  });
  it('the footer is asked for its version as Codex runs it, with its own Node and the program beside it', async () => {
    program('claudinho');
    const footer = put(join(root, 'far', 'cli', 'dist', 'codex-footer.js'), 'x');
    ours(join(root, 'far', 'cli'));
    const beside = join(root, 'far', 'cli', 'dist', 'index.js');
    const entry = { ...registered(), args: [footer] };
    codex(entry);
    const answers = (its: unknown, installedOne: unknown = { version: '0.19.0' }) => installed.ask.mockImplementation(async (at: string) => (at === beside ? its : installedOne));
    // Another package of the same version is as good as the installed one.
    for (const [its, status] of [[{ version: '0.19.0' }, 'ok'], [{ version: '0.18.0' }, 'warn'], ['unknown', 'warn'], ['failed', 'fail']] as const) {
      answers(its);
      expect((await rows()).codex?.status, JSON.stringify(its)).toBe(status);
    }
    expect((await rows()).codex).toMatchObject({ message: 'the footer runs a Claudinho that is gone or does not start', fix: 'claudinho init codex' });
    answers('unknown');
    expect((await rows()).codex).toMatchObject({ message: 'the Claudinho the footer runs did not say its version, so it was not checked', fix: 'claudinho doctor' });
    expect(installed.ask.mock.lastCall).toEqual([beside, [bin], { node: entry.command }]);
    // What it shows may be set there, and more forwarded: it starts as before.
    answers({ version: '0.19.0' });
    codex({ ...entry, env: { CLAUDINHO_TEAM: 's3cret' }, env_vars: [...entry.env_vars.filter((name) => name !== 'LANG'), 'HTTPS_PROXY', { name: 'HOME' }, { name: 'LANG', source: 'local' }] });
    expect((await rows()).codex?.status).toBe('ok');
    // One started in another way (its folder, its PATH, a setting for its Node, a name from elsewhere) is not run, nor judged.
    installed.ask.mockClear();
    const remote = { name: 'CLAUDINHO_TEAM', source: 'remote' };
    for (const own of [{ cwd: root }, { cwd: 'here' }, { env: { PATH: bin } }, { env: { NODE_OPTIONS: '--cpu-prof' } }, { env: { TZ: 1 } }, { env: ['TZ'] }, { env: [] }, { env_vars: ['NODE_OPTIONS'] }, { env_vars: [{ name: 'node_path' }] }, { env_vars: [remote] }]) {
      codex({ ...entry, ...own });
      expect((await rows()).codex, JSON.stringify(own)).toMatchObject({ status: 'warn', message: 'the footer is registered in a form Claudinho did not write, so it was not checked' });
    }
    expect(installed.ask.mock.calls.filter(([at]) => at === beside)).toEqual([]);
    codex(entry);
    answers({ version: '0.18.0' }, { version: '0.18.0' });
    expect((await rows()).codex?.status).toBe('ok');
    // Beside one that says nothing, it is compared with this doctor's.
    for (const answer of ['failed', 'unknown'] as const) {
      answers({ version: '0.19.0' }, answer);
      expect((await rows()).codex?.status, answer).toBe('ok');
      answers({ version: '0.18.0' }, answer);
      expect((await rows()).codex?.status, answer).toBe('warn');
      expect((await rows()).codex?.fix, answer).toBe('install @claudinho/cli@latest again with what installed it, then run: claudinho init codex');
    }
    // Installed first by what installs it, where that is known.
    put(join(bin, 'node_modules', '@claudinho', 'cli', 'package.json'), '{}');
    expect((await rows()).codex?.fix).toBe('npm i -g @claudinho/cli@latest (then: claudinho init codex)');
    rmSync(join(bin, 'node_modules'), { recursive: true });
    if (WIN) return;
    // Where the installed one does not start either, that one comes first.
    answers('failed', 'failed');
    expect((await rows()).codex).toMatchObject({ status: 'fail', fix: 'install @claudinho/cli@latest again with what installed it, then run: claudinho init codex' });
    // Through a link, Node runs what is beside the file itself.
    answers({ version: '0.19.0' });
    mkdirSync(join(root, 'far', 'links', 'dist'), { recursive: true });
    symlinkSync(footer, join(root, 'far', 'links', 'dist', 'codex-footer.js'));
    codex({ ...registered(), args: [join(root, 'far', 'links', 'dist', 'codex-footer.js')] });
    expect((await rows()).codex?.status).toBe('ok');
    expect(installed.ask.mock.lastCall?.[0]).toBe(beside);
  });
  it('one older than this doctor may not know the command: it is updated first', async () => {
    vi.stubEnv('CLAUDINHO_VERSION', '0.20.1');
    try {
      program('claudinho');
      put(join(bin, 'node_modules', '@claudinho', 'cli', 'package.json'), '{}');
      const npm = 'npm i -g @claudinho/cli@latest';
      follow('{');
      claudeSettings('{');
      cursorSettings({});
      codex();
      for (const [answer, first] of [[{ version: '0.11.2' }, true], [{ version: '0.19.9' }, true], [{ version: '0.20.0' }, true], ['failed', true], [{ version: '0.20.1' }, false], [{ version: '0.21.0-rc.1' }, false], [{ version: '1.0.0' }, false], ['unknown', undefined]] as const) {
        installed.ask.mockResolvedValue(answer);
        const { following, claude, cursor, codex: footer } = await rows();
        // One that did not say its version may not know them either: npx has one that does, but what is set up runs the installed one.
        const setUp = (command: string) => (first === false ? command : `${npm} (then: ${command})`);
        const typed = (command: string) => (first === undefined ? command.replace('claudinho', 'npx -y @claudinho/cli@latest') : setUp(command));
        expect(following?.fix, JSON.stringify(answer)).toBe(typed('claudinho follow premier-league'));
        expect(claude?.fix, JSON.stringify(answer)).toBe(`correct the file, then run: ${typed('claudinho doctor')}`);
        expect(cursor?.fix, JSON.stringify(answer)).toBe(setUp('claudinho init cursor'));
        expect(footer?.fix, JSON.stringify(answer)).toBe(setUp('claudinho init codex'));
      }
      // Where no installer is known, npx has the latest: it would take any other one it finds by the bare name.
      rmSync(join(bin, 'node_modules'), { recursive: true });
      installed.ask.mockResolvedValue({ version: '0.11.2' });
      expect((await rows()).following?.fix).toBe('npx -y @claudinho/cli@latest follow premier-league');
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it.skipIf(WIN)('nvm’s folders are looked in as the plugin does: those that hold a Claudinho first, so the Node beside it runs it', async () => {
    const nvm = (version: string) => join(home, '.nvm', 'versions', 'node', version, 'bin');
    for (const version of ['v24.11.1', 'v22.23.4', 'v20.1.0']) program('node', nvm(version));
    program('claudinho', nvm('v22.23.4'));
    claudeSettings({ enabledPlugins: PLUGIN });
    await rows();
    const folders = installed.ask.mock.lastCall?.[1] as string[];
    expect(folders.filter((f) => f.includes('.nvm'))).toEqual(['v22.23.4', 'v24.11.1', 'v20.1.0'].map(nvm));
  });
  it('a plugin turned off is not on, and another program’s status line is not ours', async () => {
    program('claudinho');
    claudeSettings({ enabledPlugins: { 'claudinho@claudinho': false }, statusLine: { type: 'command', command: 'starship prompt --token s3cret' } });
    const { claude, all } = await rows();
    expect(claude).toEqual({ id: 'claude', status: 'off', message: 'not set up; another status line is there' });
    expect(JSON.stringify(all)).not.toContain('s3cret');
  });
  it('the hook alone beside another program’s status line is a choice, and works', async () => {
    program('claudinho');
    claudeSettings({ hooks: HOOK, statusLine: { type: 'command', command: 'starship prompt' } });
    expect((await rows()).claude).toEqual({ id: 'claude', status: 'ok', message: 'the hook is set up' });
  });
  it('a folder of that name is no program, and a folder of the PATH named from wherever you are is not looked in', async () => {
    mkdirSync(join(bin, WIN ? 'claudinho.cmd' : 'claudinho'));
    program('claudinho', join(root, 'here'));
    process.env.PATH = [bin, 'here'].join(delimiter);
    const cwd = process.cwd();
    process.chdir(root);
    try {
      claudeSettings({ statusLine: STATUS, hooks: HOOK });
      expect((await rows()).claude?.status).toBe('fail');
    } finally {
      process.chdir(cwd);
    }
  });
  it.skipIf(WIN)('a file that cannot be run is no program', async () => {
    claudeSettings({ enabledPlugins: PLUGIN });
    const path = put(join(root, 'pkg', 'dist', 'claudinho'), '');
    process.env.PATH = dirname(path);
    chmodSync(path, 0o644);
    expect((await rows()).claude?.message).toContain('no installed Claudinho');
    chmodSync(path, 0o755);
    expect((await rows()).claude?.status).toBe('ok');
  });
  it('a settings file that is no JSON object is `✗`; hooks in another shape are `!`', async () => {
    for (const text of ['{', '[]', 'null']) {
      claudeSettings(text);
      const { claude } = await rows();
      expect(claude?.status, text).toBe('fail');
      expect(claude?.message).toContain(join('~', '.claude', 'settings.json'));
    }
    claudeSettings({ hooks: { UserPromptSubmit: 'x' } });
    expect((await rows()).claude?.status).toBe('warn');
  });
  it.skipIf(WIN)('a settings file that links to a file that is gone is `✗`', async () => {
    mkdirSync(join(home, '.claude'), { recursive: true });
    symlinkSync(join(root, 'dotfiles', 'settings.json'), join(home, '.claude', 'settings.json'));
    expect((await rows()).claude).toMatchObject({ status: 'fail', message: 'its settings file links to a file that is gone: ~/.claude/settings.json' });
  });
});

describe('Cursor CLI', () => {
  beforeEach(() => follow(LIGA));

  it('set up is `✓`; with no installed Claudinho behind it, `✗`', async () => {
    cursorSettings({ statusLine: STATUS });
    expect((await rows()).cursor).toEqual({ id: 'cursor', status: 'fail', message: 'its status line runs `claudinho prompt`, but no installed Claudinho was found (npx runs it once and leaves nothing behind)', fix: 'npm i -g @claudinho/cli' });
    program('claudinho');
    expect((await rows()).cursor).toEqual({ id: 'cursor', status: 'ok', message: 'the status line is set up' });
  });
  it.skipIf(WIN)('one installed off this PATH is not called missing: `!`, with its folder', async () => {
    program('claudinho', join(home, '.volta', 'bin'));
    cursorSettings({ statusLine: STATUS });
    expect((await rows()).cursor).toMatchObject({ status: 'warn', message: "its status line runs `claudinho prompt`, and Claudinho is in a folder this terminal's PATH does not hold: ~/.volta/bin", fix: 'add that folder to your PATH' });
  });
  it.skipIf(WIN)('a Claudinho under nvm works here and may be blank there: `✓`, with the full command to paste, which the next run accepts', async () => {
    const nvm = join(home, '.nvm', 'versions', 'node', 'v22.1.0', 'bin');
    program('node', nvm);
    // As npm leaves it: a link to its package.
    symlinkSync(runnable(put(join(dirname(nvm), 'lib', 'node_modules', '@claudinho', 'cli', 'dist', 'index.js'), '')), join(nvm, 'claudinho'));
    process.env.PATH = nvm;
    cursorSettings({ statusLine: STATUS });
    const { cursor } = await rows();
    const command = '~/.nvm/versions/node/v22.1.0/bin/node ~/.nvm/versions/node/v22.1.0/bin/claudinho prompt';
    expect(cursor).toMatchObject({ status: 'ok', fix: `claudinho init-cursor-statusline --command "${command}"` });
    // An older one is updated first, as before every command.
    installed.ask.mockResolvedValue({ version: '0.18.0' });
    expect((await rows()).cursor?.fix).toBe(`npm i -g @claudinho/cli@latest (then: claudinho init-cursor-statusline --command "${command}")`);
    installed.ask.mockResolvedValue({ version: '0.19.0' });
    // Never broken across lines: it is a line to paste.
    expect((await run()).text).toContain(`→ claudinho init-cursor-statusline --command "${command}"\n`);
    cursorSettings({ statusLine: { type: 'command', command } });
    expect((await rows()).cursor?.status).toBe('ok');
    // It is asked as that command runs it.
    expect(installed.ask).toHaveBeenLastCalledWith(join(nvm, 'claudinho'), expect.any(Array), { node: join(nvm, 'node') });
    for (const [answer, status] of [['failed', 'fail'], ['unknown', 'warn']] as const) {
      installed.ask.mockResolvedValue(answer);
      expect((await rows()).cursor?.status, answer).toBe(status);
    }
    expect((await rows()).cursor?.fix).toBe('claudinho --version');
    // Where that one alone does not start, the short one is set up again; where neither does, it is installed first.
    const alone = async (_at: string, _folders: string[], how?: object) => (how ? 'failed' : { version: '0.19.0' });
    installed.ask.mockImplementation(alone);
    expect((await rows()).cursor).toMatchObject({ status: 'fail', fix: 'claudinho init cursor' });
    installed.ask.mockResolvedValue('failed');
    expect((await rows()).cursor).toMatchObject({ status: 'fail', fix: 'npm i -g @claudinho/cli@latest (then: claudinho init cursor)' });
    // Nor is it given where it would not start, or did not say.
    cursorSettings({ statusLine: STATUS });
    installed.ask.mockImplementation(alone);
    expect((await rows()).cursor).toEqual({ id: 'cursor', status: 'ok', message: 'the status line is set up' });
    installed.ask.mockImplementation(async (_at: string, _folders: string[], how?: object) => (how ? 'unknown' : { version: '0.19.0' }));
    expect((await rows()).cursor).not.toHaveProperty('fix');
    cursorSettings({ statusLine: { type: 'command', command } });
    installed.ask.mockResolvedValue({ version: '0.19.0' });
    process.env.PATH = `${nvm}/`;
    expect((await rows()).cursor?.status).toBe('ok');
    // Through another way to that folder, `~` would name a file that is not there.
    const data = join(root, 'data', home);
    mkdirSync(dirname(data), { recursive: true });
    symlinkSync(home, data);
    cursorSettings({ statusLine: STATUS });
    for (const way of [join(data, '.nvm', 'versions', 'node'), `${home}/.nvm/versions/node/../../../../arturo-home/.nvm/versions/node`]) {
      process.env.PATH = `${way}/v22.1.0/bin`;
      const { cursor: row } = await rows();
      expect(row?.status, way).toBe('ok');
      expect(row, way).not.toHaveProperty('fix');
    }
    cursorSettings({ statusLine: { type: 'command', command } });
    process.env.PATH = nvm;
    // Any other command, one more word in this one included, is the user's own.
    for (const own of [`${command} --tz UTC`, 'claudinho prompt --tz UTC', 'claudinho\u00a0prompt', 'node ~/claudinho.js']) {
      cursorSettings({ statusLine: { type: 'command', command: own } });
      put(join(home, 'claudinho.js'), '');
      expect((await rows()).cursor?.status, own).toBe('off');
    }
    cursorSettings({ statusLine: { type: 'command', command } });
    rmSync(join(nvm, 'node'));
    expect((await rows()).cursor).toMatchObject({ status: 'fail', fix: 'claudinho init cursor' });
    // The whole Node gone, its Claudinho with it: `init cursor` alone would leave a command nothing answers.
    rmSync(join(nvm, 'claudinho'));
    expect((await rows()).cursor).toMatchObject({ status: 'fail', fix: 'npm i -g @claudinho/cli (then: claudinho init cursor)' });
    program('claudinho', nvm);
    expect((await rows()).cursor?.message).toBe('its status line runs a file that is gone or cannot be run');
  });
  it('a script of your own that is gone is `✗`; a command of your own is never printed', async () => {
    program('claudinho');
    cursorSettings({ statusLine: { type: 'command', command: '~/bin/claudinho-line.sh --key s3cret' } });
    let { cursor, all } = await rows();
    expect(cursor).toMatchObject({ status: 'fail', message: 'its status line runs a file that is gone or cannot be run' });
    expect(JSON.stringify(all)).not.toContain('s3cret');
    cursorSettings({ statusLine: { type: 'command', command: 'TOKEN=s3cret claudinho prompt' } });
    ({ cursor, all } = await rows());
    expect(cursor).toMatchObject({ status: 'off', message: 'a command of your own runs Claudinho (doctor does not run it)' });
    expect(JSON.stringify(all)).not.toContain('s3cret');
  });
  it.skipIf(WIN)('a script of your own that is there is `-`; the program a Node runs is looked for too', async () => {
    program('claudinho');
    script(join(home, 'bin', 'claudinho-line.sh'));
    cursorSettings({ statusLine: { type: 'command', command: '~/bin/claudinho-line.sh --key s3cret' } });
    expect((await rows()).cursor).toMatchObject({ status: 'off', message: 'a command of your own runs Claudinho (doctor does not run it)' });
    for (const command of ['~/bin/s3cret.sh claudinho', `${script(join(home, 'bin', 's3cret.sh'))} claudinho`, '~/s3cret/wrapper claudinho prompt', 'node ~/s3cret/x.js claudinho', 'bash ~/s3cret/line.sh claudinho']) {
      cursorSettings({ statusLine: { type: 'command', command } });
      const { cursor, all } = await rows();
      expect(cursor?.status, command).toBe(command.includes('s3cret.sh') ? 'off' : 'fail');
      expect(JSON.stringify(all), command).not.toContain('s3cret');
    }
    cursorSettings({ statusLine: { type: 'command', command: '~/bin/claudinho-line.sh /gone/claudinho.cfg' } });
    expect((await rows()).cursor?.status).toBe('off');
    cursorSettings({ statusLine: { type: 'command', command: 'node /gone/claudinho.js prompt' } });
    expect((await rows()).cursor).toMatchObject({ status: 'fail', message: 'its status line runs a file that is gone or cannot be run' });
    cursorSettings({ statusLine: { type: 'command', command: `${program('node')} ~/gone/claudinho prompt` } });
    expect((await rows()).cursor).toMatchObject({ status: 'fail', message: 'its status line runs a file that is gone or cannot be run' });
  });
  it('a Node finds a file by its name without `.js`, and a folder by what is in it; a shell does not', () => {
    put(join(home, 'line.js'), '');
    mkdirSync(join(home, 'folder'));
    if (!WIN) symlinkSync(join(home, 'folder'), join(home, 'link'));
    const at = (name: string): string => `~/${name}`;
    for (const [first, second, gone] of [['node', 'line.js', false], ['node', 'line', false], ['node', 'folder', false], ...(WIN ? [] : [['node', 'link', false] as const]), ['node', 'gone', true], ['bash', 'line.js', false], ['bash', 'line', true], ['bash', 'folder', true]] as const) {
      expect(plainlyGone(first, at(second)), `${first} ${second}`).toBe(gone);
    }
    // A Node puts a path together before it looks; a shell looks in every folder on the way.
    for (const [first, second, gone] of [['node', 'never/../line', false], ['node', 'never/../line.js', false], ['node', 'never/../gone', true], ['node', 'line.js/', false], ['node', 'line/', false], ['node', 'gone/', true], ['bash', 'never/../line.js', !WIN]] as const) {
      expect(plainlyGone(first, at(second)), `${first} ${second}`).toBe(gone);
    }
  });
  describe('on Windows, where an editor runs it through a shell of its own', () => {
    /** A folder that is there, as that shell writes it; elsewhere than on Windows, one named `C:` under the current one. */
    let there: string;
    const cwd = process.cwd();
    const { HOMEDRIVE, HOMEPATH } = process.env;
    const drive = { ...(HOMEDRIVE ? { HOMEDRIVE } : {}), ...(HOMEPATH ? { HOMEPATH } : {}) };
    beforeEach(() => {
      if (!WIN) process.chdir(root);
      there = WIN ? root.replaceAll('\\', '/') : 'C:/tools';
      if (!WIN) process.env.HOME = 'C:/home';
      for (const name of ['line.sh', 'claudinho.cmd', 'node.exe', 'x.js']) put(join(there, name), '');
      put(join(WIN ? home : 'C:/home', 'line.sh'), '');
      delete process.env.HOMEDRIVE;
      delete process.env.HOMEPATH;
    });
    afterEach(() => {
      process.chdir(cwd);
      Object.assign(process.env, drive);
    });

    it('a file at `C:/`, at `/c/` or in the home folder is looked for, with what Windows adds to its name', () => {
      const git = `/${there.charAt(0).toLowerCase()}${there.slice(2)}`;
      for (const [command, gone] of [
        [`${there}/line.sh`, false], [`${there}/claudinho`, false], [`${there}/gone/claudinho.sh`, true],
        [`${git}/line.sh`, false], [`${git}/claudinho`, false], [`${git}/gone/claudinho.sh`, true],
        ['~/line.sh', false], ['~/gone.sh', true],
        [`node ${there}/x.js`, false], [`node ${there}/x`, false], [`node ${there}/gone.js`, true], [`node.exe ${git}/gone.js`, true], [`${there}/node.exe ${there}/gone.js`, true], [`${there}/node ${there}/gone.js`, true], [`bash.exe ${there}/line.sh`, false], [`NODE.EXE ${there}/gone.js`, true],
      ] as const) {
        const [first = '', second = ''] = command.split(' ');
        expect(plainlyGone(first, second, true), command).toBe(gone);
      }
    });
    it('another `/` folder is that shell\u2019s own, and is not judged; nor is a home folder it may read elsewhere', () => {
      for (const first of ['/usr/bin/claudinho', '/gone/claudinho', '/mnt/c/gone', '/cc/gone', 'c/gone', 'C:gone']) expect(plainlyGone(first, '', true), first).toBe(false);
      expect(plainlyGone('/usr/bin/node', `${there}/gone.js`, true)).toBe(true);
      expect(plainlyGone('~/moved.sh', '', true)).toBe(true);
      put(join(there, 'elsewhere', 'moved.sh'), '');
      Object.assign(process.env, { HOMEDRIVE: there.slice(0, 2), HOMEPATH: `${there.slice(2)}/elsewhere`.replaceAll('/', WIN ? '\\' : '/') });
      expect(plainlyGone('~/moved.sh', '', true)).toBe(false);
      // One of the shell's own places is not looked in from here.
      delete process.env.HOMEDRIVE;
      process.env.HOMEPATH = '/home/ana';
      expect(plainlyGone('~/gone.sh', '', true)).toBe(false);
    });
    it('a `C:/` is no path anywhere else', () => {
      expect(plainlyGone('C:/gone/claudinho', '', false)).toBe(false);
      expect(plainlyGone('node.exe', '/gone/x.js', false)).toBe(false);
      expect(plainlyGone('/c/gone/claudinho', '', false)).toBe(true);
    });
    it.runIf(WIN)('its row says so', async () => {
      program('claudinho');
      cursorSettings({ statusLine: { type: 'command', command: `${there}/gone/claudinho.sh` } });
      expect((await rows()).cursor).toMatchObject({ status: 'fail', message: 'its status line runs a file that is gone or cannot be run' });
      cursorSettings({ statusLine: { type: 'command', command: `${there}/claudinho prompt` } });
      expect((await rows()).cursor?.status).toBe('off');
    });
  });
  it('a command with quotes or shell syntax is not read as words: nothing is said to be gone, nor to work', async () => {
    program('claudinho');
    for (const command of ['/gone/claudinho prompt || true', '/gone/my\\ tools/claudinho prompt', '/gone/x "claudinho" prompt']) {
      cursorSettings({ statusLine: { type: 'command', command } });
      expect((await rows()).cursor?.status, command).toBe('off');
    }
  });
  it.skipIf(WIN)('a home folder with a space gives no command to paste: it would not work as printed', async () => {
    const nvm = join(root, 'a b', '.nvm', 'versions', 'node', 'v22.1.0', 'bin');
    program('claudinho', nvm);
    program('node', nvm);
    process.env.PATH = nvm;
    cursorSettings({ statusLine: STATUS });
    expect((await rows()).cursor).toEqual({ id: 'cursor', status: 'ok', message: 'the status line is set up' });
  });
  it('found with no status line of ours is `-`', async () => {
    program('claudinho');
    cursorSettings({});
    expect((await rows()).cursor).toEqual({ id: 'cursor', status: 'off', message: 'not set up', fix: 'claudinho init cursor' });
  });
});

describe('Codex CLI', () => {
  beforeEach(() => {
    follow(LIGA);
    program('claudinho');
  });

  it('not installed is `-`, and nothing is asked', async () => {
    expect((await rows()).codex).toEqual({ id: 'codex', status: 'off', message: 'not found' });
    expect(rpc.open).not.toHaveBeenCalled();
  });
  it('nothing registered is `-`', async () => {
    codex();
    expect((await rows()).codex).toEqual({ id: 'codex', status: 'off', message: 'not set up', fix: 'claudinho init codex' });
  });
  it('a Node, or a Claudinho, that is gone is `✗`, and `init codex` mends it', async () => {
    codex({ ...registered(), command: join(home, 'gone', 'node') });
    const { codex: row } = await rows();
    expect(row).toMatchObject({ status: 'fail', message: 'the footer runs a Node that is gone or cannot be run' });
    expect(row?.fix).toBe('claudinho init codex');
    codex({ ...registered(), args: [join(home, 'gone', 'dist', 'codex-footer.js')] });
    expect((await rows()).codex).toMatchObject({ status: 'fail', message: 'the footer runs a Claudinho that is gone or does not start', fix: 'claudinho init codex' });
  });
  it('so is a Node that is a folder, and one that may not be run; one by its bare name is for the PATH Codex has: not checked', async () => {
    const folder = join(home, 'versions', 'node');
    mkdirSync(folder, { recursive: true });
    const plain = put(join(home, 'plain', 'node'), '');
    chmodSync(plain, 0o644);
    for (const command of [folder, ...(WIN ? [] : [plain])]) {
      codex({ ...registered(), command });
      expect((await rows()).codex?.status, command).toBe('fail');
    }
    program('node18');
    for (const command of ['node18', 'node18.exe', 'node']) {
      codex({ ...registered(), command });
      expect((await rows()).codex?.status, command).toBe('warn');
    }
    if (!WIN && process.getuid?.() !== 0) {
      const unread = put(join(home, 'unread', 'dist', 'codex-footer.js'), '');
      chmodSync(unread, 0o000);
      codex({ ...registered(), args: [unread] });
      expect((await rows()).codex).toMatchObject({ status: 'fail', message: 'the footer runs a Claudinho that is gone or does not start' });
    }
    mkdirSync(join(home, 'dir', 'dist', 'codex-footer.js'), { recursive: true });
    codex({ ...registered(), args: [join(home, 'dir', 'dist', 'codex-footer.js')] });
    expect((await rows()).codex?.status, 'Node starts what a folder names').toBe('warn');
  });
  it("this one's own provider missing, or another's in its place, is mended by installing it again: `init codex` alone would write the same two paths", async () => {
    const entry = registered();
    const provider = entry.args[0] as string;
    setup.registration.mockReturnValue(entry);
    program('claudinho', join(root, 'lib', 'node_modules', '@claudinho', 'cli'));
    process.env.PATH = [join(root, 'lib', 'node_modules', '@claudinho', 'cli'), bin].join(delimiter);
    installed.setup.mockResolvedValue('failed');
    rmSync(provider);
    const again = 'npm i -g @claudinho/cli@latest (then: claudinho init codex)';
    for (const more of [{}, { command: join(root, 'gone', 'node') }]) {
      codex({ ...entry, ...more });
      const { codex: row } = await rows();
      expect(row?.status).toBe('fail');
      expect(row?.fix).toBe(again);
    }
    const theirs = put(join(root, 'theirs', 'dist', 'codex-footer.js'), '');
    put(join(root, 'theirs', 'package.json'), '{"name":"another"}');
    if (WIN) return;
    symlinkSync(theirs, provider);
    codex(entry);
    installed.ask.mockClear();
    const { codex: row } = await rows();
    expect(row).toMatchObject({ status: 'warn', message: 'the footer is registered in a form Claudinho did not write, so it was not checked', fix: again });
    // Where the terminal's is another copy, which has its own, that one refuses the entry too.
    installed.setup.mockResolvedValueOnce({ version: 'printed' });
    expect((await rows()).codex?.fix).toMatch(/^if it is not yours to keep, delete .*claudinho init codex$/);
    expect(installed.ask.mock.calls.filter(([at]) => String(at).endsWith('index.js')), 'the program beside theirs is not run').toEqual([]);
    codex(entry, { userAgent: 'codex/0.170.0 (x)' });
    expect((await rows()).codex, 'where setup would refuse, that comes first').toMatchObject({ fix: 'claudinho init codex', note: expect.stringContaining('it changes noth') });
  });
  it("the footer's own file is asked, as Codex starts it: one that does not answer is `✗`; one that answers is asked once, and nothing else is", async () => {
    const entry = registered();
    codex(entry);
    expect((await rows()).codex?.status).toBe('ok');
    expect(installed.footer.mock.calls).toEqual([[entry.command, entry.args[0], [bin]]]);
    expect(installed.setup).not.toHaveBeenCalled();
    installed.footer.mockResolvedValue('failed');
    expect((await rows()).codex).toMatchObject({ status: 'fail', message: 'the footer runs a Claudinho that is gone or does not start', fix: 'claudinho init codex' });
    installed.footer.mockResolvedValue('unknown');
    expect((await rows()).codex).toMatchObject({ status: 'warn', message: 'the Claudinho the footer runs did not say its version, so it was not checked' });
  });
  it('an installed one with no footer of its own to register is installed again first, wherever `init codex` would be typed', async () => {
    const entry = registered();
    const folder = join(root, 'lib', 'node_modules', '@claudinho', 'cli');
    const path = program('claudinho', folder);
    process.env.PATH = [folder, bin].join(delimiter);
    const again = 'npm i -g @claudinho/cli@latest (then: claudinho init codex)';
    const states = { none: undefined, off: { ...entry, enabled: false }, gone: { ...entry, args: [join(root, 'gone', 'node_modules', '@claudinho', 'cli', 'dist', 'codex-footer.js')] } };
    for (const answer of ['failed', 'unknown', { version: 'printed' }]) {
      installed.setup.mockResolvedValue(answer);
      for (const [state, own] of Object.entries(states)) {
        codex(own);
        expect((await rows()).codex?.fix, `${state} ${JSON.stringify(answer)}`).toBe(answer === 'failed' ? again : 'claudinho init codex');
      }
    }
    expect(installed.setup).toHaveBeenLastCalledWith(path, [folder, bin]);
    // An entry of the user's own is still theirs to look at before it goes.
    codex({ command: 'wrapper' });
    for (const [answer, last] of [['failed', again], [{ version: 'printed' }, 'claudinho init codex']] as const) {
      installed.setup.mockResolvedValue(answer);
      expect((await rows()).codex?.fix).toMatch(/^if it is not yours to keep, delete the claudinho-footer entry in /);
      expect((await rows()).codex?.fix?.endsWith(`: ${last}`), String((await rows()).codex?.fix)).toBe(true);
    }
    // One that is installed again anyway is not asked, nor is one where there is none.
    installed.setup.mockClear();
    codex();
    installed.ask.mockResolvedValue({ version: '0.18.0' });
    expect((await rows()).codex?.fix).toBe(again);
    for (const one of [path, join(bin, WIN ? 'claudinho.cmd' : 'claudinho')]) rmSync(one);
    expect((await rows()).codex?.fix).toBe('npm i -g @claudinho/cli (then: claudinho init codex)');
    expect(installed.setup).not.toHaveBeenCalled();
  });
  it('a config whose form would have `init codex` refuse is said before anybody types it', async () => {
    put(join(home, '.codex', 'config.toml'), '# mine\nfeatures = { other = true }\n');
    codex(undefined, { feature: false });
    expect((await rows()).codex).toMatchObject({ status: 'warn', message: "one of Codex's settings, or its version, keeps the footer from working", fix: 'claudinho init codex', note: expect.stringContaining('it changes noth') });
  });
  it('nothing of what the settings run is printed: not a command, an address, nor a path', async () => {
    const editors = ['/opt/k=s3cret/claudinho.sh', '//s3cret@example.invalid/claudinho.sh', '/gone/s3cret/claudinho.sh', `${script(join(home, 's3cret', 'claudinho.sh'))} prompt`, 'node /gone/s3cret/claudinho.js'];
    for (const command of editors) {
      claudeSettings({ statusLine: { type: 'command', command } });
      cursorSettings({ statusLine: { type: 'command', command } });
      for (const lang of ['en', 'es', 'pt', 'fr']) for (const { text } of [await run({ lang }), await run({ lang, json: true })]) expect(text, command).not.toContain('s3cret');
    }
    const there = put(join(home, 's3cret', 'dist', 'codex-footer.js'), '');
    const entries = [
      ...['/usr/bin/env API_TOKEN=s3cret /usr/local/bin/node', '//s3cret@example.invalid/node', '/gone/s3cret/node'].map((command) => ({ command })),
      ...['/opt/x.js --import=https://user:s3cret@example.invalid/codex-footer.js', '//s3cret@example.invalid/codex-footer.js', '/gone/s3cret/dist/codex-footer.js', there].map((path) => ({ args: [path] })),
    ];
    for (const entry of entries) {
      codex({ ...registered(), ...entry });
      for (const lang of ['en', 'es', 'pt', 'fr']) for (const { text } of [await run({ lang }), await run({ lang, json: true })]) expect(text, JSON.stringify(entry)).not.toContain('s3cret');
      expect((await rows()).codex?.status, JSON.stringify(entry)).not.toBe('ok');
    }
  });
  it.skipIf(WIN)('an installed Claudinho reached through a link and `..` is no crash', async () => {
    // `link/..` is the parent of where the link leads: only the system's own resolver follows it so.
    mkdirSync(join(root, 'far', 'deep'), { recursive: true });
    program('claudinho', join(root, 'far', 'bin'));
    symlinkSync(join(root, 'far', 'deep'), join(home, 'link'));
    ours(join(root, 'far'));
    codex({ ...registered(), args: [put(join(root, 'far', 'dist', 'codex-footer.js'), '')] });
    process.env.PATH = [`${home}/link/../bin`, bin].join(delimiter);
    rmSync(join(bin, 'claudinho'));
    expect((await rows()).codex?.status).toBe('ok');
  });
  it('one that runs another Claudinho than the installed one or this one is `!`', async () => {
    if (WIN) return;
    const pkg = join(root, 'lib', 'cli', 'dist');
    ours(join(root, 'lib', 'cli'));
    put(join(pkg, 'index.js'), '');
    chmodSync(join(pkg, 'index.js'), 0o755);
    rmSync(join(bin, 'claudinho'));
    symlinkSync(join(pkg, 'index.js'), join(bin, 'claudinho'));
    codex({ ...registered(), args: [put(join(pkg, 'codex-footer.js'), '')] });
    expect((await rows()).codex?.status).toBe('ok');
    const other = put(join(home, 'old', 'dist', 'codex-footer.js'), '');
    codex({ ...registered(), args: [other] });
    // What is no package of ours is not run, nor judged.
    for (const manifest of [undefined, '{', 'null', '{"name":"another"}']) {
      if (manifest !== undefined) put(join(home, 'old', 'package.json'), manifest);
      installed.ask.mockClear();
      expect((await rows()).codex, manifest).toMatchObject({ status: 'warn', message: 'the footer is registered in a form Claudinho did not write, so it was not checked' });
      expect(installed.ask, manifest).toHaveBeenCalledTimes(1);
    }
    // Of ours, and of another version than either.
    put(join(home, 'old', 'package.json'), '{"name":"@claudinho/cli"}');
    installed.ask.mockImplementation(async (at: string) => ({ version: at === join(home, 'old', 'dist', 'index.js') ? '0.18.0' : '0.19.0' }));
    expect((await rows()).codex).toEqual({ id: 'codex', status: 'warn', message: 'the footer runs another Claudinho than this one', fix: 'claudinho init codex' });
  });
  it('one that is there and off, or not whole, is `!` and `init codex` completes it', async () => {
    const off = async () => {
      const fixes: (string | undefined)[] = [];
      for (const [entry, more] of [[setup.registration(), { feature: false }], [{ ...setup.registration(), enabled: false }, {}], [{ ...setup.registration(), disabled_tools: ['football_footer'] }, {}]] as const) {
        codex(entry, more);
        const { codex: row } = await rows();
        expect(row?.status).toBe('warn');
        fixes.push(row?.fix);
      }
      return fixes;
    };
    expect(await off()).toEqual(Array(3).fill('claudinho init codex'));
    // With no other one asked than the installed one and the footer's, for their versions.
    expect(new Set(installed.ask.mock.calls.map(([at]) => at))).toEqual(new Set([join(bin, WIN ? 'claudinho.cmd' : 'claudinho'), join(root, 'cli', 'dist', 'index.js')]));
  });
  it('whichever copy of Claudinho wrote it, and whichever one the terminal runs, `init codex` is all there is to type', async () => {
    vi.stubEnv('npm_config_user_agent', 'npm/10.9.9');
    const project = join(root, 'x', 'node_modules', '.bin');
    runnable(put(join(project, WIN ? 'claudinho.cmd' : 'claudinho'), ''));
    ours(join(root, 'global'));
    const other = { command: runnable(put(join(home, 'other', 'node'), '')) };
    const theirs = { args: [once(join(root, 'global', 'dist', 'codex-footer.js'))] };
    const own = [{}, { env: { CLAUDINHO_TEAM: 'mex' } }, { env_vars: [...registered().env_vars, 'HTTPS_PROXY'] }, { startup_timeout_sec: 30 }];
    for (const path of [[bin], [project, bin], [relative(process.cwd(), project), bin], ['', bin]]) {
      process.env.PATH = path.join(delimiter);
      for (const its of [{}, other, theirs, { ...other, ...theirs }]) for (const more of own) {
        const said = `${path[0]} ${JSON.stringify({ ...its, ...more })}`;
        codex({ ...registered(), ...its, ...more });
        expect((await rows()).codex, said).toEqual({ id: 'codex', status: 'ok', message: 'the footer is set up' });
        for (const wrong of [{ enabled: false }, { args: [join(root, 'gone', 'dist', 'codex-footer.js')] }, { command: join(root, 'gone', 'node') }]) {
          codex({ ...registered(), ...its, ...more, ...wrong });
          expect((await rows()).codex?.fix, `${said} ${JSON.stringify(wrong)}`).toBe('claudinho init codex');
        }
      }
    }
    expect(installed.ask.mock.calls.some(([path]) => String(path).includes(project)), 'a project\'s is not run').toBe(false);
    vi.unstubAllEnvs();
  });
  it('the installed one is installed first where it is older, does not start or is not there', async () => {
    const entry = { ...registered(), env: { CLAUDINHO_TEAM: 'mex' } };
    const states = [{ enabled: false }, { args: [join(root, 'gone', 'dist', 'codex-footer.js')] }, { command: join(root, 'gone', 'node') }, { command: runnable(put(join(home, 'other', 'node'), '')), enabled: false }];
    const program = join(bin, WIN ? 'claudinho.cmd' : 'claudinho');
    const check = async (fix: string, why: string) => {
      for (const own of states) {
        codex({ ...entry, ...own });
        expect((await rows()).codex?.fix, `${why} ${JSON.stringify(own)}`).toBe(fix);
      }
    };
    const answers = (answer: unknown) => installed.ask.mockImplementation(async (at: string) => (at === program ? answer : { version: '0.19.0' }));
    answers({ version: '0.18.0' });
    await check('install @claudinho/cli@latest again with what installed it, then run: claudinho init codex', 'older');
    put(join(bin, 'node_modules', '@claudinho', 'cli', 'package.json'), '{}');
    await check('npm i -g @claudinho/cli@latest (then: claudinho init codex)', 'older');
    answers('failed');
    await check('npm i -g @claudinho/cli@latest (then: claudinho init codex)', 'does not start');
    rmSync(program);
    await check('npm i -g @claudinho/cli (then: claudinho init codex)', 'none');
  });
  it('what the user added to an entry that goes is not lost without a word: its names, never its values', async () => {
    for (const own of [{ cwd: root, env: { CLAUDINHO_TEAM: 's3cret' } }, { env: { PATH: '/x' } }, { command: 'wrapper' }]) {
      codex({ ...registered(), ...own });
      expect((await rows()).codex?.fix, JSON.stringify(own)).toBe(`if it is not yours to keep, delete the claudinho-footer entry in ${join('~', '.codex', 'config.toml')} (note first what you added to it), then run: claudinho init codex`);
    }
  });
  it('where a setting would have `init codex` refuse, what is gone is still said, and that it changes nothing', async () => {
    for (const gone of [{ command: join(root, 'gone', 'node') }, { args: [join(root, 'gone', 'dist', 'codex-footer.js')] }]) {
      codex({ ...registered(), ...gone, disabled_tools: ['football_footer'] });
      expect((await rows()).codex).toMatchObject({ status: 'fail', fix: 'claudinho init codex', note: 'it changes nothing, and says what stops it' });
    }
  });
  it('one a Codex setting, another layer or an old Codex keeps from working is `!`; `init codex` says which, and nothing of the settings is printed; so where nothing is registered yet', async () => {
    const blocked = { id: 'codex', status: 'warn', message: "one of Codex's settings, or its version, keeps the footer from working", fix: 'claudinho init codex', note: 'it changes nothing, and says what stops it' };
    codex({ ...registered(), disabled_tools: ['football_footer', 's3cret'] });
    expect((await rows()).codex).toEqual(blocked);
    codex(registered(), { userAgent: 'codex/0.170.0' });
    expect((await rows()).codex).toEqual(blocked);
    codex(undefined, { userAgent: 'codex/0.170.0' });
    expect((await rows()).codex).toEqual(blocked);
    // It sets nothing up, so nothing is installed for it.
    installed.ask.mockResolvedValue('unknown');
    expect((await rows()).codex?.fix).toBe('npx -y @claudinho/cli@latest init codex');
    installed.ask.mockResolvedValue({ version: '0.19.0' });
    codex(undefined, { project: { mcp_servers: { 'claudinho-footer': registered() } } });
    expect((await rows()).codex).toEqual(blocked);
  });
  it('an entry in a form setup does not write is not judged, and nothing of it is printed', async () => {
    const [script = ''] = registered().args;
    for (const entry of [
      { command: 'wrapper', args: ['--token=s3cret'] },
      { command: 'env', args: ['SECRET=s3cret', script] },
      { ...registered(), args: [script, '--token=s3cret'] },
      { ...registered(), args: [] },
      { ...registered(), args: 's3cret' },
      { ...registered(), command: 7 },
    ]) {
      codex(entry);
      const { codex: row, all } = await rows();
      expect(row).toMatchObject({ status: 'warn', message: 'the footer is registered in a form Claudinho did not write, so it was not checked' });
      expect(row?.fix).toMatch(/^if it is not yours to keep, delete the claudinho-footer entry in .*, then run: claudinho init codex$/);
      expect(JSON.stringify(all)).not.toContain('s3cret');
      expect((await run()).text).not.toContain('s3cret');
    }
  });
  it('a file is told by its number on its own disk; one that has none is not told so', () => {
    expect(oneFile({ dev: 1n, ino: 7n }, { dev: 1n, ino: 7n })).toBe(true);
    expect(oneFile({ dev: 1n, ino: 7n }, { dev: 2n, ino: 7n })).toBe(false);
    expect(oneFile({ dev: 1n, ino: 7n }, { dev: 1n, ino: 8n })).toBe(false);
    for (const [one, other] of [[0n, 0n], [0n, 7n], [7n, 0n]] as const) expect(oneFile({ dev: 1n, ino: one }, { dev: 1n, ino: other })).toBeUndefined();
  });
  it.runIf(process.platform === 'darwin')('nor does the data volume\u2019s own spelling of it make it another one', async () => {
    const [script = ''] = registered().args;
    const other = `/System/Volumes/Data${script}`;
    expect(existsSync(other)).toBe(true);
    codex({ ...registered(), args: [other] });
    expect((await rows()).codex).toMatchObject({ status: 'ok', message: 'the footer is set up' });
  });
  it('an address or a flag that ends in our file name is no path of ours, nor is a Node named from wherever Codex is', async () => {
    const [script = ''] = registered().args;
    for (const entry of [{ ...registered(), args: ['--import=https://user:s3cret@example.invalid/codex-footer.js'] }, { command: './s3cret/node', args: [script] }, { command: 'node', args: [script] }, { ...registered(), args: ['s3cret/codex-footer.js'] }]) {
      codex(entry);
      const { codex: row, all } = await rows();
      expect(row).toMatchObject({ status: 'warn', message: expect.stringContaining('a form Claudinho did not write') });
      expect(JSON.stringify(all)).not.toContain('s3cret');
    }
  });
  it('nothing is to be deleted while `init codex` would refuse to write it again', async () => {
    const other = { ...registered(), command: runnable(put(join(home, 'other', 'node'), '')) };
    const wrapper = { command: 'wrapper', args: [] };
    const moved = { ...registered(), args: [join(root, 'gone', 'dist', 'codex-footer.js')] };
    for (const entry of [other, wrapper, moved]) {
      for (const more of [{ project: { features: { tui_extensions_statusline: false } } }, { userAgent: 'codex/0.170.0' }]) {
        codex(entry, more);
        expect((await rows()).codex?.fix).toBe('claudinho init codex');
        expect((await run()).text).toContain('(it changes nothing, and says what stops it)');
      }
    }
  });
  it('a configuration too large for setup to write in is said, only where setup would write', async () => {
    const large = { bytes: REPLY_LIMIT - 100 * 1024 };
    codex(undefined, large);
    expect((await rows()).codex).toMatchObject({ status: 'warn', fix: 'claudinho init codex' });
    codex(registered(), large);
    expect((await rows()).codex?.status).toBe('ok');
    // Another copy's would be written again, whole as it is.
    codex({ ...registered(), command: join(root, 'gone', 'node') }, large);
    expect((await rows()).codex).toMatchObject({ status: 'fail', fix: 'claudinho init codex', note: 'it changes nothing, and says what stops it' });
  });
  it('a Codex that refuses its own settings is not one that did not answer', async () => {
    program('codex');
    const close = vi.fn(async () => {});
    rpc.open.mockResolvedValue({ request: vi.fn(async () => { throw new CodexRejected('Codex rejected config/read.'); }), close, info: {} });
    expect((await rows()).codex).toMatchObject({ status: 'warn', message: 'Codex cannot read its own settings, so its footer was not checked' });
    expect(close).toHaveBeenCalledTimes(1);
  });
  it('a Codex that refuses to start a session says nothing of its settings', async () => {
    program('codex');
    rpc.open.mockRejectedValue(new CodexRejected('Codex rejected initialize.'));
    expect((await rows()).codex).toMatchObject({ status: 'warn', message: 'Codex gave no usable answer, so its footer was not checked' });
  });
  it('a Codex that does not answer, or answers what cannot be read, is `!`, never a problem', async () => {
    program('codex');
    expect((await rows()).codex).toMatchObject({ status: 'warn', message: 'Codex gave no usable answer, so its footer was not checked' });
    const close = vi.fn(async () => {});
    rpc.open.mockResolvedValue({ request: vi.fn(async () => { throw new Error('x'); }), close, info: {} });
    expect((await rows()).codex).toMatchObject({ status: 'warn', message: 'Codex gave no usable answer, so its footer was not checked' });
    expect(close).toHaveBeenCalledTimes(1);
    rpc.open.mockResolvedValue({ request: vi.fn(async () => ({})), close, info: {} });
    expect((await rows()).codex?.status).toBe('warn');
  });
});

describe('the whole of it', () => {
  /** A setup with each kind of problem, for the summary, the languages and the width. */
  function broken(installed = true): void {
    if (installed) program('claudinho');
    follow(LIGA);
    snapshot('mex.1', { schedule: { index: [], updatedAt: ago(12), attemptedAt: ago(12), failures: 0, complete: true } });
    claudeSettings({ enabledPlugins: PLUGIN, statusLine: STATUS });
    cursorSettings({ statusLine: installed ? { type: 'command', command: '~/bin/claudinho-line.sh' } : STATUS });
    codex({ ...registered(), command: join(home, '.nvm', 'versions', 'node', 'v22.20.0', 'bin', 'node') });
  }

  it('`--json` gives a fix its remark, as the text does', async () => {
    program('claudinho');
    expect((await rows()).following).toEqual({ id: 'following', status: 'off', message: 'nothing yet', fix: 'claudinho follow premier-league', note: '--list shows all 16' });
    follow(LIGA);
    snapshot('mex.1', { schedule: { index: [], attemptedAt: ago(5), failures: 3, complete: true } });
    const { all, scores } = await rows();
    expect(scores?.note).toBe("it asks ESPN now and says what happened; this row changes at an editor's next read");
    for (const row of all.checks) expect(Object.keys(row).filter((k) => !['id', 'status', 'message', 'fix', 'note'].includes(k))).toEqual([]);
  });
  it('the summary counts the problems and the things to look at, and a `✗` alone makes the exit nonzero', async () => {
    broken();
    const { text, ok } = await run();
    expect(ok).toBe(false);
    expect(text).toContain('  2 problems found, 1 thing to look at.');
    cursorSettings({ statusLine: STATUS });
    codex(registered());
    const warned = await run();
    expect(warned.ok).toBe(true);
    expect(warned.text).toContain('  No problems found, 1 thing to look at.');
  });

  it('never prints the home folder, in the text or the JSON', async () => {
    broken();
    codex({ command: 'wrapper', args: [] });
    for (const { text } of [await run(), await run({ json: true })]) {
      expect(text).toContain('~');
      expect(text).not.toContain('arturo-home');
    }
  });

  it.skipIf(WIN)('nor by its other spelling; a folder beside it that holds the name is not named, and another is', () => {
    const link = join(root, 'link');
    symlinkSync(home, link);
    process.env.HOME = link;
    for (const [at, said] of [[home, '~/x'], [link, '~/x'], [`${home}-two`, '…/x'], [join(root, 'two'), `${root}/two/x`]] as const) expect(tilde(join(at, 'x'))).toBe(said);
  });
  it.skipIf(WIN)('nor by any other way there: another letter case, doubled separators, `.` and `..` folders, a mount of its own', async () => {
    const user = basename(home);
    const ways: Array<[string, string]> = [
      [home.toUpperCase(), '~/x'],
      [`${dirname(home)}//${user}`, '~/x'],
      [`${dirname(home)}/./${user}/.`, '~/./x'],
      [`${dirname(home)}/bin/../${user}`, '…/x'],
      [`~/../${user}`, '…/x'],
      [`/mnt/${user.toUpperCase()}/x`, '…/x'],
      [`/mnt${home}`, '…/x'],
      [`${home}.bak`, '…/x'],
      [`/mnt/${user}-disk`, '…/x'],
      ...[' ', ':', ';', ',', '=', '|', '+', '%'].map((mark): [string, string] => [`${home}/bin${mark}/mnt${home}`, '…/x']),
      // Inside the home folder, a folder of that name is nobody's; nor is a longer word that holds it.
      [`~/Code/${user}`, `~/Code/${user}/x`],
      // Unless it is the home folder written again.
      [`~/copy${home}`, '…/x'],
      [`~/copy/${home.toUpperCase()}`, '…/x'],
      [`/mnt/x${user}`, `/mnt/x${user}/x`],
      [`/mnt/${user}x`, `/mnt/${user}x/x`],
    ];
    for (const [at, said] of ways) expect(tilde(`${at}/x`), at).toBe(said);
    process.env.CLAUDINHO_COMPETITION = `~/x:/mnt${home}/y`;
    expect((await rows()).following?.message).toContain('…/y');
    delete process.env.CLAUDINHO_COMPETITION;
    process.env.XDG_CONFIG_HOME = put(`${dirname(home)}/bin/../${user}/a-file`, '');
    expect(JSON.stringify((await rows()).all)).not.toContain(user);
    process.env.XDG_CONFIG_HOME = `${dirname(home)}/MNT/${user}`;
    put(join(dirname(home), 'MNT', user), '');
    expect(JSON.stringify((await rows()).all)).not.toContain(user);
  });
  it('a character that cleaning drops does not hide the name', async () => {
    for (const mark of ['\uFE0F', '\u200B', '\u0007']) {
      for (const path of [`${home}${mark}/bin/x`, `${home.slice(0, -2)}${mark}${home.slice(-2)}/bin/x`]) {
        expect(tilde(path), JSON.stringify(path)).toBe('~/bin/x');
        process.env.CLAUDINHO_COMPETITION = path;
        for (const { text } of [await run(), await run({ json: true })]) expect(text.replaceAll(mark, '').replaceAll('\\u0007', ''), JSON.stringify(path)).not.toContain('arturo-home');
        await expect(run({ competition: path })).rejects.toThrow(/^(?!.*arturo-home)/s);
      }
    }
  });
  it('two paths joined by a character that cleaning drops are two paths, whatever the first one is', () => {
    for (const mark of ['\u200B', '\uFE0F', '\u0007', '\u{1F600}']) {
      expect(tilde(`~/x${mark}/mnt${home}/y`), JSON.stringify(mark)).toBe('…/y');
      expect(tilde(`${home}/x${mark}/mnt${home}`), JSON.stringify(mark)).toBe('…');
    }
  });
  it('a path of any length is cut after the name is out of it, never inside it', async () => {
    const user = basename(home);
    for (let pad = 380; pad <= 400; pad += 1) {
      for (const path of [`/${'a'.repeat(pad)}${home}/x`, `/${'a'.repeat(pad)}/${user}/x`]) expect(tilde(path).includes(user.slice(0, 5)), `${pad}`).toBe(false);
    }
    process.env.CLAUDINHO_COMPETITION = `/${'a'.repeat(20)}${home}`;
    expect((await rows()).following?.message).not.toContain(user.slice(0, 5));
  });
  it('a path longer than is read at all is said without the part the bound cuts into', () => {
    const user = basename(home);
    expect(tilde(`/${'a'.repeat(3000)}/${user}/x`)).toBe('…/x');
    // The bound falls before the name, at several of its letters, and after it.
    for (let pad = 4076; pad <= 4100; pad += 4) {
      for (const path of [`/${'a'.repeat(pad)}/${user}/x`, `/b/${' '.repeat(pad)}/${user}/x`, `~/b/${'\u200B'.repeat(pad)}/${user}/x`]) expect(tilde(path).includes(user.slice(0, 5)), `${pad}`).toBe(false);
    }
  });
  it('a text with no folder in it is no path: the user\u2019s own name there is a word', () => {
    for (const text of [basename(home), ` ${basename(home)}  FC`]) expect(tilde(text)).toBe(text);
  });
  it('a home folder whose name nothing is left of, or that ends in a space, is `~` all the same', () => {
    for (const name of WIN ? ['\u{1F600}'] : ['\u{1F600}', 'ana ', ' ana', '\u200B']) {
      process.env.HOME = process.env.USERPROFILE = join(root, name);
      expect(tilde(join(root, name, 'x')), JSON.stringify(name)).toBe(join('~', 'x'));
      expect(tilde(join(root, name)), JSON.stringify(name)).toBe('~');
      // Nobody else's folder beside it is.
      expect(tilde(join(root, 'bob', 'x')), JSON.stringify(name)).toBe(join(root, 'bob', 'x'));
    }
  });
  it('a home folder of any name is `~`: regex characters, an accent written either way, what cleaning drops, a space of any kind', async () => {
    const spaced = ['Jane Doe', 'Jane\u00A0Doe', 'Jane\u2009Doe', 'Jane  Doe'];
    const names = [['a(x'], ['jose\u0301', 'jos\u00E9'], ['ana\u{1F600}'], ['ana\uFE0F'], ['mi\u200Cna'], ['mi\u200Dna'], spaced];
    for (const same of names) {
      for (const name of same) {
        process.env.HOME = process.env.USERPROFILE = join(root, name);
        for (const spelled of same) expect(tilde(`${join(root, spelled)}/x`), JSON.stringify([name, spelled])).toBe('~/x');
      }
    }
    // A letter that is two in the other case.
    for (const [name, other] of [['Wei\u00DF', 'WEISS'], ['WEISS', 'wei\u00DF'], ['\u0130pek', 'i\u0307pek'], ['\uFB01n', 'FIN'], ['Wei\u00DF', 'WEI\u1E9E'], ['WEISS', 'wei\u1E9E'], ['\u03A3\u03AF\u03C3\u03C5\u03C2', '\u03C3\u03AF\u03C3\u03C5\u03C3']] as const) {
      process.env.HOME = process.env.USERPROFILE = join(root, name);
      expect(tilde(join(root, other, 'x')), name).toMatch(/^[~…][\\/]x$/);
      expect(tilde(join(root, other)), name).toMatch(/^[~…]$/);
      expect(tilde(join('/mnt', other, 'x')), name).toBe('…/x');
      expect(tilde(join('/mnt', `${other}.bak`, 'x')), name).toBe('…/x');
      // Written again inside itself, in that case or its own.
      for (const again of [name, other]) expect(tilde(join(root, name, 'copy', root, again, 'x')), `${name} ${again}`).toBe('…/x');
    }
    // The text is wrapped at any space, and joined again with a plain one.
    process.env.HOME = process.env.USERPROFILE = join(root, 'Jane Doe');
    process.env.XDG_CACHE_HOME = put(join(root, 'Jane\u00A0Doe', 'a-file'), '');
    follow(LIGA);
    for (const { text } of [await run(), await run({ json: true })]) expect(text.replace(/\s+/g, ' ')).not.toContain('Jane Doe');
    if (WIN) return;
    process.env.HOME = '/';
    expect(tilde('/x/y')).toBe('/x/y');
  });
  it.skipIf(WIN)('a folder of a PATH is entered as a shell enters it', async () => {
    program('claudinho');
    claudeSettings({ statusLine: STATUS, hooks: HOOK });
    cursorSettings({ statusLine: STATUS });
    for (const [folder, status] of [[`${bin}/`, 'ok'], [`${bin}/../bin`, 'ok'], [`${root}/gone/../bin`, 'fail'], [`${bin}\\`, 'fail'], [`${bin}\\/`, 'fail']] as const) {
      process.env.PATH = folder;
      const { claude, cursor } = await rows();
      expect([claude?.status, cursor?.status], folder).toEqual([status, status]);
    }
  });

  it.each([
    ['es', '  ✗ Claude Code   el plugin está activado, pero no se encontró ningún Claudinho', 'su línea de estado ejecuta `claudinho prompt`', 'el pie usa un Node que ya no existe o no se puede ejecutar', '3 problemas.'],
    ['pt', '  ✗ Claude Code   o plugin está ativado, mas nenhum Claudinho instalado foi', 'a linha de status dele executa `claudinho prompt`', 'o rodapé usa um Node que não existe mais ou não pode ser', '3 problemas.'],
    ['fr', "  ✗ Claude Code   le plugin est activé, mais aucun Claudinho installé n'a été", "sa ligne d'état exécute `claudinho prompt`", "le pied de page utilise un Node qui n'existe plus ou ne peut", '3 problèmes.'],
  ])('%s is that language, not another', async (lang, ...said) => {
    broken(false);
    const { text } = await run({ lang });
    for (const s of said) expect(text).toContain(s);
  });

  it.each(['es', 'pt', 'fr'])('speaks %s in every row, with no English sentence and no hole left in one', async (lang) => {
    for (const installed of [false, true]) {
      broken(installed);
      const en = await run();
      const { text } = await run({ lang });
      expect(text).not.toMatch(/\{\w+\}|doctor\./);
      const words = (s: string) => new Set(s.split('\n').map((l) => l.trim()).filter((l) => /[a-z]{3}.* .*[a-z]{3}/.test(l)));
      const same = [...words(text)].filter((l) => words(en.text).has(l) && !/^(→|Claudinho)|~/.test(l));
      expect(same).toEqual([]);
    }
  });

  // Every width from 40 to 90, in parts: a slow disk makes one of all of them long.
  it.each([40, 50, 60, 70, 80])('a command is never broken, whatever the terminal: from %i columns', async (from) => {
    broken(false);
    expect((await run()).text.split('\n').some((l) => l.includes('`claudinho prompt`'))).toBe(true);
    const columns = Object.getOwnPropertyDescriptor(process.stdout, 'columns');
    try {
      for (let width = from; width <= from + 10; width += 1) {
        Object.defineProperty(process.stdout, 'columns', { value: width, configurable: true });
        const { text } = await run();
        expect(text, String(width)).toContain('`claudinho prompt`');
        expect(text, String(width)).toContain('npm i -g @claudinho/cli\n');
        cursorSettings('{');
        expect((await run()).text, String(width)).toContain('npx -y @claudinho/cli@latest doctor\n');
        // French puts a space before its colon: the line does not break there.
        expect((await run({ lang: 'fr' })).text, String(width)).not.toMatch(/^\s*[:;]/m);
        cursorSettings({ statusLine: STATUS });
      }
    } finally {
      if (columns) Object.defineProperty(process.stdout, 'columns', columns);
      else Reflect.deleteProperty(process.stdout, 'columns');
    }
  });
  it('no line of prose is wider than the terminal', async () => {
    broken();
    for (const lang of ['en', 'es', 'pt', 'fr']) {
      for (const failures of [0, 3]) {
        // Failed tries: the row with the longest remark.
        snapshot('mex.1', { schedule: { index: [], attemptedAt: ago(5), failures, complete: true } });
        const { text } = await run({ lang });
        // The last line is the disclaimer, printed as every command prints it.
        for (const line of text.trimEnd().split('\n').slice(0, -1)) if (!/[/\\]/.test(line)) expect(displayWidth(line), line).toBeLessThanOrEqual(80);
      }
    }
  });
});

describe('the built binary', () => {
  const env = () => ({ PATH: bin, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: join(home, '.config'), XDG_CACHE_HOME: join(home, '.cache'), NO_COLOR: '1', ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}) });
  it('exits 0 on a fresh machine and 1 with a `✗`, the JSON whole on stdout', () => {
    if (!existsSync(CLI)) return;
    expect(execFileSync(process.execPath, [CLI, 'doctor'], { encoding: 'utf8', env: env() })).toContain('No problems found.');
    follow('{');
    const r = spawnSync(process.execPath, [CLI, 'doctor', '--json'], { encoding: 'utf8', env: env() });
    expect(r.status).toBe(1);
    expect(JSON.parse(r.stdout).ok).toBe(false);
    expect(r.stderr).toBe('');
  });
});
