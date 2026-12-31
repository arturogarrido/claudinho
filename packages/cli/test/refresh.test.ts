import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Match } from '@claudinho/core';
import { CACHE_VERSION, type CacheState, claimLock, readState, writeState } from '../src/cache';
import {
  inKnockoutPhase as inKnockoutPhaseFor,
  type RefreshOpts,
  refreshWanted as refreshWantedFor,
  runRefresh as runRefreshFor,
  shouldRefresh as shouldRefreshFor,
  shouldRefreshFixtures as shouldRefreshFixturesFor,
} from '../src/refresh';
import { namedFeed } from '../../core/test/named-feed';

// Since 0.11 (2.0) the refresher is TOLD its competition and never resolves one.
// These cases predate that and say it through the environment, so the helpers
// below stand in for the edge that reads it (the CLI's option resolution).
const competition = () => process.env.CLAUDINHO_COMPETITION ?? 'fifa.world';
const runRefresh = (opts: Omit<RefreshOpts, 'competition'> = {}) =>
  runRefreshFor({ competition: competition(), ...opts });
const inKnockoutPhase = (nowMs: number) => inKnockoutPhaseFor(nowMs, competition());
const shouldRefresh = (now: number, state: CacheState | undefined = readState('espn', competition())) =>
  shouldRefreshFor(now, state, competition());
const shouldRefreshFixtures = (
  now: number,
  state: CacheState | undefined = readState('espn', competition()),
) => shouldRefreshFixturesFor(now, state, competition());

// A time well outside any World Cup window (tournament starts 2026-06-11).
const PRE_WC = new Date('2026-06-04T16:00:00Z').getTime();

let dir: string;
const ORIG = process.env.CLAUDINHO_COMPETITION;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'claudinho-refresh-'));
  process.env.XDG_CACHE_HOME = dir; // empty cache → stale → would refresh if windowed
  delete process.env.CLAUDINHO_COMPETITION;
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  if (ORIG === undefined) delete process.env.CLAUDINHO_COMPETITION;
  else process.env.CLAUDINHO_COMPETITION = ORIG;
});

describe('shouldRefresh — competition-aware live window', () => {
  it('does NOT refresh outside a World Cup window (default competition)', () => {
    // No CLAUDINHO_COMPETITION → gated on the static WC schedule, which has no
    // match on 2026-06-04, so we must not poll.
    expect(shouldRefresh(PRE_WC)).toBe(false);
  });

  it('a non-default competition (e.g. friendlies) is not gated on the World Cup schedule: it has its own', () => {
    // Until 0.11 (2.6b) the gate was simply bypassed off the bundle, and a
    // stale cache refreshed around the clock. Now the competition's own
    // schedule decides: with none yet, what starts a refresher is DISCOVERY
    // (never a live read made blind), and once a discovered fixture is inside
    // its window the live trigger opens.
    process.env.CLAUDINHO_COMPETITION = 'fifa.friendly';
    expect(refreshWantedFor(PRE_WC, undefined, 'fifa.friendly')).toBe(true); // no snapshot at all
    const stale = { updatedAt: new Date(PRE_WC - 3_600_000).toISOString(), live: [], degraded: false, source: 'espn', competition: 'fifa.friendly' };
    expect(shouldRefresh(PRE_WC, stale)).toBe(false);
    expect(refreshWantedFor(PRE_WC, stale, 'fifa.friendly')).toBe(true); // discovery is due
    const at = new Date(PRE_WC - 600_000).toISOString();
    const discovered = { ...stale, schedule: { index: [{ id: '1', kickoff: new Date(PRE_WC - 60_000).toISOString(), on: true }], attemptedAt: at, updatedAt: at, failures: 0 } };
    expect(shouldRefresh(PRE_WC, discovered)).toBe(true);
    const quiet = { ...stale, schedule: { index: [], attemptedAt: at, updatedAt: at, failures: 0 } };
    expect(refreshWantedFor(PRE_WC, quiet, 'fifa.friendly')).toBe(false);
  });
});

