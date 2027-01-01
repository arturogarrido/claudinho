/**
 * `claudinho follow` (0.11 · 2.5b, D2): the one writer of the config file.
 * `follow <alias|slug> [--team <query>]` resolves the competition as the flag
 * does and the team exactly as `next <query>` does (the bundle's nations
 * offline, no id; off it discovery, the roster and `resolveClub`, then the team lists for a
 * name they do not settle), writes
 * `{ version, competition, team? }` atomically with 0600 ENFORCED (an existing
 * 0644 file included), and prints the choice as the mode line will show it.
 * `follow` alone prints the choice and its source, or why there is none;
 * `follow --list` the table with the current one marked; `follow off` removes
 * the file. An ambiguous or unknown team writes nothing: the previous file
 * stays as it was. `follow <another competition>` without `--team` drops a
 * saved pin (a club's id is the same everywhere; a pin never carries over by
 * accident).
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EspnAdapter, type ProviderAdapter, SUPPORTED } from '@claudinho/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cmdFollow, cmdMarkets, cmdNext, InputError } from '../src/commands';
import { resolveConfig } from '../src/config';
import { makeT } from '../src/i18n';
import { namedFeed } from '../../core/test/named-feed';

const STATS = ['gamesPlayed', 'wins', 'ties', 'losses', 'pointsFor', 'pointsAgainst', 'pointDifferential', 'points', 'rank'];
const NOW = new Date('2026-10-10T15:00:00.000Z');
type Season = { year: number; displayName: string; startDate?: string; endDate?: string };
const S2026: Season = { year: 2026, displayName: '2026-27 English Premier League', startDate: '2026-08-01T04:00Z', endDate: '2027-05-30T03:59Z' };
type Side = { id?: string; abbr: string; name: string };
type Ev = { id: string; date: string; home: Side; away: Side };
const ARS: Side = { id: '359', abbr: 'ARS', name: 'Arsenal' };
const CHE: Side = { id: '363', abbr: 'CHE', name: 'Chelsea' };
const LIV: Side = { id: '364', abbr: 'LIV', name: 'Liverpool' };
const BRE: Side = { id: '337', abbr: 'BRE', name: 'Brentford' };
const CARABOBO: Side = { id: '7001', abbr: 'CAR', name: 'Carabobo' };
const ALWAYS_READY: Side = { id: '7002', abbr: 'CAR', name: 'Always Ready' };
const AMERICA: Side = { id: '227', abbr: 'AME', name: 'Club América' };
function event(e: Ev) {
  const side = (s: Side, homeAway: string) => ({ homeAway, score: '0', team: { ...(s.id ? { id: s.id } : {}), abbreviation: s.abbr, displayName: s.name } });
  return { id: e.id, date: e.date, season: { slug: 'regular-season' }, status: { type: { name: 'STATUS_SCHEDULED', state: 'pre' }, period: 0 }, competitions: [{ competitors: [side(e.home, 'home'), side(e.away, 'away')] }] };
}
function table(name: string, sides: Side[]) {
  return { children: [{ name, standings: { entries: sides.map((s, i) => ({ team: { ...(s.id ? { id: s.id } : {}), abbreviation: s.abbr, displayName: s.name }, stats: STATS.map((n) => ({ name: n, value: n === 'rank' ? i + 1 : 0 })) })) } }] };
}
const PL_TABLE = table('2026-27 English Premier League', [ARS, CHE, LIV]);
const LIB_TABLE = { children: [{ name: 'Group A', standings: { entries: [CARABOBO].map((s) => ({ team: { id: s.id, abbreviation: s.abbr, displayName: s.name }, stats: STATS.map((n) => ({ name: n, value: n === 'rank' ? 1 : 0 })) })) } }] };
const NO_TABLE = { name: 'Concacaf Champions Cup', season: { year: 2026 }, seasons: [{ year: 2016 }] };
const eastern = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
const easternDay = (iso: string) => eastern.format(new Date(iso)).replace(/-/g, '');
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
function feed(competition: string, opts: { events?: Ev[]; standings?: unknown; season?: Season; listed?: Array<{ id: string; abbreviation: string; displayName: string }>; listStatus?: number } = {}) {
  const urls: string[] = [];
  const events = opts.events ?? [];
  const fetchImpl = namedFeed(async (input: unknown) => {
    const url = String(input);
    urls.push(url);
    // The competition's own team list (`/teams`): whole, and empty unless a test states its teams.
    const listed = /\/soccer\/([^/]+)\/teams(\?|$)/.exec(url);
    if (listed && opts.listStatus) return json({}, opts.listStatus);
    if (listed) return json({ sports: [{ slug: 'soccer', leagues: [{ slug: listed[1], teams: (opts.listed ?? []).map((team) => ({ team })) }] }] });
    if (url.includes('/standings')) return json(opts.standings ?? PL_TABLE);
    const asked = new URL(url).searchParams.get('dates') ?? '';
    if (asked.includes('-')) return json({ code: 400 }, 400);
    const inBucket = (e: Ev) => (asked.length === 8 ? easternDay(e.date) === asked : asked.length === 6 ? easternDay(e.date).startsWith(asked) : false);
    return json({ leagues: [{ season: opts.season ?? S2026 }], events: events.filter(inBucket).map(event) });
  });
  return { adapter: new EspnAdapter({ competition, fetchImpl, now: () => NOW.getTime() }) as ProviderAdapter, urls };
}
const UPCOMING: Ev[] = [
  { id: '41', date: '2026-10-11T14:00:00Z', home: ARS, away: CHE },
  { id: '42', date: '2026-10-12T14:00:00Z', home: BRE, away: LIV },
];

let tmp: string;
let configFile: string;
const ENV = ['XDG_CONFIG_HOME', 'CLAUDINHO_COMPETITION', 'CLAUDINHO_TEAM'] as const;
const saved: Record<string, string | undefined> = {};
const outSpy = vi.spyOn(process.stdout, 'write');
let writes: string[] = [];
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'claudinho-follow-'));
  for (const k of ENV) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  process.env.XDG_CONFIG_HOME = tmp;
  configFile = join(tmp, 'claudinho', 'config.json');
  writes = [];
  outSpy.mockImplementation((c: unknown) => {
    writes.push(String(c));
    return true;
  });
});
afterEach(() => {
  outSpy.mockReset();
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  rmSync(tmp, { recursive: true, force: true });
});
const text = () => writes.join('');
const read = () => JSON.parse(readFileSync(configFile, 'utf8')) as Record<string, unknown>;
const mode = (p: string) => statSync(p).mode & 0o777;
/** The command's context: the edge's config (which reads the file as it now is), and an adapter for `--team`. */
const ctxOf = (adapter?: ProviderAdapter, over: { json?: boolean; lang?: string; competition?: string } = {}) => {
  const cfg = resolveConfig({ tz: 'UTC', color: false, source: 'espn', flavor: 'off', markets: false, ...over });
  return { cfg, t: makeT(cfg.lang), adapter, now: NOW };
};

