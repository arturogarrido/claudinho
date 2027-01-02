/**
 * The plugin's team colors (`packages/plugin/hooks/team-colors.ts`) against the recorded tables of the supported
 * competitions: a team in one of them with no colors gets pitch green, so each such team is written down here. The
 * plugin's own kit asks every entry for its shape and for the app's contrast check; this test asks who has one.
 */
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { SUPPORTED } from '../src';
import { standingsShapeOf } from '../src/kinds';
import { parseEspnStandings } from '../src/trust';

const file = new URL('../../plugin/hooks/team-colors.ts', import.meta.url);
// A Windows checkout may write it with CRLF.
const source = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const block = source.slice(source.indexOf('export const TEAM_COLORS'), source.indexOf('export const NATION_IDS'));
const rows = [...block.matchAll(/^ {2}'espn:(\d+)': \['([0-9a-f]{6})'(?:, '([0-9a-f]{6})')?\], \/\/ (.+)$/gm)];
/** What the plugin reads: the module's own table, run, never its text (a row in a comment gives nobody a color). */
const colors = new Map<string, string[]>();
beforeAll(async () => {
  const { TEAM_COLORS } = (await import(/* @vite-ignore */ file.href)) as { TEAM_COLORS: Record<string, string[]> };
  for (const [id, pair] of Object.entries(TEAM_COLORS)) colors.set(id.replace('espn:', ''), pair);
});

/** Every team of a standings document as the product reads it: a pin's id, and the name a person sees. */
function teamsOf(doc: unknown, slug: string): Map<string, string> {
  const r = parseEspnStandings(doc, standingsShapeOf(slug), undefined, slug);
  expect(r.inventory).toBe('complete');
  expect(r.items.filter((g) => g.partial)).toEqual([]);
  const teams = new Map(r.items.flatMap((g) => g.rows.map(({ team }) => [String(team.id).replace('espn:', ''), team.name] as const)));
  // Only a competition written down as having no table may have nobody in it.
  expect(teams.size > 0).toBe(standingsShapeOf(slug) !== 'none');
  return teams;
}
const read = (path: string): unknown => JSON.parse(readFileSync(new URL(`./fixtures/${path}`, import.meta.url), 'utf8'));

/** The teams of the recorded tables with no colors, by competition, each by its id and name: they get pitch green. */
const WITHOUT: Record<string, string[]> = {
  'concacaf.nations.league': ['19314 Bonaire', '18243 Sint Maarten'],
  'conmebol.libertadores': ['11995 Cusco FC', '7764 Platense', '10094 UCV FC'],
};

describe('the plugin knows the colors of the teams a person can follow', () => {
  it('the table is read whole: a line of it is an entry, a comment or its two ends, and no id is written twice', () => {
    const lines = block.split('\n');
    const end = lines.indexOf('}');
    expect(lines[0]).toMatch(/^export const TEAM_COLORS: .+ = \{$/);
    const entry = /^ {2}'espn:\d+': \['[0-9a-f]{6}'(?:, '[0-9a-f]{6}')?\], \/\/ .+$/;
    const body = lines.slice(1, end).filter((l) => !/^ {2}\/\/ /.test(l));
    expect(body.filter((l) => !entry.test(l))).toEqual([]);
    expect(rows).toHaveLength(body.length);
    expect(new Map(rows.map(([, id, ...pair]) => [id, pair.slice(0, 2).filter(Boolean)]))).toEqual(colors);
    expect(colors.size).toBe(rows.length);
  });

  it.each(SUPPORTED.map((e) => e.slug))('%s: every team of its recorded tables has colors, the written ones excepted', (slug) => {
    const without = [...teamsOf(read(`standings/${slug}.json`), slug)].filter(([id]) => !colors.has(id)).map(([id, name]) => `${id} ${name}`);
    expect(without.sort()).toEqual([...(WITHOUT[slug] ?? [])].sort());
  });

  it('all 30 clubs of MLS are in its recorded tables, and the promoted Uruguayan clubs of 2027 have colors too', () => {
    const { tables } = read('uruguay.json') as { tables: Record<string, unknown> };
    const clubs = new Map(Object.values(tables).flatMap((t) => [...teamsOf(t, 'uru.1')]));
    // The names first: a failure here says which club, not how many.
    expect([...clubs].filter(([id]) => !colors.has(id))).toEqual([]);
    expect(clubs.size).toBe(19);
    expect(teamsOf(read('standings/usa.1.json'), 'usa.1').size).toBe(30);
  });

  // The maintainer approved these pairs from drawings of each (Jan 2, 2027): the main color first.
  it.each([
    ['18418', 'Atlanta United FC', ['9d2235', 'aa9767']],
    ['20906', 'Austin FC', ['00b140', '000000']],
    ['9720', 'CF Montréal', ['003da6', '000000']],
    ['21300', 'Charlotte FC', ['0085ca', '000000']],
    ['182', 'Chicago Fire FC', ['ff0000', '7ccdef']],
    ['184', 'Colorado Rapids', ['8a2432', '8ab7e9']],
    ['183', 'Columbus Crew', ['fedd00', '000000']],
    ['193', 'D.C. United', ['d61018', '000000']],
    ['185', 'FC Dallas', ['c6093b', '001f5b']],
    ['6077', 'Houston Dynamo FC', ['ff6b00', '101820']],
    ['17362', 'Minnesota United FC', ['9bcde4', '000000']],
    ['189', 'New England Revolution', ['022166', 'ce0e2d']],
    ['17606', 'New York City FC', ['9fd2ff', '000229']],
    ['12011', 'Orlando City SC', ['60269e', 'f0d283']],
    ['10739', 'Philadelphia Union', ['e0d0a6', '051f31']],
    ['9723', 'Portland Timbers', ['2c5234', 'c99700']],
    ['4771', 'Real Salt Lake', ['a32035', '013a81']],
    ['190', 'Red Bull New York', ['ba0c2f', 'ffc72c']],
    ['22529', 'San Diego FC', ['f89e1a', '02152b']],
    ['191', 'San Jose Earthquakes', ['003da6', '000000']],
    ['186', 'Sporting Kansas City', ['a7c6ed', '0a2240']],
    ['21812', 'St. Louis CITY SC', ['ec1458', '001544']],
    ['7318', 'Toronto FC', ['aa182c', 'ffffff']],
    ['21403', 'Albion FC', ['e30613', '003399']],
    ['131688', 'Central Español Fútbol Club', ['e30613', 'ffffff']],
    ['134287', 'Colón FC', ['006633', 'e30613']],
    ['5495', 'Plaza Colonia', ['ffffff', '006633']],
    ['5497', 'Rentistas', ['e30613', 'ffffff']],
  ])('%s, %s: its approved pair, under its own id', (id, name, pair) => {
    expect(colors.get(id)).toEqual(pair);
    // The id is the club's in the recorded tables, and the line's comment names it.
    const { tables } = read('uruguay.json') as { tables: Record<string, unknown> };
    const clubs = new Map([...teamsOf(read('standings/usa.1.json'), 'usa.1'), ...Object.values(tables).flatMap((t) => [...teamsOf(t, 'uru.1')])]);
    expect(clubs.get(id)).toBe(name);
    expect(rows.find((r) => r[1] === id)?.[4]).toBe(name);
  });
});
