/**
 * A cached list that holds one match more than once. The provider's parser never writes one (it omits a second record
 * of an id), and the refresher replaces the live slice whole; a cache file written by hand, or damaged, can. Before
 * this, the hot-path readers kept every copy (the live list) or the first (the record of play's finished list), so a
 * file holding 0-0 and 0-1 for one match, reordered between two readings, made the plugin play the goal moment again
 * and again (PR #266 round 1; seven such cases in PR #286).
 *
 * The rule, for the live list (`liveRecordsFromCache`, which the statusline, the hook, `vibe` and `ambient --json`
 * read) and the finished list (`ambient --json`'s `finished`):
 * - every examined record whose `id` is a string names that id (the seal reads no other id), whether it seals, does
 *   not seal, or is one an extra team's reader skips as another club's;
 * - an id named more than once gives ONE record when every copy is the same record (the same values, keys in any
 *   order; nested past 64 levels, never the same), and NONE when any two differ; the list is then not whole
 *   (`complete: false`), unless every copy was one an extra team's reader skips as another club's;
 * - a later copy is compared, never sealed, and takes no place among the 64 sealed records; past the 64th sealed the
 *   reader still examines (to 512): it names ids, compares copies and reads what is in play, and seals nothing new;
 * - no id that an examined live record holds IN PLAY (a live status and both codes, sealed or not, skipped as another
 *   club's or not, at any snapshot age) is listed as finished; a finished record left in the live list keeps nothing
 *   out;
 * - an examined finished entry names its id whatever its stamp, so a copy that differs splits the id even when it has
 *   expired or its stamp cannot be read (the refresher writes one entry per id: `advancePlay`);
 * - the matches kept and `complete` do not depend on the records' order. Their own order does (a record kept stands
 *   where its first copy stood), and so do `truncated` and which match the statusline and the hook name first.
 * - the work: a pair of copies is compared once a command, however many readers scan the snapshot; the in-play set is
 *   built only for a finished entry the reader lists but for that check (an extra team's, that team's own).
 *
 * Everything but the reader's own cases goes through the commands: a config file, cache files, a clock.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Match, Pin } from '@claudinho/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// No case starts a process: the refresher is someone else's test.
vi.mock('node:child_process', async (importOriginal) => {
  const mod = await importOriginal<typeof import('node:child_process')>();
  return { ...mod, spawn: vi.fn(() => ({ unref() {} })) };
});

import { ambientView } from '../src/ambient';
import { type CacheState, writeState } from '../src/cache';
import { cmdAmbient, cmdHook, cmdPrompt } from '../src/commands';
import { resolveConfig } from '../src/config';
import { makeT } from '../src/i18n';
import { sameRecord } from '../src/onePerId';
import { liveRecordsFromCache } from '../src/statusline';

const MIN = 60_000;
const NOW = new Date('2026-12-09T19:07:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();

const team = (id: number, code: string, name: string) => ({ id: `espn:${id}`, code, name });
const MCI = team(382, 'MCI', 'Manchester City');
const EVE = team(368, 'EVE', 'Everton');
const LIV = team(364, 'LIV', 'Liverpool');
const TOT = team(367, 'TOT', 'Tottenham Hotspur');
type Side = ReturnType<typeof team>;

const fixture = (id: string, home: Side, away: Side, kickoff: number, over: Partial<Match> = {}): Match => ({
  id,
  stage: 'REGULAR',
  kickoff: iso(kickoff),
  venue: 'A Ground',
  home,
  away,
  status: 'SCHEDULED',
  updatedAt: NOW.toISOString(),
  ...over,
});
const inPlay = (id: string, home: Side, away: Side, score: [number, number], minute: number): Match =>
  fixture(id, home, away, NOW.getTime() - minute * MIN, { status: 'LIVE', minute, score: { home: score[0], away: score[1] } });
const fullTime = (id: string, home: Side, away: Side, score: [number, number]): Match =>
  fixture(id, home, away, NOW.getTime() - 110 * MIN, { status: 'FT', score: { home: score[0], away: score[1] } });

const CITY = inPlay('1002', MCI, EVE, [2, 1], 70);
const ANFIELD = inPlay('1003', LIV, TOT, [0, 0], 68);
/** The same match a minute later, one goal on: a second record of id 1003 that differs. */
const ANFIELD_GOAL = inPlay('1003', LIV, TOT, [0, 1], 69);
/** ANFIELD with its keys in the reverse order: the same record. */
const ANFIELD_REORDERED = Object.fromEntries(Object.entries(ANFIELD).reverse()) as unknown as Match;
/** A record of id 1003 that passes the cheap shape test and does not seal (its kickoff is no timestamp). */
const ANFIELD_UNSEALABLE = { ...ANFIELD_GOAL, kickoff: 'not a time' } as Match;
/** Another club's match that carries id 1003. */
const CITY_AS_1003 = { ...CITY, id: '1003' };
const SPURS: Pin = { id: TOT.id, code: TOT.code, name: TOT.name };

