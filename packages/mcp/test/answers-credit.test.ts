/**
 * `get_next_fixture` and `get_match` name the provider on every answer read from it, with a match to show or not
 * (core's `answers-credit.test.ts` holds which answers those are): the text's footer and `data.source`, in the
 * request's language. An outage names nobody.
 */
import { DISCLAIMER, EspnAdapter } from '@claudinho/core';
import { describe, expect, it } from 'vitest';
import { z } from 'zod/v3';
import { OUTPUT_SCHEMAS, toContent } from '../src/server';
import { toolGetMatch, toolGetNextFixture } from '../src/tools';
import { namedFeed } from '../../core/test/named-feed';

const NOW = new Date('2026-10-10T15:00:00.000Z');
type Side = { id?: string; abbr: string; name: string };
const ARS: Side = { id: '359', abbr: 'ARS', name: 'Arsenal' };
const CHE: Side = { id: '363', abbr: 'CHE', name: 'Chelsea' };
const LIV: Side = { id: '364', abbr: 'LIV', name: 'Liverpool' };
const CARABOBO: Side = { id: '7001', abbr: 'CAR', name: 'Carabobo' };
const ALWAYS_READY: Side = { id: '7002', abbr: 'CAR', name: 'Always Ready' };
const PL = { year: 2026, displayName: '2026-27 English Premier League', startDate: '2026-08-01T04:00Z', endDate: '2027-05-30T03:59Z' };
/** A season that ended on Oct 8, 2026: on NOW the competition is between editions. */
const ENDED = { year: 2026, displayName: '2026 Concacaf Champions Cup', startDate: '2026-02-01T05:00Z', endDate: '2026-10-09T03:59Z' };
const STATS = ['gamesPlayed', 'wins', 'ties', 'losses', 'pointsFor', 'pointsAgainst', 'pointDifferential', 'points', 'rank'];
const team = (s: Side) => ({ ...(s.id ? { id: s.id } : {}), abbreviation: s.abbr, displayName: s.name });
const table = (sides: Side[], name = '2026-27 English Premier League') => ({
  children: [{ name, standings: { entries: sides.map((s, i) => ({ team: team(s), stats: STATS.map((name) => ({ name, value: name === 'rank' ? i + 1 : 0 })) })) } }],
});
/** What a competition with no table answers. */
const NO_TABLE = { name: 'Concacaf Champions Cup', season: { year: 2026 }, seasons: [{ year: 2016 }] };
/** One scheduled match of the month; `refused`: a record nobody can read (the read is then not whole). */
const event = (id: string, home: Side, away: Side, refused = false) => ({
  id,
  date: refused ? 'not a date' : '2026-10-17T14:00Z',
  season: { slug: 'regular-season' },
  status: { type: { name: 'STATUS_SCHEDULED', state: 'pre' }, period: 0 },
  competitions: [{ competitors: [{ homeAway: 'home', score: '0', team: team(home) }, { homeAway: 'away', score: '0', team: team(away) }] }],
});
interface Feed { competition?: string; events?: unknown[]; season?: object; standings?: unknown; teams?: 'whole' | 'down'; down?: boolean }
/** The real adapter over a fake provider: the month's scoreboard, the standings and the team list. */
function feed({ competition = 'eng.1', events = [], season = PL, standings = table([ARS, CHE, LIV]), teams = 'whole', down = false }: Feed = {}) {
  const urls: string[] = [];
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const fetchImpl = namedFeed(async (input: unknown) => {
    const url = String(input);
    urls.push(url);
    if (/\/teams(\?|$)/.test(url)) return teams === 'down' ? json({}, 503) : json({ sports: [{ slug: 'soccer', leagues: [{ slug: competition, teams: [] }] }] });
    if (url.includes('/standings')) return standings === 'down' ? json({}, 503) : json(standings);
    return down ? json({}, 503) : json({ leagues: [{ season }], events });
  });
  return { adapter: new EspnAdapter({ competition, fetchImpl, now: () => NOW.getTime() }), urls };
}
const LIV_CHE = event('13', CHE, LIV);
const REFUSED = event('14', CHE, LIV, true);
const CUP = { competition: 'concacaf.champions', standings: NO_TABLE };

/**
 * Every answer of `next` that shows no fixture though the provider answered: the name asked, what the provider
 * serves, and the one field that says which answer it is.
 */
