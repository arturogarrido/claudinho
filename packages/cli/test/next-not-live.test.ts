/**
 * `ambient --json`: `next` is never a match the same view lists in `live`, the main competition's and an extra team's
 * own. `next` used to ask only the record of play, and only of a fixture whose kickoff had passed: a match that kicked
 * off a few minutes early, or one the live list held and that record did not, was the live match and the next one at
 * once.
 *
 * The live list is the view's own: inside its display window, sealed, that team's. Nothing else is asked, so evidence
 * that has aged (a called-off match's old live record) hides no fixture, and the statusline's line, which counts down
 * only when no live match shows, is what it was.
 */
import type { Match, Pin } from '@claudinho/core';
import { describe, expect, it } from 'vitest';
import { ambientView } from '../src/ambient';
import type { CacheState } from '../src/cache';
import { type AlsoTeam, renderPrompt } from '../src/statusline';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const NOW = new Date('2026-12-09T19:07:00.000Z');
const T = NOW.getTime();
const iso = (ms: number) => new Date(ms).toISOString();

const team = (id: number, code: string, name: string) => ({ id: `espn:${id}`, code, name });
const MCI = team(382, 'MCI', 'Manchester City');
const EVE = team(368, 'EVE', 'Everton');
const LIV = team(364, 'LIV', 'Liverpool');
const TOT = team(367, 'TOT', 'Tottenham Hotspur');
type Side = ReturnType<typeof team>;
const SPURS: Pin = { id: TOT.id, code: TOT.code, name: TOT.name };

const fixture = (id: string, home: Side, away: Side, kickoff: number): Match => ({
  id,
  stage: 'REGULAR',
  kickoff: iso(kickoff),
  venue: 'A Ground',
  home,
  away,
  status: 'SCHEDULED',
  updatedAt: NOW.toISOString(),
});
const NEXT_WEEK = fixture('2', MCI, TOT, T + 7 * DAY);
/** Liverpool v Tottenham, its scheduled kickoff `min` minutes from now. */
const today = (min: number) => fixture('1', LIV, TOT, T + min * MIN);
const playing = (m: Match): Match => ({ ...m, status: 'LIVE', minute: 3, score: { home: 0, away: 0 } });

/** A snapshot read `age` minutes ago. */
const snapshot = (fixtures: Match[], live: Match[] = [], age = 0): CacheState =>
  ({
    updatedAt: iso(T - age * MIN),
    live,
    liveComplete: true,
    degraded: false,
    source: 'espn',
    competition: 'eng.1',
    schedule: {
      index: fixtures.map((m) => ({ id: m.id, kickoff: m.kickoff, on: true })),
      complete: true,
      fixtures,
      updatedAt: iso(T - age * MIN),
      attemptedAt: iso(T - age * MIN),
      failures: 0,
    },
  }) as unknown as CacheState;

const OFF = { now: NOW, defaultCompetition: false, teamKind: 'club', flags: false } as const;
const alsoSpurs = (state: CacheState): AlsoTeam[] => [{ competition: 'eng.1', team: SPURS, state, defaultCompetition: false, teamKind: 'club' }];
const EMPTY = { ...snapshot([]), competition: 'esp.1' } as CacheState;
/** The main competition's reading, and an extra team's beside a main one that holds nothing. */
const views = (state: CacheState) => {
  const main = ambientView(state, OFF);
  const extra = ambientView(EMPTY, { ...OFF, competition: 'esp.1', also: alsoSpurs(state) });
  expect(renderPrompt(state, OFF)).toBe(main.line);
  const also = extra.also?.[0];
  return [
    { line: main.line, live: main.live.items.map((m) => m.id), next: main.next?.id },
    { line: extra.line, live: also?.live.items.map((m) => m.id), next: also?.next?.id },
  ];
};
const both = (line: string, live: string[], next: string) => [
  { line, live, next },
  { line, live, next },
];

