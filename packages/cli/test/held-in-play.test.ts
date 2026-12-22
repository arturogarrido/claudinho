/**
 * A match HELD IN PLAY is never the next one. The countdown's fixture (the statusline's line, and `ambient --json`'s
 * `next`) used to ask the record of play of a fixture whose kickoff had passed, never of one still ahead, and never
 * the live list: a match that kicked off a few minutes early was the live match and the next one at once, and five
 * minutes after the last read the statusline counted down to it.
 *
 * The rule: a fixture whose kickoff is within 30 minutes, before or after, is held when its id is in the snapshot's
 * record of play, or when the snapshot's live list has it in play (as the finished list asks: a live status and a code
 * on both sides, sealed or not) and that list was read no earlier than 30 minutes before that kickoff, or when its own
 * record says it is in play (that record carries the kickoff, so it is evidence of that one). Past either
 * bound the evidence is about another day: a match called off and moved keeps its old live record until the next live
 * read, and it IS the next match.
 *
 * And while the snapshot is not fresh and whole, a held match is one to sync, before its kickoff as after it: the line
 * says so rather than counting down to next week's.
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
const NEXT_WEEK = fixture('2', MCI, TOT, T + 7 * DAY);
/** Liverpool v Tottenham, its scheduled kickoff `min` minutes from now. */
const today = (min: number) => fixture('1', LIV, TOT, T + min * MIN);
const playing = (m: Match): Match => ({ ...m, status: 'LIVE', minute: 3, score: { home: 0, away: 0 } });

/** A snapshot read `age` minutes ago. */
const snapshot = (fixtures: Match[], age = 0, over: Partial<CacheState> = {}): CacheState =>
  ({
    updatedAt: iso(T - age * MIN),
    live: [],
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
    ...over,
  }) as unknown as CacheState;
const seen = (at: number) => ({ play: { seen: [{ id: '1', at: iso(at) }], finished: [] } });
/** The refresher's continuation, as it writes one for a match it saw in play. */
const continued = (s: CacheState): CacheState => ({ ...s, schedule: { ...s.schedule, inPlayUntil: iso(T + 5 * 60 * MIN) } }) as CacheState;

const OFF = { now: NOW, defaultCompetition: false, teamKind: 'club', flags: false } as const;
const alsoSpurs = (state: CacheState): AlsoTeam[] => [{ competition: 'eng.1', team: SPURS, state, defaultCompetition: false, teamKind: 'club' }];
const EMPTY = snapshot([], 0, { competition: 'esp.1' });
/** The main competition's reading, and an extra team's beside a main one that holds nothing. */
const views = (state: CacheState) => {
  const main = ambientView(state, OFF);
  const extra = ambientView(EMPTY, { ...OFF, competition: 'esp.1', also: alsoSpurs(state) });
  expect(renderPrompt(state, OFF)).toBe(main.line);
  const also = extra.also?.[0];
  return [
    { line: main.line, next: main.next?.id, syncing: main.syncing },
    { line: extra.line, next: also?.next?.id, syncing: also?.syncing },
  ];
};
const both = (line: string, next: string, syncing = false) => [
  { line, next, syncing },
  { line, next, syncing },
];
const WEEK = '⚽ MCI vs TOT in 7d0h';
const SYNCING = '⚽ LIV vs TOT live · syncing…';

describe('`next` never names a match in play', () => {
  const LINE = "⚽ LIV 0–0 TOT 3'";

  it('kicked off before its scheduled time, by the live list alone, by the record of play alone, by both', () => {
    const m = today(5);
    const list = [m, NEXT_WEEK];
    expect(views(snapshot(list, 0, { live: [playing(m)] }))).toEqual(both(LINE, '2'));
    expect(views(snapshot(list, 0, { live: [playing(m)], ...seen(T) }))).toEqual(both(LINE, '2'));
    // The record alone, its snapshot fresh and whole with nothing live: the next match is next week's.
    expect(views(snapshot(list, 0, seen(T)))).toEqual(both(WEEK, '2'));
  });

  it('after its kickoff, in the live list and not in the record of play (an older CLI\'s snapshot)', () => {
    const m = today(-7);
    expect(views(snapshot([m, NEXT_WEEK], 0, { live: [playing(m)] }))).toEqual(both(LINE, '2'));
  });

  it('a live record nobody can seal still holds its match', () => {
    const m = today(5);
    const refused = { ...playing(m), kickoff: 'not a time' } as Match;
    const [main, extra] = views(snapshot([m, NEXT_WEEK], 0, { live: [refused] }));
    expect([main?.next, extra?.next]).toEqual(['2', '2']);
  });

  it('the schedule\'s own record says it is in play, and nothing else does yet: held, inside the same 30 minutes', () => {
    for (const status of ['LIVE', 'HT'] as const) {
      const m = (min: number) => ({ ...playing(today(min)), status }) as Match;
      expect(views(snapshot([m(5), NEXT_WEEK])), status).toEqual(both(WEEK, '2'));
      expect(views(continued(snapshot([m(5), NEXT_WEEK], 10))), status).toEqual(both(SYNCING, '2', true));
      expect(views(snapshot([m(31), NEXT_WEEK])).map((v) => v.next), status).toEqual(['1', '1']);
    }
  });

  it('a finished record left in the live list holds nothing', () => {
    const m = today(5);
    const [main, extra] = views(snapshot([m, NEXT_WEEK], 0, { live: [{ ...playing(m), status: 'FT', minute: undefined } as Match] }));
    expect([main?.next, extra?.next]).toEqual(['1', '1']);
  });

  it('the control: neither the list nor the record holds it, so it is the next match', () => {
    expect(views(snapshot([today(5), NEXT_WEEK]))).toEqual(both('⚽ LIV vs TOT in 5m', '1'));
  });
});

