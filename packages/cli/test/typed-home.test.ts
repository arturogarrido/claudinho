/**
 * What a person types can hold their home folder (`next ~/x`, which the shell
 * writes out). A command that repeats it, the option parser included, says it
 * as `~`: what it prints ends up in a bug report. The program is parsed as the
 * shell hands it over, and all it prints is read.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InputError } from '../src/commands';
import { typedArgs } from '../src/options';
import { buildProgram, fail } from '../src/program';

const ENV = ['HOME', 'USERPROFILE', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'CLAUDINHO_COMPETITION', 'CLAUDINHO_TEAM', 'CLAUDINHO_LANG', 'CLAUDINHO_TZ', 'CLAUDINHO_SOURCE', 'CLAUDINHO_FLAVOR'] as const;
const before: Record<string, string | undefined> = {};
const USER = 'arturo-home';
let root: string;
let home: string;
let said: string;
class Exit extends Error {}
beforeEach(() => {
  for (const name of ENV) {
    before[name] = process.env[name];
    delete process.env[name];
  }
  root = realpathSync(mkdtempSync(join(tmpdir(), 'claudinho-typed-home-')));
  home = join(root, USER);
  mkdirSync(home);
  Object.assign(process.env, { HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: join(home, '.config'), XDG_CACHE_HOME: join(home, '.cache'), CLAUDINHO_LANG: 'en' });
  said = '';
  const write = (text: unknown): boolean => {
    said += String(text);
    return true;
  };
  vi.spyOn(process.stdout, 'write').mockImplementation(write);
  vi.spyOn(process.stderr, 'write').mockImplementation(write);
  vi.spyOn(process, 'exit').mockImplementation(() => { throw new Exit(); });
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ events: [] }), { status: 200, headers: { 'content-type': 'application/json' } }));
});
afterEach(() => {
  vi.restoreAllMocks();
  for (const name of ENV) {
    if (before[name] === undefined) delete process.env[name];
    else process.env[name] = before[name];
  }
  rmSync(root, { recursive: true, force: true });
});

/** All a command line prints. */
async function output(...argv: string[]): Promise<string> {
  said = '';
  try {
    await buildProgram().parseAsync(typedArgs(argv), { from: 'user' });
  } catch (error) {
    if (!(error instanceof Exit)) expect(() => fail(error)).toThrow(Exit);
  }
  return said;
}

/** `HOME` stands for the home folder: vitest names a case before there is one. */
const at = (words: readonly string[]): string[] => words.map((word) => word.replace('HOME', () => home).replaceAll('/', sep));
const X = `~${sep}x`;

describe('the option parser says the home folder as `~`, in every command', () => {
  it.each([
    [['today', '--config=HOME/x'], `error: unknown option '--config=${X}'\n`],
    [['doctor', '--config=HOME/x'], `error: unknown option '--config=${X}'\n`],
    [['follow', '--config=HOME/x'], `error: unknown option '--config=${X}'\n`],
    [['init', 'claude', '--config=HOME/x'], `error: unknown option '--config=${X}'\n`],
    [['_refresh', '--config=HOME/x'], `error: unknown option '--config=${X}'\n`],
    [['--config=HOME/x'], `error: unknown option '--config=${X}'\n`],
    [['HOME/x'], `error: unknown command '${X}'\n`],
    [['init', 'HOME/x'], `error: unknown command '${X}'\n`],
    [['live', '--lang=--HOME/x'], `error: option '--lang <code>' argument '…${sep}x' is invalid. The value is missing.\n`],
    [['ambient', '--columns', 'HOME/x'], `error: option '--columns <n>' argument '${X}' is invalid. a positive integer\n`],
    [['ambient', '--columns', "it's 'HOME/x'"], `error: option '--columns <n>' argument 'it's '${X}'' is invalid. a positive integer\n`],
  ])('%j', async (words, expected) => {
    expect(await output(...at(words))).toBe(expected);
  });

  it('its other errors, and its suggestions, are as they were', async () => {
    expect(await output('today', '--jsn')).toBe("error: unknown option '--jsn'\n(Did you mean --json?)\n");
    expect(await output('tody')).toBe("error: unknown command 'tody'\n(Did you mean today?)\n");
    expect(await output('today', '--lang')).toBe("error: option '--lang <code>' argument missing\n");
  });

  it('what it repeats cannot move the cursor, or be another line', async () => {
    expect(await output('today', '--x\u001b[2J\ny')).toBe("error: unknown option '--x[2J y'\n");
  });
});

describe('a command that repeats what was typed says the home folder as `~`', () => {
  it.each([
    [['next', 'HOME/x', '-c', 'world-cup']],
    [['next', 'HOME/x', '-c', 'premier-league']],
    [['today', 'HOME/x', '-c', 'world-cup'], X],
    [['markets', 'HOME/x', '-c', 'world-cup'], X],
    [['markets', 'next', 'HOME/x', '-c', 'world-cup'], X],
    [['match', 'HOME/x', '-c', 'world-cup']],
    [['match', 'HOME/x', '-c', 'premier-league']],
    [['table', 'HOME/x', '-c', 'premier-league'], X],
    [['bracket', 'HOME/x', '-c', 'world-cup']],
    [['team', 'HOME/x'], X],
    [['today', '-c', 'world-cup', '--source', 'HOME/x'], X],
    [['live', '-c', 'world-cup', '--source', 'nope', '--lang', 'HOME/x'], X],
    [['live', '-c', 'world-cup', '--source', 'nope', '--tz', 'HOME/x'], X],
    [['today', '-c', 'HOME/x'], X],
    [['follow', 'HOME/x'], X],
    [['follow', 'world-cup', '--team', 'HOME/x'], X],
    [['follow', 'premier-league', '--team', 'HOME/x']],
    [['follow', 'premier-league', '--team', 'x', '--source', 'HOME/x'], X],
    [['follow', 'premier-league', '--tz', 'HOME/x'], X],
    [['follow', '--also', 'HOME/x', '--team', 'x'], X],
    [['follow', '--drop', 'HOME/x'], X],
    [['follow', '--list', '-c', 'HOME/x'], X],
    [['doctor', '-c', 'HOME/x'], X],
  ])('%j', async (words, expected = '') => {
    const text = await output(...at(words));
    expect(text).not.toContain(USER);
    expect(text).toContain(expected);
    expect(text).not.toBe('');
  });

  it('from the environment too', async () => {
    for (const name of ['CLAUDINHO_COMPETITION', 'CLAUDINHO_TEAM', 'CLAUDINHO_TZ', 'CLAUDINHO_SOURCE']) {
      process.env[name] = join(home, 'x');
      for (const words of [['next'], ['live'], ['follow'], ['doctor'], ['markets', 'next'], ['vibe'], ['ambient']]) {
        expect(await output(...words), `${name} ${words.join(' ')}`).not.toContain(USER);
        expect(await output(...words, '-c', 'world-cup'), `${name} ${words.join(' ')} -c`).not.toContain(USER);
      }
      delete process.env[name];
    }
  });

  it('a name with a slash in it is a name', async () => {
    expect(await output('team', 'Bodø/Glimt')).toContain('"Bodø/Glimt"');
  });

  it('a word that is the user\u2019s own name is no path, and is said as typed', async () => {
    expect(await output('team', USER)).toContain(`"${USER}"`);
  });
});

it('an input error is still the message alone', () => {
  expect(() => fail(new InputError('x'))).toThrow(Exit);
  expect(said).toBe('x\n');
});