/** A snapshot read just now, its live list as given. */
const snapshot = (live: unknown[], over: Partial<CacheState> = {}): CacheState =>
  ({ updatedAt: NOW.toISOString(), live, liveComplete: true, degraded: false, source: 'espn', competition: 'eng.1', ...over }) as CacheState;
const read = (live: unknown[], pin?: Pin) => liveRecordsFromCache(snapshot(live), NOW.getTime(), 'club', pin);
const ids = (live: unknown[], pin?: Pin) => read(live, pin).list.items.map((m) => m.id);
const whole = (live: unknown[], pin?: Pin) => read(live, pin).list.complete;

describe('the live list reader: one record per match id', () => {
  it('two records of one id that differ: neither, the list not whole, in either order; the other match stays', () => {
    for (const live of [
      [CITY, ANFIELD, ANFIELD_GOAL],
      [ANFIELD_GOAL, CITY, ANFIELD],
      [ANFIELD, ANFIELD_GOAL, CITY],
    ]) {
      expect([ids(live), whole(live)]).toEqual([['1002'], false]);
    }
  });

  it('two copies of one record, keys in another order: one record, where the first stood, and the list still whole', () => {
    expect([ids([ANFIELD, CITY, ANFIELD_REORDERED]), whole([ANFIELD, CITY, ANFIELD_REORDERED])]).toEqual([['1003', '1002'], true]);
    expect([ids([CITY, ANFIELD_REORDERED, ANFIELD]), whole([CITY, ANFIELD_REORDERED, ANFIELD])]).toEqual([['1002', '1003'], true]);
  });

  it('a record that seals and one of its id that does not: neither, in either order', () => {
    expect([ids([CITY, ANFIELD, ANFIELD_UNSEALABLE]), whole([CITY, ANFIELD, ANFIELD_UNSEALABLE])]).toEqual([['1002'], false]);
    expect([ids([ANFIELD_UNSEALABLE, CITY, ANFIELD]), whole([ANFIELD_UNSEALABLE, CITY, ANFIELD])]).toEqual([['1002'], false]);
  });

  it('a finished record left in the live list still names its id there: beside the match in play, neither is listed', () => {
    const over = fullTime('1003', LIV, TOT, [1, 0]);
    expect([ids([CITY, over, ANFIELD]), whole([CITY, over, ANFIELD])]).toEqual([['1002'], false]);
    expect([ids([CITY, ANFIELD, over]), whole([CITY, ANFIELD, over])]).toEqual([['1002'], false]);
  });

  it('keys in another order at any depth are the same record', () => {
    const deepReordered = JSON.parse(JSON.stringify(ANFIELD_REORDERED)) as Match;
    deepReordered.home = Object.fromEntries(Object.entries(ANFIELD.home).reverse()) as Match['home'];
    deepReordered.score = { away: 0, home: 0 };
    expect([ids([ANFIELD, CITY, deepReordered]), whole([ANFIELD, CITY, deepReordered])]).toEqual([['1003', '1002'], true]);
  });

  it('an id that is not a string names no match: the record is unreadable, as before, and its sibling stays', () => {
    const numeric = { ...ANFIELD_GOAL, id: 1003 };
    expect([ids([ANFIELD, numeric]), whole([ANFIELD, numeric])]).toEqual([['1003'], false]);
  });

  it('each record kept comes with the record it was sealed from (the ambient view re-seals its last goal from it)', () => {
    const { list, sources } = read([ANFIELD, CITY, ANFIELD_REORDERED, ANFIELD_GOAL, CITY]);
    expect(list.items.map((m) => m.id)).toEqual(['1002']);
    expect(sources.map((s) => (s as Match).id)).toEqual(['1002']);
    const two = read([ANFIELD, CITY, ANFIELD_REORDERED]);
    expect(two.sources.map((s) => (s as Match).id)).toEqual(two.list.items.map((m) => m.id));
  });

  it('copies of one record take no place among the 64 sealed: a live match after 65 copies is still read', () => {
    const live = [...Array.from({ length: 65 }, () => ANFIELD), CITY];
    expect([ids(live), whole(live)]).toEqual([['1003', '1002'], true]);
  });

  /** `n` live matches of other ids, each sealing: MCI vs EVE with ids from `from`. */
  const others = (n: number, from = 2000) => Array.from({ length: n }, (_, i) => ({ ...CITY, id: String(from + i) }));
  const sortedIds = (live: unknown[], pin?: Pin) => [...ids(live, pin)].sort();

  it('a copy after 64 sealed records is still compared: the cap stops sealing, not examining', () => {
    const p = others(63);
    const want = [p.map((m) => m.id).sort(), false];
    for (const live of [[...p, ANFIELD, ANFIELD_GOAL], [...p, ANFIELD_GOAL, ANFIELD], [ANFIELD, ANFIELD_GOAL, ...p], [ANFIELD, ...p, ANFIELD_GOAL]]) {
      expect([sortedIds(live), whole(live)]).toEqual(want);
    }
  });

  it('a split id takes none of the 64 sealed places: with 64 matches left, every order shows them all', () => {
    const p = others(63);
    const want = [...p.map((m) => m.id), '1002'].sort();
    for (const live of [
      [...p, ANFIELD, ANFIELD_GOAL, CITY],
      [...p, CITY, ANFIELD, ANFIELD_GOAL],
      [ANFIELD, ...p, CITY, ANFIELD_GOAL],
      [...p, ANFIELD_GOAL, CITY, ANFIELD],
    ]) {
      const { list } = read(live);
      expect([sortedIds(live), list.truncated, list.complete]).toEqual([want, false, false]);
    }
    // Sixty-four split ids and one match: the match is shown whatever the order.
    const splits = others(64).flatMap((m) => [m, { ...m, score: { home: 9, away: 9 } }]);
    for (const live of [[...splits, CITY], [CITY, ...splits]]) expect([ids(live), whole(live)]).toEqual([['1002'], false]);
  });

  it('a new match after 64 sealed records is not sealed, and the list still says it is not whole', () => {
    const p = others(64);
    const { list } = read([...p, ANFIELD]);
    expect([list.items.length, list.items.some((m) => m.id === '1003'), list.complete, list.truncated]).toEqual([64, false, false, true]);
  });

  it('two records the same as JSON text but not as values are not the same: a number past the range is no null', () => {
    // `1e400` in a cache file parses to Infinity, which JSON writes back as `null`.
    const a = { ...ANFIELD, note: null };
    const b = { ...ANFIELD, note: Number.POSITIVE_INFINITY };
    expect(sameRecord(a, b)).toBe(false);
    expect([ids([a, CITY, b]), whole([a, CITY, b])]).toEqual([['1002'], false]);
    expect([ids([b, CITY, a]), whole([b, CITY, a])]).toEqual([['1002'], false]);
    expect(sameRecord({ ...ANFIELD, note: [1, { x: 2 }] }, { note: [1, { x: 2 }], ...ANFIELD })).toBe(true);
  });

  it('a record nested past the comparison\'s depth is never the same, and nothing throws', () => {
    const deep = (): unknown => {
      let v: unknown = 0;
      for (let i = 0; i < 10_000; i++) v = { x: v };
      return v;
    };
    const [a, b] = [{ ...ANFIELD, unused: deep() }, { ...ANFIELD, unused: deep() }];
    expect(sameRecord(a, b)).toBe(false);
    expect([ids([a, CITY, b]), whole([a, CITY, b])]).toEqual([['1002'], false]);
  });

  it('the comparison, value by value: null, booleans, types, array lengths and kinds, key sets, own keys, 64 levels', () => {
    const nest = (levels: number): unknown => {
      let v: unknown = {};
      for (let i = 1; i < levels; i++) v = { x: v };
      return v;
    };
    const own = () => JSON.parse('{"__proto__":{}}') as unknown;
    const same: [unknown, unknown][] = [
      [{ a: null }, { a: null }],
      [{ b: true }, { b: true }],
      [{ e: [1, { x: 2 }] }, { e: [1, { x: 2 }] }],
      [own(), own()],
      [nest(64), nest(64)],
    ];
    const differ: [unknown, unknown][] = [
      [{ b: true }, { b: false }],
      [{ m: 68 }, { m: '68' }],
      [{ a: null }, { a: 0 }],
      [{ e: [1] }, { e: [1, 2] }],
      [[1], [2]],
      [[], { length: 0 }],
      [{ a: 1 }, { a: 1, m: 2 }],
      [own(), { zz: {} }],
      [nest(65), nest(65)],
    ];
    expect(same.map(([a, b]) => [sameRecord(a, b), sameRecord(b, a)])).toEqual(same.map(() => [true, true]));
    expect(differ.map(([a, b]) => [sameRecord(a, b), sameRecord(b, a)])).toEqual(differ.map(() => [false, false]));
    // Through the reader: the null the refresher writes on a match with no proven goal, and a boolean, are one record.
    const withNull = { ...ANFIELD, lastGoal: null, flag: true };
    expect([ids([withNull, CITY, { ...withNull }]), whole([withNull, CITY, { ...withNull }])]).toEqual([['1003', '1002'], true]);
    // A copy missing a key is another record, in either order.
    const { minute: _minute, ...noMinute } = ANFIELD;
    expect([ids([ANFIELD, CITY, noMinute]), ids([noMinute, CITY, ANFIELD])]).toEqual([['1002'], ['1002']]);
  });

  it('past the 64th sealed, a record that names no id still cuts the list', () => {
    const { list } = read([...others(64), { junk: true }]);
    expect([list.items.length, list.truncated, list.complete]).toEqual([64, true, false]);
  });

  it('the answer does not depend on the order: every order of five records gives one set of matches and one verdict', () => {
    const records: unknown[] = [CITY, ANFIELD, ANFIELD_GOAL, ANFIELD_REORDERED, { ...CITY }];
    const answers = new Set<string>();
    const permute = (rest: unknown[], taken: unknown[]): void => {
      if (rest.length === 0) {
        const { list } = read(taken);
        answers.add(JSON.stringify([[...list.items].sort((a, b) => a.id.localeCompare(b.id)), list.complete]));
        return;
      }
      for (const [i, r] of rest.entries()) permute([...rest.slice(0, i), ...rest.slice(i + 1)], [...taken, r]);
    };
    permute(records, []);
    expect(answers.size).toBe(1);
    expect(ids(records)).toEqual(['1002']);
  });
});

