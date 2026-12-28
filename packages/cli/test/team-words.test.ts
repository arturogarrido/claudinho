/**
 * A name typed as several words, without quotes: `next Real Madrid`,
 * `team South Korea`, `follow laliga --team Real Madrid`, `follow Premier
 * League`. The option parser used to hand the command the first word and drop
 * the rest without a word. Here the program is parsed as the shell hands it
 * over, and what each command is CALLED with is read: the same call as the
 * quoted form's, so everything the command does below it is the same answer.
 */
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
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
import { typedArgs } from '../src/options';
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
  await buildProgram().parseAsync(typedArgs(argv), { from: 'user' });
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

  it('an option written with `=` takes the one word written with it, as every option does', async () => {
    expect(await callOf('follow', 'laliga', '--team=Real Madrid')).toEqual(['laliga', { team: 'Real Madrid' }]);
    expect(await callOf('follow', '--team=Arsenal', 'premier-league')).toEqual(['premier-league', { team: 'Arsenal' }]);
    // The next word is the command's: a competition nobody has, refused.
    expect(await callOf('follow', 'laliga', '--team=Real', 'Madrid')).toEqual(['laliga Madrid', { team: 'Real' }]);
    expect(await callOf('follow', '--drop=--json', 'world-cup')).toEqual(['world-cup', { drop: '--json' }]);
  });

  // `--lang $LOCALE --team=Mexico` with LOCALE unset, in zsh: the shell hands over no value at all.
  describe.each([['--lang'], ['--tz'], ['-c'], ['--competition'], ['--source'], ['--flavor']])('%s with its value missing', (option) => {
    it.each([
      [['follow', 'World', 'Cup', option, '--team=Mexico']],
      [['follow', 'world-cup', option, '--team', 'Mexico']],
      [['follow', option, '--also', 'Premier', 'League']],
      [['follow', option, '--drop=off']],
      [['follow', option, '--drop', 'world-cup']],
      [['follow', option, '-c', 'laliga']],
      [['next', 'Mexico', option, '--json']],
      [[option, '--json', 'next', 'Mexico']],
    ])('refuses to take the next option for it: %j', async (argv) => {
      let said = '';
      const program = buildProgram().exitOverride().configureOutput({ writeErr: (text) => { said += text; } });
      await expect(program.parseAsync(typedArgs(argv), { from: 'user' })).rejects.toThrow('is invalid. The value is missing.');
      expect(said).toContain(option);
      for (const spy of Object.values(SPIES)) expect(spy).not.toHaveBeenCalled();
    });
  });

  it('a value that is there is read as before, one with a dash inside or a time zone that starts with one included', async () => {
    const program = buildProgram();
    await program.parseAsync(['next', 'Mexico', '--tz', '-08:00', '--lang=es', '--flavor', '', '-c', 'premier-league', '--source', 'espn'], { from: 'user' });
    expect(program.opts()).toMatchObject({ tz: '-08:00', lang: 'es', flavor: '', competition: 'premier-league', source: 'espn' });
    expect(cmdNext).toHaveBeenCalledTimes(1);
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

  it.each([
    [['follow', '--team', 'Jamaica', 'Concacaf', 'Nations-League'], ['Concacaf Nations-League', { team: 'Jamaica' }]],
    [['follow', '--team', 'Chelsea', 'Club', 'world-cup'], ['Club world-cup', { team: 'Chelsea' }]],
    [['follow', '--team', 'Boca', 'Juniors', 'Copa', 'Libertadores'], ['Copa Libertadores', { team: 'Boca Juniors' }]],
    [['follow', '--team', 'Athletic', 'Club', 'laliga'], ['laliga', { team: 'Athletic Club' }]],
  ])('the longest tail, also when its last word names another one: %j', async (words, expected) => {
    expect(await callOf(...words)).toEqual(expected);
  });

  it('a competition named elsewhere is the one: the words after `--team` are all the team', async () => {
    expect(await callOf('follow', 'laliga', '--team', 'Arsenal', 'epl')).toEqual(['laliga', { team: 'Arsenal epl' }]);
    expect(await callOf('follow', '--also', 'laliga', '--team', 'Arsenal', 'epl')).toEqual([undefined, { also: 'laliga', team: 'Arsenal epl' }]);
  });

  it('words after `--team` that all name a competition are the team typed: no word is taken from them', async () => {
    expect(await callOf('follow', '--team', 'laliga')).toEqual([undefined, { team: 'laliga' }]);
    expect(await callOf('follow', '--team', 'Copa', 'Libertadores')).toEqual([undefined, { team: 'Copa Libertadores' }]);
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

/** An unset shell variable is an empty word: `follow` refuses an empty value, so a name that holds one is that. */
describe('a blank word among `follow`\'s is an empty value, never dropped and never joined', () => {
  it.each([
    [['follow', '', 'laliga'], ['', {}]],
    [['follow', 'laliga', ''], ['', {}]],
    [['follow', ' ', 'laliga'], ['', {}]],
    [['follow', '--team', 'Chelsea', ''], [undefined, { team: '' }]],
    [['follow', '--team', '', 'Chelsea'], [undefined, { team: '' }]],
    [['follow', '--team', 'Chelsea', '', 'laliga'], ['', { team: 'Chelsea' }]],
    [['follow', '--also', 'laliga', '', '--team', 'Barcelona'], [undefined, { also: '', team: 'Barcelona' }]],
    [['follow', '--also', 'laliga', '--team', 'Barcelona', ''], [undefined, { also: 'laliga', team: '' }]],
    [['follow', '--drop', '', 'laliga'], [undefined, { drop: '' }]],
  ])('%j', async (words, expected) => {
    expect(await callOf(...words)).toEqual(expected);
  });
});

/** zsh, interactive as macOS ships it, hands a pasted line's `# comment` to the command. */
describe('a pasted comment ends the arguments', () => {
  it.each([
    [['follow', 'premier-league', '--team', 'Arsenal', '#', 'the', 'main', 'competition'], ['premier-league', { team: 'Arsenal' }]],
    [['follow', '--also', 'laliga', '--team', 'Barcelona', '#', 'and', '--drop', 'it'], [undefined, { also: 'laliga', team: 'Barcelona' }]],
    [['next', '#', 'the', 'next', 'match'], [undefined]],
    [['next', 'Real', 'Madrid', '#', 'a', 'note'], ['Real Madrid']],
  ])('%j', async (words, expected) => {
    expect(await callOf(...words)).toEqual(expected);
  });

  it('the built binary reads its arguments so', () => {
    const cli = fileURLToPath(new URL('../dist/index.js', import.meta.url));
    const out = execFileSync(process.execPath, [cli, '--no-color', 'team', 'South', 'Korea', '#', 'a', 'note'], { encoding: 'utf8' });
    expect(out).toContain('South Korea  KOR');
  });
});
