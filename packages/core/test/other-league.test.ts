/**
 * An answer that is another competition's is refused whole, and so is one that does not say whose it is. ESPN states
 * the league in every answer (`fixtures/leagues.json`, measured Dec 30, 2026): a scoreboard by its slug, a standings
 * document by the league number in its root `uid`. Before, `eng.1`'s scoreboard answered to a `uefa.champions`
 * request gave Chelsea that fixture under "Champions League", as a healthy answer.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EspnAdapter, ProviderError, SUPPORTED, getMatchesForDate, getNextFixtureForTeam, getStandings } from '../src';
import { LEAGUE_NUMBER, standingsShapeOf } from '../src/kinds';
import { type CompetitionEntry, deriveTables } from '../src/supported';
import { parseEspnEvents, parseEspnSeason, parseEspnStandings } from '../src/trust';
import measured from './fixtures/leagues.json';
import { leagueOf, leagueUid } from './named-feed';

const NOW = new Date('2026-12-30T12:00:00Z');
const SEASON = { year: 2026, displayName: '2026-27', startDate: '2026-07-01T04:00Z', endDate: '2027-07-01T03:59Z' };
const side = (id: string, abbreviation: string, displayName: string, homeAway: string) => ({ homeAway, score: '0', team: { id, abbreviation, displayName } });
const CHE_ARS = {
  id: '9001',
  date: '2026-12-30T20:00Z',
  season: { slug: '2026-27-english-premier-league' },
  status: { type: { name: 'STATUS_SCHEDULED', state: 'pre' }, period: 0 },
  competitions: [{ competitors: [side('363', 'CHE', 'Chelsea', 'home'), side('359', 'ARS', 'Arsenal', 'away')] }],
};
const recorded = (slug: string): Record<string, unknown> =>
  JSON.parse(readFileSync(new URL(`./fixtures/standings/${slug}.json`, import.meta.url), 'utf8'));
const scoreboard = (leagues: unknown, events: unknown[] = [CHE_ARS]) => ({ leagues, events });
const of = (slug: string) => [{ ...leagueOf(slug), season: SEASON }];

/** An adapter for `competition` whose provider answers exactly these bodies, unlike `namedFeed`: nothing is added. */
function served(competition: string, answers: { board?: unknown | ((dates: string) => unknown); standings?: unknown }) {
  const fetchImpl = (async (input: unknown) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/teams')) {
      return new Response(JSON.stringify({ sports: [{ slug: 'soccer', leagues: [{ slug: competition, teams: [] }] }] }));
    }
    const { board = scoreboard(of(competition), []) } = answers;
    const body = url.pathname.endsWith('/standings')
      ? (answers.standings ?? recorded(competition))
      : typeof board === 'function'
        ? board(url.searchParams.get('dates') ?? '')
        : board;
    return new Response(JSON.stringify(body));
  }) as unknown as typeof fetch;
  return new EspnAdapter({ competition, fetchImpl, now: () => NOW.getTime() });
}
const refusal = async (read: Promise<unknown>) => {
  const e = await read.then(
    (value) => ({ answered: value }),
    (error: unknown) => error,
  );
  expect(e).toBeInstanceOf(ProviderError);
  expect((e as ProviderError).kind).toBe('parse');
};