// ESPN-shaped scoreboard: the in-play match kicked off at 04:00Z (the provider
// files it under its NEXT day bucket) plus an already-FT match from the default
// bucket. A no-date fetchLive() would return [] here; the windowed path must
// keep only the in-play match.
const SCOREBOARD = {
  day: { date: '2026-06-16' },
  events: [
    {
      id: '760431',
      date: '2026-06-17T04:00Z',
      name: 'Jordan at Austria',
      season: { year: 2026, slug: 'group-stage' },
      status: {
        type: { name: 'STATUS_IN_PROGRESS', state: 'in', completed: false },
        displayClock: "76'",
        period: 2,
      },
      competitions: [
        {
          venue: { fullName: 'Ernst-Happel-Stadion' },
          competitors: [
            { homeAway: 'home', score: '2', team: { abbreviation: 'AUT', displayName: 'Austria' } },
            { homeAway: 'away', score: '1', team: { abbreviation: 'JOR', displayName: 'Jordan' } },
          ],
        },
      ],
    },
    {
      id: '760415',
      date: '2026-06-16T19:00Z',
      name: 'Senegal at France',
      season: { year: 2026, slug: 'group-stage' },
      status: { type: { name: 'STATUS_FULL_TIME', state: 'post', completed: true } },
      competitions: [
        {
          venue: { fullName: 'MetLife Stadium' },
          competitors: [
            { homeAway: 'home', score: '3', team: { abbreviation: 'FRA', displayName: 'France' } },
            { homeAway: 'away', score: '1', team: { abbreviation: 'SEN', displayName: 'Senegal' } },
          ],
        },
      ],
    },
  ],
};

describe('runRefresh — windowed live detection (statusline regression)', () => {
  // During the AUT-JOR window. A bare fetchLive() (no-date bucket) returned [],
  // so the statusline cache read empty mid-match and showed a countdown. The
  // refresher must now window around `now` and persist the in-play match.
  const DURING = new Date('2026-06-17T05:00:00Z');

  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      namedFeed(vi.fn(async () => ({ ok: true, json: async () => SCOREBOARD }))),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('persists the adjacent-bucket live match, not an empty list', async () => {
    await runRefresh({ now: DURING, source: 'espn' });
    const state = readState('espn', 'fifa.world');
    expect(state?.degraded).toBe(false);
    // Only the in-play match — the FT one in the default bucket is filtered out.
    expect((state?.live ?? []).map((m) => m.id)).toEqual(['760431']);
    expect((state?.live ?? [])[0]?.status).toBe('LIVE');
  });

  it('preserves cached knockout fixtures across a live-only refresh', async () => {
    // Pre-seed a fresh fixtures slice + a STALE live slice, then refresh during a
    // GROUP-stage live window (not knockout phase → fixtures not refetched). The
    // live write must NOT clobber the carried-over fixtures.
    const cachedFixture: Match = {
      id: '760491',
      stage: 'R32',
      kickoff: '2026-06-30T18:00Z',
      venue: 'X',
      home: { code: 'MEX', name: 'Mexico', flag: '🇲🇽' },
      away: { code: 'ECU', name: 'Ecuador', flag: '🇪🇨' },
      status: 'SCHEDULED',
      updatedAt: '2026-06-28T00:00Z',
    };
    writeState({
      updatedAt: '2026-06-17T04:00:00Z', // stale → live will refetch
      live: [],
      degraded: false,
      source: 'espn',
      competition: 'fifa.world',
      fixtures: [cachedFixture],
      fixturesUpdatedAt: '2026-06-17T04:55:00Z',
    });
    await runRefresh({ now: DURING, source: 'espn' });
    const state = readState('espn', 'fifa.world');
    expect((state?.live ?? []).map((m) => m.id)).toEqual(['760431']); // live refreshed
    expect((state?.fixtures ?? []).map((m) => m.id)).toEqual(['760491']); // fixtures kept
  });
});

