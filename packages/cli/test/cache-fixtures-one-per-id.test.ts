/**
 * A cached FIXTURE list that holds one match more than once: `cache-one-per-id.test.ts`'s rule, for the readers behind
 * the statusline's countdown, its syncing line and `ambient --json`'s `next` (the bundled competition's knockout
 * overlay, the schedule slice's display records, an extra team's reader of either, and the slice's index, which opens
 * the gate). The refresher writes no fixture twice; a cache file written by hand, or damaged, can. Before this the last
 * copy in the file named the kickoff, and the index kept the first.
 *
 * - copies that are the same record (keys in any order) are one; copies that differ give none, in any order;
 * - every examined record whose `id` is a string names it, one no reader can seal and another club's included;
 * - a later copy is compared, never sealed, and a split id takes none of the 64 sealed places;
 * - on the bundled competition a split overlay leaves the bundled record: a knockout's unresolved slot, so the line
 *   names no pairing for it, or a group match at its bundled kickoff.
 */
import { allFixtures, type Match, type Pin } from '@claudinho/core';
import { describe, expect, it } from 'vitest';
import { ambientView } from '../src/ambient';
import type { CacheState } from '../src/cache';
import { type AlsoTeam, countdownSchedule, renderPrompt, sealFixtures } from '../src/statusline';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const NOW = new Date('2026-12-09T19:07:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();

const team = (id: number, code: string, name: string) => ({ id: `espn:${id}`, code, name });
const MCI = team(382, 'MCI', 'Manchester City');
const EVE = team(368, 'EVE', 'Everton');
const LIV = team(364, 'LIV', 'Liverpool');
const TOT = team(367, 'TOT', 'Tottenham Hotspur');
type Side = ReturnType<typeof team>;
const SPURS: Pin = { id: TOT.id, code: TOT.code, name: TOT.name };

/** A fixture `ahead` ms from NOW. */
const fixture = (id: string, home: Side, away: Side, ahead: number, over: Partial<Match> = {}): Match => ({
  id,
  stage: 'REGULAR',
  kickoff: iso(NOW.getTime() + ahead),
  venue: 'A Ground',
  home,
  away,
  status: 'SCHEDULED',
  updatedAt: NOW.toISOString(),
  ...over,
});
/** One match at two kickoffs, and the fixtures around it. */
const IN_ONE = fixture('1', LIV, TOT, HOUR);
const IN_THREE = fixture('1', LIV, TOT, 3 * HOUR);
const REORDERED = Object.fromEntries(Object.entries(IN_ONE).reverse()) as unknown as Match;
/** Passes the cheap shape test and does not seal: its kickoff is no timestamp. */
const UNSEALABLE = { ...IN_ONE, kickoff: 'not a time' } as Match;
const NEXT_WEEK = fixture('2', MCI, TOT, 7 * DAY);

/** A Premier League snapshot whose last live read was whole and held nothing, its schedule as given. */
const snapshot = (fixtures: unknown[], over: Partial<CacheState> = {}, index: unknown[] = []): CacheState =>
  ({
    updatedAt: NOW.toISOString(),
    live: [],
    liveComplete: true,
    degraded: false,
    source: 'espn',
    competition: 'eng.1',
    schedule: { index, complete: true, fixtures, updatedAt: NOW.toISOString(), attemptedAt: NOW.toISOString(), failures: 0 },
    ...over,
  }) as unknown as CacheState;
const OFF = { now: NOW, defaultCompetition: false, teamKind: 'club', flags: false } as const;
const alsoSpurs = (state: CacheState): AlsoTeam[] => [{ competition: 'eng.1', team: SPURS, state, defaultCompetition: false, teamKind: 'club' }];
const EMPTY = snapshot([], { competition: 'esp.1' });

/** The line and `next`: as the main competition, then as an extra team's beside a main one that holds nothing. */
const said = (state: CacheState) => {
  const main = ambientView(state, OFF);
  const extra = ambientView(EMPTY, { ...OFF, competition: 'esp.1', also: alsoSpurs(state) });
  expect(renderPrompt(state, OFF)).toBe(main.line);
  return [main.line, main.next?.id, extra.line, extra.also?.[0]?.next?.id];
};
const NAMES_NEXT_WEEK = ['⚽ MCI vs TOT in 7d0h', '2', '⚽ MCI vs TOT in 7d0h', '2'];
const NAMES_IN_ONE = ['⚽ LIV vs TOT in 1h0m', '1', '⚽ LIV vs TOT in 1h0m', '1'];

/** Every order of a short list. */
const orders = <T>(xs: readonly T[]): T[][] =>
  xs.length < 2 ? [[...xs]] : xs.flatMap((x, i) => orders([...xs.slice(0, i), ...xs.slice(i + 1)]).map((rest) => [x, ...rest]));

describe('the schedule slice\'s display records: one record per match id', () => {
  it('two kickoffs for one match: neither is named, in any order, by the main reader and an extra team\'s', () => {
    for (const list of orders([IN_ONE, IN_THREE, NEXT_WEEK])) expect(said(snapshot(list))).toEqual(NAMES_NEXT_WEEK);
  });

  it('two copies of one record, keys in another order: the one record', () => {
    for (const list of orders([IN_ONE, REORDERED, NEXT_WEEK])) expect(said(snapshot(list))).toEqual(NAMES_IN_ONE);
  });

  it('a record that seals and a copy that does not, or that lacks a side: neither', () => {
    const shapeless = { id: '1', kickoff: IN_ONE.kickoff };
    for (const bad of [UNSEALABLE, shapeless]) {
      for (const list of orders<unknown>([IN_ONE, bad, NEXT_WEEK])) expect(said(snapshot(list))).toEqual(NAMES_NEXT_WEEK);
    }
  });

  it('a copy finished or postponed beside a scheduled one: neither', () => {
    for (const status of ['FT', 'POSTPONED'] as const) {
      const other = { ...IN_ONE, status, ...(status === 'FT' ? { score: { home: 1, away: 0 } } : {}) };
      for (const list of orders([IN_ONE, other, NEXT_WEEK])) expect(said(snapshot(list))).toEqual(NAMES_NEXT_WEEK);
    }
  });

  it("another club's record that carries your match's id: neither, for the extra team's reader too", () => {
    const theirs = { ...fixture('1', MCI, EVE, 2 * HOUR) };
    for (const list of orders([IN_ONE, theirs, NEXT_WEEK])) expect(said(snapshot(list))).toEqual(NAMES_NEXT_WEEK);
  });

  it('a record whose id is not a string names no match', () => {
    for (const list of orders<unknown>([IN_ONE, { ...IN_THREE, id: 1 }, NEXT_WEEK])) expect(said(snapshot(list))).toEqual(NAMES_IN_ONE);
  });

  it('copies take none of the 64 sealed places, and neither do split ids', () => {
    const copies = Array.from({ length: 65 }, () => fixture('9', MCI, TOT, 9 * DAY));
    expect(said(snapshot([...copies, IN_ONE]))).toEqual(NAMES_IN_ONE);
    const splits = Array.from({ length: 64 }, (_, i) => fixture(String(100 + i), MCI, TOT, 9 * DAY)).flatMap((m) => [m, { ...m, venue: 'Another Ground' }]);
    expect(said(snapshot([...splits, IN_ONE]))).toEqual(NAMES_IN_ONE);
  });

  it('a copy after 64 sealed records is still compared', () => {
    const p = Array.from({ length: 64 }, (_, i) => fixture(String(100 + i), MCI, TOT, 9 * DAY));
    for (const list of [[IN_ONE, ...p, IN_THREE], [IN_THREE, ...p, IN_ONE]]) {
      expect(said(snapshot(list))).toEqual(['⚽ MCI vs TOT in 9d0h', '100', '⚽ MCI vs TOT in 9d0h', '100']);
    }
  });

  it('the list says whether it was read whole: not with a split id, still with copies the same', () => {
    expect(sealFixtures([IN_ONE, REORDERED, NEXT_WEEK], 'club')).toMatchObject({ total: 2, truncated: false, complete: true });
    expect(sealFixtures([IN_ONE, IN_THREE, NEXT_WEEK], 'club')).toMatchObject({ total: 1, truncated: false, complete: false });
    const many = Array.from({ length: 65 }, (_, i) => fixture(String(100 + i), MCI, TOT, 9 * DAY));
    expect(sealFixtures(many, 'club')).toMatchObject({ total: 64, truncated: true, complete: false });
    expect(sealFixtures(many.slice(0, 64), 'club')).toMatchObject({ total: 64, truncated: false, complete: true });
  });
});

describe('the bundled competition\'s knockout overlay: one record per match id', () => {
  // The round of 32's first match, 2A vs 2B in the bundle; its kickoff is one every wall clock has passed.
  const R32 = '760486';
  const KICK = Date.parse('2026-06-28T19:00:00.000Z');
  const at = new Date(KICK - 2 * HOUR);
  const nation = (code: string, name: string) => ({ code, name, flag: '🏳️' });
  const tie = (home: string, homeName: string): Match =>
    ({ id: R32, stage: 'R32', kickoff: iso(KICK), venue: 'V', home: nation(home, homeName), away: nation('CAN', 'Canada'), status: 'SCHEDULED', updatedAt: at.toISOString() }) as Match;
  const KOR = tie('KOR', 'South Korea');
  const CZE = tie('CZE', 'Czechia');
  const CAN: Pin = { code: 'CAN', name: 'Canada' };
  const state = (fixtures: Match[]) =>
    ({ updatedAt: at.toISOString(), live: [], liveComplete: true, degraded: false, source: 'espn', competition: 'fifa.world', fixtures, fixturesUpdatedAt: at.toISOString() }) as unknown as CacheState;
  const pairing = (fixtures: Match[], pin?: Pin) => {
    // An absent schedule is the whole bundle.
    const m = (countdownSchedule(state(fixtures), true, 'nation', pin).schedule ?? allFixtures()).find((x) => x.id === R32);
    return m && `${m.home.code} ${m.away.code}`;
  };

  it('two pairings for one tie: the bundled slot stands, and the line names neither, in either order', () => {
    for (const list of orders([KOR, CZE])) {
      expect(pairing([...list])).not.toMatch(/KOR|CZE|CAN/);
      expect(renderPrompt(state([...list]), { now: at, flags: false })).not.toMatch(/KOR|CZE|CAN/);
      expect(pairing([...list], CAN)).toBeUndefined();
    }
  });

  it('two kickoffs for one group match: the bundled one, in either order', () => {
    // The opening match, Mexico v South Africa: the bundle holds its kickoff and both sides.
    const opening = allFixtures().find((m) => m.id === '760415') as Match;
    const kick = Date.parse(opening.kickoff);
    const now = new Date(kick - 3 * HOUR);
    const moved = (ms: number): Match => ({ ...opening, kickoff: iso(kick + ms) });
    const read = (list: Match[]) => {
      const view = ambientView({ ...state(list), updatedAt: now.toISOString() } as CacheState, { now, flags: false });
      return [view.line, view.next?.id, Date.parse(view.next?.kickoff ?? '')];
    };
    for (const list of orders([moved(HOUR), moved(2 * HOUR)])) expect(read([...list])).toEqual(['⚽ MEX vs RSA in 3h0m', opening.id, kick]);
    expect(read([moved(HOUR)])).toEqual(['⚽ MEX vs RSA in 4h0m', opening.id, kick + HOUR]);
  });

  it('two copies of one pairing: that pairing', () => {
    expect(pairing([KOR, { ...KOR }])).toBe('KOR CAN');
    expect(pairing([KOR, { ...KOR }], CAN)).toBe('KOR CAN');
    expect(renderPrompt(state([KOR, { ...KOR }]), { now: at, flags: false })).toBe('⚽ KOR vs CAN in 2h0m');
  });
});

describe('the slice\'s index: an entry that contradicts another opens no gate', () => {
  /** Ten minutes past the display window: only the gate says whether the line is syncing. */
  const old = { updatedAt: iso(NOW.getTime() - 15 * MIN) };
  const on = { id: '1', kickoff: iso(NOW.getTime() - 20 * MIN), on: true };
  const off = { ...on, on: false };
  const line = (index: unknown[]) => renderPrompt(snapshot([NEXT_WEEK], old, index), OFF);

  it('two entries of one match that differ: the same line in either order, not syncing', () => {
    expect(line([on])).toBe('⚽ live · syncing…');
    expect([line([on, off]), line([off, on])]).toEqual(['⚽ MCI vs TOT in 7d0h', '⚽ MCI vs TOT in 7d0h']);
  });

  it('two copies of one entry: the entry', () => {
    expect(line([on, { ...on }])).toBe('⚽ live · syncing…');
  });
});
