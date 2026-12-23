/**
 * The goal moments, 4a-i: the refresher's record of play (`advancePlay`, `packages/cli/src/play.ts`), the evidence a
 * full-time toast is said from. Full time is a match the refresher SAW in play that a whole read then returns
 * finished; absence never means full time. The record survives a failed, degraded or partial read; a finished entry
 * keeps the time it was first seen finished; a cap that truncated the finished list never decides that a match is gone.
 */
import type { Match } from '@claudinho/core';
import { describe, expect, it } from 'vitest';
import { advancePlay, FINISHED_TTL_MS, MAX_PLAY, type PlayRead, type PlayState, playOnePerId, playRecordIds, playSeenIds, SEEN_TTL_MS } from '../src/play';

const T0 = new Date('2026-10-14T19:00:00Z');
const at = (ms: number) => new Date(T0.getTime() + ms);
const LAS = { code: 'LAS', name: 'LASK Linz', id: 'espn:2789' };
const LIV = { code: 'LIV', name: 'Liverpool', id: 'espn:364' };
const rec = (id: string, status: Match['status'], score: [number, number] = [0, 1]): Match => ({
  id,
  stage: 'LEAGUE',
  kickoff: '2026-10-14T16:45:00.000Z',
  venue: 'Raiffeisen Arena',
  home: LAS,
  away: LIV,
  status,
  score: { home: score[0], away: score[1] },
  updatedAt: T0.toISOString(),
});
const whole = (matches: Match[], finished: Match[] = [], truncated = false): PlayRead => ({ whole: true, matches, finished, finishedTruncated: truncated });
const notWhole = (matches: Match[] = [], finished: Match[] = []): PlayRead => ({ whole: false, matches, finished, finishedTruncated: false });
const EMPTY: PlayState = { seen: [], finished: [] };
const ids = (s: PlayState) => ({ seen: s.seen.map((e) => e.id), finished: s.finished.map((e) => e.match.id) });

describe('advancePlay on a whole read', () => {
  it('a match in play is seen, with the time of this read', () => {
    const s = advancePlay(EMPTY, whole([rec('1', 'LIVE')]), T0);
    expect(s.seen).toEqual([{ id: '1', at: T0.toISOString() }]);
    expect(s.finished).toEqual([]);
  });

  it('a seen match the read returns finished moves to finished, with this read\'s record and time', () => {
    const seen = advancePlay(EMPTY, whole([rec('1', 'LIVE')]), T0);
    const s = advancePlay(seen, whole([], [rec('1', 'FT', [3, 6])]), at(60_000));
    expect(ids(s)).toEqual({ seen: [], finished: ['1'] });
    expect(s.finished[0]?.at).toBe(at(60_000).toISOString());
    expect(s.finished[0]?.match.score).toEqual({ home: 3, away: 6 });
  });

  it('a finished match the refresher never saw in play is NOT full time (no prior evidence)', () => {
    const s = advancePlay(EMPTY, whole([], [rec('9', 'FT')]), T0);
    expect(ids(s)).toEqual({ seen: [], finished: [] });
  });

  it('an already finished match read finished again keeps its first time and takes the newer record', () => {
    let s = advancePlay(EMPTY, whole([rec('1', 'LIVE')]), T0);
    s = advancePlay(s, whole([], [rec('1', 'FT', [2, 1])]), at(60_000));
    s = advancePlay(s, whole([], [rec('1', 'FT', [1, 1])]), at(120_000));
    expect(s.finished[0]?.at).toBe(at(60_000).toISOString());
    expect(s.finished[0]?.match.score).toEqual({ home: 1, away: 1 });
  });

  it('a finished match a whole read has in play again goes back to seen', () => {
    let s = advancePlay(EMPTY, whole([rec('1', 'LIVE')]), T0);
    s = advancePlay(s, whole([], [rec('1', 'FT')]), at(60_000));
    s = advancePlay(s, whole([rec('1', 'LIVE')]), at(120_000));
    expect(ids(s)).toEqual({ seen: ['1'], finished: [] });
  });

  it('a seen match a whole, untruncated read holds neither in play nor finished is dropped, with nothing said', () => {
    const seen = advancePlay(EMPTY, whole([rec('1', 'LIVE')]), T0);
    expect(ids(advancePlay(seen, whole([]), at(60_000)))).toEqual({ seen: [], finished: [] });
  });

  it('a truncated finished list never decides absence: the seen match stays seen', () => {
    const seen = advancePlay(EMPTY, whole([rec('1', 'LIVE')]), T0);
    expect(ids(advancePlay(seen, whole([], [rec('2', 'FT')], true), at(60_000)))).toEqual({ seen: ['1'], finished: [] });
  });

  it('a finished entry is kept, record and time, when a whole read\'s finished list is truncated without it', () => {
    let s = advancePlay(EMPTY, whole([rec('1', 'LIVE')]), T0);
    s = advancePlay(s, whole([], [rec('1', 'FT', [3, 6])]), at(60_000));
    s = advancePlay(s, whole([], [rec('2', 'FT')], true), at(120_000));
    expect(ids(s)).toEqual({ seen: [], finished: ['1'] });
    expect(s.finished[0]?.at).toBe(at(60_000).toISOString());
    expect(s.finished[0]?.match.score).toEqual({ home: 3, away: 6 });
  });

  it('a finished entry is dropped when a whole, untruncated read holds it neither in play nor finished', () => {
    let s = advancePlay(EMPTY, whole([rec('1', 'LIVE')]), T0);
    s = advancePlay(s, whole([], [rec('1', 'FT', [3, 6])]), at(60_000));
    expect(ids(advancePlay(s, whole([], [rec('2', 'FT')]), at(120_000)))).toEqual({ seen: [], finished: [] });
    expect(ids(advancePlay(s, whole([]), at(120_000)))).toEqual({ seen: [], finished: [] });
  });
});