describe('runRefresh — one scoreboard request per poll on EVERY competition', () => {
  const DURING = new Date('2026-06-17T05:00:00Z');
  afterEach(() => vi.unstubAllGlobals());

  it('never issues the group-enrichment standings request off the default competition', async () => {
    // The statusline renders no group letters, so the standings request that
    // enriches them is waste. The default path already skipped it; a custom
    // competition went through the general constructor with enrichment ON —
    // two requests per poll, on the path that then polled around the clock
    // (since 0.11 it polls only when its discovered schedule says a match can
    // be in play; the first cycle here discovers, and asks no standings).
    process.env.CLAUDINHO_COMPETITION = 'fifa.friendly';
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => SCOREBOARD }));
    vi.stubGlobal('fetch', namedFeed(fetchMock));
    await runRefresh({ now: DURING, source: 'espn' });
    const urls = fetchMock.mock.calls.map((c) => String((c as unknown[])[0]));
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.every((u) => u.includes('/scoreboard'))).toBe(true);
    expect(urls.some((u) => u.includes('/standings'))).toBe(false);
    // And the slug still lands in the URL — one constructor, both concerns.
    expect(urls.every((u) => u.includes('/fifa.friendly/'))).toBe(true);
  });
});

// A SCHEDULED Round-of-32 fixture with both nations resolved (slug → R32 stage).
const KO_SCOREBOARD = {
  day: { date: '2026-06-30' },
  events: [
    {
      id: '760491',
      date: '2026-06-30T18:00Z',
      name: 'Ecuador at Mexico',
      season: { year: 2026, slug: 'round-of-32' },
      status: { type: { name: 'STATUS_SCHEDULED', state: 'pre', completed: false } },
      competitions: [
        {
          venue: { fullName: 'Estadio Banorte' },
          competitors: [
            { homeAway: 'home', score: '0', team: { abbreviation: 'MEX', displayName: 'Mexico' } },
            { homeAway: 'away', score: '0', team: { abbreviation: 'ECU', displayName: 'Ecuador' } },
          ],
        },
      ],
    },
  ],
};