describe("an extra team's reader: that team's matches alone, by the same rule", () => {
  it("past the 64th sealed, another club's record does not cut the team's list", () => {
    const spurs = Array.from({ length: 64 }, (_, i) => ({ ...ANFIELD, id: String(3000 + i) }));
    const { list } = read([...spurs, CITY], SPURS);
    expect([list.items.length, list.truncated, list.complete]).toEqual([64, false, true]);
  });

  it('two records of your match that differ: neither, the list not whole', () => {
    expect([ids([CITY, ANFIELD, ANFIELD_GOAL], SPURS), whole([CITY, ANFIELD, ANFIELD_GOAL], SPURS)]).toEqual([[], false]);
    expect([ids([ANFIELD_GOAL, CITY, ANFIELD], SPURS), whole([ANFIELD_GOAL, CITY, ANFIELD], SPURS)]).toEqual([[], false]);
  });

  it("two records of another club's match that differ: your match stands, the list whole", () => {
    const live = [ANFIELD, CITY, { ...CITY, score: { home: 3, away: 1 } }];
    expect([ids(live, SPURS), whole(live, SPURS)]).toEqual([['1003'], true]);
  });

  it("another club's record that names no id is skipped as theirs: your match stands, the list whole", () => {
    const nameless = { ...CITY, id: 1002 };
    for (const live of [[ANFIELD, nameless], [nameless, ANFIELD]]) expect([ids(live, SPURS), whole(live, SPURS)]).toEqual([['1003'], true]);
  });

  it("another club's match carrying your match's id: neither, in either order", () => {
    expect([ids([ANFIELD, CITY_AS_1003], SPURS), whole([ANFIELD, CITY_AS_1003], SPURS)]).toEqual([[], false]);
    expect([ids([CITY_AS_1003, ANFIELD], SPURS), whole([CITY_AS_1003, ANFIELD], SPURS)]).toEqual([[], false]);
  });
});