describe('writing the choice', () => {
  it('`follow premier-league` writes the file (version 1, the slug) atomically with 0600, and prints the choice as the mode line shows it', async () => {
    await cmdFollow('premier-league', {}, ctxOf());
    expect(read()).toEqual({ version: 1, competition: 'eng.1' });
    if (process.platform !== 'win32') expect(mode(configFile)).toBe(0o600);
    expect(text()).toContain('Premier League');
    // No stray temp file beside it.
    expect(existsSync(join(tmp, 'claudinho'))).toBe(true);
    expect(readFileSync(configFile, 'utf8').endsWith('\n')).toBe(true);
  });

  it('0600 is ENFORCED on every successful write: an existing 0644 file is not kept at 0644', async () => {
    if (process.platform === 'win32') return;
    mkdirSync(join(tmp, 'claudinho'), { recursive: true });
    writeFileSync(configFile, JSON.stringify({ version: 1, competition: 'esp.1' }), { mode: 0o644 });
    expect(mode(configFile)).toBe(0o644);
    await cmdFollow('premier-league', {}, ctxOf());
    expect(mode(configFile)).toBe(0o600);
    expect(read()).toEqual({ version: 1, competition: 'eng.1' });
  });

  it('a slug and a raw slug: saved as given; the raw one is said to be experimental', async () => {
    await cmdFollow('esp.1', {}, ctxOf());
    expect(read()).toEqual({ version: 1, competition: 'esp.1' });
    writes = [];
    await cmdFollow('fifa.friendly', {}, ctxOf());
    expect(read()).toEqual({ version: 1, competition: 'fifa.friendly' });
    expect(text()).toContain('experimental');
  });

  it('`follow foo` is refused with the aliases, nothing written; the previous file stays', async () => {
    await cmdFollow('premier-league', {}, ctxOf());
    await expect(cmdFollow('foo', {}, ctxOf())).rejects.toThrow(InputError);
    await expect(cmdFollow('foo', {}, ctxOf())).rejects.toThrow(/premier-league/);
    expect(read()).toEqual({ version: 1, competition: 'eng.1' });
  });

  it('the edge reads the saved choice: after `follow`, `resolveConfig({})` says saved; the environment still wins; the flag over both', async () => {
    await cmdFollow('premier-league', {}, ctxOf());
    expect(resolveConfig({})).toMatchObject({ competition: 'eng.1', selection: { kind: 'selected', slug: 'eng.1', chosenBy: 'saved' } });
    process.env.CLAUDINHO_COMPETITION = 'laliga';
    expect(resolveConfig({})).toMatchObject({ competition: 'esp.1', selection: { chosenBy: 'env' } });
    expect(resolveConfig({ competition: 'serie-a' })).toMatchObject({ competition: 'ita.1', selection: { chosenBy: 'flag' } });
  });
});