describe('knockout fixtures cadence (statusline countdown across the knockouts)', () => {
  // After the group stage, the next static fixture is a knockout → knockout phase.
  const KO_NOW = new Date('2026-06-28T12:00:00Z').getTime();

  it('inKnockoutPhase / shouldRefreshFixtures gate on the phase, not a live window', () => {
    expect(inKnockoutPhase(PRE_WC)).toBe(false); // group stage hasn't even started
    expect(inKnockoutPhase(KO_NOW)).toBe(true); // next static fixture is the R32
    // Empty cache in the knockout phase → fixtures are stale → should refresh.
    expect(shouldRefreshFixtures(KO_NOW)).toBe(true);
    expect(shouldRefreshFixtures(PRE_WC)).toBe(false); // not knockout phase
  });

  it('does not chase a bundled bracket for a non-default competition', () => {
    process.env.CLAUDINHO_COMPETITION = 'fifa.friendly';
    expect(inKnockoutPhase(KO_NOW)).toBe(false);
    expect(shouldRefreshFixtures(KO_NOW)).toBe(false);
  });

  it('re-polls an EMPTY successful fetch on a SHORT TTL (boundary), long TTL once filled', () => {
    const base = {
      updatedAt: '2026-06-28T11:00:00Z',
      live: [],
      degraded: false,
      source: 'espn',
      competition: 'fifa.world',
    };
    const resolved: Match = {
      id: '760491',
      stage: 'R32',
      kickoff: '2026-06-30T18:00Z',
      venue: 'X',
      home: { code: 'MEX', name: 'Mexico', flag: '🇲🇽' },
      away: { code: 'ECU', name: 'Ecuador', flag: '🇪🇨' },
      status: 'SCHEDULED',
      updatedAt: '2026-06-28T00:00Z',
    };
    const stamp = (ms: number) => new Date(KO_NOW - ms).toISOString();
    // Empty fixtures (ESPN hasn't filed pairings) stamped 90s ago → short
    // (60s) TTL exceeded → re-poll, so the statusline can't sit on "⚽ —".
    expect(
      shouldRefreshFixtures(KO_NOW, { ...base, fixtures: [], fixturesUpdatedAt: stamp(90_000) }),
    ).toBe(true);
    // Empty, but only 30s ago → within the short TTL → don't stampede.
    expect(
      shouldRefreshFixtures(KO_NOW, { ...base, fixtures: [], fixturesUpdatedAt: stamp(30_000) }),
    ).toBe(false);
    // Once filled, the same 90s age is well within the long (15min) TTL.
    expect(
      shouldRefreshFixtures(KO_NOW, { ...base, fixtures: [resolved], fixturesUpdatedAt: stamp(90_000) }),
    ).toBe(false);
  });

  it('runRefresh caches the resolved knockout fixtures (no live match on now)', async () => {
    vi.stubGlobal(
      'fetch',
      namedFeed(vi.fn(async () => ({ ok: true, json: async () => KO_SCOREBOARD }))),
    );
    try {
      await runRefresh({ now: new Date(KO_NOW), source: 'espn' });
      const state = readState('espn', 'fifa.world');
      expect((state?.fixtures ?? []).map((m) => m.id)).toEqual(['760491']);
      expect(state?.fixtures?.[0]?.away.code).toBe('ECU');
      expect(state?.fixturesUpdatedAt).toBeTruthy();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('a FAILED fixtures fetch re-polls on the short cadence, not every lock cycle', async () => {
    // Failure keeps fixturesUpdatedAt untouched (fail-closed), which used to
    // make the next cycle retry immediately (~15s hammer for a whole outage).
    // The ATTEMPT clock now throttles retries to the same short cadence as an
    // empty result.
    const fetchSpy = vi.fn(async () => ({ ok: false, status: 500, statusText: 'oops' }));
    vi.stubGlobal('fetch', namedFeed(fetchSpy));
    try {
      await runRefresh({ now: new Date(KO_NOW), source: 'espn' }); // attempt #1 fails
      const afterFirst = fetchSpy.mock.calls.length;
      expect(afterFirst).toBeGreaterThan(0);
      expect(readState('espn', 'fifa.world')?.fixturesAttemptedAt).toBeTruthy();
      expect(readState('espn', 'fifa.world')?.fixturesUpdatedAt).toBeUndefined(); // no success stamp

      await runRefresh({ now: new Date(KO_NOW + 15_000), source: 'espn' }); // was: hammered here
      expect(fetchSpy.mock.calls.length).toBe(afterFirst);

      await runRefresh({ now: new Date(KO_NOW + 90_000), source: 'espn' }); // past 60s → retry
      expect(fetchSpy.mock.calls.length).toBeGreaterThan(afterFirst);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('runRefresh re-polls an EMPTY fixtures cache only after the short TTL', async () => {
    // ESPN hasn't filed pairings yet → empty success. No live match at 12:00, so
    // every fetch here is a fixtures fetch — count them across three cycles.
    // One ask of the knockout span is two requests: the two months it touches.
    const fetchSpy = vi.fn(async () => ({ ok: true, json: async () => ({ day: {}, events: [] }) }));
    vi.stubGlobal('fetch', namedFeed(fetchSpy));
    try {
      await runRefresh({ now: new Date(KO_NOW), source: 'espn' }); // ask #1 → empty
      expect(readState('espn', 'fifa.world')?.fixtures).toEqual([]);
      expect(fetchSpy).toHaveBeenCalledTimes(2);

      await runRefresh({ now: new Date(KO_NOW + 30_000), source: 'espn' }); // within 60s → no fetch
      expect(fetchSpy).toHaveBeenCalledTimes(2);

      await runRefresh({ now: new Date(KO_NOW + 90_000), source: 'espn' }); // past 60s → ask #2
      expect(fetchSpy).toHaveBeenCalledTimes(4);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('post-tournament: the refresher goes quiet, never a spawn loop (F5 PERF-1)', () => {
  // The day after the final: no live window ever again, no upcoming knockout.
  const POST_FINAL = new Date('2026-07-20T12:00:00Z');

  it('writes an idle snapshot ONCE with zero fetches, then never re-triggers', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', namedFeed(fetchSpy));
    try {
      // Fresh install (empty cache): nothing to fetch, but a scope-stamped
      // snapshot must still be written — the statusline spawns a refresher
      // whenever it finds NO cache, so without this write every statusline
      // tick would fork a do-nothing child forever once the tournament ends.
      await runRefresh({ now: POST_FINAL, source: 'espn' });
      const state = readState('espn', 'fifa.world');
      expect(state).toBeTruthy();
      expect(state?.live).toEqual([]);
      expect(state?.degraded).toBe(false);
      expect(fetchSpy).not.toHaveBeenCalled();

      // Second tick: the snapshot exists → plain return, no rewrite, no fetch.
      await runRefresh({ now: new Date(POST_FINAL.getTime() + 60_000), source: 'espn' });
      expect(readState('espn', 'fifa.world')?.updatedAt).toBe(state?.updatedAt);
      expect(fetchSpy).not.toHaveBeenCalled();

      // And neither hot-path trigger fires → cmdPrompt spawns nothing again.
      const later = POST_FINAL.getTime() + 60_000;
      expect(shouldRefresh(later)).toBe(false);
      expect(shouldRefreshFixtures(later)).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('unknown source on the refresher path (PR #78 review P2)', () => {
  // ARCH-10's interactive validation doesn't cover the detached refresher —
  // `CLAUDINHO_SOURCE=foo claudinho _refresh` used to poll ESPN and label the
  // cache scope with the fake source. It must fail closed instead.
  const DURING = new Date('2026-06-17T05:00:00Z'); // inside a live window

  it('never fetches, writes ONE idle degraded snapshot, and goes quiet', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', namedFeed(fetchSpy));
    try {
      await runRefresh({ now: DURING, source: 'foo' });
      expect(fetchSpy).not.toHaveBeenCalled();
      const state = readState('foo', 'fifa.world');
      expect(state?.degraded).toBe(true); // no live provider served this — never claim otherwise
      expect(state?.live).toEqual([]);
      // The default (espn) scope was never touched with mislabeled data.
      expect(readState('espn', 'fifa.world')).toBeUndefined();

      // Second cycle: the snapshot exists → plain return, still no network.
      await runRefresh({ now: new Date(DURING.getTime() + 60_000), source: 'foo' });
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(readState('foo', 'fifa.world')?.updatedAt).toBe(state?.updatedAt);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('provider backoff on 429/403 (F5 PERF-2)', () => {
  // Inside the AUT-JOR live window from the scoreboard fixture above.
  const DURING = new Date('2026-06-17T05:00:00Z');

  it('a throttled response persists a jittered backoffUntil that every trigger honors', async () => {
    const fetchSpy = vi.fn(async () => ({
      ok: false,
      status: 429,
      statusText: 'Too Many Requests',
    }));
    vi.stubGlobal('fetch', namedFeed(fetchSpy));
    try {
      await runRefresh({ now: DURING, source: 'espn' });
      const state = readState('espn', 'fifa.world');
      expect(state?.degraded).toBe(true);
      const until = Date.parse(state?.backoffUntil ?? '');
      // 5 min + up to 1 min jitter.
      expect(until - DURING.getTime()).toBeGreaterThanOrEqual(5 * 60_000);
      expect(until - DURING.getTime()).toBeLessThanOrEqual(6 * 60_000);

      // The hot-path trigger goes quiet despite a stale cache in a live window…
      const later = DURING.getTime() + 60_000;
      expect(shouldRefresh(later, state)).toBe(false);
      // …and a spawned refresher itself refuses to fetch while backed off.
      const calls = fetchSpy.mock.calls.length;
      await runRefresh({ now: new Date(later), source: 'espn' });
      expect(fetchSpy.mock.calls.length).toBe(calls);

      // After expiry the trigger resumes (still in the live window, cache stale).
      const after = DURING.getTime() + 7 * 60_000;
      expect(shouldRefresh(after, readState('espn', 'fifa.world'))).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('an ordinary failure (500) degrades WITHOUT setting a backoff', async () => {
    vi.stubGlobal(
      'fetch',
      namedFeed(vi.fn(async () => ({ ok: false, status: 500, statusText: 'oops' }))),
    );
    try {
      await runRefresh({ now: DURING, source: 'espn' });
      expect(readState('espn', 'fifa.world')?.degraded).toBe(true);
      expect(readState('espn', 'fifa.world')?.backoffUntil).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('runRefresh — publication is fenced by lock ownership (audit A10)', () => {
  const DURING = new Date('2026-06-17T05:00:00Z');
  afterEach(() => vi.unstubAllGlobals());

  it("a refresher that lost its lease mid-fetch does not overwrite its successor's snapshot", async () => {
    const successor: CacheState = {
      updatedAt: '2026-06-17T05:00:30.000Z',
      live: [],
      degraded: false,
      source: 'espn',
      competition: 'fifa.world',
      fixturesAttemptedAt: '2026-06-17T05:00:31.000Z', // the marker that must survive
    };
    vi.stubGlobal(
      'fetch',
      namedFeed(vi.fn(async () => {
        // While A is mid-fetch its lease goes stale; B reclaims the lock and publishes.
        claimLock(Date.now() + 61_000);
        writeState(successor);
        return { ok: true, json: async () => SCOREBOARD };
      })),
    );
    await runRefresh({ now: DURING, source: 'espn' });
    expect(readState('espn', 'fifa.world')).toEqual({ ...successor, version: CACHE_VERSION });
  });
});

describe('runRefresh — the persisted backoff honours Retry-After (audit A12)', () => {
  const DURING = new Date('2026-06-17T05:00:00Z');
  afterEach(() => vi.unstubAllGlobals());

  it('a 429 with Retry-After 900 persists a ~15 min backoff, not the flat 5–6 min', async () => {
    vi.stubGlobal(
      'fetch',
      namedFeed(vi.fn(async () => ({
        ok: false,
        status: 429,
        statusText: 'Too Many Requests',
        headers: { get: (k: string) => (k.toLowerCase() === 'retry-after' ? '900' : null) },
      }))),
    );
    await runRefresh({ now: DURING, source: 'espn' });
    const until = Date.parse(readState('espn', 'fifa.world')?.backoffUntil ?? '');
    expect(until - DURING.getTime()).toBeGreaterThanOrEqual(15 * 60_000);
    expect(until - DURING.getTime()).toBeLessThanOrEqual(16 * 60_000);
  });
});

describe('runRefresh — the persisted backoff is the provider\'s ABSOLUTE deadline (review P2 on #128)', () => {
  const DURING = new Date('2026-06-17T05:00:00Z');
  afterEach(() => vi.unstubAllGlobals());

  // Each cycle has a clock of its own: the World Cup's, and the one that reads a competition's schedule first.
  it.each(['fifa.world', 'eng.1'])('a slow 429 response does not have its latency subtracted from Retry-After: %s', async (slug) => {
    process.env.CLAUDINHO_COMPETITION = slug;
    // The clock and the response's own timer are one, driven by the test: a real timer may end a millisecond early
    // by the wall clock, and then the deadline is that millisecond short.
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: DURING });
    try {
      const asked = vi.fn(async () => {
        await new Promise((r) => setTimeout(r, 1200)); // the response itself took 1.2 s
        return {
          ok: false,
          status: 429,
          statusText: 'Too Many Requests',
          headers: { get: (k: string) => (k.toLowerCase() === 'retry-after' ? '900' : null) },
        };
      });
      vi.stubGlobal('fetch', namedFeed(asked));
      const refreshed = runRefresh({ now: DURING, source: 'espn', jitterMs: 0 });
      await vi.advanceTimersByTimeAsync(1200);
      await refreshed;
      // This cycle asked: a deadline an earlier one left would say nothing of it.
      expect(asked).toHaveBeenCalled();
      const until = Date.parse(readState('espn', slug)?.backoffUntil ?? '');
      // The deadline is receipt + 900 s, and the response was received 1.2 s after the refresh began.
      expect(until - DURING.getTime()).toBe(900_000 + 1200);
    } finally {
      vi.useRealTimers();
    }
  });
});