describe('a scoreboard that is another league’s', () => {
  const other = () => served('uefa.champions', { board: scoreboard(of('eng.1')) });

  it('is refused by every read of one: the default bucket, a day, a window by days and by months', async () => {
    await refusal(other().fetchLive());
    await refusal(other().fetchByDate('2026-12-30'));
    await refusal(other().fetchWindow('2026-12-29', '2026-12-31'));
    await refusal(other().fetchWindow('2026-12-29', '2027-01-13'));
  });

  it('gives a club no fixture: the answers are degraded, never healthy', async () => {
    const next = await getNextFixtureForTeam(other(), 'Chelsea', NOW);
    expect(next.fixture).toBeUndefined();
    expect(next.degraded).toBe(true);
    const day = await getMatchesForDate(other(), '2026-12-30', 'UTC');
    expect(day).toMatchObject({ matches: [], degraded: true });
  });

  it('fails the whole window when it is one part of it', async () => {
    const adapter = served('uefa.champions', { board: (dates: string) => scoreboard(of(dates === '20261230' ? 'eng.1' : 'uefa.champions'), []) });
    await refusal(adapter.fetchWindow('2026-12-29', '2026-12-31'));
  });

  it('is refused with no event in it too: an empty day of another league is not this one’s', async () => {
    await refusal(served('uefa.champions', { board: scoreboard(of('eng.1'), []) }).fetchByDate('2026-12-30'));
  });

  it('an answer that does not say whose it is, in any form, is refused like a wrong one', async () => {
    const own = leagueOf('uefa.champions');
    const forms: [string, unknown][] = [
      ['no league', undefined],
      ['null', null],
      ['an empty list', []],
      ['a league with no slug', [{ season: SEASON }]],
      ['no slug, its uid the right one', [{ uid: own.uid, season: SEASON }]],
      ['another case', [{ ...own, slug: 'UEFA.CHAMPIONS' }]],
      ['a longer slug', [{ ...own, slug: 'uefa.champions_qual' }]],
      ['a slug in a list', [{ ...own, slug: ['uefa.champions'] }]],
      ['not a list', own],
      ['two leagues, this one first', [own, leagueOf('eng.1')]],
      ['the same league twice', [own, own]],
      ['a null league', [null]],
    ];
    for (const [name, leagues] of forms) {
      const r = await served('uefa.champions', { board: scoreboard(leagues) }).fetchByDate('2026-12-30').catch((e: unknown) => e);
      expect(r, name).toBeInstanceOf(ProviderError);
    }
  });

  it('a body that is no object at all is the same refusal, never another error', async () => {
    for (const body of [null, 7, 'eng.1', []]) {
      const answer = () =>
        new EspnAdapter({ competition: 'eng.1', enrichGroups: false, fetchImpl: (async () => new Response(JSON.stringify(body))) as unknown as typeof fetch });
      await refusal(answer().fetchByDate('2026-12-30'));
      await refusal(answer().fetchStandings());
      await refusal(answer().fetchTeams());
    }
  });

  it('its own is read, for every supported competition, the friendlies and a slug the table does not hold', async () => {
    for (const slug of [...SUPPORTED.map((e) => e.slug), 'fifa.friendly', 'esp.copa_del_rey']) {
      const day = await served(slug, { board: scoreboard(of(slug)), standings: { uid: leagueUid(slug), children: [] } }).fetchByDate('2026-12-30');
      expect(day.map((m) => m.id), slug).toEqual(['9001']);
    }
  });

  it('its season is read from that one league, and from no list of several', () => {
    expect(parseEspnSeason(scoreboard(of('eng.1')))).toMatchObject({ kind: 'valid', value: { year: 2026 } });
    expect(parseEspnSeason(scoreboard([...of('eng.1'), ...of('esp.1')])).kind).toBe('malformed');
  });

  it('a parse nobody named a competition for compares nothing', () => {
    expect(parseEspnEvents({ events: [CHE_ARS] }).items).toHaveLength(1);
    expect(parseEspnEvents({ events: [CHE_ARS] }, { competition: 'eng.1' })).toMatchObject({ items: [], readable: false, complete: false });
  });
});

