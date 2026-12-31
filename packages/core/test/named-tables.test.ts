/**
 * Tables known by their written NAMES: the shape of a competition whose standings are several tables that are no
 * lettered or numbered groups (Major League Soccer's two conferences). The row writes down each table's exact name and
 * the key it is asked for by; nothing is inferred from a name's form, so the groups' grammar stays as it is.
 *
 * No supported competition has this shape yet. The end-to-end cases run on a supported table with one row more, over
 * the payload the provider served for `usa.1` on Dec 30, 2026 (slimmed as its neighbours are, with each table's season).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { CompetitionEntry } from '../src/supported';

const NAMES = { 'Eastern Conference': 'EAST', 'Western Conference': 'WEST' };
const ROW = vi.hoisted(() => ({
  slug: 'usa.1',
  alias: 'test-conferences',
  name: 'Test Conferences',
  teams: 'club',
  kind: 'league',
  standings: 'named',
  tables: { 'Eastern Conference': 'EAST', 'Western Conference': 'WEST' },
  bracket: 'not-offered-yet',
  markets: 'not-offered-yet',
  cadenceYears: 1,
  leagueNumber: 770,
}));
vi.mock('../src/supported', async (original) => {
  const m = await original<typeof import('../src/supported')>();
  const SUPPORTED = [...m.SUPPORTED.filter((e) => e.slug !== ROW.slug), ROW as unknown as CompetitionEntry];
  return { ...m, SUPPORTED, SUPPORTED_TABLES: m.deriveTables(SUPPORTED) };
});

import { EspnAdapter } from '../src/adapters/espn';
import { standingsShapeOf, standingsTablesOf } from '../src/kinds';
import { getStandings } from '../src/live';
import { tableData, tableTitle } from '../src/standings';
import { deriveTables, SUPPORTED } from '../src/supported';
import { resolveClub, rosterFor } from '../src/teams';
import { parseEspnStandings } from '../src/trust/espn';
import { verdictQualifiers } from '../src/verdict';
import { namedFeed } from './named-feed';

type Child = { name?: unknown; children?: unknown; standings?: Record<string, unknown> };
type Payload = { children: Child[] } & Record<string, unknown>;
const recorded = (): Payload => JSON.parse(readFileSync(new URL('./fixtures/standings/usa.1.json', import.meta.url), 'utf8'));
/** The recorded payload, changed. */
const changed = (change: (p: Payload) => void): Payload => {
  const p = recorded();
  change(p);
  return p;
};
const childOf = (p: Payload, i: number): Child => p.children[i] as Child;
const parse = (p: unknown, tables: Readonly<Record<string, string>> | undefined = NAMES) =>
  parseEspnStandings(p, 'named', undefined, 'usa.1', tables);
const read = (p: unknown, key?: string) =>
  getStandings(
    new EspnAdapter({ competition: 'usa.1', fetchImpl: namedFeed(async () => new Response(JSON.stringify(p))) }),
    key,
  );
const keysOf = (r: { items: ReadonlyArray<{ group: string }> }) => r.items.map((t) => t.group);

