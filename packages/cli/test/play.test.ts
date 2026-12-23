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
  const unread = (id: string, ms: number) => ({ match: { ...rec(id, 'FT'), kickoff: 'no time' }, at: T(ms) });
  /** An entry as a writer leaves it: one that could be read keeps its status, one that could not its id alone. */
  const mark = (id: string, ms: number) => ({ match: { id, status: 'FT' }, at: T(ms) });
  const bare = (id: string, ms: number) => ({ match: { id }, at: T(ms) });
  /** The record as a writer carries it, then advanced. */
  const next = (finished: unknown[], read: PlayRead, seen: PlayState['seen'] = []) => advancePlay(playOnePerId({ seen, finished }), read, T0);
  const pair = [entry('1', [1, 0], -20 * 60_000), entry('1', [2, 0], -60_000)] as const;
  const other = entry('2', [1, 1], 0);

  it('each keeps its stamp, its place and whether it could be read; every other entry is as it was, and doing it twice changes nothing', () => {
    const odd = [null, 7, { match: null }, { match: { id: 7 }, at: 1 }];
    const live = { match: rec('1', 'LIVE'), at: T(0) };
    const once = playOnePerId({ seen: [], x: 1, finished: [pair[0], other, ...odd, unread('1', -5), live, { match: { id: '1' }, at: 5 }, pair[1], other] });
    expect(once).toEqual({
      seen: [], x: 1, finished: [mark('1', -20 * 60_000), other, ...odd, bare('1', -5), bare('1', 0), { match: { id: '1' } }, mark('1', -60_000), other],
    });
    expect(playOnePerId(once)).toEqual(once);
    for (const none of [null, 7, 'x', [], {}, { finished: 7 }]) expect(playOnePerId(none)).toEqual(none);
  });

  it('a read that decides nothing makes them one: the first believed entry that could be read, its place and its stamp', () => {
    for (const p of [[...pair, entry('1', [3, 0], 60_000)], [pair[1], pair[0]], [unread('1', -9 * 60_000), pair[1]], [pair[1], entry('1', [1, 0], -5 * 60_000)], [pair[1], unread('1', 0)]]) {
      expect(next(p, notWhole()).finished).toEqual([mark('1', -60_000)]);
    }
    expect(ids(next([unread('1', 0), pair[1], other, pair[0]], notWhole())).finished).toEqual(['1', '2']);
    expect(ids(next([unread('1', 0), other, pair[1]], notWhole())).finished).toEqual(['2', '1']);
    expect(ids(next([pair[0], other, pair[1]], notWhole())).finished).toEqual(['2', '1']);
  });

  it('a match none of whose entries can be read, or none of those believed, is dropped, as one entry nobody can read is', () => {
    for (const f of [[unread('1', 0)], [bare('1', 0)], [unread('1', 0), unread('1', -5)], [pair[0], unread('1', 0)], [entry('1', [1, 0], 60_000), unread('1', 0)], [{ match: rec('1', 'LIVE'), at: T(0) }], [mark('not an id!', 0)], [{ match: { id: '1', status: 'LIVE' }, at: T(0) }], [{ match: { id: '1', note: 'FT' }, at: T(0) }], [{ match: { id: '1', status: 'FT', note: 1 }, at: T(0) }], [null, 7, { match: null, at: T(0) }]]) {
      expect(next([...f, other], notWhole()).finished).toEqual([other]);
    }
  });

  it('an entry with its record is read as its competition\'s: a nation keeps its flag, a club has none', () => {
    const mexico = { match: { ...rec('4', 'FT'), home: { code: 'MEX', name: 'Mexico', flag: 'x' } }, at: T(0) };
    const flag = (kind: 'nation' | 'club') => advancePlay(playOnePerId({ seen: [], finished: [mexico, ...pair] }), notWhole(), T0, kind).finished[0]?.match.home?.flag;
    expect(flag('nation')).toBe('🇲🇽');
    expect(flag('club')).toBeUndefined();
  });

  it('a whole read that returns it finished gives one entry, this read\'s record, at that stamp', () => {
    const three = rec('1', 'FT', [3, 0]);
    for (const p of [pair, [unread('1', -9 * 60_000), pair[1]], [pair[1], unread('1', -9 * 60_000)]]) {
      expect(next([...p], whole([], [three])).finished).toEqual([{ match: three, at: T(-60_000) }]);
    }
  });

  it('a whole read that has it in play, or holds it neither way, drops it; a cut one keeps it', () => {
    expect(ids(next([...pair], whole([rec('1', 'LIVE')])))).toEqual({ seen: ['1'], finished: [] });
    expect(ids(next([...pair], whole([])))).toEqual({ seen: [], finished: [] });
    expect(next([...pair], whole([], [], true)).finished).toEqual([mark('1', -60_000)]);
  });

  it('a full list that gains matches loses its oldest places, and a match whose entries differ has the place of the first that could be read', () => {
    const rest = (n: number) => Array.from({ length: n }, (_, i) => entry(String(100 + i), [1, 0], -60_000));
    const [first, last] = [entry('1', [2, 0], -9 * 60_000), entry('1', [1, 0], -9 * 60_000)];
    const seen = [{ id: '8', at: T(-60_000) }, { id: '9', at: T(-60_000) }];
    const read = whole([], [rec('8', 'FT'), rec('9', 'FT'), rec('2', 'FT', [3, 0])], true);
    const twice = [first, other, ...rest(MAX_PLAY - 3), last];
    expect(twice).toHaveLength(MAX_PLAY);
    const s = next(twice, read, seen);
    expect(ids(s).finished).toEqual(['2', ...rest(MAX_PLAY - 3).map((e) => e.match.id), '8', '9']);
    expect(s.finished[0]).toEqual({ match: rec('2', 'FT', [3, 0]), at: T(0) });
    expect(ids(next([...rest(MAX_PLAY - 1), other], read, seen)).finished).toEqual([...rest(MAX_PLAY - 1).slice(2).map((e) => e.match.id), '2', '8', '9']);
  });

  it('every entry of the list is compared, past the 64 its readers examine', () => {
    const many = [...Array.from({ length: MAX_PLAY }, () => other), entry('2', [2, 2], 0)];
    expect(playOnePerId({ finished: many })).toEqual({ finished: many.map(() => mark('2', 0)) });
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