describe('the pin', () => {
  it('`follow premier-league --team arsenal` stores { id, code, name } from the roster, exactly as `next` resolves it', async () => {
    const { adapter, urls } = feed('eng.1', { events: UPCOMING });
    await cmdFollow('premier-league', { team: 'arsenal' }, ctxOf(adapter));
    expect(read()).toEqual({ version: 1, competition: 'eng.1', team: { id: 'espn:359', code: 'ARS', name: 'Arsenal' } });
    // The reads `next` makes: discovery (the month requests), then the standings.
    expect(urls.some((u) => u.includes('/standings'))).toBe(true);
    expect(urls.some((u) => /dates=\d{6}(&|$)/.test(u))).toBe(true);
    expect(text()).toContain('Arsenal');
  });

  it('`follow concacaf-champions-cup --team "Club América"` stores it from the schedule ahead (no table there)', async () => {
    const { adapter } = feed('concacaf.champions', {
      events: [{ id: '51', date: '2026-10-14T02:00:00Z', home: AMERICA, away: { id: '228', abbr: 'TOL', name: 'Toluca' } }],
      standings: NO_TABLE,
      season: { year: 2026, displayName: '2026 Concacaf Champions Cup', startDate: '2026-02-01T05:00Z', endDate: '2026-12-31T04:59Z' },
    });
    await cmdFollow('concacaf-champions-cup', { team: 'Club América' }, ctxOf(adapter));
    expect(read()).toEqual({ version: 1, competition: 'concacaf.champions', team: { id: 'espn:227', code: 'AME', name: 'Club América' } });
  });

  it('with no table, a part of a name two clubs share, or a code while the list is down, writes nothing; a code the list shows to be one club\'s is stored', async () => {
    const WHITECAPS: Side = { id: '9727', abbr: 'VAN', name: 'Vancouver Whitecaps' };
    const cup = (over: object) =>
      feed('concacaf.champions', {
        events: [{ id: '52', date: '2026-10-14T02:00:00Z', home: WHITECAPS, away: AMERICA }],
        standings: NO_TABLE,
        season: { year: 2026, displayName: '2026 Concacaf Champions Cup', startDate: '2026-02-01T05:00Z', endDate: '2026-12-31T04:59Z' },
        listed: [{ id: '9727', abbreviation: 'VAN', displayName: 'Vancouver Whitecaps' }, { id: '131583', abbreviation: 'VFC', displayName: 'Vancouver FC' }],
        ...over,
      }).adapter;
    await expect(cmdFollow('concacaf-champions-cup', { team: 'Vancouver' }, ctxOf(cup({})))).rejects.toThrow(/Vancouver Whitecaps.*Vancouver FC|Vancouver FC.*Vancouver Whitecaps/);
    await expect(cmdFollow('concacaf-champions-cup', { team: 'VAN' }, ctxOf(cup({ listStatus: 503 })))).rejects.toThrow(/full roster is not known/);
    expect(existsSync(configFile)).toBe(false);
    await cmdFollow('concacaf-champions-cup', { team: 'VAN' }, ctxOf(cup({})));
    expect(read()).toEqual({ version: 1, competition: 'concacaf.champions', team: { id: 'espn:9727', code: 'VAN', name: 'Vancouver Whitecaps' } });
  });

  it('a club in the fixtures but not in the complete table is stored, as `next` resolves an exact name', async () => {
    const { adapter } = feed('eng.1', { events: [{ id: '43', date: '2026-10-13T14:00:00Z', home: { id: '350', abbr: 'NFO', name: 'Nottingham Forest' }, away: CHE }] });
    await cmdFollow('premier-league', { team: 'Nottingham Forest' }, ctxOf(adapter));
    expect(read()).toEqual({ version: 1, competition: 'eng.1', team: { id: 'espn:350', code: 'NFO', name: 'Nottingham Forest' } });
  });

  it('a team the table and the fixtures ahead lack is pinned from the competition\'s team list; a name the list lacks too writes nothing', async () => {
    const listed = [{ id: '203', abbreviation: 'MEX', displayName: 'Mexico' }];
    await cmdFollow('concacaf-nations-league', { team: 'Mexico' }, ctxOf(feed('concacaf.nations.league', { listed, standings: table('Group A', [ARS, CHE]) }).adapter));
    expect(read()).toEqual({ version: 1, competition: 'concacaf.nations.league', team: { id: 'espn:203', code: 'MEX', name: 'Mexico' } });
    const before = readFileSync(configFile, 'utf8');
    await expect(cmdFollow('concacaf-nations-league', { team: 'Mexicoo' }, ctxOf(feed('concacaf.nations.league', { listed, standings: table('Group A', [ARS, CHE]) }).adapter))).rejects.toThrow(
      "No team called Mexicoo in the competition's table, its team list or its fixtures over the next 14 days.",
    );
    expect(readFileSync(configFile, 'utf8')).toBe(before);
  });

  it('a team list that is down or throttled writes nothing, and says the full roster is not known, never that there is no such team', async () => {
    for (const listStatus of [503, 429]) {
      const { adapter, urls } = feed('concacaf.nations.league', { listStatus, standings: table('Group A', [ARS, CHE]) });
      await expect(cmdFollow('concacaf-nations-league', { team: 'Mexico' }, ctxOf(adapter))).rejects.toThrow(/full roster is not known/);
      expect(urls.some((u) => u.endsWith('/teams'))).toBe(true);
      expect(existsSync(configFile)).toBe(false);
    }
  });

  it('an ambiguous code (CAR in the table and CAR in the fixtures) writes nothing and names the candidates; an unknown team writes nothing and says what `next` says', async () => {
    await cmdFollow('premier-league', {}, ctxOf());
    const { adapter } = feed('conmebol.libertadores', { events: [{ id: '61', date: '2026-10-12T22:00:00Z', home: ALWAYS_READY, away: { id: '7003', abbr: 'BOL', name: 'Bolívar' } }], standings: LIB_TABLE });
    await expect(cmdFollow('libertadores', { team: 'CAR' }, ctxOf(adapter))).rejects.toThrow(/Carabobo.*Always Ready|Always Ready.*Carabobo/);
    expect(read()).toEqual({ version: 1, competition: 'eng.1' });
    const { adapter: pl } = feed('eng.1', { events: UPCOMING });
    await expect(cmdFollow('premier-league', { team: 'Nowhere FC' }, ctxOf(pl))).rejects.toThrow(/Nowhere FC/);
    expect(read()).toEqual({ version: 1, competition: 'eng.1' });
  });

  it('a resolved club whose name is longer than 40 columns is pinned and read back whole (the writer and the reader share a team\'s bound)', async () => {
    const LONG: Side = { id: '9001', abbr: 'UNI', name: 'Club Deportivo Social y Cultural de la Universidad Nacional' };
    const { adapter } = feed('eng.1', { events: [{ id: '71', date: '2026-10-13T14:00:00Z', home: LONG, away: CHE }], standings: table('2026-27 English Premier League', [LONG, CHE, LIV]) });
    await cmdFollow('premier-league', { team: 'UNI' }, ctxOf(adapter));
    expect(read().team).toEqual({ id: 'espn:9001', code: 'UNI', name: LONG.name });
    // The next invocation reads the pin whole: the edge sees it.
    expect(resolveConfig({})).toMatchObject({ pin: { id: 'espn:9001', name: LONG.name } });
  });

  it('a long full name typed whole is that club, never the shorter-named one it starts with: `follow`, `next`, CLAUDINHO_TEAM', async () => {
    const NORTE: Side = { id: '9001', abbr: 'UNO', name: 'Club Deportivo Universidad de Costa Rica Norte' };
    const PLAIN: Side = { id: '9002', abbr: 'UCR', name: 'Club Deportivo Universidad de Costa Rica' };
    const cup = (sides: Side[]) => feed('concacaf.champions', {
      events: [{ id: '72', date: '2026-10-14T02:00:00Z', home: sides[0]!, away: AMERICA }],
      standings: NO_TABLE,
      season: { year: 2026, displayName: '2026 Concacaf Champions Cup', startDate: '2026-02-01T05:00Z', endDate: '2026-12-31T04:59Z' },
      listed: sides.map((s) => ({ id: s.id!, abbreviation: s.abbr, displayName: s.name })),
    }).adapter;
    await cmdFollow('concacaf-champions-cup', { team: NORTE.name }, ctxOf(cup([NORTE, PLAIN])));
    expect(read().team).toEqual({ id: 'espn:9001', code: 'UNO', name: NORTE.name });
    const next = async (args: string[], sides: Side[]) => {
      writes = [];
      await cmdNext(args[0], ctxOf(cup(sides), { json: true }));
      return JSON.parse(text()) as { fixture: { id: string } | null; team: unknown };
    };
    expect(await next([NORTE.name], [NORTE, PLAIN])).toMatchObject({ fixture: { id: '72' } });
    process.env.CLAUDINHO_TEAM = NORTE.name;
    expect(await next([], [NORTE, PLAIN])).toMatchObject({ fixture: { id: '72' } });
    delete process.env.CLAUDINHO_TEAM;
    // Spaces before it push nothing out, and a year in it is a part of the name: neither saves the shorter-named club.
    for (const [first, second] of [[`${'A'.repeat(99)}B`, 'A'.repeat(99)], ['Universidad Norte 1907', 'Universidad Norte']] as const) {
      const sides: Side[] = [{ id: '9101', abbr: 'ONE', name: first }, { id: '9102', abbr: 'TWO', name: second }];
      await cmdFollow('concacaf-champions-cup', { team: ` ${first}` }, ctxOf(cup(sides)));
      expect(read().team, first).toEqual({ id: 'espn:9101', code: 'ONE', name: first });
      await cmdFollow('concacaf-champions-cup', { team: ` ${first}` }, ctxOf(cup([sides[1]!, sides[0]!])));
      expect(read().team, `${first}, the other one ahead`).toEqual({ id: 'espn:9101', code: 'ONE', name: first });
    }
    // Thousands of spaces before it hide nothing of it; wider than a name can be, it is refused, never read by its
    // start, and the saved team stays.
    const LA: Side = { id: '187', abbr: 'LA', name: 'LA Galaxy' };
    const LAFC: Side = { id: '18966', abbr: 'LAFC', name: 'LAFC' };
    await cmdFollow('concacaf-champions-cup', { team: `${' '.repeat(4093)}LAFC` }, ctxOf(cup([LA, LAFC])));
    expect(read().team).toEqual({ id: 'espn:18966', code: 'LAFC', name: 'LAFC' });
    for (const typed of [`LA${' '.repeat(99)}FC`, `${' '.repeat(3995)}LA${' '.repeat(99)}FC`]) {
      await expect(cmdFollow('concacaf-champions-cup', { team: typed }, ctxOf(cup([LA, LAFC])))).rejects.toThrow();
      await expect(cmdNext(typed, ctxOf(cup([LA, LAFC])))).rejects.toThrow();
      process.env.CLAUDINHO_TEAM = typed;
      await expect(cmdNext(undefined, ctxOf(cup([LA, LAFC])))).rejects.toThrow(/CLAUDINHO_TEAM/);
      await expect(cmdMarkets('next', typed, ctxOf(cup([LA, LAFC])))).rejects.toThrow();
      delete process.env.CLAUDINHO_TEAM;
      expect(read().team).toMatchObject({ id: 'espn:18966' });
    }
    // Spaces before a name are no part of it, in what is read and in what is said: `Van` alone is one club's code.
    const vancouvers = cup([{ id: '9727', abbr: 'VAN', name: 'Vancouver Whitecaps' }, { id: '131583', abbr: 'VFC', name: 'Vancouver FC' }]);
    const padded = `${' '.repeat(97)}Vancouver`;
    await expect(cmdFollow('concacaf-champions-cup', { team: padded }, ctxOf(vancouvers))).rejects.toThrow(/^"Vancouver" is ambiguous/);
    writes = [];
    await cmdNext(padded, ctxOf(vancouvers));
    expect(text()).toContain('"Vancouver" is ambiguous');
    expect(text()).not.toMatch(/\bVan\b/);
    const nobody = `${' '.repeat(97)}Narnia`;
    await expect(cmdFollow('concacaf-champions-cup', { team: nobody }, ctxOf(vancouvers))).rejects.toThrow(/\bNarnia\b/);
    await expect(cmdFollow('world-cup', { team: nobody }, ctxOf())).rejects.toThrow(/\bNarnia\b/);
    // A name nobody has is said back whole: cut, the sentence would deny a club that is there.
    await expect(cmdFollow('concacaf-champions-cup', { team: NORTE.name }, ctxOf(cup([PLAIN])))).rejects.toThrow(NORTE.name);
  });

  it('on the World Cup too a name wider than a team\'s own can be is refused, by every command that takes one', async () => {
    const cup = () => ctxOf(feed('fifa.world', {}).adapter, { competition: 'world-cup' });
    for (const typed of [`Mex${' '.repeat(95)}ico`, `Mexico${'1'.repeat(95)}`]) {
      await expect(cmdNext(typed, cup())).rejects.toThrow(/No team found/);
      await expect(cmdMarkets('next', typed, cup())).rejects.toThrow(/No team found/);
      await expect(cmdFollow('world-cup', { team: typed }, cup())).rejects.toThrow(/follow/);
      process.env.CLAUDINHO_TEAM = typed;
      await expect(cmdNext(undefined, cup())).rejects.toThrow(/CLAUDINHO_TEAM/);
      delete process.env.CLAUDINHO_TEAM;
    }
    expect(existsSync(configFile)).toBe(false);
  });

  it('a letter that a label drops with the mark on it is never lost: the World Cup reads it, a club competition refuses the name', async () => {
    const LEON: Side = { id: '228', abbr: 'LEO', name: 'Le\u00f3n' };
    const ALA: Side = { id: '2209', abbr: 'ALA', name: 'Alajuelense' };
    const cup = () => feed('concacaf.champions', {
      events: [{ id: '73', date: '2026-10-14T02:00:00Z', home: ALA, away: AMERICA }],
      standings: NO_TABLE,
      season: { year: 2026, displayName: '2026 Concacaf Champions Cup', startDate: '2026-02-01T05:00Z', endDate: '2026-12-31T04:59Z' },
      listed: [LEON, ALA].map((s) => ({ id: s.id!, abbreviation: s.abbr, displayName: s.name })),
    }).adapter;
    for (const typed of [`Leo${'\u0301'.repeat(9)}n`, `${' '.repeat(40)}Leo${'\u0301'.repeat(9)}n`]) {
      await expect(cmdFollow('concacaf-champions-cup', { team: typed }, ctxOf(cup()))).rejects.toThrow();
      expect(existsSync(configFile)).toBe(false);
      process.env.CLAUDINHO_TEAM = typed;
      const inCup = () => ctxOf(cup(), { competition: 'concacaf-champions-cup' });
      await expect(cmdNext(undefined, inCup())).rejects.toThrow(/CLAUDINHO_TEAM names no team/);
      await expect(cmdMarkets('next', undefined, inCup())).rejects.toThrow(/CLAUDINHO_TEAM names no team/);
      delete process.env.CLAUDINHO_TEAM;
    }
    await cmdFollow('world-cup', { team: 'A\u20e3US' }, ctxOf());
    expect(read().team).toMatchObject({ code: 'AUS' });
    process.env.CLAUDINHO_TEAM = 'A\u20e3US';
    writes = [];
    await cmdNext(undefined, ctxOf(feed('fifa.world', {}).adapter, { competition: 'world-cup', json: true }));
    expect(JSON.parse(text())).toMatchObject({ team: 'AUS' });
  });

  it('`follow world-cup --team Mexico` stores { code, name } with no id, offline', async () => {
    let fetched = 0;
    const adapter: ProviderAdapter = {
      name: 'espn',
      competition: 'fifa.world',
      capabilities: { push: false, latencyHintSec: 0 },
      async fetchByDate() {
        fetched++;
        return [];
      },
      async fetchLive() {
        fetched++;
        return [];
      },
    };
    await cmdFollow('world-cup', { team: 'Mexico' }, ctxOf(adapter));
    expect(read()).toEqual({ version: 1, competition: 'fifa.world', team: { code: 'MEX', name: 'Mexico' } });
    expect(fetched).toBe(0);
  });

  it('`follow champions-league` after a pinned Arsenal drops the pin; `follow premier-league --team` keeps the competition when the team is unknown', async () => {
    const { adapter } = feed('eng.1', { events: UPCOMING });
    await cmdFollow('premier-league', { team: 'arsenal' }, ctxOf(adapter));
    expect(read().team).toBeDefined();
    await cmdFollow('champions-league', {}, ctxOf());
    expect(read()).toEqual({ version: 1, competition: 'uefa.champions' });
  });
});