describe('advancePlay on a read that is not whole (failed, degraded, partial)', () => {
  it('keeps the record as it was: a failed read between in play and full time loses nothing', () => {
    let s = advancePlay(EMPTY, whole([rec('1', 'LIVE')]), T0);
    s = advancePlay(s, notWhole(), at(15_000));
    expect(ids(s)).toEqual({ seen: ['1'], finished: [] });
    s = advancePlay(s, whole([], [rec('1', 'FT', [3, 6])]), at(30_000));
    expect(ids(s)).toEqual({ seen: [], finished: ['1'] });
  });

  it('decides nothing from what a partial read holds, in play or finished', () => {
    const s = advancePlay(EMPTY, notWhole([rec('1', 'LIVE')], [rec('2', 'FT')]), T0);
    expect(ids(s)).toEqual({ seen: [], finished: [] });
  });
});

describe('two finished entries of one match that differ (a damaged file)', () => {
  const T = (ms: number) => at(ms).toISOString();
  const entry = (id: string, score: [number, number], ms: number) => ({ match: rec(id, 'FT', score), at: T(ms) });
  /** The record as a writer carries it, then advanced. */
  const next = (finished: unknown[], read: PlayRead, seen: PlayState['seen'] = []) => advancePlay(playOnePerId({ seen, finished }), read, T0);
  const pair = [entry('1', [1, 0], -20 * 60_000), entry('1', [2, 0], -60_000)];
  const other = entry('2', [1, 1], 0);

  it('each keeps its id, its stamp and its place; every other entry is as it was', () => {
    const odd = [null, 7, { match: null }, { match: { id: 7 }, at: 1 }];
    expect(playOnePerId({ seen: [], x: 1, finished: [pair[0], other, ...odd, pair[1], other] })).toEqual({
      seen: [], x: 1, finished: [{ match: { id: '1' }, at: pair[0]?.at }, other, ...odd, { match: { id: '1' }, at: pair[1]?.at }, other],
    });
    for (const none of [null, 7, 'x', [], {}, { finished: 7 }]) expect(playOnePerId(none)).toEqual(none);
  });

  it('a read that decides nothing makes them one, at the latest stamp believed, in the place of the last', () => {
    for (const p of [[...pair, entry('1', [3, 0], 60_000)], [pair[1], pair[0]], [entry('1', [1, 0], -5 * 60_000), pair[1]], [pair[1], entry('1', [1, 0], -5 * 60_000)]]) {
      expect(next(p, notWhole()).finished).toEqual([{ match: { id: '1' }, at: pair[1]?.at }]);
    }
    const place = next([pair[1], other, entry('1', [1, 0], -5 * 60_000), pair[0]], notWhole());
    expect(ids(place).finished).toEqual(['2', '1']);
  });

  it('an entry nobody can list still says its match was played, until it expires; one that names no id says nothing', () => {
    const unread = { match: { ...rec('1', 'FT'), kickoff: 'no time' }, at: T(-60_000) };
    const live = { match: rec('3', 'LIVE'), at: T(-60_000) };
    const s = next([unread, live, { match: { id: 'not an id!' }, at: T(0) }, { match: { id: '5' } }, { match: { id: '6' }, at: T(-11 * 60_000) }], notWhole());
    expect(s.finished).toEqual([{ match: { id: '1' }, at: T(-60_000) }, { match: { id: '3' }, at: T(-60_000) }]);
    expect(playRecordIds(s, T0.getTime())).toEqual(new Set(['1', '3']));
  });

  it('a whole read that returns it finished gives one entry, this read\'s record, for as long as the entries said it was played', () => {
    const three = rec('1', 'FT', [3, 0]);
    for (const p of [pair, [{ match: { id: '1' }, at: T(-9 * 60_000) }, pair[1]], [pair[1], { match: { id: '1' }, at: T(-9 * 60_000) }]]) {
      expect(next(p, whole([], [three])).finished).toEqual([{ match: three, at: pair[1]?.at }]);
    }
  });

  it('a whole read that has it in play, or holds it neither way, drops it', () => {
    expect(ids(next(pair, whole([rec('1', 'LIVE')])))).toEqual({ seen: ['1'], finished: [] });
    expect(ids(next(pair, whole([])))).toEqual({ seen: [], finished: [] });
  });

  it('a match also in `seen` keeps that entry: a whole read confirms it as it does any seen match, a cut one keeps both', () => {
    const seen = [{ id: '1', at: T(-30_000) }];
    const three = rec('1', 'FT', [3, 0]);
    for (const p of [pair, [{ match: { id: '1' }, at: T(-9 * 60_000) }]]) {
      expect(next(p, whole([], [three]), seen)).toEqual({ seen: [], finished: [{ match: three, at: T(0) }] });
      expect(next(p, whole([], [three], true), seen)).toEqual({ seen: [], finished: [{ match: three, at: T(0) }] });
      expect(ids(next(p, whole([], [], true), seen))).toEqual({ seen: ['1'], finished: ['1'] });
      expect(ids(next(p, whole([]), seen))).toEqual({ seen: [], finished: [] });
      expect(ids(next(p, whole([rec('1', 'LIVE')]), seen))).toEqual({ seen: ['1'], finished: [] });
    }
  });

  it('a finished match with its record keeps its first time, in `seen` too or not', () => {
    const three = rec('2', 'FT', [3, 0]);
    expect(next([entry('2', [1, 1], -60_000)], whole([], [three]), [{ id: '2', at: T(0) }]).finished).toEqual([{ match: three, at: T(-60_000) }]);
  });

  it('every entry of the list is compared, past the 64 its readers examine', () => {
    const many = [...Array.from({ length: MAX_PLAY }, () => other), entry('2', [2, 2], 0)];
    expect(playOnePerId({ finished: many })).toEqual({ finished: many.map(() => ({ match: { id: '2' }, at: T(0) })) });
  });

  it('it takes one of the 64 places, the last of its entries\': a full list that gains a match loses its oldest', () => {
    const rest = Array.from({ length: MAX_PLAY - 2 }, (_, i) => entry(String(100 + i), [1, 0], -8 * 60_000));
    const s = next([pair[0], ...rest, pair[1]], whole([], [rec('9', 'FT')], true), [{ id: '9', at: T(-60_000) }]);
    expect(ids(s).finished).toEqual([...rest.map((e) => e.match.id), '1', '9']);
  });
});

