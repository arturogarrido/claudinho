/**
 * `follow` changes the saved file only when every global option it was given
 * has a value that option knows. `follow --lang $LOCALE Concacaf Nations
 * League` with LOCALE unset hands `--lang` the word "Concacaf", and the words
 * left name UEFA's Nations League: nothing tells that from the command, so the
 * unknown language is what refuses it. The real program over a real file.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SUPPORTED } from '@claudinho/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { typedArgs } from '../src/options';
import { buildProgram } from '../src/program';

const SAVED = JSON.stringify({ version: 1, competition: 'eng.1', team: { id: 'espn:359', code: 'ARS', name: 'Arsenal' }, also: [{ competition: 'fifa.world', team: { code: 'BRA', name: 'Brazil' } }] });
const ENV = ['XDG_CONFIG_HOME', 'CLAUDINHO_COMPETITION', 'CLAUDINHO_TEAM', 'CLAUDINHO_LANG', 'CLAUDINHO_TZ', 'CLAUDINHO_SOURCE', 'CLAUDINHO_FLAVOR'] as const;
const before: Record<string, string | undefined> = {};
let tmp: string;
let file: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'claudinho-option-values-'));
  for (const name of ENV) {
    before[name] = process.env[name];
    delete process.env[name];
  }
  process.env.XDG_CONFIG_HOME = tmp;
  process.env.CLAUDINHO_LANG = 'en';
  mkdirSync(join(tmp, 'claudinho'));
  file = join(tmp, 'claudinho', 'config.json');
  writeFileSync(file, SAVED);
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(tmp, { recursive: true, force: true });
  for (const name of ENV) {
    if (before[name] === undefined) delete process.env[name];
    else process.env[name] = before[name];
  }
});

/** What `claudinho <argv>` says and how it ends; the network is never reached. */
async function run(...argv: string[]): Promise<{ out: string; err: string; exit: number }> {
  let out = '';
  let err = '';
  let exit = 0;
  const fetched = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no network in this test'));
  vi.spyOn(process.stdout, 'write').mockImplementation((text) => { out += String(text); return true; });
  vi.spyOn(process.stderr, 'write').mockImplementation((text) => { err += String(text); return true; });
  vi.spyOn(process, 'exit').mockImplementation(((code?: number) => { exit = code ?? 0; }) as never);
  await buildProgram().parseAsync(typedArgs(argv), { from: 'user' });
  expect(fetched).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  return { out, err, exit };
}
const saved = () => readFileSync(file, 'utf8');
const OPTIONS = ['--lang', '--tz', '--source', '--flavor', '--competition'] as const;

describe('follow with an option whose value it does not know changes nothing', () => {
  it.each(OPTIONS)('%s that took the first word of a competition', async (option) => {
    for (const words of [['Concacaf', 'Nations', 'League'], ['Club', 'World', 'Cup']]) {
      expect(await run('follow', option, ...words), words.join(' ')).toEqual({
        out: '', err: `${option} cannot be "${words[0]}", so nothing was changed. Is its value missing?\n`, exit: 1,
      });
      expect(saved()).toBe(SAVED);
    }
  });

  it.each(OPTIONS)('%s before every name of several words the table holds', async (option) => {
    const names = SUPPORTED.flatMap((row) => [row.name, ...(row.otherNames ?? [])]).filter((name) => name.includes(' '));
    expect(names.length).toBeGreaterThan(10);
    for (const name of names) {
      expect((await run('follow', option, ...name.split(' '))).exit, name).toBe(1);
      expect(saved(), name).toBe(SAVED);
    }
  });

  it.each([
    [['follow', 'laliga', '--lang', 'xx']],
    [['follow', '--drop', 'world-cup', '--lang', 'xx']],
    [['follow', 'off', '--lang', 'xx']],
    // `--lang $LOCALE laliga --team Arsenal`: the team would be pinned in the competition already saved.
    [['follow', '--lang', 'laliga', '--team', 'Arsenal']],
    [['follow', '--also', 'laliga', '--team', 'Barcelona', '--lang', 'xx']],
    // Before the sentence that asks for a team: the option's value is what is wrong first.
    [['follow', '--also', 'laliga', '--lang', 'xx']],
  ])('every form that writes: %j', async (argv) => {
    const { err, exit } = await run(...argv);
    expect(err).toContain('--lang cannot be "');
    expect(exit).toBe(1);
    expect(saved()).toBe(SAVED);
  });

  it('the value it repeats is bounded', async () => {
    const { err } = await run('follow', 'laliga', '--flavor', 'x'.repeat(300));
    expect(err).toContain(`--flavor cannot be "${'x'.repeat(39)}`);
    expect(err).not.toContain('x'.repeat(41));
  });

  it('says it in the language of the environment', async () => {
    for (const [lang, said] of [
      ['es', '--tz no puede ser "Concacaf"; no se cambió nada. ¿Falta su valor?\n'],
      ['pt', '--tz não pode ser "Concacaf"; nada foi alterado. Falta o valor?\n'],
      ['fr', "--tz ne peut pas être « Concacaf » ; rien n'a été modifié. Sa valeur manque-t-elle ?\n"],
    ] as const) {
      process.env.CLAUDINHO_LANG = lang;
      expect((await run('follow', '--tz', 'Concacaf', 'Nations', 'League')).err).toBe(said);
    }
  });
});

describe('follow with every option known, or none given, answers as before', () => {
  it('saves', async () => {
    const { exit } = await run('follow', 'Concacaf', 'Nations', 'League', '--lang', 'es', '--tz', '-08:00', '--source', 'espn', '--flavor', 'subtle', '-c', 'epl');
    expect(exit).toBe(0);
    expect(JSON.parse(saved()).competition).toBe('concacaf.nations.league');
  });

  it('an empty value is no value', async () => {
    expect((await run('follow', 'laliga', '--lang', '', '--tz', '', '--source', 'espn', '--flavor', '')).exit).toBe(0);
    expect(JSON.parse(saved()).competition).toBe('esp.1');
  });

  it.each([
    ['CLAUDINHO_LANG', 'xx'],
    ['CLAUDINHO_TZ', 'Nowhere/Land'],
    ['CLAUDINHO_SOURCE', 'bogus'],
    ['CLAUDINHO_FLAVOR', 'loud'],
    ['CLAUDINHO_COMPETITION', 'foo'],
  ])('a wrong value in the environment is not the command\'s: %s', async (name, value) => {
    process.env[name] = value;
    expect((await run('follow', 'laliga')).exit).toBe(0);
    expect(JSON.parse(saved()).competition).toBe('esp.1');
  });

  it('showing the choice or the list writes nothing, so an unknown value does not stop it', async () => {
    expect((await run('follow', '--lang', 'xx')).out).toContain('Premier League');
    expect((await run('follow', '--list', '--flavor', 'loud')).out).toContain('laliga');
    expect(saved()).toBe(SAVED);
  });
});