describe('reading the choice back', () => {
  it('`follow` alone prints the choice and its source; with none, why there is none', async () => {
    await cmdFollow(undefined, {}, ctxOf());
    expect(text()).toMatch(/No competition|none/i);
    writes = [];
    await cmdFollow('premier-league', {}, ctxOf());
    writes = [];
    await cmdFollow(undefined, {}, ctxOf());
    expect(text()).toContain('Premier League');
    expect(text()).toContain(configFile);
  });

  it('a malformed, versionless, unreadable file and a SYMLINK to a valid file read as none, and `follow` says why', async () => {
    mkdirSync(join(tmp, 'claudinho'), { recursive: true });
    const cases: Array<[string, RegExp]> = [
      ['{not json', /malformed|could not be read|parse/i],
      [JSON.stringify({ competition: 'eng.1' }), /version/i],
    ];
    for (const [body, why] of cases) {
      writeFileSync(configFile, body);
      writes = [];
      await cmdFollow(undefined, {}, ctxOf());
      expect(text(), body).toMatch(why);
      expect(resolveConfig({}).selection.kind, body).toBe('none');
    }
    rmSync(configFile);
    // Unreadable: a directory at the path.
    mkdirSync(configFile);
    writes = [];
    await cmdFollow(undefined, {}, ctxOf());
    expect(text()).toMatch(/not a regular file|unreadable|could not be read/i);
    expect(resolveConfig({}).selection.kind).toBe('none');
    rmSync(configFile, { recursive: true, force: true });
    const target = join(tmp, 'target.json');
    writeFileSync(target, JSON.stringify({ version: 1, competition: 'eng.1' }));
    symlinkSync(target, configFile);
    writes = [];
    await cmdFollow(undefined, {}, ctxOf());
    expect(text()).toMatch(/symlink|link/i);
    expect(resolveConfig({}).selection.kind).toBe('none');
  });

  it('`follow --list` prints every row with the current one marked; `follow off` removes the file', async () => {
    await cmdFollow('premier-league', {}, ctxOf());
    writes = [];
    await cmdFollow(undefined, { list: true }, ctxOf());
    const rows = text().split('\n').filter((l) => /\b(world-cup|premier-league|club-world-cup)\b/.test(l));
    expect(rows.length).toBeGreaterThanOrEqual(3);
    expect(text().split('\n').filter((l) => /· (nations|clubs) ·|· (nation|club) ·/.test(l))).toHaveLength(SUPPORTED.length);
    const current = text().split('\n').find((l) => l.includes('premier-league')) ?? '';
    expect(current).toMatch(/\*|current|›|→|✓/);
    writes = [];
    await cmdFollow('off', {}, ctxOf());
    expect(existsSync(configFile)).toBe(false);
    expect(resolveConfig({}).selection.kind).toBe('none');
    // `off` with no file is not an error.
    await cmdFollow('off', {}, ctxOf());
  });

  it('`follow --json` carries what the text prints: the saved file and the override in effect; after a write under the environment, the override too', async () => {
    await cmdFollow('premier-league', { team: undefined }, ctxOf());
    process.env.CLAUDINHO_COMPETITION = 'world-cup';
    writes = [];
    await cmdFollow(undefined, {}, ctxOf(undefined, { json: true }));
    const j = JSON.parse(text());
    expect(j.competition).toMatchObject({ slug: 'fifa.world', chosenBy: 'env' });
    expect(j.saved).toEqual({ version: 1, competition: 'eng.1' });
    expect(j.override).toBe('env');
    expect(j.path).toBe(configFile);
    // The text's twin, the same facts.
    writes = [];
    await cmdFollow(undefined, {}, ctxOf());
    expect(text()).toContain('Premier League');
    expect(text()).toMatch(/CLAUDINHO_COMPETITION/);
    // A write under the environment: the JSON says the environment still wins.
    writes = [];
    await cmdFollow('serie-a', {}, ctxOf(undefined, { json: true }));
    const w = JSON.parse(text());
    expect(w.saved).toEqual({ version: 1, competition: 'ita.1' });
    expect(w.override).toBe('env');
    expect(w.competition).toMatchObject({ slug: 'fifa.world', chosenBy: 'env' });
    delete process.env.CLAUDINHO_COMPETITION;
    writes = [];
    await cmdFollow(undefined, {}, ctxOf(undefined, { json: true }));
    const n = JSON.parse(text());
    expect(n.override).toBeUndefined();
    expect(n.competition).toMatchObject({ slug: 'ita.1', chosenBy: 'saved' });
    expect(n.saved).toEqual({ version: 1, competition: 'ita.1' });
  });

  it('an argument that does not belong is refused: `follow off --team X`, `follow premier-league --list`, `follow ""`', async () => {
    await cmdFollow('premier-league', {}, ctxOf());
    await expect(cmdFollow('off', { team: 'Arsenal' }, ctxOf())).rejects.toThrow(InputError);
    expect(existsSync(configFile)).toBe(true);
    await expect(cmdFollow('premier-league', { list: true }, ctxOf())).rejects.toThrow(InputError);
    process.env.CLAUDINHO_COMPETITION = 'laliga';
    await expect(cmdFollow('', {}, ctxOf())).rejects.toThrow(InputError);
    delete process.env.CLAUDINHO_COMPETITION;
    expect(read()).toEqual({ version: 1, competition: 'eng.1' });
  });

  it('on the World Cup `follow --team` refuses an unknown 3-letter code (a pin is a resolved team), and `--team` alone pins in the saved competition', async () => {
    const wc: ProviderAdapter = { name: 'espn', competition: 'fifa.world', capabilities: { push: false, latencyHintSec: 0 }, async fetchByDate() { return []; }, async fetchLive() { return []; } };
    await cmdFollow('world-cup', {}, ctxOf(wc));
    await expect(cmdFollow('world-cup', { team: 'ZZZ' }, ctxOf(wc))).rejects.toThrow(InputError);
    expect(read()).toEqual({ version: 1, competition: 'fifa.world' });
    // `--team` alone: the saved competition.
    await cmdFollow(undefined, { team: 'Mexico' }, ctxOf(wc));
    expect(read()).toEqual({ version: 1, competition: 'fifa.world', team: { code: 'MEX', name: 'Mexico' } });
    // With nothing saved, `--team` alone is a usage error, nothing written.
    rmSync(configFile);
    await expect(cmdFollow(undefined, { team: 'Mexico' }, ctxOf(wc))).rejects.toThrow(InputError);
    expect(existsSync(configFile)).toBe(false);
  });

  it('the text lines: the pinned team on `follow` alone; the saved choice under an override; nothing to remove', async () => {
    const { adapter } = feed('eng.1', { events: UPCOMING });
    await cmdFollow('premier-league', { team: 'arsenal' }, ctxOf(adapter));
    writes = [];
    await cmdFollow(undefined, {}, ctxOf());
    expect(text()).toMatch(/Arsenal/);
    expect(text()).toMatch(/ARS/);
    process.env.CLAUDINHO_COMPETITION = 'world-cup';
    writes = [];
    await cmdFollow(undefined, {}, ctxOf());
    expect(text()).toMatch(/Saved choice|saved/i);
    expect(text()).toMatch(/Premier League/);
    expect(text()).toMatch(/Arsenal/);
    delete process.env.CLAUDINHO_COMPETITION;
    await cmdFollow('off', {}, ctxOf());
    writes = [];
    await cmdFollow('off', {}, ctxOf());
    expect(text()).toMatch(/nothing to remove|No saved choice to remove/i);
  });

  it('under an override naming ANOTHER competition the pinned team is printed with the saved choice it belongs to, never as if in effect', async () => {
    const { adapter } = feed('eng.1', { events: UPCOMING });
    await cmdFollow('premier-league', { team: 'arsenal' }, ctxOf(adapter));
    process.env.CLAUDINHO_COMPETITION = 'world-cup';
    writes = [];
    await cmdFollow(undefined, {}, ctxOf());
    const lines = text().split('\n').map((l) => l.trim()).filter(Boolean);
    const following = lines.findIndex((l) => /^Following: World Cup/.test(l));
    const savedLine = lines.findIndex((l) => /^Saved choice: Premier League/.test(l));
    const teamLine = lines.findIndex((l) => /Arsenal/.test(l));
    expect(following).toBeGreaterThan(-1);
    expect(savedLine).toBeGreaterThan(-1);
    expect(teamLine).toBeGreaterThan(-1);
    // The team is the saved choice's: on or after its line, never between "Following" and it.
    expect(teamLine).toBeGreaterThanOrEqual(savedLine);
    expect(lines[following + 1]).not.toMatch(/Arsenal/);
    // Under the environment naming the SAME competition the team is in effect and printed with "Following".
    process.env.CLAUDINHO_COMPETITION = 'premier-league';
    writes = [];
    await cmdFollow(undefined, {}, ctxOf());
    const inEffect = text().split('\n').map((l) => l.trim()).filter(Boolean);
    const f2 = inEffect.findIndex((l) => /^Following: Premier League/.test(l));
    expect(inEffect[f2 + 1]).toMatch(/Arsenal/);
    delete process.env.CLAUDINHO_COMPETITION;
  });

  it('under a flag override with the environment ALSO set, `follow` does not promise the saved choice decides next: the environment does', async () => {
    await cmdFollow('premier-league', {}, ctxOf());
    process.env.CLAUDINHO_COMPETITION = 'laliga';
    writes = [];
    await cmdFollow(undefined, {}, ctxOf(undefined, { competition: 'world-cup' }));
    expect(text()).toMatch(/Following: World Cup/);
    expect(text()).not.toMatch(/saved choice decides the next one/);
    expect(text()).toMatch(/CLAUDINHO_COMPETITION/);
    // The JSON says which override is in effect, and that the environment is set too.
    writes = [];
    await cmdFollow(undefined, {}, ctxOf(undefined, { competition: 'world-cup', json: true }));
    const j = JSON.parse(text());
    expect(j.override).toBe('flag');
    expect(j.competition).toMatchObject({ slug: 'fifa.world', chosenBy: 'flag' });
    delete process.env.CLAUDINHO_COMPETITION;
    // With the flag alone, the sentence holds: the next command without it is the saved choice's.
    writes = [];
    await cmdFollow(undefined, {}, ctxOf(undefined, { competition: 'world-cup' }));
    expect(text()).toMatch(/saved choice decides the next one|next one without it/);
  });

  it('under a REFUSED environment `follow --json` carries the refusal the text explains, beside `competition: null`', async () => {
    process.env.CLAUDINHO_COMPETITION = 'foo';
    await cmdFollow('premier-league', {}, ctxOf(undefined, { json: true }));
    const j = JSON.parse(text());
    expect(j.competition).toBeNull();
    expect(j.saved).toEqual({ version: 1, competition: 'eng.1' });
    expect(j.refused).toEqual({ env: 'foo' });
    expect(j.noCompetition).toBeUndefined();
    writes = [];
    await cmdFollow(undefined, {}, ctxOf());
    expect(text()).toMatch(/foo/);
    delete process.env.CLAUDINHO_COMPETITION;
  });

  it('`--json`: `follow premier-league --json` emits the choice; `follow --json` emits it or null', async () => {
    await cmdFollow('premier-league', {}, ctxOf(undefined, { json: true }));
    expect(JSON.parse(text())).toMatchObject({ competition: { slug: 'eng.1', alias: 'premier-league', chosenBy: 'saved' }, path: configFile });
    writes = [];
    await cmdFollow('off', {}, ctxOf(undefined, { json: true }));
    writes = [];
    await cmdFollow(undefined, {}, ctxOf(undefined, { json: true }));
    expect(JSON.parse(text())).toMatchObject({ competition: null, noCompetition: true });
  });
});
