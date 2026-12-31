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

vi.mock('node:child_process', async (original) => ({ ...(await original<typeof import('node:child_process')>()), spawn: vi.fn(() => ({ unref: vi.fn(), on: vi.fn() })) }));
import { spawn } from 'node:child_process';
import { InputError } from '../src/commands';
import { typedArgs } from '../src/options';
import { buildProgram, fail } from '../src/program';
import { namedFeed } from '../../core/test/named-feed';

const ENV = ['HOME', 'USERPROFILE', 'PATH', 'CODEX_HOME', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'CLAUDINHO_COMPETITION', 'CLAUDINHO_TEAM', 'CLAUDINHO_LANG', 'CLAUDINHO_TZ', 'CLAUDINHO_SOURCE', 'CLAUDINHO_FLAVOR'] as const;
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
  // No program of this machine is found, and none is started.
  Object.assign(process.env, { PATH: join(root, 'bin'), HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: join(home, '.config'), XDG_CACHE_HOME: join(home, '.cache'), CLAUDINHO_LANG: 'en' });
  vi.mocked(spawn).mockClear();
  said = '';
  const write = (text: unknown): boolean => {
    said += String(text);
    return true;
  };
  vi.spyOn(process.stdout, 'write').mockImplementation(write);
  vi.spyOn(process.stderr, 'write').mockImplementation(write);
  vi.spyOn(process, 'exit').mockImplementation(() => { throw new Exit(); });
  vi.spyOn(globalThis, 'fetch').mockImplementation(namedFeed(async () => new Response(JSON.stringify({ events: [] }), { status: 200, headers: { 'content-type': 'application/json' } })));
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
    [['live', '--lang=--HOME/x'], `error: option '--lang <code>' argument '…/x' is invalid. The value is missing.\n`],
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

  it('a path it repeats is on one line, whatever is in it', async () => {
    expect(await output('today', `--x\u001b[2J\ny=${join(home, 'x')}`)).toBe(`error: unknown option '--x[2J y=${X}'\n`);
  });
});