const NEXT: [string, string, Feed, string][] = [
  ['none in the span', 'Arsenal', { events: [LIV_CHE] }, 'horizon'],
  ['none read', 'Arsenal', { events: [LIV_CHE, REFUSED] }, 'partial'],
  ['an unknown name on a read that was not whole', 'Everton', { events: [LIV_CHE, REFUSED] }, 'partial'],
  ['between editions', 'Arsenal', { ...CUP, season: ENDED }, 'betweenEditions'],
  ['no such team', 'Everton', { events: [LIV_CHE] }, 'unknownTeam'],
  ['several teams match', 'CAR', { competition: 'conmebol.libertadores', events: [LIV_CHE], standings: table([CARABOBO, ALWAYS_READY], 'Group A') }, 'candidates'],
  ['the table not read', 'Everton', { events: [LIV_CHE], standings: 'down' }, 'rosterIncomplete'],
  ['no table, a team list not read', 'Everton', { ...CUP, events: [LIV_CHE], teams: 'down' }, 'rosterIncomplete'],
  ['no table, and the team the provider names has no id', 'Olimpia', { ...CUP, events: [event('15', { abbr: 'OLI', name: 'Olimpia' }, LIV)] }, 'rosterIncomplete'],
];
/** The same of `match <id>`, for an id the read did not hold. */
const MATCH: [string, Feed, string][] = [
  ['no match with that id in the span', { events: [LIV_CHE] }, 'window'],
  ['none read', { events: [LIV_CHE, REFUSED] }, 'partial'],
  ['between editions', { ...CUP, season: ENDED }, 'betweenEditions'],
];

const LINE = 'Live data: ESPN';
const count = (text: string, part: string) => text.split(part).length - 1;

describe('an answer with no match names the provider it was read from', () => {
  it.each(NEXT)('get_next_fixture: %s', async (_, team, serves, field) => {
    const r = await toolGetNextFixture({ team, competition: serves.competition ?? 'eng.1', adapter: feed(serves).adapter, now: NOW });
    expect(count(r.text, LINE)).toBe(1);
    expect(r.footer).toContain(LINE);
    expect(r.data).toMatchObject({ fixture: null, degraded: false, source: 'espn' });
    expect(r.data).toHaveProperty(field);
    expect(() => z.object(OUTPUT_SCHEMAS.get_next_fixture).strict().parse(r.data)).not.toThrow();
  });

  it.each(MATCH)('get_match: %s', async (_, serves, field) => {
    const r = await toolGetMatch({ id: '999', competition: serves.competition ?? 'eng.1', adapter: feed(serves).adapter, now: NOW });
    expect(count(r.text, LINE)).toBe(1);
    expect(r.footer).toContain(LINE);
    expect(r.data).toMatchObject({ match: null, degraded: false, source: 'espn' });
    expect(r.data).toHaveProperty(field);
    expect(() => z.object(OUTPUT_SCHEMAS.get_match).strict().parse(r.data)).not.toThrow();
  });

  it('in the request\'s language', async () => {
    const { adapter } = feed({ events: [LIV_CHE] });
    expect((await toolGetNextFixture({ team: 'Arsenal', competition: 'eng.1', lang: 'es', adapter, now: NOW })).text).toContain('Datos en vivo: ESPN');
    expect((await toolGetMatch({ id: '999', competition: 'eng.1', lang: 'fr', adapter, now: NOW })).text).toContain('Données en direct : ESPN');
  });

  it.each(MATCH)('a text cut at its length keeps the line: %s', async (_, serves) => {
    // Padding stands for a body long enough to be cut: which footer the cut keeps is the tool's own to say.
    const r = await toolGetMatch({ id: '999', competition: serves.competition ?? 'eng.1', adapter: feed(serves).adapter, now: NOW });
    const body = r.text.slice(0, r.text.length - (r.footer ?? '').length);
    const cut = toContent({ ...r, text: `${body}${' '.repeat(35_000)}${r.footer}` }).content[0]?.text ?? '';
    expect(cut).toContain('(truncated)');
    expect(cut).toContain(LINE);
    expect(cut).toContain(DISCLAIMER);
    expect(r.data).toMatchObject({ source: 'espn' });
  });

  it('an outage names nobody', async () => {
    for (const r of [
      await toolGetNextFixture({ team: 'Arsenal', competition: 'eng.1', adapter: feed({ down: true }).adapter, now: NOW }),
      await toolGetMatch({ id: '999', competition: 'eng.1', adapter: feed({ down: true }).adapter, now: NOW }),
    ]) {
      expect(r.text).not.toContain('Live data');
      expect(r.data).toMatchObject({ degraded: true, source: null });
    }
  });
});