describe('`next` is never a match the same view lists in `live`', () => {
  const LINE = "⚽ LIV 0–0 TOT 3'";

  it('kicked off before its scheduled time, five minutes or an hour: the next one is next week\'s', () => {
    for (const min of [5, 31, 60]) {
      const m = today(min);
      expect(views(snapshot([m, NEXT_WEEK], [playing(m)])), `${min} minutes early`).toEqual(both(LINE, ['1'], '2'));
    }
  });

  it('after its kickoff, in the live list and not in the record of play', () => {
    const m = today(-7);
    expect(views(snapshot([m, NEXT_WEEK], [playing(m)]))).toEqual(both(LINE, ['1'], '2'));
  });

  it('two of the team\'s in play, both still ahead in the schedule: neither, in either order of the list', () => {
    const [one, other] = [today(5), fixture('3', MCI, TOT, T + 10 * MIN)];
    for (const live of [[one, other], [other, one]]) {
      expect(views(snapshot([one, other, NEXT_WEEK], live.map(playing))).map((v) => v.next)).toEqual(['2', '2']);
    }
  });

  it('whatever the list says of itself: half-time, a degraded snapshot, a read that was not whole', () => {
    const m = today(5);
    const live = playing(m);
    const halfTime = { ...live, status: 'HT' } as Match;
    for (const state of [
      snapshot([m, NEXT_WEEK], [halfTime]),
      { ...snapshot([m, NEXT_WEEK], [live]), degraded: true },
      { ...snapshot([m, NEXT_WEEK], [live]), liveComplete: false },
      snapshot([m, NEXT_WEEK], [live, { id: '9', status: 'LIVE' } as Match]),
    ]) {
      expect(views(state).map((v) => [v.live, v.next])).toEqual([[['1'], '2'], [['1'], '2']]);
    }
  });

  it('with a team picked, another club\'s live match is not the main view\'s next one either', () => {
    const m = fixture('1', MCI, EVE, T + 5 * MIN);
    const view = ambientView(snapshot([m], [playing(m)]), { ...OFF, pick: { team: SPURS }, pin: SPURS });
    expect([view.live.items.map((x) => x.id), view.next]).toEqual([['1'], null]);
  });

  it('every listed match, the last of 63 included', () => {
    // The fixture reader keeps 64: these and next week's.
    const many = Array.from({ length: 63 }, (_, i) => fixture(String(100 + i), LIV, TOT, T + (5 + i) * MIN));
    expect(views(snapshot([...many, NEXT_WEEK], many.map(playing))).map((v) => [v.live?.length, v.next])).toEqual([[63, '2'], [63, '2']]);
  });

  it('with nothing after it, there is no next match', () => {
    const m = today(5);
    expect(views(snapshot([m], [playing(m)])).map((v) => v.next)).toEqual([undefined, undefined]);
  });

  it('on the bundled competition too', () => {
    const KICK = Date.parse('2026-06-28T19:00:00.000Z');
    const now = new Date(KICK - 5 * MIN);
    const nation = (code: string, name: string) => ({ code, name, flag: '🏳️' });
    const tie = { id: '760486', stage: 'R32', kickoff: iso(KICK), venue: 'V', home: nation('KOR', 'South Korea'), away: nation('CAN', 'Canada'), status: 'SCHEDULED', updatedAt: iso(KICK - DAY) } as Match;
    const read = (live: Match[], fixtures: Match[] | undefined = [tie]) => {
      const v = ambientView({ updatedAt: now.toISOString(), live, liveComplete: true, degraded: false, source: 'espn', competition: 'fifa.world', fixtures } as unknown as CacheState, { now, flags: false });
      return [v.live.items.map((m) => m.id), v.next?.id === tie.id];
    };
    expect(read([playing(tie)])).toEqual([[tie.id], false]);
    expect(read([])).toEqual([[], true]);
  });

  it('on the bundled competition with no cached fixture: the bundle\'s own opening match', () => {
    const KICK = Date.parse('2026-06-11T19:00:00.000Z');
    const now = new Date(KICK - 5 * MIN);
    const read = (live: Match[]) =>
      ambientView({ updatedAt: now.toISOString(), live, liveComplete: true, degraded: false, source: 'espn', competition: 'fifa.world' } as unknown as CacheState, { now, flags: false });
    const opening = read([]).next as Match;
    expect(Date.parse(opening.kickoff)).toBe(KICK);
    const view = read([playing(opening)]);
    expect(view.live.items.map((m) => m.id)).toEqual([opening.id]);
    expect(view.next?.id).not.toBe(opening.id);
    expect(Date.parse(view.next?.kickoff ?? '')).toBeGreaterThan(KICK);
  });
});

describe('a match `live` does not list can be the next one, as before', () => {
  it('nothing live: the countdown and `next` name it', () => {
    expect(views(snapshot([today(5), NEXT_WEEK]))).toEqual(both('⚽ LIV vs TOT in 5m', [], '1'));
  });

  it('called off and moved: its old live record hides it only while the view still lists that record', () => {
    const old = playing(fixture('1', LIV, TOT, T - 60 * MIN));
    for (const moved of [10 * MIN, DAY]) {
      const m = fixture('1', LIV, TOT, T + moved);
      expect(views(snapshot([m, NEXT_WEEK], [old], 1)).map((v) => v.next)).toEqual(['2', '2']);
      for (const age of [6, 21, 60, 24 * 60]) {
        expect(views(snapshot([m, NEXT_WEEK], [old], age)).map((v) => [v.live, v.next]), `read ${age} minutes ago`).toEqual([[[], '1'], [[], '1']]);
      }
    }
  });

  it('an extra team\'s entry asks its own list, not the main competition\'s', () => {
    const m = today(5);
    const view = ambientView(snapshot([], [playing(fixture('1', MCI, EVE, T))]), { ...OFF, competition: 'ger.1', also: alsoSpurs(snapshot([m, NEXT_WEEK])) });
    expect(view.live.items.map((x) => x.id)).toEqual(['1']);
    expect(view.also?.[0]?.next?.id).toBe('1');
  });
});
