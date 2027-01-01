/**
 * 0.11 PR 2.1c — the MCP surfaces off the bundle: `get_next_fixture` with a club
 * name or code, `get_match`, `get_bracket`, `get_today`, `get_live`; `data`
 * (against the declared schema, strictly) and text.
 *
 * The adapter is the real one over a fake feed; see the CLI twin for the shape.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { EspnAdapter, type ProviderAdapter } from '@claudinho/core';
import { z } from 'zod/v3';
import { buildServer, clubArg, INSTRUCTIONS, OUTPUT_SCHEMAS, teamArg } from '../src/server';
import {
  toolGetBracket,
  toolGetLive,
  toolGetMarketSignal,
  toolGetMatch,
  toolGetNextFixture,
  toolGetToday,
} from '../src/tools';
import { namedFeed } from '../../core/test/named-feed';

const STATS = ['gamesPlayed', 'wins', 'ties', 'losses', 'pointsFor', 'pointsAgainst', 'pointDifferential', 'points', 'rank'];
const NOW = new Date('2026-10-10T15:00:00.000Z');
type Season = { year: number; displayName: string; startDate?: string; endDate?: string };
const S2026: Season = { year: 2026, displayName: '2026-27 English Premier League', startDate: '2026-08-01T04:00Z', endDate: '2027-05-30T03:59Z' };
const ENDED: Season = { year: 2026, displayName: '2026 Concacaf Champions Cup', startDate: '2026-02-01T05:00Z', endDate: '2026-10-09T03:59Z' };
type Side = { id?: string; abbr: string; name: string };
type Ev = { id: string; date: string; home: Side; away: Side; state?: 'pre' | 'in' | 'post'; raw?: Record<string, unknown> };
const ARS: Side = { id: '359', abbr: 'ARS', name: 'Arsenal' };
const CHE: Side = { id: '363', abbr: 'CHE', name: 'Chelsea' };
const LIV: Side = { id: '364', abbr: 'LIV', name: 'Liverpool' };
const CARABOBO: Side = { id: '7001', abbr: 'CAR', name: 'Carabobo' };
const ALWAYS_READY: Side = { id: '7002', abbr: 'CAR', name: 'Always Ready' };
function event(e: Ev) {
  const state = e.state ?? 'pre';
  const type = state === 'in' ? { name: 'STATUS_IN_PROGRESS', state: 'in' } : state === 'post' ? { name: 'STATUS_FULL_TIME', state: 'post' } : { name: 'STATUS_SCHEDULED', state: 'pre' };
  const side = (s: Side, homeAway: string, score: string) => ({ homeAway, score, team: { ...(s.id ? { id: s.id } : {}), abbreviation: s.abbr, displayName: s.name } });
  return { id: e.id, date: e.date, season: { slug: 'regular-season' }, status: { type, displayClock: state === 'in' ? "55'" : undefined, period: state === 'in' ? 2 : 0 }, competitions: [{ competitors: [side(e.home, 'home', '1'), side(e.away, 'away', '0')] }], ...e.raw };
}
function table(name: string, sides: Side[]) {
  return { children: [{ name, standings: { entries: sides.map((s, i) => ({ team: { ...(s.id ? { id: s.id } : {}), abbreviation: s.abbr, displayName: s.name }, stats: STATS.map((n) => ({ name: n, value: n === 'rank' ? i + 1 : 0 })) })) } }] };
}
const PL_TABLE = table('2026-27 English Premier League', [ARS, CHE, LIV]);
const NO_TABLE = { name: 'Concacaf Champions Cup', season: { year: 2026 }, seasons: [{ year: 2016 }] };
const eastern = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
const easternDay = (iso: string) => eastern.format(new Date(iso)).replace(/-/g, '');
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
interface FeedOpts { events?: Ev[]; season?: (dates: string) => Season | undefined; standings?: unknown; fail?: (dates: string) => Response | undefined; listed?: Array<{ id: string; abbreviation: string; displayName: string }> }
function feed(competition: string, opts: FeedOpts = {}) {
  const urls: string[] = [];
  const events = opts.events ?? [];
  const fetchImpl = namedFeed(async (input: unknown) => {
    const url = String(input);
    urls.push(url);
    // The competition's own team list (`/teams`): whole, and empty unless a test states its teams.
    const listed = /\/soccer\/([^/]+)\/teams(\?|$)/.exec(url);
    if (listed) return json({ sports: [{ slug: 'soccer', leagues: [{ slug: listed[1], teams: (opts.listed ?? []).map((team) => ({ team })) }] }] });
    if (url.includes('/standings')) return json(opts.standings ?? PL_TABLE);
    const asked = new URL(url).searchParams.get('dates') ?? '';
    const failure = opts.fail?.(asked);
    if (failure) return failure;
    if (asked.includes('-')) return json({ code: 400 }, 400);
    const season = opts.season ? opts.season(asked) : S2026;
    const inBucket = (e: Ev) => (asked.length === 8 ? easternDay(e.date) === asked : asked.length === 6 ? easternDay(e.date).startsWith(asked) : false);
    return json({ leagues: [{ season }], events: events.filter(inBucket).map(event) });
  });
  return { adapter: new EspnAdapter({ competition, fetchImpl, now: () => NOW.getTime() }) as ProviderAdapter, urls };
}
const strict = (tool: keyof typeof OUTPUT_SCHEMAS, data: unknown) => {
  const res = z.object(OUTPUT_SCHEMAS[tool]).strict().safeParse(data);
  expect(res.success, `${tool}: ${res.success ? '' : JSON.stringify(res.error.issues)}`).toBe(true);
};
const upcoming: Ev[] = [
  { id: '11', date: '2026-10-17T14:00Z', home: LIV, away: ARS },
  { id: '13', date: '2026-10-11T15:00Z', home: CHE, away: LIV },
];
const NOT_YET = 'Not available for this competition yet';

describe('get_next_fixture off the bundle (0.11 2.1c)', () => {
  it('takes a code or a name: the fixture in data and text, attributed, the resolved team in data; the schema holds', async () => {
    for (const team of ['ARS', 'Arsenal', 'arsen']) {
      const r = await toolGetNextFixture({ team, now: NOW, competition: 'eng.1', adapter: feed('eng.1', { events: upcoming }).adapter });
      expect(r.text, team).toContain('Liverpool');
      expect(r.text, team).not.toContain(NOT_YET);
      expect(r.data, team).toMatchObject({ degraded: false, fixture: { id: '11' }, team: { id: 'espn:359', name: 'Arsenal' } });
      strict('get_next_fixture', r.data);
    }
  });

  it('a team only the competition\'s team list holds is known: the team and the horizon, never unknownTeam; the schema holds', async () => {
    const listed = [{ id: '203', abbreviation: 'MEX', displayName: 'Mexico' }];
    const r = await toolGetNextFixture({ team: 'Mexico', now: NOW, competition: 'concacaf.nations.league', adapter: feed('concacaf.nations.league', { listed, standings: table('Group A', [ARS, CHE]) }).adapter });
    expect(r.data).toMatchObject({ degraded: false, team: { id: 'espn:203', name: 'Mexico' }, horizon: { days: 14 } });
    expect((r.data as { unknownTeam?: boolean }).unknownTeam).toBeUndefined();
    expect(r.text).toContain('Mexico');
    strict('get_next_fixture', r.data);
  });

  it('a nation is found by its name or its code in a national-team competition, and the texts an agent reads say so', async () => {
    const mex: Side = { id: '203', abbr: 'MEX', name: 'Mexico' };
    const usa: Side = { id: '660', abbr: 'USA', name: 'United States' };
    const events: Ev[] = [{ id: '21', date: '2026-10-13T01:00Z', home: mex, away: usa }];
    for (const team of ['Mexico', 'MEX']) {
      const r = await toolGetNextFixture({ team, now: NOW, competition: 'concacaf.nations.league', adapter: feed('concacaf.nations.league', { events, standings: table('Group A', [mex, usa]) }).adapter });
      expect(r.data, team).toMatchObject({ degraded: false, fixture: { id: '21' }, team: { id: 'espn:203', name: 'Mexico' } });
      strict('get_next_fixture', r.data);
    }
    expect(INSTRUCTIONS).toContain('a nation\'s ("Mexico", "MEX") in a national-team one, the World Cup included');
    const [clientT, serverT] = InMemoryTransport.createLinkedPair();
    const server = buildServer();
    await server.connect(serverT);
    const client = new Client({ name: 'nation-text-test', version: '0.0.0' });
    await client.connect(clientT);
    try {
      const tool = (await client.listTools()).tools.find((t) => t.name === 'get_next_fixture');
      expect(tool?.description).toContain('Any other competition: the name or code of a club (Arsenal, ARS) or, in a national-team one, of a nation (Mexico, MEX)');
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('the input takes a bounded label (a code or a name); the market tool keeps the code', () => {
    expect(clubArg.safeParse('Ars\u200benal').success).toBe(false); // an invisible character is not a label
    // Review round 3: a control or invisible character at either END is refused too (trimming must not hide it:
    // the raw argument reaches the my_team prompt).
    for (const bad of ['\nArsenal', 'Arsenal\r', '\uFEFFArsenal', 'Arsenal\uFEFF', '\tArsenal', 'Ars\n\n', '\u2028Arsenal']) {
      expect(clubArg.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    expect(clubArg.safeParse(' Arsenal ').success).toBe(true); // ordinary spaces at the ends are a label
    expect(clubArg.safeParse('Arsenal').success).toBe(true);
    expect(clubArg.safeParse('O&M').success).toBe(true);
    expect(clubArg.safeParse('ARS').success).toBe(true);
    // As long as a team's own name can be, and no longer.
    expect(clubArg.safeParse('x'.repeat(100)).success).toBe(true);
    expect(clubArg.safeParse('x'.repeat(101)).success).toBe(false);
    // The bound is a name's own, in columns: not UTF-16 units, not spaces at the ends, not accents typed as marks.
    for (const name of [`${'A'.repeat(98)}\u{10400}X`, ` ${'x'.repeat(100)}  `, '  Arsenal', 'e\u0301'.repeat(100), '\u6771'.repeat(50)]) {
      expect(clubArg.safeParse(name).success, name).toBe(true);
    }
    for (const name of [`${'A'.repeat(99)}\u{10400}X`, 'e\u0301'.repeat(101), '\u6771'.repeat(51)]) {
      expect(clubArg.safeParse(name).success, name).toBe(false);
    }
    expect(clubArg.safeParse('').success).toBe(false);
    expect(clubArg.safeParse('Ars\u0007enal').success).toBe(false);
    expect(teamArg.safeParse('Arsenal').success).toBe(false);
  });

  it('two clubs with one code: the candidates in data and text, no fixture', async () => {
    const LIB = table('Group A', [CARABOBO, ALWAYS_READY]);
    const events: Ev[] = [{ id: '20', date: '2026-10-12T22:00Z', home: ALWAYS_READY, away: { id: '7003', abbr: 'BOC', name: 'Boca Juniors' } }];
    const season = () => ({ year: 2026, displayName: '2026 Copa Libertadores', endDate: '2026-11-30T05:00Z' });
    const r = await toolGetNextFixture({ team: 'CAR', now: NOW, competition: 'conmebol.libertadores', adapter: feed('conmebol.libertadores', { events, standings: LIB, season }).adapter });
    expect(r.text).toContain('Carabobo');
    expect(r.text).toContain('Always Ready');
    expect(r.text).not.toContain('Boca');
    expect((r.data as { candidates: Array<{ name: string }> }).candidates.map((c) => c.name).sort()).toEqual(['Always Ready', 'Carabobo']);
    expect((r.data as { fixture: unknown }).fixture).toBeNull();
    strict('get_next_fixture', r.data);
    const one = await toolGetNextFixture({ team: 'Carabobo', now: NOW, competition: 'conmebol.libertadores', adapter: feed('conmebol.libertadores', { events: [{ id: '21', date: '2026-10-15T22:00Z', home: ALWAYS_READY, away: CARABOBO }], standings: LIB, season }).adapter });
    expect(one.data).toMatchObject({ fixture: { id: '21' }, team: { id: 'espn:7001' } });
  });

  it('unknown (a complete roster), the horizon (a whole span), partial (an incomplete one), degraded (a failed one): each its own answer, text and data', async () => {
    const unknown = await toolGetNextFixture({ team: 'Everton', now: NOW, competition: 'eng.1', adapter: feed('eng.1', { events: upcoming }).adapter });
    expect(unknown.text).toContain('No team called');
    expect(unknown.data).toMatchObject({ unknownTeam: true, fixture: null });
    strict('get_next_fixture', unknown.data);
    const horizon = await toolGetNextFixture({ team: 'Arsenal', now: NOW, competition: 'eng.1', adapter: feed('eng.1', { events: [upcoming[1] as Ev] }).adapter });
    expect(horizon.text).toContain('14 days');
    expect(horizon.data).toMatchObject({ fixture: null, horizon: { days: 14 }, degraded: false });
    expect((horizon.data as { unknownTeam?: unknown }).unknownTeam).toBeUndefined();
    strict('get_next_fixture', horizon.data);
    const broken: Ev = { id: '16', date: '2026-10-14T19:00Z', home: CHE, away: LIV, raw: { status: { type: { name: 'STATUS_NEW', state: 'limbo' } } } };
    const partial = await toolGetNextFixture({ team: 'Arsenal', now: NOW, competition: 'eng.1', adapter: feed('eng.1', { events: [broken, upcoming[1] as Ev] }).adapter });
    expect(partial.text).toContain('may be incomplete');
    expect(partial.text).not.toContain('14 days');
    expect(partial.data).toMatchObject({ fixture: null, partial: { omitted: 1 } });
    expect((partial.data as { horizon?: unknown }).horizon).toBeUndefined();
    strict('get_next_fixture', partial.data);
    const degraded = await toolGetNextFixture({ team: 'Arsenal', now: NOW, competition: 'eng.1', adapter: feed('eng.1', { events: upcoming, fail: () => json({}, 503) }).adapter });
    expect(degraded.data).toMatchObject({ degraded: true, fixture: null });
    expect(degraded.text).not.toContain('14 days');
    strict('get_next_fixture', degraded.data);
  });

  it('the server instructions no longer send an agent to get_team for a club; get_team says it is the World Cup roster', () => {
    expect(INSTRUCTIONS).not.toMatch(/call get_team FIRST/);
    expect(INSTRUCTIONS).toMatch(/club|competition/i);
  });
});

describe('get_match off the bundle (0.11 2.1c)', () => {
  const inSpan: Ev = { id: '41', date: '2026-10-17T14:00Z', home: LIV, away: ARS };
  const other: Ev = { id: '42', date: '2026-10-11T15:00Z', home: CHE, away: LIV };

  it('found, not found in the window, failed discovery, failed refresh: text and data, the schema holds', async () => {
    const found = await toolGetMatch({ id: '41', competition: 'eng.1', adapter: feed('eng.1', { events: [inSpan, other] }).adapter });
    expect(found.text).toContain('Arsenal');
    expect(found.data).toMatchObject({ degraded: false, match: { id: '41' }, source: 'espn' });
    strict('get_match', found.data);
    const notFound = await toolGetMatch({ id: '41', competition: 'eng.1', adapter: feed('eng.1', { events: [other] }).adapter });
    expect(notFound.text).toContain('2026-10-24');
    expect(notFound.text).not.toContain('No match found');
    expect(notFound.data).toMatchObject({ match: null, degraded: false, window: { from: '2026-10-09', to: '2026-10-24' } });
    strict('get_match', notFound.data);
    const failed = await toolGetMatch({ id: '41', competition: 'eng.1', adapter: feed('eng.1', { events: [inSpan], fail: () => json({}, 503) }).adapter });
    expect(failed.text).not.toContain('No match found');
    expect(failed.text).not.toContain('2026-10-24');
    expect(failed.data).toMatchObject({ degraded: true, match: null });
    strict('get_match', failed.data);
    const stale = await toolGetMatch({ id: '41', competition: 'eng.1', adapter: feed('eng.1', { events: [inSpan, other], fail: (d) => (d.length === 8 ? json({}, 503) : undefined) }).adapter });
    expect(stale.text).toContain('Arsenal');
    expect(stale.text).not.toContain('bundled');
    expect(stale.data).toMatchObject({ degraded: true, match: { id: '41' }, source: 'espn' });
    strict('get_match', stale.data);
  });

  it('an incomplete empty read says "none read" (review round 1)', async () => {
    const broken: Ev = { id: '45', date: '2026-10-14T19:00Z', home: CHE, away: LIV, raw: { status: { type: { name: 'STATUS_NEW', state: 'limbo' } } } };
    const none = await toolGetMatch({ id: '41', competition: 'eng.1', adapter: feed('eng.1', { events: [broken, other] }).adapter });
    expect(none.text).toContain('may be incomplete');
    expect(none.text).not.toContain('No match found');
    const noneNext = await toolGetNextFixture({ team: 'Arsenal', now: NOW, competition: 'eng.1', adapter: feed('eng.1', { events: [broken, upcoming[1] as Ev] }).adapter });
    expect(noneNext.text).toContain('may be incomplete');
    expect(noneNext.text).not.toContain('No upcoming fixture');
  });

  it('found, the refresh not whole: the partial sentence beside the record in text, the key in data (review round 2)', async () => {
    const broken: Ev = { id: '43', date: '2026-10-17T16:00Z', home: CHE, away: LIV, raw: { status: { type: { name: 'STATUS_NEW', state: 'limbo' } } } };
    const r = await toolGetMatch({ id: '41', competition: 'eng.1', adapter: feed('eng.1', { events: [inSpan, broken] }).adapter });
    expect(r.text).toContain('Arsenal');
    expect(r.text).toContain('may be incomplete');
    expect(r.data).toMatchObject({ match: { id: '41' }, partial: { omitted: 1 } });
    strict('get_match', r.data);
  });

  it('a roster that could not be read whole is its own verdict in data and text, not an outage (review round 2)', async () => {
    const r = await toolGetNextFixture({ team: 'ARS', now: NOW, competition: 'eng.1', adapter: feed('eng.1', { events: upcoming, standings: () => json({}, 503) }).adapter });
    expect(r.text).not.toContain('reach the data provider');
    expect(r.text).toMatch(/roster/i);
    expect(r.data).toMatchObject({ rosterIncomplete: true, degraded: false });
    strict('get_next_fixture', r.data);
  });

  it('with no table, a part of a name two clubs of the team list share is a question, though one of them alone has a match ahead', async () => {
    const [home, away] = [{ id: '9727', abbr: 'VAN', name: 'Vancouver Whitecaps' }, { id: '223', abbr: 'TOL', name: 'Toluca' }];
    const listed = [{ id: '9727', abbreviation: 'VAN', displayName: 'Vancouver Whitecaps' }, { id: '131583', abbreviation: 'VFC', displayName: 'Vancouver FC' }];
    const ask = (team: string) =>
      toolGetNextFixture({ team, now: NOW, competition: 'concacaf.champions', adapter: feed('concacaf.champions', { events: [{ id: '71', date: '2026-10-14T02:00:00Z', home, away }], standings: NO_TABLE, listed }).adapter });
    const two = await ask('Vancouver');
    expect((two.data as { candidates: Array<{ name: string }> }).candidates.map((c) => c.name).sort()).toEqual(['Vancouver FC', 'Vancouver Whitecaps']);
    expect(two.data).toMatchObject({ fixture: null, degraded: false });
    expect(two.text).toContain('Vancouver FC');
    strict('get_next_fixture', two.data);
    expect((await ask('VAN')).data).toMatchObject({ fixture: { id: '71' }, team: { id: 'espn:9727' } });
  });

  it('a long full name is that club, never the shorter-named one it starts with: the argument and CLAUDINHO_TEAM', async () => {
    const names = ['Club Deportivo Universidad de Costa Rica Norte', 'Club Deportivo Universidad de Costa Rica'];
    const listed = names.map((displayName, i) => ({ id: `900${i + 1}`, abbreviation: `UC${i}`, displayName }));
    const ask = (args: { team?: string }) =>
      toolGetNextFixture({ ...args, now: NOW, competition: 'concacaf.champions', adapter: feed('concacaf.champions', { events: [{ id: '72', date: '2026-10-14T02:00:00Z', home: { id: '9001', abbr: 'UC0', name: names[0]! }, away: CHE }], standings: NO_TABLE, listed }).adapter });
    expect((await ask({ team: names[0] })).data).toMatchObject({ team: { id: 'espn:9001' }, fixture: { id: '72' } });
    const before = process.env.CLAUDINHO_TEAM;
    process.env.CLAUDINHO_TEAM = names[0];
    try {
      expect((await ask({})).data).toMatchObject({ team: { id: 'espn:9001' }, fixture: { id: '72' } });
      // Wider than a name can be, it names no team: its start is the other club's name.
      const wide = `${names[1]}${' '.repeat(99)}Norte`;
      process.env.CLAUDINHO_TEAM = wide;
      await expect(ask({})).rejects.toThrow(/CLAUDINHO_TEAM/);
      await expect(ask({ team: wide })).rejects.toThrow(/team/);
    } finally {
      if (before === undefined) delete process.env.CLAUDINHO_TEAM;
      else process.env.CLAUDINHO_TEAM = before;
    }
  });

  it('the handlers never carry a raw argument into an answer: the query get_next_fixture names is the bounded label (review round 3)', async () => {
    // Below the schema (a direct call), a query with a trailing newline reaches the handler.
    const n = await toolGetNextFixture({ team: 'Everton\n\n', now: NOW, competition: 'eng.1', adapter: feed('eng.1', { events: upcoming }).adapter });
    expect(n.text).not.toContain('Everton\n\n');
    expect(n.text).toContain('No team called Everton');
    expect(JSON.stringify(n.data)).not.toContain('\\n');
  });

  it('on the World Cup, get_next_fixture carries the candidates of an ambiguous name in data (review round 2)', async () => {
    const f = feed('fifa.world');
    const r = await toolGetNextFixture({ team: 'South', now: new Date('2026-06-13T12:00:00Z'), adapter: f.adapter });
    expect((r.data as { candidates: Array<{ code: string }> }).candidates.map((c) => c.code).sort()).toEqual(['KOR', 'RSA']);
    expect(f.urls).toEqual([]);
    strict('get_next_fixture', r.data);
  });

  it('on the World Cup an unknown nation’s sentence names the bundled roster, not a table or a span (review round 5)', async () => {
    const f = feed('fifa.world');
    const r = await toolGetNextFixture({ team: 'Italy', now: new Date('2026-06-13T12:00:00Z'), adapter: f.adapter });
    expect(r.text).toMatch(/No team called Italy/);
    expect(r.text).not.toContain('14 days');
    expect(r.text).not.toContain('table');
    expect(r.data).toMatchObject({ unknownTeam: true, rosterEvidence: 'bundle' });
    expect(f.urls).toEqual([]);
    strict('get_next_fixture', r.data);
  });

  it('get_market_signal by id stays unsupported off the bundle, with no request', async () => {
    const f = feed('eng.1', { events: [inSpan, other] });
    const r = await toolGetMarketSignal({ matchId: '41', competition: 'eng.1', adapter: f.adapter });
    expect(r.text).toContain(NOT_YET);
    expect(f.urls).toEqual([]);
  });
});

describe('get_bracket off the bundle: three values (0.11 2.1c)', () => {
  it('a league with no bracket: inapplicable in data and the sentence in text; a cup stays unsupported', async () => {
    const f = feed('eng.1');
    const r = await toolGetBracket({ competition: 'eng.1', adapter: f.adapter });
    expect(r.text).toContain('no bracket');
    expect(r.text).not.toContain(NOT_YET);
    expect(r.data).toMatchObject({ inapplicable: true });
    expect((r.data as { unsupported?: unknown }).unsupported).toBeUndefined();
    expect(f.urls).toEqual([]);
    strict('get_bracket', r.data);
    for (const c of ['ita.1', 'ger.1', 'mex.1', 'uefa.champions']) {
      const cup = await toolGetBracket({ competition: c, adapter: feed(c).adapter });
      expect(cup.text, c).toContain(NOT_YET);
      expect(cup.data, c).toMatchObject({ unsupported: true });
    }
  });
});

describe('between editions on MCP (0.11 2.1c)', () => {
  const cup = (events: Ev[] = []) => feed('concacaf.champions', { events, standings: NO_TABLE, season: () => ENDED }).adapter;
  const finalFT: Ev = { id: '50', date: '2026-10-09T02:00Z', home: { id: '8001', abbr: 'TOL', name: 'Toluca' }, away: { id: '8002', abbr: 'LAFC', name: 'Los Angeles FC' }, state: 'post' };
  const KEY = { ended: '2026-10-08', label: '2026 Concacaf Champions Cup' };

  it('get_today, get_live, get_next_fixture and get_match say so, text and data, the schemas hold', async () => {
    const today = await toolGetToday({ date: '2026-10-10', competition: 'concacaf.champions', adapter: cup([finalFT]) });
    expect(today.text).toContain('Between editions');
    expect(today.text).not.toContain('Toluca');
    expect(today.data).toMatchObject({ betweenEditions: KEY });
    strict('get_today', today.data);
    const live = await toolGetLive({ competition: 'concacaf.champions', adapter: cup([finalFT]), now: NOW } as never);
    expect(live.text).toContain('Between editions');
    expect(live.data).toMatchObject({ betweenEditions: KEY });
    strict('get_live', live.data);
    const next = await toolGetNextFixture({ team: 'Toluca', now: NOW, competition: 'concacaf.champions', adapter: cup([finalFT]) });
    expect(next.text).toContain('Between editions');
    expect(next.text).not.toContain('14 days');
    expect(next.data).toMatchObject({ fixture: null, betweenEditions: KEY });
    strict('get_next_fixture', next.data);
    const match = await toolGetMatch({ id: '99', competition: 'concacaf.champions', adapter: cup([finalFT]) });
    expect(match.text).toContain('Between editions');
    expect(match.data).toMatchObject({ match: null, betweenEditions: KEY });
    strict('get_match', match.data);
  });

  it('a historical date and a scheduled fixture: no sentence', async () => {
    const hist = await toolGetToday({ date: '2026-10-08', tz: 'America/New_York', competition: 'concacaf.champions', adapter: cup([finalFT]) });
    expect(hist.text).toContain('Toluca');
    expect(hist.text).not.toContain('Between editions');
    const scheduled: Ev = { id: '51', date: '2026-10-14T02:00Z', home: { id: '8001', abbr: 'TOL', name: 'Toluca' }, away: { id: '8003', abbr: 'MTY', name: 'Monterrey' } };
    const next = await toolGetNextFixture({ team: 'Toluca', now: NOW, competition: 'concacaf.champions', adapter: cup([finalFT, scheduled]) });
    expect(next.text).toContain('Monterrey');
    expect(next.text).not.toContain('Between editions');
  });

  it('a UTC viewer asking the final’s UTC date sees it (no key); the day after, the key', async () => {
    const utc9 = await toolGetToday({ date: '2026-10-09', tz: 'UTC', competition: 'concacaf.champions', adapter: cup([finalFT]) });
    expect(utc9.text).toContain('Toluca');
    expect(utc9.text).not.toContain('Between editions');
    expect((utc9.data as { betweenEditions?: unknown }).betweenEditions).toBeUndefined();
    const utc10 = await toolGetToday({ date: '2026-10-10', tz: 'UTC', competition: 'concacaf.champions', adapter: cup([finalFT]) });
    expect(utc10.text).toContain('Between editions');
    expect(utc10.data).toMatchObject({ betweenEditions: KEY });
  });

  it('localized (pt): the sentence is not English and names the label', async () => {
    const live = await toolGetLive({ competition: 'concacaf.champions', adapter: cup([finalFT]), now: NOW, lang: 'pt' } as never);
    expect(live.text).not.toContain('Between editions');
    expect(live.text).toContain('2026 Concacaf Champions Cup');
  });
});
