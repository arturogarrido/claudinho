/**
 * A league that plays a stage of its year in groups: the Liga AUF Uruguaya (`uruguay-feed.ts`). The row keeps the
 * `league` shape and writes the two groups' names; whichever form the provider serves is read, and only that one.
 */
import { describe, expect, it } from 'vitest';
import { EspnAdapter } from '../src/adapters/espn';
import { fetchMeta } from '../src/adapters/meta';
import { standingsShapeOf, standingsTablesOf } from '../src/kinds';
import { getNextFixtureForTeam, getStandings } from '../src/live';
import { tableTitle } from '../src/standings';
import { type CompetitionEntry, deriveTables, SUPPORTED } from '../src/supported';
import { resolveClub, rosterFor } from '../src/teams';
import { parseEspnStandings } from '../src/trust/espn';
import { type UruguayTables, uruguayFeed, uruguayTables } from './uruguay-feed';

const NOW = '2027-01-28T15:00:00.000Z';
const serving = (tables: unknown) => new EspnAdapter(uruguayFeed(NOW, tables).options);
const read = (tables: unknown, key?: string) => getStandings(serving(tables), key);
const shown = async (tables: unknown) => {
  const r = await read(tables);
  return [r.tables.map((t) => [tableTitle(t), t.rows.length]), r.incomplete === true, r.degraded];
};
const changed = (stage: Parameters<typeof uruguayTables>[0], change: (t: UruguayTables) => void) => {
  const t = uruguayTables(stage);
  change(t);
  return t;
};
const first = (t: UruguayTables) => {
  const c = t.children[0];
  if (!c) throw new Error('no recorded table');
  return c;
};