describe('the bounds: evidence of another day holds nothing', () => {
  it('30 minutes ahead is held, a minute more is not', () => {
    expect(views(snapshot([today(30), NEXT_WEEK], 0, seen(T)))).toEqual(both(WEEK, '2'));
    expect(views(snapshot([today(31), NEXT_WEEK], 0, seen(T)))).toEqual(both('⚽ LIV vs TOT in 31m', '1'));
  });

  it('called off and moved to tomorrow, the old live record still in the list: tomorrow\'s is the next match', () => {
    const old = playing(fixture('1', LIV, TOT, T - 60 * MIN));
    for (const age of [0, 10, 60, 24 * 60]) {
      const [main, extra] = views(snapshot([fixture('1', LIV, TOT, T + DAY), NEXT_WEEK], age, { live: [old] }));
      expect([main?.next, extra?.next], `read ${age} minutes ago`).toEqual(['1', '1']);
    }
  });

  it('the same, minutes before the new kickoff: the list was read before that match could have started, so it counts down', () => {
    const m = today(10);
    const old = playing(fixture('1', LIV, TOT, T - DAY));
    expect(views(snapshot([m, NEXT_WEEK], 24 * 60, { live: [old] }))).toEqual(both('⚽ LIV vs TOT in 10m', '1'));
    // The bound: read exactly 30 minutes before the kickoff (20 minutes ago) it holds, a minute earlier it does not.
    expect(views(continued(snapshot([m, NEXT_WEEK], 20, { live: [old] })))).toEqual(both(SYNCING, '2', true));
    expect(views(snapshot([m, NEXT_WEEK], 21, { live: [old] }))).toEqual(both('⚽ LIV vs TOT in 10m', '1'));
  });

  it('a snapshot stamped in the future is not believed, and its live list holds nothing', () => {
    const m = today(5);
    const [main, extra] = views(snapshot([m, NEXT_WEEK], -60, { live: [playing(m)] }));
    expect([main?.next, extra?.next]).toEqual(['1', '1']);
  });

  it('the first 512 live records are read, no more', () => {
    const m = today(5);
    const pad = (n: number) => Array.from({ length: n }, (_, i) => ({ ...playing(fixture(String(5000 + i), MCI, EVE, T)), status: 'FT' }) as Match);
    const next = (n: number) => views(snapshot([m, NEXT_WEEK], 0, { live: [...pad(n), playing(m)] })).map((v) => v.next);
    expect(next(511)).toEqual(['2', '2']);
    expect(next(512)).toEqual(['1', '1']);
  });
});

describe('a held match on a snapshot that is not fresh and whole: syncing, never next week\'s countdown', () => {
  it('kicked off early, last read ten minutes ago: the line names it as one to sync, for an extra team too', () => {
    const m = today(5);
    const s = continued(snapshot([m, NEXT_WEEK], 10, { live: [playing(m)], ...seen(T - 10 * MIN) }));
    expect(views(s)).toEqual(both(SYNCING, '2', true));
  });

  it('a degraded snapshot a minute old: the same', () => {
    const m = today(5);
    expect(views(continued(snapshot([m, NEXT_WEEK], 1, { degraded: true, ...seen(T - 1 * MIN) })))).toEqual(both(SYNCING, '2', true));
  });

  it('the control: nothing holds it, so an old snapshot counts down to it', () => {
    expect(views(snapshot([today(5), NEXT_WEEK], 10))).toEqual(both('⚽ LIV vs TOT in 5m', '1'));
  });

  it('on the bundled competition: a tie seen in play before its kickoff', () => {
    const KICK = Date.parse('2026-06-28T19:00:00.000Z');
    const now = new Date(KICK - 5 * MIN);
    const nation = (code: string, name: string) => ({ code, name, flag: '🏳️' });
    const tie = { id: '760486', stage: 'R32', kickoff: iso(KICK), venue: 'V', home: nation('KOR', 'South Korea'), away: nation('CAN', 'Canada'), status: 'SCHEDULED', updatedAt: iso(KICK - DAY) } as Match;
    const at = (age: number, over: Partial<CacheState>) =>
      ({ updatedAt: iso(now.getTime() - age * MIN), live: [], liveComplete: true, degraded: false, source: 'espn', competition: 'fifa.world', fixtures: [tie], ...over }) as unknown as CacheState;
    const play = { seen: [{ id: tie.id, at: iso(now.getTime() - 10 * MIN) }], finished: [] };
    const read = (s: CacheState) => {
      const v = ambientView(s, { now, flags: false });
      return [v.line, v.syncing, v.next?.id === tie.id];
    };
    expect(read(at(10, { play }))).toEqual(['⚽ KOR vs CAN live · syncing…', true, false]);
    expect(read(at(10, {}))).toEqual(['⚽ KOR vs CAN in 5m', false, true]);
  });
});
