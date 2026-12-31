/**
 * The competition's team list: a team its table and its fixtures ahead do not hold.
 *
 * A cup with no table (the Concacaf Champions Cup) and a competition some teams enter late (the Concacaf Nations
 * League, whose table lacks Canada, Mexico, Panama and the United States) refused a team that is in it, because
 * `next <club>` and `follow --team` knew only the table and fourteen days of fixtures. The provider's team list
 * (`<slug>/teams`) is asked when those do not settle the name, and only then: the default list, and the one of the latest season the
 * schedule read stated. It only ADDS teams; "no such team" needs it read whole.
 *
 * The three recorded lists are the provider's answers of Dec 25, 2026, trimmed to the fields that name a team.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EspnAdapter } from '../src/adapters/espn';
import { attachFetchMeta, fetchMeta } from '../src/adapters/meta';
import { getNextFixtureForTeam, getScheduleAhead, nextFixtureForPin } from '../src/live';
import { resolveClub, teamLists } from '../src/teams';
import { MAX_LISTED_TEAMS, parseEspnTeams } from '../src/trust/espn';
import { verdictNotice } from '../src/verdict';
import { namedFeed } from './named-feed';

const recorded = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/teams/${name}.json`, import.meta.url), 'utf8')) as unknown;
const CCC = recorded('concacaf.champions.default');
const CCC_2027 = recorded('concacaf.champions.2027');
const CNL = recorded('concacaf.nations.league.default');

const STATS = ['gamesPlayed', 'wins', 'ties', 'losses', 'pointsFor', 'pointsAgainst', 'pointDifferential', 'points', 'rank'];
/** Dec 26, 2026, 07:00Z: discovery's span (Dec 25 to Jan 9, provider days) touches December and January. */
const NOW = new Date('2026-12-26T07:00:00.000Z');
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
type Side = { id?: string; abbreviation?: string; displayName: string };
const list = (slug: string, teams: Side[]) => ({ sports: [{ slug: 'soccer', leagues: [{ slug, teams: teams.map((team) => ({ team })) }] }] });
const table = (sides: Side[]) => ({
  children: [{ name: 'Group A', standings: { entries: sides.map((team, i) => ({ team, stats: STATS.map((n) => ({ name: n, value: n === 'rank' ? i + 1 : 0 })) })) } }],
});
const NO_TABLE = { name: 'Concacaf Champions Cup', season: { year: 2026 }, seasons: [{ year: 2016 }] };
const CUBA: Side = { id: '209', abbreviation: 'CUB', displayName: 'Cuba' };
const HAITI: Side = { id: '2654', abbreviation: 'HAI', displayName: 'Haiti' };

interface Opts {
  /** By the season asked ('' is the default list). A function answers the whole response. */
  lists?: Record<string, unknown | (() => Response)>;
  standings?: unknown | (() => Response);
  events?: Array<{ id: string; date: string; home: Side; away: Side; raw?: Record<string, unknown> }>;
  /** The season each month's response states. */
  season?: (month: string) => number | undefined;
}
function feed(competition: string, opts: Opts) {
  const urls: string[] = [];
  const answer = (v: unknown) => (typeof v === 'function' ? (v as () => Response)() : json(v));
  const fetchImpl = namedFeed(async (input: unknown) => {
    const url = String(input);
    urls.push(url);
    const parsed = new URL(url);
    if (parsed.pathname.endsWith('/teams')) return answer(opts.lists?.[parsed.searchParams.get('season') ?? ''] ?? list(competition, []));
    if (url.includes('/standings')) return answer(opts.standings ?? NO_TABLE);
    const month = parsed.searchParams.get('dates') ?? '';
    const year = opts.season ? opts.season(month) : 2026;
    const events = (opts.events ?? [])
      .filter((e) => e.date.slice(0, 7).replace('-', '') === month)
      .map((e) => ({
        id: e.id,
        date: e.date,
        season: { slug: 'round-one' },
        status: { type: { name: 'STATUS_SCHEDULED', state: 'pre' } },
        competitions: [{ competitors: [{ homeAway: 'home', team: e.home }, { homeAway: 'away', team: e.away }] }],
        ...e.raw,
      }));
    return json({ leagues: [year === undefined ? {} : { season: { year, displayName: String(year) } }], events });
  });
  const adapter = new EspnAdapter({ competition, fetchImpl, now: () => NOW.getTime() });
  return { adapter, urls, listed: () => urls.filter((u) => new URL(u).pathname.endsWith('/teams')).map((u) => new URL(u).searchParams.get('season') ?? '') };
}
/** The Champions Cup on Dec 25, 2026: December states 2026, January 2027. */
const turn = (month: string) => (month >= '202701' ? 2027 : 2026);
const champions = (over: Opts = {}) => feed('concacaf.champions', { lists: { '': CCC, 2027: CCC_2027 }, season: turn, ...over });
const nations = (over: Opts = {}) => feed('concacaf.nations.league', { lists: { '': CNL, 2026: CNL }, standings: table([CUBA, HAITI]), ...over });

describe('parseEspnTeams: the provider list becomes teams in the trust module', () => {
  it('the recorded lists are read whole: ids namespaced, a nation with its flag, a club with no flag key', () => {
    const cup = parseEspnTeams(CCC_2027, 'concacaf.champions');
    expect(cup).toMatchObject({ total: 22, shown: 22, complete: true, readable: true, truncated: false });
    expect(cup.items.find((t) => t.name === 'Guadalajara')).toEqual({ code: 'GDL', name: 'Guadalajara', id: 'espn:219' });
    const cnl = parseEspnTeams(CNL, 'concacaf.nations.league');
    expect(cnl).toMatchObject({ total: 41, shown: 41, complete: true });
    expect(cnl.items.find((t) => t.code === 'MEX')).toEqual({ code: 'MEX', name: 'Mexico', flag: '🇲🇽', id: 'espn:203' });
  });

  it('an empty list is a whole answer (a season with no list yet)', () => {
    expect(parseEspnTeams(list('eng.1', []), 'eng.1')).toEqual({ items: [], total: 0, shown: 0, truncated: false, complete: true, readable: true });
  });

  it('refused whole: another competition’s list, one that names none, two competitions, and every envelope that is not a list', () => {
    const team = { id: '1', abbreviation: 'AAA', displayName: 'Team A' };
    const league = { slug: 'eng.1', teams: [{ team }] };
    for (const [why, raw] of Object.entries({
      'another competition': list('esp.1', [team]),
      'another sport': { sports: [{ slug: 'basketball', leagues: [league] }] },
      'no sport named': { sports: [{ leagues: [league] }] },
      'no slug': { sports: [{ slug: 'soccer', leagues: [{ teams: [{ team }] }] }] },
      'a slug that is not a string': { sports: [{ slug: 'soccer', leagues: [{ slug: ['eng.1'], teams: [{ team }] }] }] },
      'two leagues': { sports: [{ slug: 'soccer', leagues: [league, { slug: 'esp.1', teams: [] }] }] },
      'two sports': { sports: [{ slug: 'soccer', leagues: [league] }, { slug: 'soccer', leagues: [] }] },
      'no teams key': { sports: [{ slug: 'soccer', leagues: [{ slug: 'eng.1' }] }] },
      'teams not a list': { sports: [{ slug: 'soccer', leagues: [{ slug: 'eng.1', teams: { 0: { team } } }] }] },
      'leagues not a list': { sports: [{ slug: 'soccer', leagues: { 0: league } }] },
      'leagues that only look like a list': { sports: [{ slug: 'soccer', leagues: { length: 1, 0: league } }] },
      'an error body': { code: 404, message: 'Failed to get league' },
      null: null,
      text: 'no',
      list: [],
    })) {
      expect(parseEspnTeams(raw, 'eng.1'), why).toMatchObject({ items: [], complete: false, readable: false });
    }
  });

  it('a record that is no team, has no id, or repeats an id is left out, its siblings kept, and the list is not whole', () => {
    const good = { id: '1', abbreviation: 'AAA', displayName: 'Team A' };
    for (const [why, bad] of Object.entries({
      null: null,
      'no team': {},
      'no id': { team: { abbreviation: 'BBB', displayName: 'Team B' } },
      'an id outside the grammar': { team: { id: '2\u001b[31m', abbreviation: 'BBB', displayName: 'Team B' } },
      'no name': { team: { id: '2' } },
      // The other parsers stand a code in for a missing name, and three letters of the name for a missing code. Here
      // either would make a team nobody can find by its real one, in a list that still says it is whole.
      'a code and no name of its own': { team: { id: '2', abbreviation: 'BBB' } },
      'a name and no code of its own': { team: { id: '2', displayName: 'Team B' } },
      'a code nothing readable is left of': { team: { id: '2', abbreviation: '\u200b', displayName: 'Team B' } },
      'a name nothing readable is left of': { team: { id: '2', abbreviation: 'BBB', displayName: '\u200b' } },
      'the id again': { team: { id: '1', abbreviation: 'BBB', displayName: 'Team B' } },
    })) {
      const r = parseEspnTeams({ sports: [{ slug: 'soccer', leagues: [{ slug: 'eng.1', teams: [{ team: good }, bad] }] }] }, 'eng.1');
      expect(r.items.map((t) => t.id), why).toEqual(['espn:1']);
      expect(r, why).toMatchObject({ total: 2, shown: 1, complete: false, readable: true });
    }
  });

  it('bounds the WORK: a team past the bound is never read, and the list is not whole', () => {
    const teams: Array<{ team: unknown }> = Array.from({ length: MAX_LISTED_TEAMS }, (_, i) => ({ team: { id: String(i + 1), abbreviation: 'T', displayName: `Team ${i + 1}` } }));
    let reached = false;
    const past = { get team() { reached = true; return { id: '99999', displayName: 'Past' }; } };
    const r = parseEspnTeams({ sports: [{ slug: 'soccer', leagues: [{ slug: 'eng.1', teams: [...teams, past] }] }] }, 'eng.1');
    expect(r).toMatchObject({ total: MAX_LISTED_TEAMS + 1, shown: MAX_LISTED_TEAMS, truncated: true, complete: false });
    expect(reached).toBe(false);
  });
});

