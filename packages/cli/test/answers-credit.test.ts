/**
 * `next` and `match <id>` print the provider's line on every answer read from it, with a match to show or not
 * (core's `answers-credit.test.ts` holds which answers those are): the text, `--json`'s `source`, `match --json`'s
 * `attribution`, in the four languages, and once over several teams. An outage prints none.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DISCLAIMER, EspnAdapter, type ProviderAdapter } from '@claudinho/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cmdMatch, cmdNext } from '../src/commands';
import { type CliConfig, resolveConfig } from '../src/config';
import { makeT } from '../src/i18n';
import { described } from './config-of';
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

const ctx = (adapter: ProviderAdapter, over: Partial<CliConfig> = {}) => ({
  cfg: described({ lang: 'en', tz: 'UTC', json: false, color: false, source: 'espn', competition: adapter.competition, flavor: 'off', markets: false, ...over }),
  t: makeT(over.lang ?? 'en'),
  adapter,
  now: NOW,
  marketProvider: undefined,
});
const outSpy = vi.spyOn(process.stdout, 'write');
let writes: string[] = [];
beforeEach(() => {
  outSpy.mockImplementation((c: unknown) => {
    writes.push(String(c));
    return true;
  });
});
afterEach(() => outSpy.mockReset());
/** What one command prints. */
async function said(run: () => Promise<void>): Promise<string> {
  writes = [];
  await run();
  return writes.join('');
}
const LINE = { en: 'Live data: ESPN', es: 'Datos en vivo: ESPN', pt: 'Dados ao vivo: ESPN', fr: 'Données en direct : ESPN' } as const;
/** The provider's line, on its own row right above the disclaimer, and once. */
function credited(text: string, line: string, name: string): void {
  const rows = text.trimEnd().split('\n').map((r) => r.trim());
  expect(rows.filter((r) => r === line), name).toHaveLength(1);
  expect(rows[rows.length - 2], name).toBe(line);
}

describe('an answer with no match names the provider it was read from', () => {
  it.each(NEXT)('next: %s', async (name, asked, serves, field) => {
    credited(await said(() => cmdNext(asked, ctx(feed(serves).adapter))), LINE.en, name);
    const j = JSON.parse(await said(() => cmdNext(asked, ctx(feed(serves).adapter, { json: true }))));
    expect(j).toMatchObject({ fixture: null, degraded: false, source: 'espn' });
    expect(j).toHaveProperty(field);
  });

  it.each(MATCH)('match: %s', async (name, serves, field) => {
    credited(await said(() => cmdMatch('999', ctx(feed(serves).adapter))), LINE.en, name);
    const j = JSON.parse(await said(() => cmdMatch('999', ctx(feed(serves).adapter, { json: true }))));
    expect(j).toMatchObject({ match: null, degraded: false, source: 'espn', attribution: LINE.en, disclaimer: DISCLAIMER });
    expect(j).toHaveProperty(field);
    // The body alone: the provider's line has its own key.
    expect(j.lines.join('\n')).not.toContain('Live data');
  });

  it('in the reader\'s language', async () => {
    for (const lang of ['es', 'pt', 'fr'] as const) {
      credited(await said(() => cmdNext('Arsenal', ctx(feed({ events: [LIV_CHE] }).adapter, { lang }))), LINE[lang], lang);
      credited(await said(() => cmdMatch('999', ctx(feed({ events: [LIV_CHE] }).adapter, { lang }))), LINE[lang], lang);
    }
  });

  it('an outage names nobody', async () => {
    for (const run of [cmdNext, cmdMatch]) {
      expect(await said(() => run('999', ctx(feed({ down: true }).adapter)))).not.toContain('Live data');
      expect(JSON.parse(await said(() => run('999', ctx(feed({ down: true }).adapter, { json: true }))))).toMatchObject({ degraded: true, source: null });
    }
    expect(JSON.parse(await said(() => cmdMatch('999', ctx(feed({ down: true }).adapter, { json: true })))).attribution).toBeNull();
  });
});

describe('several saved teams, none with a match to show', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'claudinho-credit-'));
    mkdirSync(join(dir, 'claudinho'), { recursive: true });
    vi.stubEnv('XDG_CONFIG_HOME', dir);
    vi.stubEnv('APPDATA', dir);
    vi.stubEnv('XDG_CACHE_HOME', dir);
    vi.stubEnv('LOCALAPPDATA', dir);
    vi.stubEnv('CLAUDINHO_COMPETITION', undefined);
    vi.stubEnv('CLAUDINHO_TEAM', undefined);
    const ars = { id: 'espn:359', code: 'ARS', name: 'Arsenal' };
    writeFileSync(join(dir, 'claudinho', 'config.json'), JSON.stringify({ version: 1, competition: 'eng.1', team: ars, also: [{ competition: 'concacaf.champions', team: ars }] }));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });

  it('the line is printed once at the end, and each answer states its own provider', async () => {
    const across = (json: boolean) => ({
      cfg: resolveConfig({ lang: 'en', tz: 'UTC', color: false, source: 'espn', json }),
      t: makeT('en'),
      now: NOW,
      adapter: feed({ events: [LIV_CHE] }).adapter,
      adapters: [feed({ ...CUP, season: ENDED }).adapter],
    });
    credited(await said(() => cmdNext(undefined, across(false))), LINE.en, 'text');
    expect(JSON.parse(await said(() => cmdNext(undefined, across(true))))).toMatchObject({ source: 'espn', horizon: { days: 14 }, also: [{ source: 'espn', betweenEditions: {} }] });
  });
});