describe('the row writes the names down', () => {
  const others = SUPPORTED.filter((e) => e.slug !== ROW.slug);
  const withRow = (over: Record<string, unknown>) =>
    deriveTables([...others, { ...ROW, ...over } as unknown as CompetitionEntry]);

  it('the shape and the names derive from it, by own property, frozen', () => {
    expect(withRow({}).standingsShape['usa.1']).toBe('named');
    expect(withRow({}).standingsTables['usa.1']).toEqual(NAMES);
    expect(Object.keys(withRow({}).standingsTables)).toEqual(['usa.1']);
    expect(Object.isFrozen(withRow({}).standingsTables)).toBe(true);
    expect(Object.isFrozen(withRow({}).standingsTables['usa.1'])).toBe(true);
    expect(standingsShapeOf('usa.1')).toBe('named');
    expect(standingsTablesOf('usa.1')).toEqual(NAMES);
    for (const slug of ['eng.1', 'fifa.world', 'constructor', '__proto__', 'toString', undefined]) {
      expect(standingsTablesOf(slug), String(slug)).toBeUndefined();
    }
  });

  it('a row that names tables without the shape, or has the shape without names, is refused at load, naming it', () => {
    for (const over of [{ tables: undefined }, { tables: {} }, { standings: 'league' }, { standings: 'groups' }, { standings: 'none' }]) {
      expect(() => withRow(over), JSON.stringify(over)).toThrow(/usa\.1/);
    }
  });

  it('a key nobody could ask for, a letter (the bundle’s groups), one key twice, and a name no label can print are refused', () => {
    for (const tables of [
      { 'Eastern Conference': 'east' },
      { 'Eastern Conference': '' },
      { 'Eastern Conference': 'EAST CONF' },
      { 'Eastern Conference': 'E'.repeat(13) },
      { 'Eastern Conference': 'E' },
      { 'Eastern Conference': 'EAST', 'Western Conference': 'EAST' },
      { '': 'EAST' },
      { 'Eastern\u200b Conference': 'EAST' },
      { [`E${'a'.repeat(64)}`]: 'EAST' },
      // Wider than a table's title: 31 characters, 62 columns.
      { ['東'.repeat(31)]: 'EAST' },
      // A key that is no string, though it reads as one.
      { 'Eastern Conference': ['EAST'] },
    ]) {
      expect(() => withRow({ tables }), JSON.stringify(tables)).toThrow(/usa\.1/);
    }
  });

  it('as many tables as the parser reads, and no more: a row it could never read whole is refused', () => {
    const many = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`Table ${i}`, `T${i + 10}`]));
    expect(Object.keys(withRow({ tables: many(16) }).standingsTables['usa.1'] ?? {})).toHaveLength(16);
    expect(() => withRow({ tables: many(17) })).toThrow(/usa\.1/);
  });
});

describe('the recorded payload', () => {
  it('is two whole tables, each with its season, its key and its own places', () => {
    const r = parse(recorded());
    expect(r).toMatchObject({ complete: true, truncated: false, inventory: 'complete', total: 2, shown: 2 });
    expect(r.items.map((t) => [t.group, t.label, t.rows.length, t.partial])).toEqual([
      ['EAST', '2026 MLS, Eastern Conference', 15, undefined],
      ['WEST', '2026 MLS, Western Conference', 15, undefined],
    ]);
    for (const t of r.items) expect(t.rows.map((x) => x.rank)).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
    for (const t of r.items) for (const x of t.rows) expect(x.team).not.toHaveProperty('flag');
  });

  it('through the adapter: every table, or the one asked for in any case; an unknown key is no such table', async () => {
    const all = await read(recorded());
    expect(all).toMatchObject({ degraded: false, source: 'espn' });
    expect(all.incomplete).toBeUndefined();
    expect(all.tables.map((t) => tableTitle(t))).toEqual([
      '2026 MLS, Eastern Conference (EAST)',
      '2026 MLS, Western Conference (WEST)',
    ]);
    expect(tableData(all.tables[0] as never)).toMatchObject({ group: 'EAST', label: '2026 MLS, Eastern Conference' });
    for (const key of ['west', 'West', 'WEST']) {
      expect((await read(recorded(), key)).tables.map((t) => t.group), key).toEqual(['WEST']);
    }
    expect(await read(recorded(), 'north')).toEqual({ tables: [], degraded: false, source: 'espn' });
  });

  it('names no fixture’s group', async () => {
    const adapter = new EspnAdapter({ competition: 'usa.1', fetchImpl: namedFeed(async () => new Response(JSON.stringify(recorded()))) });
    expect(await adapter.fetchGroupMap()).toEqual({});
  });

  it('is the roster: thirty clubs, whole; a name two clubs share is a question', async () => {
    const adapter = new EspnAdapter({ competition: 'usa.1', fetchImpl: namedFeed(async () => new Response(JSON.stringify(recorded()))) });
    const roster = await rosterFor(adapter);
    expect(roster).toMatchObject({ complete: true, tableAsked: true });
    expect(roster.teams).toHaveLength(30);
    const newYork = resolveClub('New York', roster, []);
    expect(newYork.outcome).toBe('ambiguous');
    expect(newYork.outcome === 'ambiguous' && newYork.candidates.map((t) => t.id).sort()).toEqual(['espn:17606', 'espn:190']);
    expect(resolveClub('Galaxy', roster, [])).toMatchObject({ outcome: 'resolved', team: { id: 'espn:187' } });
  });
});

