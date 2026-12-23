/**
 * The goal moments, 4a-i: the snapshot grows a record of play (`play.seen`, `play.finished`, each at most 64) and a
 * `lastGoal` per live record. The WHOLE snapshot stays readable: the reader refuses a file over `MAX_STATE_BYTES`
 * (the statusline's hot-path bound), so the writer bounds it. Measured on the packet's worst case (64 finished
 * records with 400-code-point labels, 64 live records with `lastGoal`, 64 seen); and a snapshot that would be over the
 * bound drops `play.finished`'s records first, then each live record's `lastGoal`, then `play`, then the far end of its
 * fixtures, and at the last everything but its stamps: no write leaves a file the reader refuses. The writer strips
 * `events` from `play.finished` as it does from every other slice.
 *
 * The labels are written in a three-byte character (U+6F22), so the code-point bound is also the byte worst case.
 */
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Match } from '@claudinho/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CACHE_VERSION, cachePath, MAX_STATE_BYTES, readState, writeState } from '../src/cache';

const NOW = Date.parse('2026-10-10T15:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();
const WIDE = '漢';
const label = (n = 400) => WIDE.repeat(n);
const team = (i: number, side: string, wide: boolean) => ({ id: `espn:${i}${side === 'home' ? 1 : 2}`, code: side === 'home' ? 'HOM' : 'AWY', name: wide ? label() : `Team ${i} ${side}` });
const record = (i: number, status: 'LIVE' | 'FT', wide: boolean): Match => ({
  id: String(1000 + i),
  stage: 'REGULAR',
  kickoff: iso(NOW - 60 * 60_000),
  venue: wide ? label() : 'Stadium',
  home: team(i, 'home', wide),
  away: team(i, 'away', wide),
  status,
  ...(status === 'LIVE' ? { minute: 60 } : {}),
  score: { home: 1, away: 2 },
  updatedAt: iso(NOW),
});
const goal = (player: string) => ({ type: 'GOAL', minute: 59, side: 'away', teamCode: 'AWY', player });
const lives = (n: number, wide: boolean, player: string | undefined) =>
  Array.from({ length: n }, (_, i) => ({ ...record(i, 'LIVE', wide), ...(player === undefined ? {} : { lastGoal: goal(player) }) }));
const seen = (n: number) => Array.from({ length: n }, (_, i) => ({ id: String(5000 + i), at: iso(NOW - 60_000) }));
const finished = (n: number, wide: boolean) => Array.from({ length: n }, (_, i) => ({ match: record(100 + i, 'FT', wide), at: iso(NOW - 60_000) }));
const base = (live: unknown[], extra: object = {}) => ({
  updatedAt: iso(NOW),
  live,
  liveComplete: true,
  degraded: false,
  source: 'espn',
  competition: 'eng.1',
  ...extra,
});
/** The serialized size of a snapshot as the writer stamps it. */
const bytesOf = (s: object) => Buffer.byteLength(JSON.stringify({ ...s, version: CACHE_VERSION }), 'utf8');
/** One display fixture whose venue pads the snapshot (without `play`) to exactly `target` bytes. */
const padTo = (s: object, target: number) => {
  const stub = { ...record(9000, 'FT', false), venue: '' };
  const without = bytesOf({ ...s, fixtures: [stub] });
  return { ...s, fixtures: [{ ...stub, venue: 'v'.repeat(target - without) }] };
};

let dir: string;
const ORIG = process.env.XDG_CACHE_HOME;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'claudinho-cache-bound-'));
  process.env.XDG_CACHE_HOME = dir;
});
afterEach(() => {
  if (ORIG === undefined) delete process.env.XDG_CACHE_HOME;
  else process.env.XDG_CACHE_HOME = ORIG;
  rmSync(dir, { recursive: true, force: true });
});
const file = () => cachePath('espn', 'eng.1');
const fileBytes = () => statSync(file()).size;