describe('advancePlay expiry and bounds', () => {
  it('a finished entry lasts 10 minutes from its first time, on any read', () => {
    let s = advancePlay(EMPTY, whole([rec('1', 'LIVE')]), T0);
    s = advancePlay(s, whole([], [rec('1', 'FT')]), at(60_000));
    expect(FINISHED_TTL_MS).toBe(10 * 60_000);
    expect(ids(advancePlay(s, notWhole(), at(60_000 + FINISHED_TTL_MS - 1)))).toEqual({ seen: [], finished: ['1'] });
    expect(ids(advancePlay(s, notWhole(), at(60_000 + FINISHED_TTL_MS + 1)))).toEqual({ seen: [], finished: [] });
  });

  it('a seen entry lasts 6 hours from its last observation in play, a deadline of its own', () => {
    const s = advancePlay(EMPTY, whole([rec('1', 'LIVE')]), T0);
    expect(SEEN_TTL_MS).toBe(6 * 60 * 60_000);
    expect(ids(advancePlay(s, notWhole(), at(SEEN_TTL_MS - 1)))).toEqual({ seen: ['1'], finished: [] });
    expect(ids(advancePlay(s, notWhole(), at(SEEN_TTL_MS + 1)))).toEqual({ seen: [], finished: [] });
  });

  it('an entry stamped in the future is not believed', () => {
    const forged: PlayState = { seen: [{ id: '1', at: at(3_600_000).toISOString() }], finished: [{ match: rec('2', 'FT'), at: at(3_600_000).toISOString() }] };
    expect(ids(advancePlay(forged, notWhole(), T0))).toEqual({ seen: [], finished: [] });
  });

  it('each list holds at most 64 entries, the newest kept', () => {
    expect(MAX_PLAY).toBe(64);
    const many = Array.from({ length: 70 }, (_, i) => rec(`m${i}`, 'LIVE'));
    const s = advancePlay(EMPTY, whole(many), T0);
    expect(s.seen).toHaveLength(64);
  });

  it('a malformed previous state is no state (never throws)', () => {
    for (const bad of [undefined, null, 'x', { seen: 'x' }, { seen: [{ id: 3 }], finished: [{ match: null }] }]) {
      expect(() => advancePlay(bad as never, whole([rec('1', 'LIVE')]), T0)).not.toThrow();
      expect(ids(advancePlay(bad as never, whole([rec('1', 'LIVE')]), T0)).seen).toEqual(['1']);
    }
  });
});

