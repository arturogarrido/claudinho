/**
 * F5 Batch 2 adapter hardening: typed provider errors (throttle vs blip),
 * the never-cache-a-transient-failure rule on the group map, the shared
 * standings fetch, the versioned User-Agent, and the bundle-derived knockout
 * window (parity-pinned against the former hardcoded literals).
 */
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_COOLDOWN_MS, EspnAdapter, ProviderError } from '../src/adapters/espn';
import { getStandings, knockoutWindow, knockoutWindowOf } from '../src/live';
import type { Match } from '../src/types';
import { namedFeed } from './named-feed';


const STANDINGS = {
  children: [
    {
      name: 'Group A',
      standings: {
        entries: [
          {
            team: { abbreviation: 'MEX', displayName: 'Mexico' },
            stats: [
              { name: 'gamesPlayed', value: 1 },
              { name: 'wins', value: 1 },
              { name: 'ties', value: 0 },
              { name: 'losses', value: 0 },
              { name: 'pointsFor', value: 2 },
              { name: 'pointsAgainst', value: 0 },
              { name: 'pointDifferential', value: 2 },
              { name: 'points', value: 3 },
              { name: 'rank', value: 1 },
            ],
          },
        ],
      },
    },
  ],
};

const BAD_GROUP_B = {
  name: 'Group B',
  standings: {
    entries: [
      {
        team: { id: 'bad', abbreviation: 'BAD', displayName: 'Bad Row' },
        stats: [],
      },
    ],
  },
};

const GROUP_B = {
  name: 'Group B',
  standings: {
    entries: [
      {
        team: { id: 'can', abbreviation: 'CAN', displayName: 'Canada' },
        stats: [
          { name: 'gamesPlayed', value: 1 },
          { name: 'wins', value: 1 },
          { name: 'ties', value: 0 },
          { name: 'losses', value: 0 },
          { name: 'pointsFor', value: 1 },
          { name: 'pointsAgainst', value: 0 },
          { name: 'pointDifferential', value: 1 },
          { name: 'points', value: 3 },
          { name: 'rank', value: 1 },
        ],
      },
    ],
  },
};

const okJson = (body: unknown) =>
  ({ ok: true, status: 200, statusText: 'OK', json: async () => body }) as unknown as Response;
const httpError = (status: number, statusText = 'err') =>
  ({ ok: false, status, statusText }) as unknown as Response;

describe('typed provider errors', () => {
  it('classifies 429/403 as throttled and records lastError', async () => {
    const adapter = new EspnAdapter({
      fetchImpl: namedFeed(async () => httpError(429, 'Too Many Requests')),
    });
    await expect(adapter.fetchStandings()).rejects.toBeInstanceOf(ProviderError);
    expect(adapter.lastError?.kind).toBe('http');
    expect(adapter.lastError?.status).toBe(429);
    expect(adapter.lastError?.throttled).toBe(true);
  });

  it('a plain 500 is http but NOT throttled', async () => {
    const adapter = new EspnAdapter({ fetchImpl: namedFeed(async () => httpError(500)) });
    await expect(adapter.fetchStandings()).rejects.toMatchObject({ kind: 'http', status: 500 });
    expect(adapter.lastError?.throttled).toBe(false);
  });

  it('an aborted request classifies as a timeout', async () => {
    const fetchImpl = namedFeed((_url: unknown, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
        );
      }));
    const adapter = new EspnAdapter({ fetchImpl, timeoutMs: 10 });
    await expect(adapter.fetchStandings()).rejects.toMatchObject({ kind: 'timeout' });
  });

  it('an unparseable body classifies as parse', async () => {
    const adapter = new EspnAdapter({
      fetchImpl: namedFeed(async () =>
        ({
          ok: true,
          status: 200,
          statusText: 'OK',
          json: async () => {
            throw new Error('bad json');
          },
        }) as unknown as Response),
    });
    await expect(adapter.fetchStandings()).rejects.toMatchObject({ kind: 'parse' });
  });

  it('lastError clears when a subsequent request starts and succeeds', async () => {
    let fail = true;
    // A 429 now arms a cooldown (audit A12), so the retry has to come AFTER the
    // window; inside it the adapter answers the retained throttle by design.
    let now = Date.parse('2026-09-15T12:00:00Z');
    const adapter = new EspnAdapter({
      fetchImpl: namedFeed(async () => (fail ? httpError(429) : okJson(STANDINGS))),
      now: () => now,
    });
    await expect(adapter.fetchStandings()).rejects.toBeInstanceOf(ProviderError);
    fail = false;
    now += DEFAULT_COOLDOWN_MS + 1;
    await adapter.fetchStandings();
    expect(adapter.lastError).toBeUndefined();
  });
});

