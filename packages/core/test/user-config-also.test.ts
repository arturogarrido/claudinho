/**
 * The config file's extra entries (`also`, "your teams, wherever they play"):
 * at most two more teams, each pinned in ANOTHER competition, beside the main
 * competition and its team. The file stays version 1 (every released reader
 * ignores the key and keeps the main competition), so a bad entry is dropped
 * alone and never costs the file or the main team. `pinUnder` answers an
 * entry's team for that entry's competition and no other; `pinsElsewhere` is
 * the one list of the saved teams a request for a competition does not use.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { humanLabel, pinsElsewhere, pinUnder, readUserConfig, type UserConfig } from '../src';

const tmp = mkdtempSync(join(tmpdir(), 'claudinho-also-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
let n = 0;
/** The config a file reads as (a file that is no saved choice fails the test). */
const readBack = (file: unknown): UserConfig => {
  const p = join(tmp, `c${n++}.json`);
  writeFileSync(p, JSON.stringify(file));
  const r = readUserConfig(p);
  if (r.kind !== 'read') throw new Error(`no saved choice: ${r.reason}`);
  return r.config;
};

const ARS = { id: 'espn:359', code: 'ARS', name: 'Arsenal' };
const GDL = { id: 'espn:219', code: 'GDL', name: 'Guadalajara' };
const MEX_ID = { id: 'espn:203', code: 'MEX', name: 'Mexico' };
const MEX = { code: 'MEX', name: 'Mexico' };
const PL = { version: 1, competition: 'eng.1', team: ARS };
const CL_ARS = { competition: 'uefa.champions', team: ARS };
const NL_MEX = { competition: 'concacaf.nations.league', team: MEX_ID };
const WC_MEX = { competition: 'fifa.world', team: MEX };

describe('reading the extra entries', () => {
  it('two entries are read in the file\'s order, beside the main competition and its team', () => {
    expect(readBack({ ...PL, also: [CL_ARS, NL_MEX] })).toEqual({ ...PL, also: [CL_ARS, NL_MEX] });
  });

  it('an entry\'s competition is read as its slug, whatever form the file names it in', () => {
    for (const form of ['champions-league', 'Champions League', 'ucl', 'uefa.champions']) {
      expect(readBack({ ...PL, also: [{ competition: form, team: ARS }] }).also, form).toEqual([CL_ARS]);
    }
  });

  it('a raw slug the table does not hold is an entry, as it can be the main competition', () => {
    const copa = { competition: 'esp.copa_del_rey', team: { id: 'espn:83', code: 'BAR', name: 'Barcelona' } };
    expect(readBack({ ...PL, also: [copa] }).also).toEqual([copa]);
  });

  it('the main competition needs no team for an extra entry to be read', () => {
    expect(readBack({ version: 1, competition: 'eng.1', also: [CL_ARS] })).toEqual({ version: 1, competition: 'eng.1', also: [CL_ARS] });
  });

  it('an id-less team is believed by ITS OWN entry\'s competition: the World Cup\'s as an extra entry', () => {
    expect(readBack({ ...PL, also: [WC_MEX] }).also).toEqual([WC_MEX]);
  });

  it('a World Cup entry is its code and name alone: an id written by hand, which no bundled nation carries, is not read', () => {
    // Canada's id beside Mexico's code: the code answers `next`, and the id would have answered the live line.
    for (const id of ['espn:206', 'espn:203']) {
      const { also } = readBack({ ...PL, also: [{ competition: 'world-cup', team: { id, ...MEX } }] });
      expect(also).toEqual([WC_MEX]);
      expect(also?.[0]?.team).not.toHaveProperty('id');
    }
  });

  it('an id-less team is no entry off the World Cup, the main competition being the World Cup included', () => {
    expect(readBack({ version: 1, competition: 'fifa.world', team: MEX, also: [{ competition: 'uefa.champions', team: { code: 'ARS', name: 'Arsenal' } }] })).toEqual({
      version: 1,
      competition: 'fifa.world',
      team: MEX,
    });
  });

  it('the main World Cup team is its code and name too: a well-formed id written by hand is not read, a malformed one drops the team', () => {
    for (const competition of ['fifa.world', 'world-cup', 'World Cup']) {
      expect(readBack({ version: 1, competition, team: { ...MEX, id: 'espn:359' } }), competition).toEqual({ version: 1, competition, team: MEX });
      expect(readBack({ version: 1, competition, team: { ...MEX, id: '359' } }), competition).toEqual({ version: 1, competition });
    }
    // Elsewhere the id is the team's identity.
    expect(readBack(PL).team).toEqual(ARS);
  });

  it('a World Cup entry is its code and name: a well-formed id written by hand is not read, a malformed one drops the entry', () => {
    const entry = (id: unknown) => ({ competition: 'fifa.world', team: { ...MEX, id } });
    expect(readBack({ ...PL, also: [entry('espn:203'), CL_ARS] }).also).toEqual([WC_MEX, CL_ARS]);
    for (const id of ['203', 'espn:', 'espn:2 03', '', 203, null]) {
      expect(readBack({ ...PL, also: [entry(id), CL_ARS] }).also, String(id)).toEqual([CL_ARS]);
    }
  });

  it('an entry for the main competition is dropped, by its slug or by its alias', () => {
    for (const main of ['eng.1', 'premier-league']) {
      for (const extra of ['eng.1', 'premier-league', 'epl']) {
        const read = readBack({ version: 1, competition: main, team: ARS, also: [{ competition: extra, team: { id: 'espn:363', code: 'CHE', name: 'Chelsea' } }, CL_ARS] });
        expect(read, `${main} / ${extra}`).toEqual({ version: 1, competition: main, team: ARS, also: [CL_ARS] });
      }
    }
  });

  it('a second entry for one competition is dropped, the first kept', () => {
    const read = readBack({ ...PL, also: [CL_ARS, { competition: 'champions-league', team: GDL }, NL_MEX] });
    expect(read.also).toEqual([CL_ARS, NL_MEX]);
  });

  it('a third entry is dropped; one that is not believed does not take a place', () => {
    expect(readBack({ ...PL, also: [CL_ARS, NL_MEX, WC_MEX] }).also).toEqual([CL_ARS, NL_MEX]);
    expect(readBack({ ...PL, also: [{ competition: 'nope', team: ARS }, CL_ARS, NL_MEX] }).also).toEqual([CL_ARS, NL_MEX]);
  });

  it('a bad entry is dropped alone: the main choice and the other entry stay', () => {
    const bad: unknown[] = [
      null,
      7,
      'champions-league',
      [CL_ARS],
      {},
      { competition: 'uefa.champions' },
      { team: ARS },
      { competition: 'nope', team: ARS },
      { competition: 7, team: ARS },
      { competition: '', team: ARS },
      { competition: 'uefa.champions', team: 'Arsenal' },
      { competition: 'uefa.champions', team: { code: 'ARS', name: 'Arsenal' } },
      { competition: 'uefa.champions', team: { id: 'not an id', code: 'ARS', name: 'Arsenal' } },
      { competition: 'uefa.champions', team: { id: 'espn:359', code: 'A\u0000RS', name: 'Arsenal' } },
    ];
    for (const entry of bad) {
      expect(readBack({ ...PL, also: [entry, NL_MEX] }), JSON.stringify(entry)).toEqual({ ...PL, also: [NL_MEX] });
      expect(readBack({ ...PL, also: [entry] }), JSON.stringify(entry)).toEqual(PL);
    }
  });

  it('an `also` that is no list, or an empty one, is no extra entry, and the key is absent', () => {
    for (const also of [null, {}, 'champions-league', 7, CL_ARS, []]) {
      const read = readBack({ ...PL, also });
      expect(read, JSON.stringify(also)).toEqual(PL);
      expect(Object.hasOwn(read, 'also'), JSON.stringify(also)).toBe(false);
    }
  });

  it('only the known keys of an entry are kept, its code upper-cased as the main team\'s is', () => {
    const read = readBack({ ...PL, also: [{ competition: 'uefa.champions', pace: 5, team: { ...ARS, code: 'ars', crest: 'x' } }] });
    expect(read.also).toEqual([CL_ARS]);
  });
});