describe('a command that repeats what was typed says the home folder as `~`', () => {
  it.each([
    [['next', 'HOME/x', '-c', 'world-cup']],
    [['next', 'HOME/x', '-c', 'premier-league']],
    [['today', 'HOME/x', '-c', 'world-cup'], X],
    [['markets', 'HOME/x', '-c', 'world-cup'], X],
    [['markets', 'next', 'HOME/x', '-c', 'world-cup'], X],
    [['markets', 'next', 'HOME/x', '-c', 'premier-league']],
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
    [['follow', '--list', '-c', 'HOME/x']],
    [['doctor', '-c', 'HOME/x'], X],
  ])('%j', async (words, expected = '') => {
    const text = await output(...at(words));
    expect(text).not.toContain(USER);
    expect(text).toContain(expected);
    expect(text).not.toBe('');
  });

  it('from the environment too', async () => {
    /** But where the config file is, which `follow` says so that it can be found. */
    const printed = async (...words: string[]): Promise<string> => (await output(...words)).replaceAll(join(home, '.config'), '');
    for (const name of ['CLAUDINHO_COMPETITION', 'CLAUDINHO_TEAM', 'CLAUDINHO_TZ', 'CLAUDINHO_SOURCE']) {
      process.env[name] = join(home, 'x');
      for (const words of [['next'], ['live'], ['follow'], ['doctor'], ['markets', 'next'], ['vibe'], ['ambient']]) {
        expect(await printed(...words), `${name} ${words.join(' ')}`).not.toContain(USER);
        expect(await printed(...words, '-c', 'world-cup'), `${name} ${words.join(' ')} -c`).not.toContain(USER);
      }
      delete process.env[name];
    }
  });

  it('a home folder short enough to be repeated whole, whatever the provider answered', async () => {
    process.env.HOME = process.env.USERPROFILE = join(sep, 'h', USER);
    const typed = join(process.env.HOME, 'x');
    const day = new Date(Date.now() + 2 * 86_400_000).toISOString();
    // The provider files it under its own day, so one month's list holds it, never two.
    const filed = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(day)).replaceAll('-', '');
    const side = (id: string, abbreviation: string, displayName: string, homeAway?: string) => ({ ...(homeAway ? { homeAway, score: '0' } : {}), team: { id, abbreviation, displayName } });
    const event = { id: '760999', date: day, season: { slug: 'regular-season' }, status: { type: { name: 'STATUS_SCHEDULED', state: 'pre' }, period: 0 }, competitions: [{ competitors: [side('359', 'ARS', 'Arsenal', 'home'), side('363', 'CHE', 'Chelsea', 'away')] }] };
    const refused = { ...event, id: '761000', status: { type: { name: 'STATUS_NEW', state: 'limbo' } } };
    const stats = ['rank', 'gamesPlayed', 'wins', 'ties', 'losses', 'pointsFor', 'pointsAgainst', 'pointDifferential', 'points'].map((name) => ({ name, value: name === 'rank' ? 1 : 0 }));
    const table = { children: [{ name: '2026-27 English Premier League', standings: { entries: [side('359', 'ARS', 'Arsenal'), side('363', 'CHE', 'Chelsea')].map((entry, i) => ({ ...entry, stats: stats.map((stat) => (stat.name === 'rank' ? { ...stat, value: i + 1 } : stat)) })) } }] };
    const season = { year: 2026, displayName: '2026-27 English Premier League', startDate: '2020-08-01T04:00Z', endDate: '2090-06-01T03:59Z' };
    const teams = (slug: string) => ({ sports: [{ slug: 'soccer', leagues: [{ slug, teams: [side('359', 'ARS', 'Arsenal'), side('363', 'CHE', 'Chelsea')] }] }] });
    const seen = new Set<string>();
    // A league, and the cup that has no table; the table read or not; the list of matches whole, not whole, or not read.
    for (const [alias, slug] of [['premier-league', 'eng.1'], ['concacaf-champions-cup', 'concacaf.champions']] as const) {
      for (const events of [[event], [event, refused], undefined]) {
        for (const status of [200, 503]) {
          vi.mocked(fetch).mockImplementation(namedFeed(async (input) => {
            const url = String(input);
            const answers = url.includes('/standings') ? status : url.includes('/teams') || events ? 200 : 503;
            const body = url.includes('/standings') ? table : url.includes('/teams') ? teams(slug) : { leagues: [{ season }], events: filed.startsWith(new URL(url).searchParams.get('dates') ?? '') ? events : [] };
            return new Response(JSON.stringify(body), { status: answers, headers: { 'content-type': 'application/json' } });
          }));
          for (const words of [['next', typed], ['match', typed], ['follow', alias, '--team', typed], ['markets', 'next', typed], ['markets', typed]]) {
            const text = await output(...words, ...(words[0] === 'follow' ? [] : ['-c', alias]));
            expect(text, words.join(' ')).not.toContain(USER);
            for (const line of text.split('\n')) if (line.includes(X)) seen.add(`${words[0]}: ${line.trim()}`);
          }
          // For a program, as it was typed.
          expect(JSON.parse(await output('next', typed, '--json', '-c', alias))).toMatchObject({ team: typed });
        }
      }
    }
    // Each of the sentences that name it was met.
    for (const sentence of [
      `next: Next up for ${X}`, 'match: Not found between', `match: No match with id ${X} was read`,
      ...['next', 'follow'].flatMap((command) => [
        `The competition's roster could not be read whole, so ${X} could not`, `No team called ${X}`, `No fixture for ${X} was read`, `No fixture for ${X} within the next 14 days`,
      ].map((said) => `${command}: ${said}`)),
    ]) expect([...seen].some((line) => line.startsWith(sentence)), `${sentence} in ${[...seen].join('\n')}`).toBe(true);
    process.env.CLAUDINHO_SOURCE = typed;
    expect(await output('follow', 'premier-league', '--team', 'x')).toContain(`Unknown data source ${X}.`);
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