describe('EspnAdapter.fetchTeams', () => {
  it('asks the list, or the list of one season, of its own competition; the account rides on the result', async () => {
    const f = champions();
    const teams = await f.adapter.fetchTeams();
    expect(teams).toHaveLength(27);
    // No season: the provider labels every answer with its current one, whatever was asked.
    expect(fetchMeta(teams)).toEqual({ complete: true });
    const next = await f.adapter.fetchTeams(2027);
    expect(next).toHaveLength(22);
    expect(fetchMeta(next)).toEqual({ complete: true });
    expect(f.urls).toEqual([
      'https://site.api.espn.com/apis/site/v2/sports/soccer/concacaf.champions/teams',
      'https://site.api.espn.com/apis/site/v2/sports/soccer/concacaf.champions/teams?season=2027',
    ]);
  });

  it('an unreadable envelope, or a list with no readable team, is a failure; a partly read one says it is not whole', async () => {
    await expect(champions({ lists: { '': { sports: [] } } }).adapter.fetchTeams()).rejects.toThrow();
    await expect(champions({ lists: { '': list('concacaf.champions', [{ abbreviation: 'NOI', displayName: 'No id' }]) } }).adapter.fetchTeams()).rejects.toThrow();
    const half = await champions({ lists: { '': list('concacaf.champions', [{ id: '1', abbreviation: 'ONE', displayName: 'One' }, { abbreviation: 'NOI', displayName: 'No id' }]) } }).adapter.fetchTeams();
    expect(half.map((t) => t.name)).toEqual(['One']);
    expect(fetchMeta(half)?.complete).toBe(false);
  });
});

describe('teamLists: which lists, and whether they were read whole', () => {
  it('the seasons the schedule read stated, each once, in month order, whether or not they agree', async () => {
    expect((await getScheduleAhead(champions().adapter, NOW)).seasons?.map((s) => s.year)).toEqual([2026, 2027]);
    expect((await getScheduleAhead(nations().adapter, NOW)).seasons?.map((s) => s.year)).toEqual([2026]);
    expect((await getScheduleAhead(champions({ season: () => undefined }).adapter, NOW)).seasons).toEqual([]);
  });

  it('the default one and the LATEST season stated; one team per id; only the default when no season was stated', async () => {
    const f = champions();
    const r = await teamLists(f.adapter, await getScheduleAhead(f.adapter, NOW));
    expect(f.listed().sort()).toEqual(['', '2027']);
    expect(r.complete).toBe(true);
    expect(r.teams).toHaveLength(39);
    expect(new Set(r.teams.map((t) => t.id)).size).toBe(39);
    const none = champions({ season: () => undefined });
    await teamLists(none.adapter, await getScheduleAhead(none.adapter, NOW));
    expect(none.listed()).toEqual(['']);
  });

  it('one list failing leaves the other’s teams, not whole; an adapter with no such read has read none', async () => {
    const f = champions({ lists: { '': CCC, 2027: () => json({}, 503) } });
    const r = await teamLists(f.adapter, await getScheduleAhead(f.adapter, NOW));
    expect(r.complete).toBe(false);
    expect(r.teams).toHaveLength(27);
    expect(await teamLists({ name: 'x', competition: 'eng.1' } as never, { seasons: [] })).toEqual({ teams: [], complete: false });
  });

  /** An adapter whose lists are written by the test: by season, `undefined` the default. */
  const listing = (read: (season?: number) => Promise<unknown[]>) => ({ name: 'x', competition: 'eng.1', fetchTeams: read }) as never;
  const year = (y: number) => ({ year: y }) as never;
  const ARSENAL = { code: 'ARS', name: 'Arsenal', id: 'x:1' };

  it('the latest season is the greatest year, whatever the order it was stated in', async () => {
    const asked: Array<number | undefined> = [];
    await teamLists(listing(async (season) => { asked.push(season); return []; }), { seasons: [year(2027), year(2026)] });
    expect(asked).toEqual([undefined, 2027]);
  });

  it('the two are sent together: the second is asked before the first has answered', async () => {
    const asked: Array<number | undefined> = [];
    let release = () => {};
    const held = new Promise<unknown[]>((resolve) => { release = () => resolve([]); });
    const reading = teamLists(listing((season) => { asked.push(season); return held; }), { seasons: [year(2026)] });
    await Promise.resolve();
    expect(asked).toEqual([undefined, 2026]);
    release();
    await reading;
  });

  it('a list that does not say it is whole is not; nor is one with a team that has no id, which is left out', async () => {
    expect(await teamLists(listing(async () => [ARSENAL]), { seasons: [] })).toEqual({ teams: [ARSENAL], complete: false });
    const idless = attachFetchMeta([ARSENAL, { code: 'CHE', name: 'Chelsea' }], { complete: true });
    expect(await teamLists(listing(async () => idless), { seasons: [] })).toEqual({ teams: [ARSENAL], complete: false });
    expect(await teamLists(listing(async () => attachFetchMeta([ARSENAL], { complete: true })), { seasons: [] })).toEqual({ teams: [ARSENAL], complete: true });
  });

  it('a team in both lists is one entry; under another name it keeps both, the default list\'s first', async () => {
    const read = (name: string) => async (season?: number) => attachFetchMeta([season ? { ...ARSENAL, name } : ARSENAL], { complete: true });
    expect((await teamLists(listing(read('Arsenal')), { seasons: [year(2026)] })).teams).toEqual([ARSENAL]);
    expect((await teamLists(listing(read('Arsenal FC')), { seasons: [year(2026)] })).teams).toEqual([ARSENAL, { ...ARSENAL, name: 'Arsenal FC' }]);
  });
});