describe('the read\'s bound holds every file `follow` can write', () => {
  it('three teams whose labels fill their bounds with the largest characters a label may hold read back whole', () => {
    // One column, four bytes, and three combining marks of four bytes each: the most bytes a label's bounds let through.
    const wide = '\u{10400}\u{1E8D0}\u{1E8D1}\u{1E8D2}'.repeat(200);
    const team = { id: `espn:${'9'.repeat(20)}`, code: humanLabel(wide, 8), name: humanLabel(wide) };
    expect(Buffer.byteLength(team.name)).toBe(1600);
    const file = { version: 1, competition: `aaa.${'a'.repeat(60)}`, team, also: ['b', 'c'].map((x) => ({ competition: `aaa.${x.repeat(60)}`, team })) };
    const p = join(tmp, 'widest.json');
    // As `follow` writes it.
    writeFileSync(p, `${JSON.stringify(file, null, 2)}\n`);
    expect(readUserConfig(p)).toEqual({ kind: 'read', config: file });
  });
});

describe('which saved team a competition uses', () => {
  const both: UserConfig = { version: 1, competition: 'mex.1', team: GDL, also: [NL_MEX, CL_ARS] };

  it('the main team for the main competition, an entry\'s for its own, none for another', () => {
    expect(pinUnder('mex.1', both)).toEqual(GDL);
    expect(pinUnder('concacaf.nations.league', both)).toEqual(MEX_ID);
    expect(pinUnder('uefa.champions', both)).toEqual(ARS);
    expect(pinUnder('eng.1', both)).toBeUndefined();
    expect(pinUnder(undefined, both)).toBeUndefined();
  });

  it('the main competition with no team of its own never takes an entry\'s', () => {
    const noMain: UserConfig = { version: 1, competition: 'premier-league', also: [CL_ARS] };
    expect(pinUnder('eng.1', noMain)).toBeUndefined();
    expect(pinUnder('uefa.champions', noMain)).toEqual(ARS);
  });

  it('pinsElsewhere: every saved team the competition does not use, the main one first, each with its slug', () => {
    expect(pinsElsewhere('mex.1', both)).toEqual([NL_MEX, CL_ARS]);
    expect(pinsElsewhere('uefa.champions', both)).toEqual([{ competition: 'mex.1', team: GDL }, NL_MEX]);
    expect(pinsElsewhere('eng.1', both)).toEqual([{ competition: 'mex.1', team: GDL }, NL_MEX, CL_ARS]);
    expect(pinsElsewhere(undefined, both)).toEqual([{ competition: 'mex.1', team: GDL }, NL_MEX, CL_ARS]);
    expect(pinsElsewhere('eng.1', { version: 1, competition: 'premier-league', also: [CL_ARS] })).toEqual([CL_ARS]);
    expect(pinsElsewhere('esp.1', { version: 1, competition: 'premier-league', team: ARS })).toEqual([{ competition: 'eng.1', team: ARS }]);
    expect(pinsElsewhere('eng.1', undefined)).toEqual([]);
  });
});