describe('a standings answer that is another league’s', () => {
  it('is refused: LALIGA’s table is never the Premier League’s', async () => {
    const adapter = () => served('eng.1', { standings: recorded('esp.1') });
    await refusal(adapter().fetchStandings());
    expect(await getStandings(adapter())).toMatchObject({ tables: [], degraded: true });
  });

  it('on the World Cup it is the roster at zero, degraded, as in an outage', async () => {
    const r = await getStandings(served('fifa.world', { standings: recorded('uefa.euro') }), 'A');
    expect(r.degraded).toBe(true);
    expect(r.tables[0]?.rows.every((row) => row.played === 0)).toBe(true);
    expect(r.tables[0]?.rows.map((row) => row.team.code)).toContain('MEX');
  });

  it('a uid that is not exactly this league’s is refused, and so is none', async () => {
    const { uid, ...rest } = recorded('eng.1');
    expect(uid).toBe('s:600~l:700');
    for (const bad of [undefined, null, 700, '', '700', 's:600', 's:600~l:70', 's:600~l:7000', 's:600~l:0700', 's:601~l:700', 's:600~l:700~g:1', ' s:600~l:700', 's:600~l:700\n', ['s:600~l:700']]) {
      await refusal(served('eng.1', { standings: { ...rest, uid: bad } }).fetchStandings());
    }
    expect(await served('eng.1', { standings: { uid, ...rest } }).fetchStandings()).toHaveLength(1);
  });

  it('"there is no table" is believed from the competition itself alone', async () => {
    const { uid, ...rest } = recorded('concacaf.champions');
    expect(await served('concacaf.champions', { standings: { uid, ...rest } }).fetchStandings()).toEqual([]);
    await refusal(served('concacaf.champions', { standings: rest }).fetchStandings());
    await refusal(served('concacaf.champions', { standings: { ...rest, uid: leagueUid('eng.1') } }).fetchStandings());
  });

  it('names no fixture’s group: the matches are read, with no letter', async () => {
    const rows = { children: [{ name: 'Group A', standings: (recorded('eng.1').children as { standings: unknown }[])[0]?.standings }] };
    const group = async (uid: string) =>
      (await served('conmebol.libertadores', { board: scoreboard(of('conmebol.libertadores'), [{ ...CHE_ARS, season: { slug: 'group-stage' } }]), standings: { uid, ...rows } }).fetchByDate('2026-12-30'))[0]?.group;
    expect(await group(leagueUid('conmebol.libertadores'))).toBe('A');
    expect(await group(leagueUid('eng.1'))).toBeUndefined();
  });

  it('a slug the table does not hold: a league’s uid that is no written competition’s, the most that can be shown', async () => {
    const { uid: _uid, ...rest } = recorded('fifa.cwc');
    expect((await served('esp.copa_del_rey', { standings: { ...rest, uid: 's:600~l:3951' } }).fetchStandings()).length).toBeGreaterThan(0);
    for (const bad of [undefined, 's:600~l:740', 's:600~l:3922', 's:600~l:0', 's:600~l:', 's:600~l:3951~g:1', 's:1~l:3951', 's:600~l:3951\n', 'xs:600~l:3951', `s:600~l:${'9'.repeat(16)}`]) {
      await refusal(served('esp.copa_del_rey', { standings: { ...rest, uid: bad } }).fetchStandings());
    }
  });

  it('no measured league’s answer is read for any other supported competition, by either rule', () => {
    for (const asked of [...SUPPORTED.map((e) => e.slug), 'fifa.friendly']) {
      // Each one's own recorded tables, read by its own shape (the friendlies have none: a league's).
      const listed = asked !== 'fifa.friendly';
      const shape = listed ? standingsShapeOf(asked) : 'league';
      const { uid: _uid, ...body } = recorded(listed ? asked : 'eng.1');
      for (const stated of Object.keys(measured)) {
        const own = asked === stated;
        expect(parseEspnEvents(scoreboard(of(stated)), { competition: asked }).readable, `${asked} ${stated}`).toBe(own);
        expect(parseEspnStandings({ uid: leagueUid(stated), ...body }, shape, undefined, asked).inventory, `${asked} ${stated}`).toBe(own ? 'complete' : 'incomplete');
      }
    }
  });

  it('a parse nobody named a competition for compares nothing', () => {
    const { uid: _uid, ...rest } = recorded('eng.1');
    expect(parseEspnStandings(rest, 'league').items).toHaveLength(1);
    expect(parseEspnStandings(rest, 'league', undefined, 'eng.1')).toMatchObject({ items: [], complete: false, inventory: 'incomplete' });
  });
});