describe('next <team> for a team in no table and no fixture ahead', () => {
  it('a cup with no table: Guadalajara is known from the next edition’s list, by its name, its code or a part of it', async () => {
    for (const q of ['Guadalajara', 'gdl', 'guadala']) {
      const r = await getNextFixtureForTeam(champions().adapter, q, NOW);
      expect(r.team, q).toEqual({ code: 'GDL', name: 'Guadalajara', id: 'espn:219' });
      expect(r, q).toMatchObject({ degraded: false, horizon: { days: 14 } });
      expect(r.fixture, q).toBeUndefined();
    }
  });

  it('a cup some teams enter late: Mexico and the United States are known, with their flags', async () => {
    const mex = await getNextFixtureForTeam(nations().adapter, 'Mexico', NOW);
    expect(mex.team).toEqual({ code: 'MEX', name: 'Mexico', flag: '🇲🇽', id: 'espn:203' });
    expect(mex.horizon).toEqual({ days: 14 });
    expect((await getNextFixtureForTeam(nations().adapter, 'USA', NOW)).team?.id).toBe('espn:660');
  });

  it('a table with nobody in it proves nothing: a code or a part of a name asks the list before one club ahead is picked', async () => {
    const CITY: Side = { id: '382', abbreviation: 'MNC', displayName: 'Manchester City' };
    const UNITED: Side = { id: '360', abbreviation: 'MAN', displayName: 'Manchester United' };
    const LEEDS: Side = { id: '357', abbreviation: 'LEE', displayName: 'Leeds United' };
    // A season with no table served yet, and one Manchester club in the fifteen days ahead.
    const league = (teams: unknown) =>
      feed('eng.1', { lists: { '': teams, 2026: teams }, standings: { children: [] }, events: [{ id: '31', date: '2026-12-28T15:00Z', home: CITY, away: LEEDS }] });
    const both = list('eng.1', [CITY, UNITED, LEEDS]);
    const ask = async (teams: unknown, query: string) => {
      const f = league(teams);
      return { r: await getNextFixtureForTeam(f.adapter, query, NOW), listed: f.listed().length };
    };
    const two = await ask(both, 'Manchester');
    expect(two.r.candidates?.map((t) => t.name)).toEqual(['Manchester City', 'Manchester United']);
    expect(two.r.fixture).toBeUndefined();
    expect(two.listed).toBeGreaterThan(0);
    // Unique once the list was read whole: by a part of its name, or by its code.
    for (const query of ['Leeds', 'lee']) {
      const one = await ask(both, query);
      expect(one.r.fixture?.id, query).toBe('31');
      expect(one.listed, query).toBeGreaterThan(0);
    }
    // An exact name is specific enough: answered at once, no list asked.
    expect(await ask(both, 'Manchester City')).toMatchObject({ r: { fixture: { id: '31' } }, listed: 0 });
    // A club of the list with no match ahead is known; a name nowhere is "no such team".
    expect((await ask(both, 'Manchester United')).r).toMatchObject({ team: { id: 'espn:360' }, horizon: { days: 14 } });
    expect((await ask(both, 'Atlantis')).r).toMatchObject({ unknownTeam: true });
    // Nobody could be proved the only one, or missing: the list failed, or holds nobody either.
    for (const teams of [() => json({}, 500), list('eng.1', [])]) {
      for (const query of ['Manchester', 'Atlantis']) {
        const { r } = await ask(teams, query);
        expect(r, query).toMatchObject({ rosterIncomplete: true, degraded: false });
        expect(r.fixture, query).toBeUndefined();
      }
    }
  });

  it('a cup with no table: a code or a part of a name asks the lists before the one club ahead is picked', async () => {
    const WHITECAPS: Side = { id: '9727', abbreviation: 'VAN', displayName: 'Vancouver Whitecaps' };
    const TOLUCA: Side = { id: '223', abbreviation: 'TOL', displayName: 'Toluca' };
    const events = [{ id: '41', date: '2027-01-05T02:00Z', home: WHITECAPS, away: TOLUCA }];
    const ask = async (query: string, over: Opts = {}) => {
      const f = champions({ events, ...over });
      return { r: await getNextFixtureForTeam(f.adapter, query, NOW), listed: f.listed().sort() };
    };
    // Two Vancouver clubs in the recorded list, one of them with a match ahead: a question, never a pick.
    const two = await ask('Vancouver');
    expect(two.r.candidates?.map((t) => t.name).sort()).toEqual(['Vancouver FC', 'Vancouver Whitecaps']);
    expect([two.r.fixture, two.r.team]).toEqual([undefined, undefined]);
    expect(two.listed).toEqual(['', '2027']);
    // The only one once the lists were read whole.
    for (const query of ['tol', 'Toluc', 'VAN', 'whitecaps']) {
      const one = await ask(query);
      expect(one.r.fixture?.id, query).toBe('41');
      expect(one.listed, query).toEqual(['', '2027']);
    }
    // An exact name is answered at once.
    expect(await ask('Vancouver Whitecaps')).toMatchObject({ r: { fixture: { id: '41' } }, listed: [] });
    // One list missing, or lists that hold nobody: not known to be the only one, and never "no fixture": it has one.
    const EMPTY = list('concacaf.champions', []);
    for (const lists of [{ '': CCC, 2027: () => json({}, 503) }, { '': () => json({}, 503), 2027: CCC_2027 }, { '': EMPTY, 2027: EMPTY }]) {
      for (const query of ['tol', 'Toluc']) {
        const { r } = await ask(query, { lists });
        expect(r, query).toMatchObject({ rosterIncomplete: true, degraded: false });
        expect([r.fixture, r.team, r.horizon, r.unknownTeam], query).toEqual([undefined, undefined, undefined, undefined]);
      }
      expect((await ask('Toluca', { lists })).r.fixture?.id).toBe('41');
    }
    // A name nowhere keeps its horizon where the lists were read, whoever they hold.
    expect((await ask('Real Madrid', { lists: { '': EMPTY, 2027: EMPTY } })).r).toMatchObject({ horizon: { days: 14 } });
  });

  it('a club the fixtures and the lists name differently: the match found under the fixture\'s name is kept in the second look', async () => {
    const TOLUCA: Side = { id: '223', abbreviation: 'TOL', displayName: 'Toluca' };
    const AMERICA: Side = { id: '227', abbreviation: 'CAM', displayName: 'Club América' };
    const cup = (home: Side, lists?: Opts['lists']) => champions({ events: [{ id: '42', date: '2027-01-05T02:00Z', home, away: TOLUCA }], ...(lists ? { lists } : {}) });
    // The recorded lists call espn:227 `América`, code `AME`. Its match is ahead, so "no fixture" would be false.
    for (const query of ['Club Am', 'cam', 'América', 'AME', 'Club América']) {
      expect(await getNextFixtureForTeam(cup(AMERICA).adapter, query, NOW), query).toMatchObject({ team: { id: 'espn:227' }, fixture: { id: '42' }, degraded: false });
    }
    // Another club of the list that matches too is a question: neither the one ahead nor the one listed is picked.
    const CAPS: Side = { id: '9727', abbreviation: 'VAN', displayName: 'Vancouver Whitecaps' };
    const renamed = list('concacaf.champions', [{ id: '9727', abbreviation: 'WFC', displayName: 'Whitecaps FC' }, { id: '131583', abbreviation: 'VFC', displayName: 'Vancouver FC' }, TOLUCA]);
    const two = await getNextFixtureForTeam(cup(CAPS, { '': renamed, 2027: renamed }).adapter, 'Vancouver', NOW);
    expect(two.candidates?.map((t) => t.id).sort()).toEqual(['espn:131583', 'espn:9727']);
    // Also when the list's own spelling of the club ahead matches: it is named as its match spells it.
    const both = list('concacaf.champions', [{ id: '9727', abbreviation: 'VCA', displayName: 'Vancouver Caps' }, { id: '131583', abbreviation: 'VFC', displayName: 'Vancouver FC' }, TOLUCA]);
    const named = await getNextFixtureForTeam(cup(CAPS, { '': both, 2027: both }).adapter, 'Vancouver', NOW);
    expect(named.candidates?.map((t) => t.name).sort()).toEqual(['Vancouver FC', 'Vancouver Whitecaps']);
    expect([two.fixture, two.team]).toEqual([undefined, undefined]);
    // The same where the table is empty.
    const league = nations({ standings: { children: [] }, lists: { '': list('concacaf.nations.league', [{ ...CUBA, abbreviation: 'CUA', displayName: 'Kuba' }, HAITI]), 2026: list('concacaf.nations.league', [HAITI]) }, events: [{ id: '43', date: '2027-01-05T02:00Z', home: CUBA, away: HAITI }] });
    expect(await getNextFixtureForTeam(league.adapter, 'Cub', NOW)).toMatchObject({ team: { id: 'espn:209' }, fixture: { id: '43' } });
    // It is answered under the fixtures' own code and name: a fixture that names the same club with no id is still its.
    for (const later of ['STATUS_SCHEDULED', 'STATUS_POSTPONED']) {
      const twice = champions({ events: [
        { id: '45', date: '2027-01-05T02:00Z', home: { ...AMERICA, id: undefined }, away: TOLUCA },
        { id: '46', date: '2027-01-08T02:00Z', home: AMERICA, away: HAITI, raw: { status: { type: { name: later, state: later === 'STATUS_SCHEDULED' ? 'pre' : 'post' } } } },
      ] });
      for (const query of ['Club Am', 'cam', 'América', 'AME', 'Club América']) {
        const asked = await getNextFixtureForTeam(twice.adapter, query, NOW);
        expect(asked, `${query} ${later}`).toMatchObject({ team: { id: 'espn:227', code: 'CAM', name: 'Club América' }, fixture: { id: '45' } });
        expect((await nextFixtureForPin(twice.adapter, asked.team!, NOW)).fixture?.id, `${query} ${later}, saved`).toBe('45');
      }
    }
    // A side carrying another club's id keeps the match it was found by, as an exact name does: the id is all there is.
    const wrongId = cup({ id: '219', abbreviation: 'GAM', displayName: 'Gamma Town' });
    expect(await getNextFixtureForTeam(wrongId.adapter, 'Gamma', NOW)).toMatchObject({ team: { name: 'Gamma Town' }, fixture: { id: '42' } });
    // But never under a name the lists give another club: the code asked is Portmore's, and so are the labels saved.
    for (const displayName of ['Club Deportivo Olimpia', 'CLUB DEPORTIVO OLIMPIA']) {
      const swapped = champions({ events: [{ id: '49', date: '2027-01-05T02:00Z', home: { id: '8671', abbreviation: 'OLI', displayName }, away: { id: '7249', abbreviation: 'MAR', displayName: 'Club Deportivo Marath\u00f3n' } }] });
      expect((await getNextFixtureForTeam(swapped.adapter, 'PORT', NOW)).team).toMatchObject({ id: 'espn:8671', code: 'PORT', name: 'Portmore Utd' });
      // And the code of the club whose name it carries is that club's, once: never a question between the two copies.
      expect((await getNextFixtureForTeam(swapped.adapter, 'OLI', NOW)).team).toMatchObject({ id: 'espn:884', code: 'OLI' });
    }
    // A list that gives the same club that name under another code changes nothing: it is answered as its match has it.
    const recoded = list('concacaf.champions', [{ ...AMERICA, abbreviation: 'AME' }, TOLUCA]);
    expect((await getNextFixtureForTeam(cup(AMERICA, { '': recoded, 2027: recoded }).adapter, 'Club Am', NOW)).team).toMatchObject({ id: 'espn:227', code: 'CAM' });
    // It is no proof: lists that hold nobody still prove nothing.
    const EMPTY = list('concacaf.champions', []);
    expect(await getNextFixtureForTeam(cup(AMERICA, { '': EMPTY, 2027: EMPTY }).adapter, 'Club Am', NOW)).toMatchObject({ rosterIncomplete: true });
  });

  it('two clubs ahead that fit are not the whole question: the lists name the others, or the one whose code it is', async () => {
    const MARATHON: Side = { id: '7249', abbreviation: 'MAR', displayName: 'Club Deportivo Marath\u00f3n' };
    const OLIMPIA: Side = { id: '884', abbreviation: 'OLI', displayName: 'Club Deportivo Olimpia' };
    const PORTMORE: Side = { id: '8671', abbreviation: 'PORT', displayName: 'Portmore Utd' };
    const events = [{ id: '48', date: '2027-01-05T02:00Z', home: OLIMPIA, away: MARATHON }];
    const ask = async (query: string, over: Opts = {}) => {
      const f = champions({ events, ...over });
      return { r: await getNextFixtureForTeam(f.adapter, query, NOW), listed: f.listed().length };
    };
    const names = (r: { candidates?: { name: string }[] }) => r.candidates?.map((t) => t.name).sort();
    const PAIR = [MARATHON.displayName, OLIMPIA.displayName];
    // The recorded lists: `PORT` is Portmore's code, and a part of both `Deportivo`.
    expect(await ask('PORT')).toMatchObject({ r: { team: { id: 'espn:8671' }, horizon: { days: 14 } }, listed: 2 });
    expect(names((await ask('portm')).r)).toBeUndefined();
    // A part of a name: every club that fits, each once.
    const third = list('concacaf.champions', [MARATHON, OLIMPIA, { id: '9020', abbreviation: 'SAP', displayName: 'Deportivo Saprissa' }]);
    expect(names((await ask('deportivo', { lists: { '': third, 2027: third } })).r)).toEqual([...PAIR, 'Deportivo Saprissa']);
    // The clubs ahead stay, named as their match spells them, whatever the lists call them.
    for (const spelt of ['Marat\u00f3n', 'CD Marat\u00f3n Deportivo']) {
      const renamed = list('concacaf.champions', [{ ...MARATHON, displayName: spelt }, { ...OLIMPIA, displayName: 'CD Olimpia Deportivo' }, HAITI]);
      expect(names((await ask('deportivo', { lists: { '': renamed, 2027: renamed } })).r), spelt).toEqual(PAIR);
    }
    // Lists that failed, or hold nobody, take nothing from the question.
    const EMPTY = list('concacaf.champions', []);
    for (const lists of [{ '': () => json({}, 503), 2027: () => json({}, 503) }, { '': EMPTY, 2027: EMPTY }]) {
      expect(names((await ask('deportivo', { lists })).r)).toEqual(PAIR);
    }
    // Two that their match names with no id are two clubs, not one.
    const unnamed = [{ ...events[0]!, home: { ...OLIMPIA, id: undefined }, away: { ...MARATHON, id: undefined } }];
    expect(names((await ask('deportivo', { events: unnamed, lists: { '': EMPTY, 2027: EMPTY } })).r)).toEqual(PAIR);
    // One list of two: the code's club is found, and it is not known to be the only one.
    expect((await ask('PORT', { lists: { '': () => json({}, 503), 2027: list('concacaf.champions', [PORTMORE]) } })).r).toMatchObject({ rosterIncomplete: true });
    // Beside a table: empty, the lists are the roster; not read whole, one code is not known to be the only one, and
    // a part of a name keeps its question; read whole, it holds every club, and no list is asked.
    const partial = table([MARATHON, OLIMPIA]);
    (partial.children[0]!.standings.entries as unknown[]).push({ team: { displayName: '' }, stats: [] });
    const both = list('concacaf.nations.league', [PORTMORE, MARATHON, OLIMPIA]);
    const beside = (standings: unknown, query: string) => getNextFixtureForTeam(nations({ standings, lists: { '': both, 2026: both }, events }).adapter, query, NOW);
    expect((await beside({ children: [] }, 'PORT')).team?.id).toBe('espn:8671');
    expect(await beside(partial, 'PORT')).toMatchObject({ rosterIncomplete: true });
    expect(names(await beside(partial, 'deportivo'))).toEqual(PAIR);
    const full = nations({ standings: table([MARATHON, OLIMPIA]), lists: { '': both, 2026: both }, events });
    expect(names(await getNextFixtureForTeam(full.adapter, 'PORT', NOW))).toEqual(PAIR);
    expect(full.listed()).toEqual([]);
  });

  it('a table not read whole that lacks the club, a list that spells it another way, and a second club that matches: two candidates', async () => {
    const partial = table([HAITI]);
    (partial.children[0]!.standings.entries as unknown[]).push({ team: { displayName: '' }, stats: [] });
    const both = list('concacaf.nations.league', [{ ...CUBA, displayName: 'Kuba' }, { id: '999', abbreviation: 'CBN', displayName: 'Cuban Isles' }, HAITI]);
    const r = await getNextFixtureForTeam(nations({ standings: partial, lists: { '': both, 2026: both }, events: [{ id: '47', date: '2027-01-08T02:00Z', home: CUBA, away: HAITI }] }).adapter, 'uba', NOW);
    expect(r.candidates?.map((t) => t.name).sort()).toEqual(['Cuba', 'Cuban Isles']);
    expect(r.fixture).toBeUndefined();
  });

  it('a long full name is never cut into another club\'s: what is typed is bounded as a team\'s name is', async () => {
    const NORTE: Side = { id: '9001', abbreviation: 'UNO', displayName: 'Club Deportivo Universidad de Costa Rica Norte' };
    const PLAIN: Side = { id: '9002', abbreviation: 'UCR', displayName: 'Club Deportivo Universidad de Costa Rica' };
    const ask = (query: string, sides: Side[]) => {
      const both = list('concacaf.champions', [...sides, HAITI]);
      return getNextFixtureForTeam(champions({ events: [{ id: '71', date: '2027-01-05T02:00Z', home: sides[0]!, away: HAITI }], lists: { '': both, 2027: both } }).adapter, query, NOW);
    };
    expect(await ask(NORTE.displayName, [NORTE, PLAIN])).toMatchObject({ query: NORTE.displayName, team: { id: 'espn:9001' }, fixture: { id: '71' } });
    // Spaces before a name as long as a name can be do not push its end out: that would be the other club's.
    const B: Side = { id: '8001', abbreviation: 'AAB', displayName: `${'A'.repeat(99)}B` };
    const A: Side = { id: '8002', abbreviation: 'AAA', displayName: 'A'.repeat(99) };
    expect(await ask(`  ${B.displayName} `, [B, A])).toMatchObject({ query: B.displayName, team: { id: 'espn:8001' }, fixture: { id: '71' } });
    // Wider than a name can be, it is no name: nobody is found by its start.
    const cut = await ask(`${PLAIN.displayName}${' '.repeat(99)}Norte`, [PLAIN]);
    expect([cut.team, cut.fixture, cut.query]).toEqual([undefined, undefined, undefined]);
    // Not a club of the competition: the name said back is the one typed, not the cut one, which IS a club's.
    expect(await ask(NORTE.displayName, [PLAIN])).toMatchObject({ query: NORTE.displayName, horizon: { days: 14 } });
  });

  it('a name keeps its digits and its other letters: a club that agrees only without them is answered once the lists, read whole, hold no other', async () => {
    const LONG: Side = { id: '9001', abbreviation: 'UNS', displayName: 'Universidad Norte 1907' };
    const SHORT: Side = { id: '9002', abbreviation: 'UNO', displayName: 'Universidad Norte' };
    const event = (home: Side) => [{ id: '73', date: '2027-01-05T02:00Z', home, away: HAITI }];
    const cup = (home: Side, teams: unknown) => champions({ events: event(home), lists: { '': teams, 2027: teams } });
    const both = list('concacaf.champions', [LONG, SHORT, HAITI]);
    // Each full name is its own club, whichever of the two has the match ahead.
    expect(await getNextFixtureForTeam(cup(SHORT, both).adapter, LONG.displayName, NOW)).toMatchObject({ team: { id: 'espn:9001' }, horizon: { days: 14 } });
    expect(await getNextFixtureForTeam(cup(LONG, both).adapter, LONG.displayName, NOW)).toMatchObject({ team: { id: 'espn:9001' }, fixture: { id: '73' } });
    expect(await getNextFixtureForTeam(cup(LONG, both).adapter, SHORT.displayName, NOW)).toMatchObject({ team: { id: 'espn:9002' }, horizon: { days: 14 } });
    // The same beside a table read whole that holds the other one, with a third club the letters fit too.
    const SOUTH: Side = { id: '9003', abbreviation: 'UNX', displayName: 'Universidad Norte Sur' };
    for (const rows of [[SHORT, HAITI], [SHORT, SOUTH, HAITI]]) {
      const teams = list('concacaf.nations.league', [LONG, ...rows]);
      const f = nations({ standings: table(rows), lists: { '': teams, 2026: teams }, events: event(SHORT) });
      expect(await getNextFixtureForTeam(f.adapter, LONG.displayName, NOW), String(rows.length)).toMatchObject({ team: { id: 'espn:9001' }, horizon: { days: 14 } });
      expect(f.listed().length).toBeGreaterThan(0);
    }
    // No club has the digits: the one the letters fit, once the lists were read whole; not known when they were not.
    const one = list('concacaf.champions', [SHORT, HAITI]);
    expect(await getNextFixtureForTeam(cup(SHORT, one).adapter, LONG.displayName, NOW)).toMatchObject({ team: { id: 'espn:9002' }, fixture: { id: '73' } });
    for (const f of [cup(SHORT, () => json({}, 503)), nations({ standings: table([SHORT, HAITI]), lists: { '': () => json({}, 503), 2026: () => json({}, 503) }, events: event(SHORT) })]) {
      const r = await getNextFixtureForTeam(f.adapter, LONG.displayName, NOW);
      expect(r).toMatchObject({ rosterIncomplete: true, degraded: false });
      expect([r.team, r.fixture]).toEqual([undefined, undefined]);
    }
    // The club ahead stays under its match's name in the second look, whatever the lists call it.
    const AMERICA: Side = { id: '227', abbreviation: 'CAM', displayName: 'Club Am\u00e9rica' };
    const renamed = list('concacaf.champions', [{ ...AMERICA, displayName: 'Am\u00e9rica' }, HAITI]);
    expect(await getNextFixtureForTeam(cup(AMERICA, renamed).adapter, 'Club Am\u00e9rica 1916', NOW)).toMatchObject({ team: { id: 'espn:227', name: 'Club Am\u00e9rica' }, fixture: { id: '73' } });
    // Two clubs the letters fit, and lists that failed: not known, never those two as the only choices.
    const pair = nations({ standings: table([SHORT, SOUTH, HAITI]), lists: { '': () => json({}, 503), 2026: () => json({}, 503) }, events: event(SHORT) });
    const unread = await getNextFixtureForTeam(pair.adapter, LONG.displayName, NOW);
    expect([unread.rosterIncomplete, unread.candidates]).toEqual([true, undefined]);
    // A team its fixture names with no id is still told as one, before the lists give it.
    const NO_ID = { code: 'UNO', name: 'Universidad Norte', flag: undefined } as never;
    const roster = { teams: [], complete: false, tableAsked: false } as never;
    expect(resolveClub(LONG.displayName, roster, [{ home: NO_ID, away: { id: 'espn:2654', code: 'HAI', name: 'Haiti' } } as never])).toMatchObject({ outcome: 'unresolved', idless: [{ code: 'UNO' }], unproven: [{ code: 'UNO' }] });
    // Typed without its accents, a name is exact all the same: no list is asked.
    const exact = cup(AMERICA, renamed);
    expect(await getNextFixtureForTeam(exact.adapter, 'club america', NOW)).toMatchObject({ team: { id: 'espn:227' }, fixture: { id: '73' } });
    expect(exact.listed()).toEqual([]);
    // The digits left out are a part of the name, as any other: `Schalke`, and a word between them.
    const S04: Side = { id: '133', abbreviation: 'S04', displayName: 'Schalke 04 Verein' };
    const listed = list('concacaf.champions', [S04, HAITI]);
    for (const query of ['Schalke', 'schalke04verein', 'Schalke Verein', '04 Schalke Verein']) {
      expect(await getNextFixtureForTeam(cup(S04, listed).adapter, query, NOW), query).toMatchObject({ team: { id: 'espn:133' }, fixture: { id: '73' } });
    }
    // Letters outside a to z are the name's too.
    const TOKYO: Side = { id: '9010', abbreviation: 'FCT', displayName: 'FC \u6771\u4eac' };
    const OSAKA: Side = { id: '9011', abbreviation: 'FCO', displayName: 'FC \u5927\u962a' };
    const cjk = list('concacaf.champions', [TOKYO, OSAKA, HAITI]);
    expect(await getNextFixtureForTeam(cup(OSAKA, cjk).adapter, TOKYO.displayName, NOW)).toMatchObject({ team: { id: 'espn:9010' }, horizon: { days: 14 } });
  });

  it('a table not read whole that spells the club a third way does not name it: the saved team keeps the name that was typed', async () => {
    const partial = table([{ ...CUBA, displayName: 'Republic of Cuba' }, HAITI]);
    (partial.children[0]!.standings.entries as unknown[]).push({ team: { displayName: '' }, stats: [] });
    const LATER = { id: '46', date: '2027-01-08T02:00Z', home: CUBA, away: HAITI };
    const lists = { '': list('concacaf.nations.league', [CUBA, HAITI]), 2026: list('concacaf.nations.league', [CUBA, HAITI]) };
    const saved = await getNextFixtureForTeam(nations({ standings: partial, lists, events: [LATER] }).adapter, 'Cuba', NOW);
    expect(saved).toMatchObject({ team: { id: 'espn:209', name: 'Cuba' }, fixture: { id: '46' } });
    const then = nations({ standings: partial, lists, events: [{ id: '45', date: '2027-01-05T02:00Z', home: { ...CUBA, id: undefined }, away: HAITI }, LATER] });
    expect((await nextFixtureForPin(then.adapter, saved.team!, NOW)).fixture?.id).toBe('45');
  });

  it('a throttle on the lists after a match: the full roster is not known, and nothing more is asked inside its window', async () => {
    const f = champions({ events: [{ id: '44', date: '2027-01-05T02:00Z', home: { id: '223', abbreviation: 'TOL', displayName: 'Toluca' }, away: HAITI }], lists: { '': () => json({}, 429), 2027: () => json({}, 429) } });
    expect(await getNextFixtureForTeam(f.adapter, 'tol', NOW)).toMatchObject({ rosterIncomplete: true, degraded: false });
    expect(f.adapter.cooldownUntil).toBeGreaterThan(NOW.getTime());
    const asked = f.urls.length;
    expect((await getNextFixtureForTeam(f.adapter, 'tol', NOW)).degraded).toBe(true);
    expect(f.urls.length).toBe(asked);
  });

  it('the sentence claims no failed read: it is said too when the table and the lists were read and hold nobody', async () => {
    const nobody = nations({ standings: { children: [] }, lists: { '': list('concacaf.nations.league', []), 2026: list('concacaf.nations.league', []) } });
    const r = await getNextFixtureForTeam(nobody.adapter, 'Mex', NOW);
    expect(r).toMatchObject({ rosterIncomplete: true, degraded: false });
    expect(verdictNotice(r, 'en')).toBe("The competition's full roster is not known, so Mex could not be resolved; if that is a code or part of a name, try the full name.");
    expect(verdictNotice(r, 'es')).toBe('No se conocen todos los equipos de la competición, así que no se pudo identificar a Mex; si es un código o parte del nombre, prueba con el nombre completo.');
    expect(verdictNotice(r, 'pt')).toBe('Nem todos os times da competição são conhecidos, então Mex não pôde ser identificado; se for um código ou parte do nome, tente o nome completo.');
    expect(verdictNotice(r, 'fr')).toBe('Les équipes de la compétition ne sont pas toutes connues : Mex n’a pas pu être identifié ; si c’est un code ou une partie du nom, essayez le nom complet.');
  });

  it('a team the table or the fixtures hold costs no list request', async () => {
    const inTable = nations();
    expect((await getNextFixtureForTeam(inTable.adapter, 'Cuba', NOW)).team?.id).toBe('espn:209');
    expect(inTable.listed()).toEqual([]);
    const ahead = champions({ events: [{ id: '9', date: '2027-01-05T02:00Z', home: { id: '8001', abbreviation: 'TOL', displayName: 'Toluca' }, away: { id: '8002', abbreviation: 'LAFC', displayName: 'LAFC' } }] });
    expect((await getNextFixtureForTeam(ahead.adapter, 'Toluca', NOW)).fixture?.id).toBe('9');
    expect(ahead.listed()).toEqual([]);
  });

  it('a name that is nowhere: "no such team" where there is a table, the horizon where there is none', async () => {
    const f = nations();
    const r = await getNextFixtureForTeam(f.adapter, 'Mexicoo', NOW);
    expect(f.listed().sort()).toEqual(['', '2026']);
    expect(r).toMatchObject({ unknownTeam: true, rosterEvidence: 'table', degraded: false });
    expect(verdictNotice(r, 'en')).toBe("No team called Mexicoo in the competition's table, its team list or its fixtures over the next 14 days.");
    const cup = await getNextFixtureForTeam(champions().adapter, 'Real Madrid', NOW);
    expect(cup.unknownTeam).toBeUndefined();
    expect(cup.team).toBeUndefined();
    expect(cup.horizon).toEqual({ days: 14 });
  });

  it('a list that failed, was refused or was not whole never says "no such team", nor "no fixture": the roster was not read whole', async () => {
    const wrongLeague = list('esp.1', [{ id: '219', abbreviation: 'GDL', displayName: 'Guadalajara' }]);
    const partly = list('concacaf.nations.league', [CUBA, { displayName: 'No id' }]);
    for (const bad of [() => json({}, 503), wrongLeague, { sports: [] }, partly]) {
      const withTable = await getNextFixtureForTeam(nations({ lists: { '': CNL, 2026: bad } }).adapter, 'Mexicoo', NOW);
      expect(withTable.unknownTeam).toBeUndefined();
      expect(withTable).toMatchObject({ rosterIncomplete: true, degraded: false });
    }
    for (const bad of [() => json({}, 503), wrongLeague, { sports: [] }]) {
      const noTable = await getNextFixtureForTeam(champions({ lists: { '': CCC, 2027: bad } }).adapter, 'Guadalajara', NOW);
      expect(noTable.team).toBeUndefined();
      expect(noTable.horizon).toBeUndefined();
      expect(noTable).toMatchObject({ rosterIncomplete: true, degraded: false });
    }
  });

  it('with one list missing, an exact name of the other resolves; a code or a part of a name does not (another club may share it)', async () => {
    const half = () => champions({ lists: { '': () => json({}, 503), 2027: CCC_2027 } }).adapter;
    expect((await getNextFixtureForTeam(half(), 'Guadalajara', NOW)).team?.id).toBe('espn:219');
    for (const q of ['GDL', 'guadala']) {
      const r = await getNextFixtureForTeam(half(), q, NOW);
      expect(r.team, q).toBeUndefined();
      expect(r, q).toMatchObject({ rosterIncomplete: true });
    }
  });

  it('a table not read whole stays so whatever the lists say: an exact name resolves, a code does not, nothing is "no such team"', async () => {
    const down = () => nations({ standings: () => json({}, 503) }).adapter;
    expect((await getNextFixtureForTeam(down(), 'Mexico', NOW)).team?.id).toBe('espn:203');
    expect(await getNextFixtureForTeam(down(), 'MEX', NOW)).toMatchObject({ rosterIncomplete: true });
    expect(await getNextFixtureForTeam(down(), 'Mexicoo', NOW)).toMatchObject({ rosterIncomplete: true });
  });

  it('two clubs of the lists sharing a code are candidates, never a pick', async () => {
    const shared = list('concacaf.champions', [{ id: '7001', abbreviation: 'CAR', displayName: 'Carabobo' }, { id: '7002', abbreviation: 'CAR', displayName: 'Always Ready' }]);
    const r = await getNextFixtureForTeam(champions({ lists: { '': shared } }).adapter, 'CAR', NOW);
    expect(r.team).toBeUndefined();
    expect(r.candidates?.map((t) => t.name).sort()).toEqual(['Always Ready', 'Carabobo']);
  });

  it('a club two reads name differently is found by either name and either code, and is one club', async () => {
    const north: Side = { id: '8', abbreviation: 'NTW', displayName: 'North Town' };
    const newtown: Side = { id: '8', abbreviation: 'NEW', displayName: 'Newtown' };
    const athletic: Side = { id: '9', abbreviation: 'NWA', displayName: 'Newtown Athletic' };
    const united: Side = { id: '9', abbreviation: 'NEW', displayName: 'Newton United' };
    const lists = (...second: Side[]) => ({ '': list('concacaf.champions', [north]), 2027: list('concacaf.champions', second) });
    // The exact name of 8 in the later list, not the one club whose name merely starts with it.
    expect((await getNextFixtureForTeam(champions({ lists: lists(newtown, athletic) }).adapter, 'Newtown', NOW)).team).toMatchObject({ id: 'espn:8', name: 'Newtown' });
    // The code two clubs have, one of them under its later code: never a pick; each club once.
    expect((await getNextFixtureForTeam(champions({ lists: lists(newtown, united) }).adapter, 'NEW', NOW)).candidates?.map((t) => t.id)).toEqual(['espn:8', 'espn:9']);
    // Both of its copies match: one club, not a choice between it and itself.
    const both = lists({ ...newtown, displayName: 'North Town FC' });
    expect((await getNextFixtureForTeam(champions({ lists: both }).adapter, 'north', NOW)).team).toMatchObject({ id: 'espn:8', name: 'North Town' });
    // The same between the table and a list.
    const cubs = list('concacaf.nations.league', [{ ...CUBA, displayName: 'Republic of Cuba' }]);
    expect((await getNextFixtureForTeam(nations({ lists: { '': cubs, 2026: cubs } }).adapter, 'Republic of Cuba', NOW)).team).toMatchObject({ id: 'espn:209', name: 'Republic of Cuba' });
    // A second code alone is a second label, and counts beside the other club that has it.
    const shared = lists({ ...north, abbreviation: 'NEW' }, united);
    expect((await getNextFixtureForTeam(champions({ lists: shared }).adapter, 'NEW', NOW)).candidates?.map((t) => t.id)).toEqual(['espn:8', 'espn:9']);
    const recoded = lists({ ...north, abbreviation: 'XYZ' });
    expect((await getNextFixtureForTeam(champions({ lists: recoded }).adapter, 'XYZ', NOW)).team).toMatchObject({ id: 'espn:8', name: 'North Town', code: 'XYZ' });
  });

  it('a club two lists name differently keeps the fixture whose side has no id and the name asked, whatever another says', async () => {
    const side: Side = { abbreviation: 'NEW', displayName: 'Newtown' };
    const old: Side = { abbreviation: 'NTW', displayName: 'North Town' };
    const LAFC: Side = { id: '3', abbreviation: 'LAFC', displayName: 'LAFC' };
    const ahead = { id: '19', date: '2027-01-05T02:00Z', home: side, away: LAFC };
    const later = { id: '20', date: '2027-01-08T02:00Z', home: old, away: LAFC };
    const postponed = { ...later, raw: { status: { type: { name: 'STATUS_POSTPONED', state: 'post' } } } };
    const lists = { '': list('concacaf.champions', [{ id: '8', ...old }]), 2027: list('concacaf.champions', [{ id: '8', ...side }]) };
    for (const events of [[ahead], [ahead, later], [ahead, postponed]]) {
      for (const query of ['Newtown', 'NEW']) {
        const r = await getNextFixtureForTeam(champions({ events, lists }).adapter, query, NOW);
        expect(r, query).toMatchObject({ team: { id: 'espn:8', name: 'Newtown' }, fixture: { id: '19' } });
      }
    }
  });

  it('two clubs with no id are two, not one', () => {
    const roster = { teams: [{ code: 'NTA', name: 'North A' }, { code: 'NTB', name: 'North B' }], complete: false, tableAsked: true };
    expect(resolveClub('north', roster, [])).toEqual({ outcome: 'ambiguous', candidates: roster.teams, unproven: roster.teams });
  });

  it('a fixture never renames a club whose id is known: the club that has the name is the one found', async () => {
    const mislabelled = { id: '19', date: '2027-01-05T02:00Z', home: { ...CUBA, abbreviation: 'GAM', displayName: 'Gamma Town' }, away: HAITI };
    const gamma = list('concacaf.nations.league', [CUBA, HAITI, { id: '77', abbreviation: 'GAM', displayName: 'Gamma Town' }]);
    for (const query of ['Gamma Town', 'GAM', 'Gamma']) {
      const f = nations({ events: [mislabelled], lists: { '': gamma, 2026: gamma } });
      expect((await getNextFixtureForTeam(f.adapter, query, NOW)).team?.id, query).toBe('espn:77');
      // And with no such club in the lists either, nobody has it.
      expect((await getNextFixtureForTeam(nations({ events: [mislabelled] }).adapter, query, NOW)).unknownTeam, query).toBe(true);
    }
    // The same when the first to give the id its name is a fixture.
    const side = (id: string, code: string, name: string) => ({ id: `espn:${id}`, code, name });
    const schedule = [
      { home: side('5', 'ALP', 'Alpha'), away: side('6', 'BET', 'Beta') },
      { home: side('5', 'GAM', 'Gamma'), away: side('7', 'GAM', 'Gamma') },
    ] as never;
    expect(resolveClub('Gamma', { teams: [], complete: false, tableAsked: false }, schedule)).toEqual({ outcome: 'resolved', team: side('7', 'GAM', 'Gamma') });
  });

  it('the table stays in the second look: a club of the table and one of the list with the same code are candidates', async () => {
    const rowWithNoId: Side = { abbreviation: 'HAI', displayName: 'Haiti' };
    const cubs = list('concacaf.nations.league', [{ id: '8001', abbreviation: 'CUB', displayName: 'Cubs' }]);
    const r = await getNextFixtureForTeam(nations({ standings: table([CUBA, rowWithNoId]), lists: { '': cubs, 2026: cubs } }).adapter, 'CUB', NOW);
    expect(r.candidates?.map((t) => t.name).sort()).toEqual(['Cuba', 'Cubs']);
  });

  it('a name the table holds twice is ambiguous already: no list is asked', async () => {
    const f = nations({ standings: table([CUBA, { id: '8001', abbreviation: 'CUB', displayName: 'Cubs' }]) });
    expect((await getNextFixtureForTeam(f.adapter, 'CUB', NOW)).candidates).toHaveLength(2);
    expect(f.listed()).toEqual([]);
  });

  it('a side with no id that the fixtures hold is given its id by a list, and keeps its fixture', async () => {
    const ahead = { id: '20', date: '2027-01-05T02:00Z', home: { abbreviation: 'GDL', displayName: 'Guadalajara' }, away: { id: '8002', abbreviation: 'LAFC', displayName: 'LAFC' } };
    const f = champions({ events: [ahead] });
    expect(await getNextFixtureForTeam(f.adapter, 'Guadalajara', NOW)).toMatchObject({ team: { id: 'espn:219' }, fixture: { id: '20' }, degraded: false });
    expect(f.listed()).toEqual(['', '2027']);
  });

  it('a code is a code also where it is a name: with a list down it proves nothing, as with a table not read whole', async () => {
    const r = await getNextFixtureForTeam(champions({ lists: { '': CCC, 2027: () => json({}, 503) } }).adapter, 'LAFC', NOW);
    expect(r).toMatchObject({ rosterIncomplete: true });
    // Its code is one club's, its name another's: neither is picked.
    const two = [{ id: 'x:1', code: 'LAFC', name: 'Los Angeles' }, { id: 'x:2', code: 'LA', name: 'LAFC' }];
    expect(resolveClub('LAFC', { teams: two, complete: false, tableAsked: true }, []).outcome).toBe('unresolved');
    // Read whole, the club with that CODE is the answer, not the one with that name.
    const whole = list('concacaf.champions', [{ id: '1', abbreviation: 'LAFC', displayName: 'Los Angeles' }, { id: '2', abbreviation: 'LA', displayName: 'LAFC' }]);
    const won = await getNextFixtureForTeam(champions({ lists: { '': whole, 2027: whole } }).adapter, 'LAFC', NOW);
    expect(won).toMatchObject({ team: { id: 'espn:1', name: 'Los Angeles' }, horizon: { days: 14 } });
  });

  it('the same code and name under two ids, one in each list, are two clubs: neither is picked', async () => {
    const lists = {
      '': list('concacaf.champions', [{ id: '219', abbreviation: 'GDL', displayName: 'Guadalajara' }]),
      2027: list('concacaf.champions', [{ id: '333', abbreviation: 'GDL', displayName: 'Guadalajara' }]),
    };
    for (const query of ['Guadalajara', 'GDL']) {
      const r = await getNextFixtureForTeam(champions({ lists }).adapter, query, NOW);
      expect(r.candidates?.map((c) => c.id), query).toEqual(['espn:219', 'espn:333']);
      expect(r.team, query).toBeUndefined();
    }
  });

  it('no table, and the only side matching the name has no id: the roster is not known whole, also when the lists are down', async () => {
    const ahead = { id: '18', date: '2027-01-05T02:00Z', home: { abbreviation: 'OLI', displayName: 'Olimpia' }, away: { id: '8002', abbreviation: 'LAFC', displayName: 'LAFC' } };
    const down = () => json({}, 503);
    for (const query of ['Olimpia', 'OLI', 'Olim']) {
      const r = await getNextFixtureForTeam(champions({ events: [ahead], lists: { '': down, 2027: down } }).adapter, query, NOW);
      expect(r, query).toMatchObject({ degraded: false, rosterIncomplete: true });
    }
  });

  it('two sides with no id are two clubs, and one such club in two fixtures is one', async () => {
    const LAFC: Side = { id: '8002', abbreviation: 'LAFC', displayName: 'LAFC' };
    const first = { id: '18', date: '2027-01-05T02:00Z', home: { abbreviation: 'HTW', displayName: 'Home Town' }, away: LAFC };
    const second = { id: '19', date: '2027-01-06T02:00Z', home: { abbreviation: 'AWT', displayName: 'Away Town' }, away: LAFC };
    const events = [first, second, { ...first, id: '21', date: '2027-01-07T02:00Z' }];
    // Held and not identified: `rosterIncomplete`, with a table or without; never an outage, "no such team", "no
    // fixture", or the club seen twice as two candidates.
    for (const query of ['Away Town', 'AWT', 'Home Town', 'HTW']) {
      for (const f of [champions({ events }), nations({ events })]) {
        const r = await getNextFixtureForTeam(f.adapter, query, NOW);
        expect(r, query).toMatchObject({ degraded: false, rosterIncomplete: true });
        expect([r.unknownTeam, r.horizon, r.candidates], query).toEqual([undefined, undefined, undefined]);
      }
    }
  });

  it('a schedule not read whole: a listed team is known, with the partial sentence; a name nowhere is not "no such team"', async () => {
    const broken = { id: '16', date: '2027-01-05T02:00Z', home: CUBA, away: HAITI, raw: { status: { type: { name: 'STATUS_NEW', state: 'limbo' } } } };
    // One readable fixture beside it: a schedule none of whose records can be read is a failure, not a partial read.
    const readable = { id: '17', date: '2027-01-06T02:00Z', home: CUBA, away: HAITI };
    const known = await getNextFixtureForTeam(nations({ events: [broken, readable] }).adapter, 'Mexico', NOW);
    expect(known).toMatchObject({ team: { id: 'espn:203' }, partial: { omitted: 1 } });
    expect(known.horizon).toBeUndefined();
    const nowhere = await getNextFixtureForTeam(nations({ events: [broken, readable] }).adapter, 'Mexicoo', NOW);
    expect(nowhere.unknownTeam).toBeUndefined();
    expect(nowhere.partial).toEqual({ omitted: 1 });
  });

  it('a throttle on a list is retained like any other: nothing more is asked inside its window', async () => {
    const f = nations({ lists: { '': () => json({}, 429), 2026: () => json({}, 429) } });
    expect(await getNextFixtureForTeam(f.adapter, 'Mexico', NOW)).toMatchObject({ rosterIncomplete: true });
    expect(f.adapter.cooldownUntil).toBeGreaterThan(NOW.getTime());
    const asked = f.urls.length;
    expect((await getNextFixtureForTeam(f.adapter, 'Mexico', NOW)).degraded).toBe(true);
    expect(f.urls).toHaveLength(asked);
  });
});

describe('resolveClub with a list not read whole (no table)', () => {
  const guadalajara = { code: 'GDL', name: 'Guadalajara', id: 'espn:219' };
  it('one hit by code needs the lists read whole: not asked is not whole', () => {
    const roster = { teams: [guadalajara], complete: false, tableAsked: false };
    expect(resolveClub('GDL', roster, []).outcome).toBe('unresolved');
    expect(resolveClub('GDL', { ...roster, listsWhole: true }, []).outcome).toBe('resolved');
    expect(resolveClub('GDL', { ...roster, listsWhole: false }, []).outcome).toBe('unresolved');
    expect(resolveClub('Guadalajara', { ...roster, listsWhole: false }, []).outcome).toBe('resolved');
  });
});
