/**
 * A name typed as several words, without quotes: `next Real Madrid`,
 * `team South Korea`, `follow laliga --team Real Madrid`, `follow Premier
 * League`. The option parser used to hand the command the first word and drop
 * the rest without a word. Here the program is parsed as the shell hands it
 * over, and what each command is CALLED with is read: the same call as the
 * quoted form's, so everything the command does below it is the same answer.
 */
import { competitionValue, SUPPORTED } from '@claudinho/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../src/commands', async (importActual) => ({
  ...(await importActual<typeof import('../src/commands')>()),
  cmdNext: vi.fn(),
  cmdTeam: vi.fn(),
  cmdMarkets: vi.fn(),
  cmdFollow: vi.fn(),
}));
import { cmdFollow, cmdMarkets, cmdNext, cmdTeam } from '../src/commands';
import { buildProgram } from '../src/program';

const SPIES = { next: cmdNext, team: cmdTeam, markets: cmdMarkets, follow: cmdFollow } as const;
const savedConfig = process.env.XDG_CONFIG_HOME;
beforeEach(() => {
  for (const spy of Object.values(SPIES)) vi.mocked(spy).mockReset();
  // No saved choice of this machine is read.
  process.env.XDG_CONFIG_HOME = '/nonexistent/claudinho-team-words';
});
afterEach(() => {
  if (savedConfig === undefined) delete process.env.XDG_CONFIG_HOME;
  else process.env.XDG_CONFIG_HOME = savedConfig;
});

/** What the command is called with, its context left out, for these arguments. */
async function callOf(...argv: string[]): Promise<unknown[]> {
  const spy = vi.mocked(SPIES[argv[0] as keyof typeof SPIES]);
  spy.mockClear();
  await buildProgram().parseAsync(argv, { from: 'user' });
  expect(spy, argv.join(' ')).toHaveBeenCalledTimes(1);
  return (spy.mock.calls[0] as unknown[]).slice(0, -1);
}

describe('a team typed as several words is the call its quoted form makes', () => {
  it.each([
    [['next', 'Real', 'Madrid'], ['next', 'Real Madrid'], ['Real Madrid']],
    [['next', 'Real', '-c', 'laliga', 'Madrid'], ['next', '-c', 'laliga', 'Real Madrid'], ['Real Madrid']],
    [['next', 'Paris', 'Saint-Germain', '--json'], ['next', 'Paris Saint-Germain', '--json'], ['Paris Saint-Germain']],
    [['team', 'South', 'Korea'], ['team', 'South Korea'], ['South Korea']],
    [['markets', 'next', 'South', 'Korea'], ['markets', 'next', 'South Korea'], ['next', 'South Korea']],
    [['follow', 'laliga', '--team', 'Real', 'Madrid'], ['follow', 'laliga', '--team', 'Real Madrid'], ['laliga', { team: 'Real Madrid' }]],
    [['follow', '--team', 'Real', 'Madrid'], ['follow', '--team', 'Real Madrid'], [undefined, { team: 'Real Madrid' }]],
    [['follow', '--also', 'laliga', '--team', 'Real', 'Madrid'], ['follow', '--also', 'laliga', '--team', 'Real Madrid'], [undefined, { also: 'laliga', team: 'Real Madrid' }]],
    [['follow', '--team', 'Real', 'Madrid', '--also', 'laliga'], ['follow', '--team', 'Real Madrid', '--also', 'laliga'], [undefined, { also: 'laliga', team: 'Real Madrid' }]],
  ])('%j', async (words, quoted, expected) => {
    expect(await callOf(...words)).toEqual(expected);
    expect(await callOf(...quoted)).toEqual(expected);
  });

  it('a word that is no part of a name is part of the query, never dropped', async () => {
    expect(await callOf('next', 'Mexico', 'today')).toEqual(['Mexico today']);
    expect(await callOf('follow', 'laliga', 'Real', 'Madrid')).toEqual(['laliga Real Madrid', {}]);
  });
});

describe('a competition typed as several words', () => {
  it.each([
    [['follow', 'Premier', 'League'], ['Premier League', {}]],
    [['follow', 'Premier', 'League', '--team', 'West', 'Ham'], ['Premier League', { team: 'West Ham' }]],
    [['follow', '--also', 'Champions', 'League', '--team', 'Real', 'Madrid'], [undefined, { also: 'Champions League', team: 'Real Madrid' }]],
    [['follow', '--drop', 'Champions', 'League'], [undefined, { drop: 'Champions League' }]],
  ])('%j', async (words, expected) => {
    expect(await callOf(...words)).toEqual(expected);
  });
});

describe('the competition after `--team <name>`', () => {
  it.each([
    [['follow', '--team', 'Arsenal', 'premier-league'], ['premier-league', { team: 'Arsenal' }]],
    [['follow', '--team', 'Real Madrid', 'laliga'], ['laliga', { team: 'Real Madrid' }]],
    [['follow', '--team', 'Real', 'Madrid', 'laliga'], ['laliga', { team: 'Real Madrid' }]],
    [['follow', '--team', 'Inter', 'Serie', 'A'], ['Serie A', { team: 'Inter' }]],
    [['follow', '--team', 'Mexico', 'fifa.friendly'], ['fifa.friendly', { team: 'Mexico' }]],
    // `off` with a team is refused by the command, which must be told both.
    [['follow', '--team', 'Arsenal', 'off'], ['off', { team: 'Arsenal' }]],
    // After `--`, as after any option that takes several words.
    [['follow', '--team', 'Real', 'Madrid', '--', 'laliga'], ['laliga', { team: 'Real Madrid' }]],
  ])('%j', async (words, expected) => {
    expect(await callOf(...words)).toEqual(expected);
  });

  it('the longest tail that names one is the competition: every supported name, whatever its last words name', async () => {
    for (const row of SUPPORTED) {
      for (const name of [row.alias, row.name, ...(row.otherNames ?? []), ...(row.shortForms ?? [])]) {
        const [competition, opts] = await callOf('follow', '--team', 'Some', 'Team', ...name.split(' '));
        expect(competitionValue(competition as string), name).toEqual(competitionValue(name));
        expect(opts, name).toEqual({ team: 'Some Team' });
      }
    }
  });

  it('a competition named elsewhere is the one: the words after `--team` are all the team', async () => {
    expect(await callOf('follow', 'laliga', '--team', 'Arsenal', 'epl')).toEqual(['laliga', { team: 'Arsenal epl' }]);
    expect(await callOf('follow', '--also', 'laliga', '--team', 'Arsenal', 'epl')).toEqual([undefined, { also: 'laliga', team: 'Arsenal epl' }]);
  });

  it('a lone word after `--team` is the team, even when it names a competition', async () => {
    expect(await callOf('follow', '--team', 'laliga')).toEqual([undefined, { team: 'laliga' }]);
  });
});

describe('nothing typed, and an empty value, are what they were', () => {
  it.each([
    [['next'], [undefined]],
    [['next', ''], ['']],
    [['markets'], [undefined, undefined]],
    [['markets', 'next'], ['next', undefined]],
    [['follow'], [undefined, {}]],
    [['follow', ''], ['', {}]],
    [['follow', '--list'], [undefined, { list: true }]],
    [['follow', 'laliga', '--team', ''], ['laliga', { team: '' }]],
    [['follow', '--also', '', '--team', 'Arsenal'], [undefined, { also: '', team: 'Arsenal' }]],
  ])('%j', async (words, expected) => {
    expect(await callOf(...words)).toEqual(expected);
  });
});