describe('the competition an adapter is told', () => {
  it('is never guessed from an address: a base URL with none stated beside it is refused at construction', () => {
    for (const baseUrl of ['https://example.test/soccer/eng.1', 'https://example.test/soccer/fifa.world', 'https://example.test', '']) {
      // `null`: what `searchParams.get` gives a JavaScript caller for a missing value.
      for (const competition of [undefined, null as unknown as undefined]) {
        expect(() => new EspnAdapter({ baseUrl, competition }), `${baseUrl} ${competition}`).toThrow(/`baseUrl` needs its `competition`/);
      }
      expect(() => new EspnAdapter({ baseUrl }), baseUrl).toThrow(/`baseUrl` needs its `competition`/);
      // An empty one is stated, and is no competition: never the World Cup.
      expect(new EspnAdapter({ baseUrl, competition: '' }).competition).toBe('');
    }
    expect(new EspnAdapter().competition).toBe('fifa.world');
  });

  it('is what a custom base reads the answers of, whatever the address ends in', async () => {
    const answerOf = (url: string) => {
      if (url.includes('/standings')) return recorded('fifa.cwc');
      if (url.includes('/teams')) return { sports: [{ slug: 'soccer', leagues: [{ slug: 'fifa.cwc', teams: [] }] }] };
      return scoreboard(of('fifa.cwc'));
    };
    const hosts = new Set<string>();
    const at = (competition: string) =>
      new EspnAdapter({
        baseUrl: 'https://example.test/soccer/eng.1',
        competition,
        fetchImpl: (async (input: unknown) => {
          hosts.add(new URL(String(input)).host);
          return new Response(JSON.stringify(answerOf(String(input))));
        }) as unknown as typeof fetch,
        now: () => NOW.getTime(),
      });
    expect(await at('fifa.cwc').fetchByDate('2026-12-30')).toHaveLength(1);
    expect(await at('fifa.cwc').fetchTeams()).toEqual([]);
    expect((await at('fifa.cwc').fetchStandings()).length).toBeGreaterThan(0);
    await refusal(at('eng.1').fetchByDate('2026-12-30'));
    await refusal(at('eng.1').fetchTeams());
    await refusal(at('eng.1').fetchStandings());
    // The address given is the one asked, and none but the default one has the bundled roster to fall back on.
    expect([...hosts]).toEqual(['example.test']);
    expect(at('fifa.world').standingsFallbackGroups).toBeUndefined();
    expect(new EspnAdapter().standingsFallbackGroups).toHaveLength(12);
  });

  it('reads no answer when it is no slug: longer than a slug may be, or of another form', async () => {
    const long = `a.${'b'.repeat(63)}`;
    for (const [competition, reads] of [[long.slice(0, 64), true], [long, false], ['ENG.1', false], ['fifa', false]] as const) {
      const at = () => served(competition, { board: scoreboard([{ slug: competition, season: SEASON }]), standings: { ...recorded('fifa.cwc'), uid: 's:600~l:3951' } });
      if (reads) {
        expect(await at().fetchByDate('2026-12-30'), competition).toHaveLength(1);
        expect((await at().fetchStandings()).length, competition).toBeGreaterThan(0);
      } else {
        await refusal(at().fetchByDate('2026-12-30'));
        await refusal(at().fetchStandings());
      }
    }
  });
});

describe('the league numbers are written down once, as measured', () => {
  it('each supported competition’s, and the friendlies’', () => {
    const { 'esp.copa_del_rey': _c, 'ned.1': _n, 'fra.1': _f, ...written } = measured;
    expect({ ...LEAGUE_NUMBER }).toEqual(written);
    expect(Object.keys(LEAGUE_NUMBER)).toHaveLength(SUPPORTED.length + 1);
    // No two alike, the friendlies' among them: a shared number would read one competition's table as another's.
    expect(new Set(Object.values(LEAGUE_NUMBER)).size).toBe(SUPPORTED.length + 1);
  });

  it('a row whose number is not one, or is another row’s, is refused at load', () => {
    const rows = (leagueNumber: number): CompetitionEntry[] => [
      ...SUPPORTED,
      { slug: 'fra.1', alias: 'ligue-1', name: 'Ligue 1', teams: 'club', kind: 'league', standings: 'league', bracket: 'not-offered-yet', markets: 'not-offered-yet', cadenceYears: 1, leagueNumber },
    ];
    expect(deriveTables(rows(710)).leagueNumber['fra.1']).toBe(710);
    for (const bad of [0, -1, 7.5, Number.NaN, Number.POSITIVE_INFINITY, 1e21]) expect(() => deriveTables(rows(bad)), String(bad)).toThrow(/fra\.1.*league number/);
    expect(() => deriveTables(rows(700))).toThrow(/700.*eng\.1.*fra\.1/);
  });
});