describe('the snapshot with play and lastGoal stays under the reader\'s bound', () => {
  it('the worst case (64 finished with 400-code-point labels, 64 live with lastGoal, 64 seen) is written whole and read back', () => {
    const state = base(lives(64, true, label()), { play: { seen: seen(64), finished: finished(64, true) } });
    expect(writeState(state as never, NOW)).toBe(true);
    expect(fileBytes()).toBeLessThan(MAX_STATE_BYTES);
    const read = readState('espn', 'eng.1') as unknown as { live: Array<Record<string, unknown>>; play?: { seen: unknown[]; finished: unknown[] } };
    expect(read, 'the reader accepts it').toBeDefined();
    expect(read.play?.finished).toHaveLength(64);
    expect(read.play?.seen).toHaveLength(64);
    expect(read.live).toHaveLength(64);
    for (const m of read.live) expect(m.lastGoal).toEqual(goal(label()));
  });

  it('over the bound: play.finished is emptied first, and the rest (seen, every lastGoal) is kept when that suffices', () => {
    // Without play the snapshot is 50 kB under the bound; 64 wide finished records (about 150 kB) put it over.
    const unpadded = base(lives(64, false, 'Bukayo Saka'));
    const padded = padTo(unpadded, MAX_STATE_BYTES - 50_000);
    const state = { ...padded, play: { seen: seen(64), finished: finished(64, true) } };
    expect(bytesOf(state), 'the fixture is over the bound as given').toBeGreaterThan(MAX_STATE_BYTES);
    expect(writeState(state as never, NOW)).toBe(true);
    expect(fileBytes()).toBeLessThanOrEqual(MAX_STATE_BYTES);
    const read = readState('espn', 'eng.1') as unknown as { live: Array<Record<string, unknown>>; play?: { seen: unknown[]; finished: unknown[] } };
    expect(read, 'the file still reads').toBeDefined();
    expect(read.play?.finished).toEqual([]);
    expect(read.play?.seen).toHaveLength(64);
    for (const m of read.live) expect(m.lastGoal).toEqual(goal('Bukayo Saka'));
  });

  it('over the bound without play.finished: each live record\'s lastGoal is dropped next, and the file still reads', () => {
    // Without play and lastGoal the snapshot is 50 kB under; 64 wide lastGoal objects (about 80 kB) put it over alone.
    const unpadded = base(lives(64, false, undefined));
    const padded = padTo(unpadded, MAX_STATE_BYTES - 50_000);
    const withGoals = { ...padded, live: lives(64, false, label()) };
    const state = { ...withGoals, play: { seen: seen(64), finished: finished(64, true) } };
    expect(bytesOf({ ...withGoals, play: { seen: seen(64), finished: [] } }), 'over even with play.finished emptied').toBeGreaterThan(MAX_STATE_BYTES);
    expect(writeState(state as never, NOW)).toBe(true);
    expect(fileBytes()).toBeLessThanOrEqual(MAX_STATE_BYTES);
    const read = readState('espn', 'eng.1') as unknown as { live: Array<Record<string, unknown>>; play?: { finished: unknown[] } };
    expect(read, 'the file still reads').toBeDefined();
    expect(read.play?.finished).toEqual([]);
    expect(read.live).toHaveLength(64);
    for (const m of read.live) expect(m.lastGoal ?? null).toBeNull();
  });

  it('a snapshot just under the bound without the new fields: they are dropped down to the pre-PR shape (play absent or empty, no lastGoal), the live and fixtures slices intact', () => {
    // Without play and without lastGoal the snapshot is within 2 kB of the bound; 64 seen ids (about 3 kB) alone put it
    // over, so emptying play.finished and dropping lastGoal is not enough: play must go too.
    const unpadded = base(lives(64, false, undefined));
    const padded = padTo(unpadded, MAX_STATE_BYTES - 1_500);
    expect(bytesOf(padded)).toBeLessThanOrEqual(MAX_STATE_BYTES);
    expect(bytesOf({ ...padded, play: { seen: seen(64), finished: [] } }), 'over with the seen ids alone').toBeGreaterThan(MAX_STATE_BYTES);
    const state = { ...padded, live: lives(64, false, 'Bukayo Saka'), play: { seen: seen(64), finished: finished(64, false) } };
    expect(writeState(state as never, NOW)).toBe(true);
    expect(fileBytes()).toBeLessThanOrEqual(MAX_STATE_BYTES);
    const read = readState('espn', 'eng.1') as unknown as { live: Array<Record<string, unknown>>; fixtures?: Array<Record<string, unknown>>; play?: { seen?: unknown[]; finished?: unknown[] } };
    expect(read, 'the file still reads').toBeDefined();
    if (read.play !== undefined) expect({ seen: read.play.seen ?? [], finished: read.play.finished ?? [] }).toEqual({ seen: [], finished: [] });
    for (const m of read.live) expect('lastGoal' in m, String(m.id)).toBe(false);
    // The slices it always held, as given (the pre-PR shape).
    expect(read.live).toEqual(unpadded.live);
    expect(read.fixtures).toEqual((padded as { fixtures: unknown[] }).fixtures);
  });

  describe('over the bound without the new fields too: the fixtures give way from their far end, and the file always reads', () => {
    type Read = { live: Match[]; liveComplete?: boolean; degraded: boolean; fixtures?: Match[]; backoffUntil?: string; fixturesAttemptedAt?: string; schedule?: Record<string, unknown> & { fixtures?: Match[] }; play?: unknown };
    const ids = (l: readonly Match[] | undefined) => l?.map((m) => m.id);
    const write = (s: object): Read => {
      expect(bytesOf(s), 'over the bound as given').toBeGreaterThan(MAX_STATE_BYTES);
      expect(writeState(s as never, NOW)).toBe(true);
      expect(fileBytes()).toBeLessThanOrEqual(MAX_STATE_BYTES);
      const read = readState('espn', 'eng.1');
      expect(read, 'the file still reads').toBeDefined();
      return read as unknown as Read;
    };
    // Labels of three-byte characters: what a cut frees is counted in bytes.
    const ahead = Array.from({ length: 6 }, (_, i) => record(200 + i, 'FT', true));
    const rows = lives(3, false, undefined);
    const one = bytesOf(base([ahead[0]])) - bytesOf(base([])) + 1; // a record and its comma
    /** A snapshot `over` bytes past the bound, padded in the first live record. */
    const past = (over: number, extra: object) => {
      const s = (n: number) => base([{ ...rows[0], note: 'x'.repeat(n) }, rows[1], rows[2]], extra);
      return s(MAX_STATE_BYTES + over - bytesOf(s(0)));
    };

    it('the schedule\'s display fixtures go from the last, as many as it takes and no more', () => {
      const schedule = { failures: 2, attemptedAt: iso(NOW), fixtures: ahead };
      for (const [over, left] of [[1, 5], [one, 5], [one + 1, 4], [5 * one, 1], [5 * one + 1, 0]] as const) {
        const read = write(past(over, { schedule }));
        expect(ids(read.schedule?.fixtures), `${over}`).toEqual(ids(ahead.slice(0, left)));
        expect(read.schedule).toEqual({ ...schedule, fixtures: ahead.slice(0, left) });
        expect(ids(read.live)).toEqual(ids(rows));
        expect(read.liveComplete).toBe(true);
      }
    });

    it('the cached fixtures next; a list that lost a record is asked for again as after a failed ask, and one that did not is not', () => {
      const both = { fixtures: ahead.slice(0, 2), fixturesUpdatedAt: iso(NOW), fixturesAttemptedAt: iso(NOW), schedule: { failures: 0, fixtures: ahead.slice(2) } };
      const first = write(past(1, both)) as Read & { fixturesUpdatedAt?: string };
      expect([ids(first.fixtures), first.fixturesUpdatedAt, first.schedule?.failures]).toEqual([ids(ahead.slice(0, 2)), iso(NOW), 1]);
      const read = write(past(4 * one + 1, both));
      expect([ids(read.schedule?.fixtures), ids(read.fixtures), ids(read.live), read.liveComplete]).toEqual([[], ids(ahead.slice(0, 1)), ids(rows), true]);
      expect([(read as { fixturesUpdatedAt?: string }).fixturesUpdatedAt, read.fixturesAttemptedAt]).toEqual([undefined, iso(NOW)]);
    });

    it('play goes before any list does, and only when emptying it was not enough', () => {
      const play = { seen: seen(64), finished: finished(2, false) };
      const full = past(0, { schedule: { failures: 0, fixtures: ahead } });
      expect(ids(write({ ...full, play }).schedule?.fixtures)).toEqual(ids(ahead));
    });

    it('a snapshot its fixtures cannot bring under keeps what paces the next ask, and claims nothing', () => {
      const stamps = { backoffUntil: iso(NOW + 60_000), fixturesAttemptedAt: iso(NOW), fixturesUpdatedAt: iso(NOW) };
      const read = write(base(rows, { ...stamps, note: 'x'.repeat(MAX_STATE_BYTES), fixtures: ahead, schedule: { failures: 3, attemptedAt: iso(NOW), complete: true, fixtures: ahead } }));
      expect(read).toEqual({ version: CACHE_VERSION, updatedAt: iso(NOW), live: [], liveComplete: false, degraded: true, source: 'espn', competition: 'eng.1', backoffUntil: stamps.backoffUntil, fixturesAttemptedAt: iso(NOW), schedule: { failures: 3, attemptedAt: iso(NOW) } });
      for (const schedule of [{ failures: 'x'.repeat(MAX_STATE_BYTES) }, { attemptedAt: 'x'.repeat(MAX_STATE_BYTES), failures: 1 }, { fixtures: 'x'.repeat(MAX_STATE_BYTES) }]) {
        const lost = write(base(rows, { schedule }));
        expect(ids(lost.live)).toEqual([]);
        // What discovery answered is lost with the rest: it is asked again as after a failure, not in an hour.
        expect(lost.schedule?.failures).toBe(1);
      }
      // A stamp that is none is what is over it: it goes, and the other stays.
      for (const [bad, good] of [['backoffUntil', 'fixturesAttemptedAt'], ['fixturesAttemptedAt', 'backoffUntil']] as const) {
        const left = write(base(rows, { [bad]: 'x'.repeat(MAX_STATE_BYTES), [good]: stamps[good] }));
        expect([left[bad], left[good]]).toEqual([undefined, stamps[good]]);
      }
    });

    it('a snapshot at the bound is written as it is', () => {
      const s = past(0, { schedule: { failures: 0, fixtures: ahead } });
      expect(writeState(s as never, NOW)).toBe(true);
      expect(readFileSync(file(), 'utf8')).toBe(JSON.stringify({ ...s, version: CACHE_VERSION }));
    });
  });

  it('the writer strips `events` from play.finished, as from every other slice', () => {
    const events = [{ type: 'GOAL', minute: 59, side: 'away', teamCode: 'AWY', player: 'Bukayo Saka' }];
    const ft = { ...record(1, 'FT', false), events };
    expect(writeState(base([], { play: { seen: [], finished: [{ match: ft, at: iso(NOW - 60_000) }] } }) as never, NOW)).toBe(true);
    const raw = JSON.parse(readFileSync(file(), 'utf8')) as { play: { finished: Array<{ match: Record<string, unknown> }> } };
    expect(raw.play.finished.map((e) => e.match.id)).toEqual(['1001']);
    expect('events' in (raw.play.finished[0]?.match ?? {})).toBe(false);
  });
});