describe('group map: never cache a transient failure (F5 ARCH-2)', () => {
  it('a failed standings fetch yields {} for THAT call, then recovers on the next', async () => {
    let calls = 0;
    const adapter = new EspnAdapter({
      fetchImpl: namedFeed(async () => {
        calls += 1;
        return calls === 1 ? httpError(500) : okJson(STANDINGS);
      }),
    });
    // First call: transient failure → empty map, but NOT pinned.
    expect(await adapter.fetchGroupMap()).toEqual({});
    // Second call: the blip passed → the real map (the old code returned {} forever).
    expect(await adapter.fetchGroupMap()).toEqual({ MEX: 'A' });
  });

  it('expires a partial successful map so omitted groups can recover', async () => {
    let now = 1_000_000;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    let calls = 0;
    const adapter = new EspnAdapter({
      fetchImpl: namedFeed(async () => {
        calls += 1;
        return okJson({
          children: calls === 1 ? [...STANDINGS.children, BAD_GROUP_B] : [...STANDINGS.children, GROUP_B],
        });
      }),
    });

    try {
      expect(await adapter.fetchGroupMap()).toEqual({ MEX: 'A' });
      now += 30_001;
      expect(await adapter.fetchGroupMap()).toEqual({ MEX: 'A', CAN: 'B' });
      expect(calls).toBe(2);
    } finally {
      clock.mockRestore();
    }
  });
});