let tmp: string;
const ENV = ['XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'CLAUDINHO_COMPETITION', 'CLAUDINHO_TEAM', 'CLAUDINHO_LANG', 'CLAUDINHO_FLAGS', 'CLAUDINHO_MAX', 'CLAUDINHO_COMPACT', 'CLAUDINHO_AMBIENT_ALSO', 'LANG'] as const;
const saved: Record<string, string | undefined> = {};
const outSpy = vi.spyOn(process.stdout, 'write');
let writes: string[] = [];

/** The Premier League followed, no team pinned; its snapshot as given, read just now. */
const seed = (live: unknown[], over: Partial<CacheState> = {}) => {
  mkdirSync(join(tmp, 'config', 'claudinho'), { recursive: true });
  writeFileSync(join(tmp, 'config', 'claudinho', 'config.json'), JSON.stringify({ version: 1, competition: 'eng.1' }));
  writeState(snapshot(live, over), NOW.getTime());
};
const ctx = (json = false) => {
  const cfg = resolveConfig({ tz: 'America/Los_Angeles', color: false, source: 'espn', flavor: 'off', lang: 'en', json });
  return { cfg, t: makeT(cfg.lang), now: NOW };
};
const printed = (run: () => void): string => {
  writes = [];
  run();
  return writes.join('');
};
const line = () => printed(() => cmdPrompt(ctx(), { cursor: undefined })).trimEnd();
const hook = () => printed(() => cmdHook(ctx())).trimEnd();
// biome-ignore lint/suspicious/noExplicitAny: the printed object, read as a program reads it.
const ambient = (): any => JSON.parse(printed(() => cmdAmbient(ctx(true), {})));

describe('the surfaces, from a cache file that lists one match twice', () => {
  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'claudinho-one-per-id-'));
    for (const k of ENV) {
      saved[k] = process.env[k];
      delete process.env[k];
    }
    process.env.XDG_CONFIG_HOME = join(tmp, 'config');
    process.env.XDG_CACHE_HOME = join(tmp, 'cache');
    process.env.CLAUDINHO_FLAGS = 'off';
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

  /** What every hot-path surface prints for this live list. */
  const surfaces = (live: unknown[], over: Partial<CacheState> = {}) => {
    seed(live, over);
    const view = ambient();
    return {
      line: line(),
      hook: hook(),
      live: view.live.items.map((m: Match) => m.id),
      complete: view.live.complete,
      finished: view.finished.map((m: Match) => m.id),
    };
  };

  it('the statusline, the hook and `ambient --json` name neither score of the match, and say the same in either order', () => {
    const one = surfaces([CITY, ANFIELD, ANFIELD_GOAL]);
    const other = surfaces([ANFIELD_GOAL, CITY, ANFIELD]);
    expect(other).toEqual(one);
    expect([one.live, one.complete]).toEqual([['1002'], false]);
    // The statusline names a side by its code, the hook by its name.
    expect(one.line).toContain('MCI');
    expect(one.hook).toContain('Manchester City');
    for (const text of [one.line, one.hook]) expect(text).not.toMatch(/LIV|TOT|Liverpool|Tottenham/);
  });

  const played = (...finished: Array<{ match: Match; at: string }>) => ({ play: { seen: [], finished } }) as Partial<CacheState>;
  const AT = iso(NOW.getTime() - 2 * MIN);

  it('the finished list: two entries of one match that differ list neither, in either order', () => {
    const won = { match: fullTime('1003', LIV, TOT, [1, 0]), at: AT };
    const lost = { match: fullTime('1003', LIV, TOT, [0, 1]), at: AT };
    expect(surfaces([CITY], played(won, lost)).finished).toEqual([]);
    expect(surfaces([CITY], played(lost, won)).finished).toEqual([]);
  });

  it('the finished list: two copies of one entry list it once', () => {
    const won = { match: fullTime('1003', LIV, TOT, [1, 0]), at: AT };
    expect(surfaces([CITY], played(won, { ...won, match: { ...won.match } })).finished).toEqual(['1003']);
  });

  it('the finished list: a match a live record holds in play is not listed finished, a refused one or an unreadable one included', () => {
    const won = { match: fullTime('1003', LIV, TOT, [1, 0]), at: AT };
    expect(surfaces([CITY, ANFIELD, ANFIELD_GOAL], played(won)).finished).toEqual([]);
    expect(surfaces([CITY, ANFIELD_UNSEALABLE], played(won)).finished).toEqual([]);
    expect(surfaces([CITY], played(won)).finished).toEqual(['1003']);
    // A finished record left in the live list is not in play: it keeps its finished entry in the list.
    expect(surfaces([CITY, won.match], played(won)).finished).toEqual(['1003']);
    // A later copy that reads as in play keeps it out too, whichever copy comes first.
    expect(surfaces([CITY, won.match, ANFIELD], played(won)).finished).toEqual([]);
    expect(surfaces([CITY, ANFIELD, won.match], played(won)).finished).toEqual([]);
  });

  it('the finished list: the in-play check holds for every entry, not only the first to reach it', () => {
    const won = { match: fullTime('1003', LIV, TOT, [1, 0]), at: AT };
    const other = { match: fullTime('1004', MCI, EVE, [1, 1]), at: AT };
    // The entry nothing holds in play is listed, the one a live record holds in play is not, in either order.
    expect(surfaces([CITY, ANFIELD], played(other, won)).finished).toEqual(['1004']);
    expect(surfaces([CITY, ANFIELD], played(won, other)).finished).toEqual(['1004']);
  });

  it('the finished list: one record of a match at two stamps is two different entries: neither is listed', () => {
    const match = fullTime('1003', LIV, TOT, [1, 0]);
    const [fresh, older] = [{ match, at: AT }, { match: { ...match }, at: iso(NOW.getTime() - 5 * MIN) }];
    expect(surfaces([CITY], played(fresh, older)).finished).toEqual([]);
    expect(surfaces([CITY], played(older, fresh)).finished).toEqual([]);
  });

  it('the finished list: a copy that differs splits the id even when its stamp has expired or cannot be read', () => {
    const won = { match: fullTime('1003', LIV, TOT, [1, 0]), at: AT };
    const lost = fullTime('1003', LIV, TOT, [0, 1]);
    for (const old of [{ match: lost, at: iso(NOW.getTime() - 30 * MIN) }, { match: lost, at: 'not a time' }]) {
      expect(surfaces([CITY], played(won, old)).finished).toEqual([]);
      expect(surfaces([CITY], played(old, won)).finished).toEqual([]);
    }
  });

  it("a split of your extra team's match says the list is not whole, even beside another match of that team", () => {
    seed([CITY]);
    writeFileSync(
      join(tmp, 'config', 'claudinho', 'config.json'),
      JSON.stringify({ version: 1, competition: 'eng.1', also: [{ competition: 'uefa.champions', team: SPURS }] }),
    );
    const other = { ...ANFIELD, id: '1004' };
    writeState({ ...snapshot([ANFIELD, ANFIELD_GOAL, other]), competition: 'uefa.champions' } as CacheState, NOW.getTime());
    expect(line()).toContain('+more');
    expect(hook()).toContain('(more live matches may not be shown)');
    // Without the split, the team's match is all you follow there: no marker.
    writeState({ ...snapshot([ANFIELD, other]), competition: 'uefa.champions' } as CacheState, NOW.getTime());
    expect(line()).not.toContain('+more');
  });

  it('a live record in play keeps its match off the finished list whatever the snapshot\'s age, inside the finished entry\'s own ten minutes', () => {
    const won = { match: fullTime('1003', LIV, TOT, [1, 0]), at: AT };
    for (const age of [4, 6, 9]) {
      const over = { ...played(won), updatedAt: iso(NOW.getTime() - age * MIN) } as Partial<CacheState>;
      expect(surfaces([CITY, ANFIELD, ANFIELD_GOAL], over).finished).toEqual([]);
      expect(surfaces([CITY, ANFIELD], over).finished).toEqual([]);
      expect(surfaces([CITY], over).finished).toEqual(['1003']);
    }
  });

  it('the in-play set reads the first 512 live records: a record in play at 100 keeps its match off the finished list, one at 513 does not', () => {
    const won = { match: fullTime('1003', LIV, TOT, [1, 0]), at: AT };
    const ahead = (n: number) => Array.from({ length: n }, (_, i) => ({ ...CITY, id: String(4000 + i) }));
    expect(surfaces([...ahead(99), ANFIELD], played(won)).finished).toEqual([]);
    expect(surfaces([...ahead(512), ANFIELD], played(won)).finished).toEqual(['1003']);
  });

  it("an extra team's finished list: another club's match in play carrying your finished match's id keeps it out", () => {
    seed([CITY]);
    writeFileSync(
      join(tmp, 'config', 'claudinho', 'config.json'),
      JSON.stringify({ version: 1, competition: 'eng.1', also: [{ competition: 'uefa.champions', team: SPURS }] }),
    );
    const won = { match: fullTime('1003', LIV, TOT, [1, 0]), at: AT };
    writeState({ ...snapshot([CITY_AS_1003], played(won)), competition: 'uefa.champions' } as CacheState, NOW.getTime());
    process.env.CLAUDINHO_AMBIENT_ALSO = '1';
    expect(ambient().also[0].finished).toEqual([]);
    writeState({ ...snapshot([CITY], played(won)), competition: 'uefa.champions' } as CacheState, NOW.getTime());
    expect(ambient().also[0].finished.map((m: Match) => m.id)).toEqual(['1003']);
    // Another club's finished entry carrying your match's id splits it there too, in either order.
    const theirs = { match: fullTime('1003', MCI, EVE, [2, 2]), at: AT };
    for (const both of [played(won, theirs), played(theirs, won)]) {
      writeState({ ...snapshot([CITY], both), competition: 'uefa.champions' } as CacheState, NOW.getTime());
      expect(ambient().also[0].finished).toEqual([]);
    }
  });
});