describe('a written table that did not arrive is said', () => {
  for (const [missing, index, left] of [
    ['EAST', 0, 'WEST'],
    ['WEST', 1, 'EAST'],
  ] as const) {
    it(`${missing} missing: ${left} is shown, the answer says it is not whole, and ${missing} is unavailable`, async () => {
      const p = changed((x) => x.children.splice(index, 1));
      expect(parse(p)).toMatchObject({ complete: false, inventory: 'incomplete' });
      const all = await read(p);
      expect(all.tables.map((t) => t.group)).toEqual([left]);
      expect(all).toMatchObject({ degraded: false, source: 'espn', incomplete: true });
      expect(verdictQualifiers(all, 'en')).toHaveLength(1);
      expect(await read(p, missing)).toEqual({ tables: [], degraded: true });
      const one = await read(p, left);
      expect(one).toMatchObject({ degraded: false });
      expect(one.tables).toHaveLength(1);
      expect((await read(p, 'north')).degraded).toBe(true);
    });
  }

  it('one with no rows, or whose rows are not a list, was not read', async () => {
    for (const standings of [{ entries: [] }, { entries: 'x' }, {}, undefined]) {
      const all = await read(changed((x) => Object.assign(childOf(x, 1), { standings })));
      expect(all.tables.map((t) => t.group), JSON.stringify(standings)).toEqual(['EAST']);
      expect(all.incomplete, JSON.stringify(standings)).toBe(true);
    }
  });

  it('an empty list of tables is a season with none yet, as for every other shape: whole, and the roster is the team list', async () => {
    const empty = changed((x) => x.children.splice(0));
    expect(parse(empty)).toMatchObject({ items: [], complete: true, inventory: 'complete' });
    expect(await read(empty)).toEqual({ tables: [], degraded: false, source: 'espn' });
    const adapter = new EspnAdapter({ competition: 'usa.1', fetchImpl: namedFeed(async () => new Response(JSON.stringify(empty))) });
    expect(await rosterFor(adapter)).toMatchObject({ teams: [], complete: true, tableAsked: true });
  });

  it('asked by its key in an empty list, a written table is unavailable; a key nobody wrote down is no such table', async () => {
    const empty = changed((x) => x.children.splice(0));
    for (const key of ['EAST', 'west']) expect(await read(empty, key), key).toEqual({ tables: [], degraded: true });
    // The league's key is another shape's: this competition writes no such table.
    for (const key of ['NORTH', 'A', 'LEAGUE', 'CONSTRUCTOR']) expect(await read(empty, key), key).toEqual({ tables: [], degraded: false, source: 'espn' });
  });

  it('the one table of a league is written down too: LEAGUE in an empty list is unavailable, any other key no such table', async () => {
    const league = (slug: string, key?: string) =>
      getStandings(new EspnAdapter({ competition: slug, fetchImpl: namedFeed(async () => new Response(JSON.stringify({ children: [] }))) }), key);
    for (const slug of ['eng.1', 'uefa.champions']) {
      expect(await league(slug, 'league'), slug).toEqual({ tables: [], degraded: true });
      expect(await league(slug, 'EAST'), slug).toEqual({ tables: [], degraded: false, source: 'espn' });
      expect(await league(slug), slug).toEqual({ tables: [], degraded: false, source: 'espn' });
    }
    // Which groups a cup draws is written nowhere: a letter nobody sent is no such group, as before.
    expect(await league('conmebol.libertadores', 'A')).toEqual({ tables: [], degraded: false, source: 'espn' });
    expect(await league('conmebol.libertadores', 'LEAGUE')).toEqual({ tables: [], degraded: false, source: 'espn' });
  });
});