describe('shared standings fetch (F5 PERF-4)', () => {
  it('fetchStandings + fetchGroupMap share ONE request within the TTL', async () => {
    const fetchImpl = vi.fn(async () => okJson(STANDINGS));
    const adapter = new EspnAdapter({ fetchImpl: namedFeed(fetchImpl) });
    await adapter.fetchStandings();
    await adapter.fetchGroupMap();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('a scoreboard fetch with enrichment = standings + scoreboard, and a following fetchStandings reuses the share', async () => {
    const urls: string[] = [];
    const fetchImpl = vi.fn(async (url: unknown) => {
      urls.push(String(url));
      return String(url).includes('/standings') ? okJson(STANDINGS) : okJson({ events: [] });
    });
    const adapter = new EspnAdapter({ fetchImpl: namedFeed(fetchImpl) });
    await adapter.fetchByDate('2026-07-04');
    expect(urls.filter((u) => u.includes('/standings'))).toHaveLength(1);
    expect(urls.filter((u) => u.includes('/scoreboard'))).toHaveLength(1);
    // The `bracket` shape: a standings read after the scoreboard adds NO request.
    await adapter.fetchStandings();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('a REJECTED shared fetch is not cached — the next caller retries', async () => {
    let calls = 0;
    const adapter = new EspnAdapter({
      fetchImpl: namedFeed(async () => {
        calls += 1;
        return calls === 1 ? httpError(500) : okJson(STANDINGS);
      }),
    });
    await expect(adapter.fetchStandings()).rejects.toBeInstanceOf(ProviderError);
    expect(await adapter.fetchStandings()).toHaveLength(1);
    expect(calls).toBe(2);
  });

  it('a stable partial parse is shared instead of refetched forever', async () => {
    let calls = 0;
    const adapter = new EspnAdapter({
      fetchImpl: namedFeed(async () => {
        calls += 1;
        return okJson({
          children: [...STANDINGS.children, BAD_GROUP_B],
        });
      }),
    });
    expect(await adapter.fetchStandings()).toHaveLength(1);
    expect(await adapter.fetchGroupMap()).toEqual({ MEX: 'A' });
    expect(await adapter.fetchStandings()).toHaveLength(1);
    expect(calls).toBe(1);
  });

  it('rejects standings bytes that contain no usable row', async () => {
    const adapter = new EspnAdapter({
      fetchImpl: namedFeed(async () =>
        okJson({
          children: [
            {
              name: 'Group A',
              standings: {
                entries: [
                  {
                    team: { id: '999', abbreviation: 'BAD', displayName: 'Bad Row' },
                    stats: [],
                  },
                ],
              },
            },
          ],
        })),
    });
    await expect(adapter.fetchStandings()).rejects.toMatchObject({ kind: 'parse' });
  });
});

describe('standings scope and fallback compatibility', () => {
  it('advertises bundled fallback groups only for the default World Cup base', () => {
    const bundled = [
      'A',
      'B',
      'C',
      'D',
      'E',
      'F',
      'G',
      'H',
      'I',
      'J',
      'K',
      'L',
    ];
    const defaultAdapter = new EspnAdapter();
    expect(defaultAdapter.expectedStandingsGroups).toEqual(bundled);
    expect(defaultAdapter.standingsFallbackGroups).toEqual(bundled);

    const custom = new EspnAdapter({
      baseUrl: 'https://example.test/custom-competition',
      competition: 'custom.competition',
      expectedStandingsGroups: ['A'],
    });
    expect(custom.expectedStandingsGroups).toEqual(['A']);
    expect(custom.standingsFallbackGroups).toBeUndefined();
  });

  it('never gives a custom base World Cup teams merely because its expected group is A', async () => {
    const custom = new EspnAdapter({
      baseUrl: 'https://example.test/custom-competition',
      competition: 'custom.competition',
      expectedStandingsGroups: ['A'],
      fetchImpl: namedFeed(async () => {
        throw new Error('down');
      }),
    });

    await expect(getStandings(custom, 'A')).resolves.toEqual({ tables: [], degraded: true });
  });
});

describe('request shape', () => {
  it('sends a versioned claudinho User-Agent', async () => {
    let ua: string | undefined;
    const adapter = new EspnAdapter({
      fetchImpl: namedFeed(async (_url: unknown, init?: RequestInit) => {
        ua = (init?.headers as Record<string, string>)?.['User-Agent'];
        return okJson(STANDINGS);
      }),
    });
    await adapter.fetchStandings();
    // Built artifacts inline the real version via tsup define; unbuilt runs fall
    // back to 0.0. Either way the product name + a version segment are present.
    expect(ua).toMatch(/^claudinho\/\d/);
    expect(ua).toContain('github.com/arturogarrido/claudinho');
  });
});

describe('knockout window derives from the bundle (F5 ARCH-6)', () => {
  it('matches the former hardcoded literals for the 2026 bundle (parity pin)', () => {
    // The window used to be KNOCKOUT_WINDOW_START/END = '20260628'/'20260719'.
    // Deriving from the bundled schedule must land on exactly the same span —
    // this pin proves the seam change is behavior-identical for this bundle.
    expect(knockoutWindow()).toEqual({ start: '20260628', end: '20260719' });
  });

  // The bundle is stored in kickoff order, so the parity pin cannot tell a span from "first and last": the rule
  // itself is pinned on fixtures given out of order.
  const fx = (stage: string, kickoff: string) => ({ stage, kickoff }) as unknown as Match;
  it('spans the earliest to the latest knockout day, whatever the order, as YYYYMMDD strings', () => {
    const fixtures = [
      fx('QF', '2026-07-10T19:00:00Z'),
      fx('R32', '2026-06-29T16:00:00Z'),
      fx('F', '2026-07-19T19:00:00Z'),
      fx('GROUP', '2026-06-11T19:00:00Z'), // a group match earlier than every knockout day: not in the window
      fx('R16', '2026-07-04T16:00:00Z'),
    ];
    expect(knockoutWindowOf(fixtures)).toEqual({ start: '20260629', end: '20260719' });
  });
  it('a duplicate day, a single day and no knockout day', () => {
    expect(knockoutWindowOf([fx('SF', '2026-07-14T19:00:00Z'), fx('R16', '2026-07-05T16:00:00Z'), fx('SF', '2026-07-14T23:00:00Z')])).toEqual({ start: '20260705', end: '20260714' });
    expect(knockoutWindowOf([fx('F', '2026-07-19T19:00:00Z')])).toEqual({ start: '20260719', end: '20260719' });
    expect(knockoutWindowOf([fx('GROUP', '2026-06-11T19:00:00Z')])).toBeNull();
    expect(knockoutWindowOf([])).toBeNull();
  });
});