describe('each stage’s tables, as the provider served them', () => {
  it('a stage in groups: two tables, by their written names, each with its season, its key and its rows in order', async () => {
    expect(await shown(uruguayTables('inicial-2027'))).toEqual([
      [['2027 Liga AUF Uruguaya, Group 1 (G1)', 8], ['2027 Liga AUF Uruguaya, Group 2 (G2)', 8]], false, false,
    ]);
    expect(await shown(uruguayTables('intermedio-2026'))).toEqual([
      [['2026 Liga AUF Uruguaya, Group 1 (G1)', 8], ['2026 Liga AUF Uruguaya, Group 2 (G2)', 8]], false, false,
    ]);
    const { tables, source } = await read(uruguayTables('inicial-2027'));
    expect(source).toBe('espn');
    for (const t of tables) {
      expect(t.partial).toBeUndefined();
      expect(t.rows.map((r) => r.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    }
    expect(tables[0]?.rows.map((r) => r.team.name)).toContain('Peñarol');
    // ESPN sends this club's row with no abbreviation: it has a code all the same.
    expect(tables[0]?.rows.find((r) => r.team.id === 'espn:134287')?.team).toEqual({ id: 'espn:134287', code: 'COL', name: 'Colón FC' });
    expect(tables[1]?.rows.map((r) => r.team.name)).toContain('Nacional');
  });

  it('a stage with one table: the league’s, whatever its name, as before', async () => {
    expect(await shown(uruguayTables('apertura-2026'))).toEqual([[['Torneo Apertura 2026 (LEAGUE)', 16]], false, false]);
    expect((await read(uruguayTables('apertura-2026'), 'league')).tables).toHaveLength(1);
  });

  it('no table served yet: an empty list is healthy; every key the competition writes is unavailable, another is no table', async () => {
    const none = changed('inicial-2027', (t) => void t.children.splice(0));
    expect(await shown(none)).toEqual([[], false, false]);
    for (const key of ['LEAGUE', 'G1', 'G2']) expect((await read(none, key)).degraded, key).toBe(true);
    expect((await read(none, 'G3')).degraded).toBe(false);
  });
});

describe('one table by its key', () => {
  it('a group, in any case', async () => {
    for (const key of ['G2', 'g2']) {
      const r = await read(uruguayTables('inicial-2027'), key);
      expect(r.tables.map((t) => t.group), key).toEqual(['G2']);
    }
  });

  it('the form that is not being played is no table now: the list was read whole, and it holds the other', async () => {
    for (const [stage, key] of [['inicial-2027', 'LEAGUE'], ['apertura-2026', 'G1'], ['apertura-2026', 'G2']] as const) {
      expect(await read(uruguayTables(stage), key), `${stage} ${key}`).toEqual({ tables: [], degraded: false, source: 'espn' });
    }
  });

  it('a group missing beside its sibling is unavailable, and so is the league’s table while a list was not read whole', async () => {
    const one = changed('inicial-2027', (t) => void t.children.pop());
    for (const key of ['G2', 'LEAGUE']) expect((await read(one, key)).degraded, key).toBe(true);
    expect((await read(one, 'G1')).tables).toHaveLength(1);
    // An adapter that says nothing of its inventory: a group it did not send is still one the competition has.
    // Only the whole other form says the league's table is not being played.
    const { tables } = await read(uruguayTables('inicial-2027'));
    const silent = (served: typeof tables) =>
      ({ name: 'x', competition: 'uru.1', fetchStandings: async () => served }) as unknown as EspnAdapter;
    for (const key of ['G2', 'LEAGUE']) expect((await getStandings(silent(tables.slice(0, 1)), key)).degraded, key).toBe(true);
    expect((await getStandings(silent(tables), 'LEAGUE')).degraded).toBe(false);
  });
});

describe('a list that is neither form is never taken for one', () => {
  const g1Only = () => changed('inicial-2027', (t) => void t.children.pop());

  it('one group alone is not the league’s table: half the clubs are not the roster', async () => {
    expect(await shown(g1Only())).toEqual([[['2027 Liga AUF Uruguaya, Group 1 (G1)', 8]], true, false]);
    const roster = await rosterFor(serving(g1Only()));
    expect(roster.complete).toBe(false);
  });

  it('one alone that says it is a group, and is not one of the written names, is refused, never the league’s table', async () => {
    for (const name of [
      'Group\u200b 1', 'Group 1\u200b', ' Group 1', 'Group\u00a01', 'Group  1', 'GROUP 1', 'Gro\u200bup 1', 'Group 3', 'Group A',
      '2025 Uruguayan Primera Division Intermedio - Group A', // as ESPN named them from 2023 to 2025
    ]) {
      const t = changed('inicial-2027', (x) => {
        x.children.pop();
        first(x).name = name;
      });
      const r = await read(t);
      expect([r.tables, r.degraded], JSON.stringify(name)).toEqual([[], true]);
    }
  });

  it('a stray third table, the one table beside a group, two of one name, a group with no rows, a table at the root', async () => {
    const whole = first(uruguayTables('apertura-2026'));
    const stray = (name: string) => ({ ...first(uruguayTables('inicial-2027')), name });
    for (const [what, change, keys] of [
      ['a third', (t: UruguayTables) => void t.children.push({ ...whole, name: 'Group 3' }), ['G1', 'G2']],
      ['the one table', (t: UruguayTables) => void t.children.splice(1, 1, whole), ['G1']],
      ['the one table first', (t: UruguayTables) => void t.children.splice(0, 1, whole), ['G2']],
      ['the one table before both', (t: UruguayTables) => void t.children.unshift(whole), ['G1', 'G2']],
      ['two of a name', (t: UruguayTables) => void t.children.push(stray('Group 1')), ['G2']],
      ['no rows', (t: UruguayTables) => void first(t).standings.entries.splice(0), ['G2']],
      ['the root', (t: UruguayTables) => void Object.assign(t, { standings: whole.standings }), ['G1', 'G2']],
    ] as const) {
      const r = await read(changed('inicial-2027', change));
      expect([r.tables.map((t) => t.group), r.incomplete], what).toEqual([keys, true]);
    }
    // Two stages' tables together: no one of them is the league's.
    const two = changed('apertura-2026', (t) => void t.children.push({ ...whole, name: 'Torneo Clausura 2026' }));
    expect((await read(two)).degraded).toBe(true);
  });

  it('a written name that does not say "group" is a group’s all the same', () => {
    const t = changed('inicial-2027', (x) => void x.children.pop());
    first(t).name = 'Serie A';
    const r = parseEspnStandings(t, 'league', undefined, 'uru.1', { 'Serie A': 'SA', 'Serie B': 'SB' });
    expect([r.items.map((x) => x.group), r.inventory]).toEqual([['SA'], 'incomplete']);
  });

  it('a league that writes no group reads one table and nothing else, a group’s name included', () => {
    const eng = { ...uruguayTables('inicial-2027'), uid: 's:600~l:700' };
    expect(parseEspnStandings(eng, 'league', undefined, 'eng.1').items).toEqual([]);
    const lone = { ...eng, children: eng.children.slice(0, 1) };
    expect(parseEspnStandings(lone, 'league', undefined, 'eng.1').items.map((t) => t.group)).toEqual(['LEAGUE']);
  });
});

describe('the clubs it settles names with', () => {
  it('the two groups, read whole, are the whole roster: a part of a name needs no other list', async () => {
    const { asked, options } = uruguayFeed(NOW);
    const adapter = new EspnAdapter(options);
    expect(fetchMeta(await adapter.fetchStandings())).toMatchObject({ complete: true, inventoryComplete: true });
    const roster = await rosterFor(adapter);
    expect([roster.complete, roster.teams.length]).toEqual([true, 16]);
    expect(resolveClub('Plaza', roster, [])).toMatchObject({ team: { id: 'espn:5495' } });
    const next = await getNextFixtureForTeam(adapter, 'Plaza', new Date(NOW));
    expect(next.fixture?.away.id === 'espn:5495' || next.fixture?.home.id === 'espn:5495').toBe(true);
    expect(asked.filter((path) => path.endsWith('/teams'))).toEqual([]);
  });
});

describe('the row', () => {
  const others = SUPPORTED.filter((e) => e.slug !== 'uru.1');
  const row = SUPPORTED.find((e) => e.slug === 'uru.1') as CompetitionEntry;
  const withRow = (over: Record<string, unknown>) => deriveTables([...others, { ...row, ...over } as unknown as CompetitionEntry]);

  it('is a league that writes its two groups', () => {
    expect(standingsShapeOf('uru.1')).toBe('league');
    expect(standingsTablesOf('uru.1')).toEqual({ 'Group 1': 'G1', 'Group 2': 'G2' });
  });

  it('written tables go with a league or a named shape; an empty list, and the key of the league’s own table, are refused', () => {
    expect(() => withRow({})).not.toThrow();
    expect(() => withRow({ tables: undefined })).not.toThrow();
    for (const over of [{ standings: 'groups' }, { standings: 'none' }, { tables: {} }, { tables: { 'Group 1': 'LEAGUE' } }, { standings: 'named', tables: { 'Group 1': 'LEAGUE' } }]) {
      expect(() => withRow(over), JSON.stringify(over)).toThrow(/uru\.1/);
    }
  });
});