describe('nothing but the written names is read', () => {
  it('a name one character away, or of another case, is not that table; no key is read from its form', () => {
    for (const name of ['Eastern Conference\u200b', ' Eastern Conference', 'eastern conference', 'Eastern', 'East', 'Group A', 'constructor', 'toString', '__proto__', 7, null, undefined]) {
      const r = parse(changed((x) => Object.assign(childOf(x, 0), { name, abbreviation: 'Eastern Conference' })));
      // A child with no name at all is named by its abbreviation, as for every other shape.
      const expected = typeof name === 'string' ? ['WEST'] : ['EAST', 'WEST'];
      expect(keysOf(r), JSON.stringify(name)).toEqual(expected);
      expect(r.inventory, JSON.stringify(name)).toBe(typeof name === 'string' ? 'incomplete' : 'complete');
    }
  });

  it('a third table beside the two is not read, and the two are shown', async () => {
    const all = await read(changed((x) => x.children.push({ ...structuredClone(childOf(x, 0)), name: 'Northeast Division' })));
    expect(all.tables.map((t) => t.group)).toEqual(['EAST', 'WEST']);
    expect(all.incomplete).toBe(true);
  });

  it('a name claimed twice belongs to neither', () => {
    const r = parse(changed((x) => x.children.push(structuredClone(childOf(x, 0)))));
    expect(keysOf(r)).toEqual(['WEST']);
    expect(r.inventory).toBe('incomplete');
  });

  it('a new format, none of whose names is written, is unavailable: never a table under a guessed name', async () => {
    const all = await read(
      changed((x) => {
        Object.assign(childOf(x, 0), { name: 'Major League Soccer' });
        Object.assign(childOf(x, 1), { name: 'Northeast Division' });
      }),
    );
    expect(all).toEqual({ tables: [], degraded: true });
  });

  it('a club in two tables is read once, and the table that lost it says so', () => {
    const r = parse(
      changed((x) => {
        const [east, west] = [childOf(x, 0), childOf(x, 1)];
        (west.standings as { entries: unknown[] }).entries[0] = structuredClone((east.standings as { entries: unknown[] }).entries[0]);
      }),
    );
    expect(r.items.map((t) => [t.group, t.partial])).toEqual([
      ['EAST', undefined],
      ['WEST', { omitted: 1 }],
    ]);
  });

  it('without the names, no child is a table', () => {
    const r = parseEspnStandings(recorded(), 'named', undefined, 'usa.1', {});
    expect(r.items).toEqual([]);
    expect(r.inventory).toBe('incomplete');
  });

  it('the names are read under this shape alone: groups stay the groups’ grammar', () => {
    const r = parseEspnStandings(recorded(), 'groups', undefined, 'usa.1');
    expect(r.items).toEqual([]);
    expect(r.inventory).toBe('incomplete');
  });
});

describe('the title', () => {
  const labelWith = (season: unknown) =>
    parse(changed((x) => Object.assign(childOf(x, 0).standings as object, { seasonDisplayName: season }))).items[0]?.label;

  it('without a readable season is the name alone, never "undefined"', () => {
    for (const season of [undefined, null, 2026, '', '\u200b', {}, ['2026 MLS']]) {
      expect(labelWith(season), JSON.stringify(season)).toBe('Eastern Conference');
    }
  });

  it('a season is a label: controls and invisible characters do not reach it, and the title is bounded', () => {
    expect(labelWith('2026\u001b[31m MLS')).not.toContain('\u001b');
    expect(labelWith('x'.repeat(500))?.length).toBeLessThanOrEqual(60);
    // Narrow, and more code points than a label may hold: the whole title is a label, or it is the name.
    expect(labelWith(`x${'\u0301'.repeat(7)}`.repeat(30))).toBe('Eastern Conference');
    // The bound takes the season away, never the name the reader selects by.
    expect(labelWith('x'.repeat(500))).toContain('Eastern Conference');
  });
});