describe('the work the readers do on a cache file that lists one match twice', () => {
  const AT = iso(NOW.getTime() - 2 * MIN);
  const view = (state: CacheState, also: CacheState | undefined = undefined) =>
    ambientView(state, {
      now: NOW,
      teamKind: 'club',
      defaultCompetition: false,
      ...(also ? { also: [{ competition: 'uefa.champions', team: SPURS, state: also, defaultCompetition: false, teamKind: 'club' as const }] } : {}),
    });

  it('a pair of copies is compared once a command, however many readers scan the snapshot', () => {
    let reads = 0;
    // A key the seal never reads, inside each copy: each read is the comparison's. The same value at every read.
    const note = () => {
      const o = {};
      Object.defineProperty(o, 'x', {
        enumerable: true,
        get() {
          reads += 1;
          return 1;
        },
      });
      return o;
    };
    const [a, b] = [{ ...ANFIELD, note: note() }, { ...ANFIELD, note: note() }];
    // The line, the hook's block and the view's own list each scan the snapshot.
    const v = view(snapshot([a, CITY, b]));
    expect(v.live.items.map((m) => m.id)).toEqual(['1003', '1002']);
    expect(v.context).toContain('Liverpool');
    expect(reads).toBe(2);
  });

  it("an extra team's finished list: another club's entry builds no in-play set, the team's own entry does", () => {
    let reads = 0;
    // Past the display window: the live list's own scan reads none of these; only the in-play set does.
    const counted = Array.from({ length: 512 }, (_, i) => {
      const rec: Record<string, unknown> = { ...CITY };
      const id = String(5000 + i);
      Object.defineProperty(rec, 'id', {
        enumerable: true,
        get() {
          reads += 1;
          return id;
        },
      });
      return rec;
    });
    const stale = iso(NOW.getTime() - 6 * MIN);
    // Another club's finished match whose sides carry no provider id: the raw team check cannot tell it is theirs.
    const bare = (side: Side) => ({ code: side.code, name: side.name }) as unknown as Side;
    const theirs = { match: fullTime('1004', bare(MCI), bare(EVE), [1, 1]), at: AT };
    const yours = { match: fullTime('1003', LIV, TOT, [1, 0]), at: AT };
    const extra = (entry: { match: Match; at: string }) =>
      snapshot(counted, { updatedAt: stale, competition: 'uefa.champions', play: { seen: [], finished: [entry] } } as Partial<CacheState>);

    const one = view(snapshot([CITY]), extra(theirs));
    expect(one.also?.[0]?.finished).toEqual([]);
    expect(reads).toBe(0);

    const two = view(snapshot([CITY]), extra(yours));
    expect(two.also?.[0]?.finished.map((m) => m.id)).toEqual(['1003']);
    expect(reads).toBeGreaterThan(0);
  });
});
