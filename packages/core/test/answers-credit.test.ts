/**
 * An answer read from the provider credits it, whether or not it shows a match: off the bundled competition,
 * `next` and `match <id>` name the provider on every answer that a schedule read from it stands behind (none in
 * the span, none read, between editions, no such team, several teams, the roster not read whole, no such id), as
 * `today` and `live` do on an empty list. An answer nothing was read for names nobody: an outage, a pin that no
 * reader can build a team from (nothing is asked), the World Cup's bundled answers.
 */
import { describe, expect, it } from 'vitest';
import { EspnAdapter } from '../src/adapters/espn';
import { getLiveMatches, getMatchById, getMatchesForDate, getNextFixtureForTeam, nextFixtureForPin } from '../src/live';
import { namedFeed } from './named-feed';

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

describe('an answer with no match credits the provider that was read', () => {
  it.each(NEXT)('next: %s', async (_, asked, serves, field) => {
    const r = await getNextFixtureForTeam(feed(serves).adapter, asked, NOW);
    expect(r.fixture).toBeUndefined();
    expect(r.degraded).toBe(false);
    expect(r).toHaveProperty(field);
    expect(r.source).toBe('espn');
  });

  it.each([
    ['none in the span', { events: [LIV_CHE] }, 'horizon'],
    ['none read', { events: [LIV_CHE, REFUSED] }, 'partial'],
    ['between editions', { ...CUP, season: ENDED }, 'betweenEditions'],
  ] as [string, Feed, string][])('next for a saved team: %s', async (_, serves, field) => {
    const r = await nextFixtureForPin(feed(serves).adapter, { id: 'espn:359', code: 'ARS', name: 'Arsenal' }, NOW);
    expect(r.fixture).toBeUndefined();
    expect(r).toHaveProperty(field);
    expect(r.source).toBe('espn');
  });

  it.each(MATCH)('match: %s', async (_, serves, field) => {
    const r = await getMatchById(feed(serves).adapter, '999', NOW);
    expect(r.match).toBeUndefined();
    expect(r.degraded).toBe(false);
    expect(r).toHaveProperty(field);
    expect(r.source).toBe('espn');
  });

  it('as the day and the live list do for the same read', async () => {
    const between = { ...CUP, season: ENDED };
    expect(await getMatchesForDate(feed(between).adapter, '2026-10-10', 'UTC')).toMatchObject({ source: 'espn', betweenEditions: {} });
    expect(await getLiveMatches(feed(between).adapter)).toMatchObject({ source: 'espn', betweenEditions: {} });
  });
});

describe('an answer nothing was read for credits nobody', () => {
  it('an outage, for next, a saved team and match', async () => {
    const pin = { id: 'espn:359', code: 'ARS', name: 'Arsenal' };
    for (const r of [
      await getNextFixtureForTeam(feed({ down: true }).adapter, 'Arsenal', NOW),
      await nextFixtureForPin(feed({ down: true }).adapter, pin, NOW),
      await getMatchById(feed({ down: true }).adapter, '999', NOW),
    ]) {
      expect(r.degraded).toBe(true);
      expect(r.source).toBeUndefined();
    }
  });

  it('a saved team nobody can build, which is not an outage: nothing is asked', async () => {
    const f = feed();
    const r = await nextFixtureForPin(f.adapter, { id: 'espn:359', code: '', name: '' }, NOW);
    expect(r.degraded).toBe(false);
    expect(r.source).toBeUndefined();
    expect(f.urls).toEqual([]);
  });

  it('the World Cup: an id the bundle does not hold, and a team whose matches are all played', async () => {
    const { adapter } = feed({ competition: 'fifa.world', season: { year: 2026, displayName: '2026 FIFA World Cup' } });
    expect(await getMatchById(adapter, '999', NOW)).toEqual({ match: undefined, degraded: false });
    const next = await getNextFixtureForTeam(adapter, 'MEX', NOW);
    expect(next.fixture).toBeUndefined();
    expect(next.source).toBeUndefined();
  });
});