describe('playSeenIds: the seen half of the record, as an extra team\'s gate reads it', () => {
  const now = T0.getTime();
  const stamp = (ms: number) => at(ms).toISOString();
  it('the seen ids playRecordIds reads, believed by the same bounds, and no finished one', () => {
    const play = {
      seen: [{ id: '1', at: stamp(-60_000) }, { id: '2', at: stamp(60_000) }, { id: '3', at: stamp(-SEEN_TTL_MS) }, { id: 'not an id!', at: stamp(-60_000) }, null, 'x', { id: '4', at: stamp(-SEEN_TTL_MS + 1) }],
      finished: [{ match: rec('5', 'FT'), at: stamp(-60_000) }],
    };
    expect([...playSeenIds(play, now)]).toEqual(['1', '4']);
    expect([...playRecordIds(play, now)]).toEqual(['1', '4', '5']);
  });
  it('bounded before any per-entry work; nothing from what is not a record', () => {
    const seen = Array.from({ length: MAX_PLAY + 1 }, (_, i) => ({ id: String(i), at: stamp(-60_000) }));
    expect(playSeenIds({ seen, finished: [] }, now).size).toBe(MAX_PLAY);
    expect(playSeenIds({ seen, finished: [] }, now).has(String(MAX_PLAY))).toBe(false);
    for (const bad of [undefined, null, [], 'x', { seen: 'x' }]) expect(playSeenIds(bad, now).size).toBe(0);
  });
});
