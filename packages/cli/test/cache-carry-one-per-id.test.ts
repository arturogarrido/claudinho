/**
 * What a writer CARRIES of a snapshot that lists one match more than once. The readers name no match whose records
 * differ (`cache-one-per-id.test.ts`, `cache-fixtures-one-per-id.test.ts`); a writer that reads the snapshot, keeps
 * its lists and writes them again must not turn such a pair into one record a reader then names. Three things did:
 * a partial knockout answer, which dropped the copy whose kickoff had passed and kept the other; the record of play,
 * which kept the first of two finished entries it believed; and the write itself, which strips `events` and writes a
 * number JSON has no form for as `null`, so two records that differed there alone came back equal.
 *
 * The rule (`carriedState`): the lists are read as they are in the file, whole; equal records of an id are one, an id
 * whose records differ is carried by none, a live list that lost one is not whole, and a match whose finished entries
 * differ is still known to have been in play. Every writer that carries is
 * driven here: the two refresh lanes and the throttle a command writes.
 */
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { allFixtures, type Match, type ProviderAdapter } from '@claudinho/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ambientView } from '../src/ambient';
import { CACHE_VERSION, type CacheState, cachePath, readState } from '../src/cache';
import { carriedState } from '../src/carry';
import { playRecordIds } from '../src/play';
import { withPersistedBackoff } from '../src/providerBackoff';
import { runRefresh } from '../src/refresh';
import { liveRecordsFromCache, sealFixtures } from '../src/statusline';

const WC = 'fifa.world';
const EPL = 'eng.1';
const MIN = 60_000;
/** A semi-final day: the knockout lane is asked. */
const NOW = Date.parse('2026-07-14T19:30:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();
const YEAR = { year: 2026, label: '2026 FIFA World Cup' };

const FRA = { id: 'espn:478', code: 'FRA', name: 'France', flag: '🇫🇷' };
const BRA = { id: 'espn:205', code: 'BRA', name: 'Brazil', flag: '🇧🇷' };
const third: Match = { ...(allFixtures().find((m) => m.stage === '3P') as Match), home: FRA, away: BRA };
/** A tie that has kicked off, under an id of its own. */
const past = (i: number): Match => ({ ...third, id: String(900000 + i), kickoff: iso(NOW - 30 * MIN) });

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'claudinho-carry-'));
  vi.stubEnv('XDG_CACHE_HOME', dir);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

/** The file as someone left it: written as text, so nothing is stripped on the way in. `"@1e400"` is the number. */
function seed(over: Record<string, unknown>, competition = WC): void {
  const path = cachePath('espn', competition);
  rmSync(dirname(path), { recursive: true, force: true }); // no lock, note or record of an earlier case
  mkdirSync(dirname(path), { recursive: true });
  const state = { version: CACHE_VERSION, updatedAt: iso(NOW), live: [], liveComplete: true, degraded: false, source: 'espn', competition, ...over };
  writeFileSync(path, JSON.stringify(state).replaceAll('"@1e400"', '1e400'));
}
/** A knockout slice that is due. */
const slice = (fixtures: unknown[]) => ({ fixtures, fixturesUpdatedAt: iso(NOW - 20 * MIN), fixturesAttemptedAt: iso(NOW - 20 * MIN), season: YEAR, fixturesSeason: YEAR });

const raw = (id: string, date: string, slug: string, type: { name: string; state: string }) => ({
  id,
  date,
  season: { slug },
  status: { type },
  competitions: [
    {
      competitors: [
        { homeAway: 'home', team: { id: '164', abbreviation: 'ESP', displayName: 'Spain' } },
        { homeAway: 'away', team: { id: '202', abbreviation: 'ARG', displayName: 'Argentina' } },
      ],
    },
  ],
});
const FINAL = raw('760517', '2026-07-19T19:00Z', 'final', { name: 'STATUS_SCHEDULED', state: 'pre' });
/** A record the parser refuses: the answer that holds it is not whole. */
const REFUSED = raw('760599', '2026-07-16T19:00Z', 'semifinals', { name: 'STATUS_SOMETHING_NEW', state: 'limbo' });
const answers = (season: unknown) =>
  vi.stubGlobal('fetch', async (url: unknown) =>
    new Response(JSON.stringify({ leagues: [season ? { season } : {}], events: /dates=202607(&|$)/.test(String(url)) ? [FINAL, REFUSED] : [] }), { status: 200 }),
  );
const SEASON = { year: 2026, displayName: '2026 FIFA World Cup', startDate: '2026-06-11T04:00Z', endDate: '2026-12-31T04:59Z' };
const failing = () => vi.stubGlobal('fetch', async () => new Response('no', { status: 500 }));
const cycle = (competition = WC) => runRefresh({ source: 'espn', competition, now: new Date(NOW), jitterMs: 0 });
/** A command that meets a throttle writes its deadline into the snapshot, every list carried. */
async function throttle(competition = WC): Promise<void> {
  const met = { name: 'espn', competition, capabilities: { push: false, latencyHintSec: 0 }, cooldownUntil: undefined as number | undefined, fetchByDate: async () => [], fetchLive: async () => [] };
  const adapter = withPersistedBackoff(met as unknown as ProviderAdapter, 'espn', new Date(NOW));
  met.cooldownUntil = NOW + 5 * MIN;
  await adapter.fetchLive();
  expect(readState('espn', competition)?.backoffUntil).toBe(iso(NOW + 5 * MIN));
}

/** Every way the knockout slice is carried: the union with a partial answer, two answers that are none, a cycle that asks only for live, a throttle. */
const CARRIERS: [string, (over: Record<string, unknown>) => Promise<unknown>][] = [
  ['a partial answer', (o) => {
    seed(o);
    answers(SEASON);
    return cycle();
  }],
  ['a partial answer with no season', (o) => {
    seed(o);
    answers(undefined);
    return cycle();
  }],
  ['a failed answer', (o) => {
    seed(o);
    failing();
    return cycle();
  }],
  ['a live read alone', (o) => {
    seed({ ...o, updatedAt: iso(NOW - MIN), fixturesUpdatedAt: iso(NOW) });
    answers(SEASON);
    return cycle();
  }],
  ['a throttle', (o) => {
    seed(o);
    return throttle();
  }],
];
const carried = () => (readState('espn', WC)?.fixtures ?? []).map((m) => m.id).filter((id) => id !== '760517');
/** Two records of the third-place tie that differ. */
const PAIRS: [string, unknown, unknown][] = [
  ['one kickoff passed', { ...third, kickoff: iso(NOW - 30 * MIN) }, third],
  ['both kickoffs ahead', third, { ...third, kickoff: iso(NOW + 60 * MIN) }],
  ['`events` alone', { ...third, events: [] }, third],
  ['a number JSON cannot write', { ...third, note: '@1e400' }, { ...third, note: null }],
  ['a kickoff that is no text', { ...third, kickoff: { toString: 0 } }, third],
];

describe('the knockout slice a writer carries', () => {
  for (const [how, carry] of CARRIERS) {
    it(`${how}: a tie whose records differ is carried by neither, in any order, and the ties beside it stay`, async () => {
      const semi = { ...third, id: '760515', kickoff: iso(NOW + 24 * 60 * MIN) };
      for (const [what, a, b] of PAIRS) {
        for (const list of [[a, b, semi], [b, semi, a], [semi, a, b]]) {
          await carry(slice(list));
          expect(carried(), what).toEqual(['760515']);
        }
      }
    });

    it(`${how}: equal records are one, and distinct ties are all carried, past the 512 a reader examines`, async () => {
      await carry(slice([third, { ...third }]));
      expect(carried()).toEqual([third.id]);
      await carry(slice([...Array.from({ length: 512 }, (_, i) => past(i)), third]));
      expect(carried()).toContain(third.id);
      expect(carried()).toHaveLength(how === 'a partial answer' ? 1 : 513);
    });

    it(`${how}: two records that differ, one past the 512 a reader examines, are carried by neither`, async () => {
      for (const n of [511, 512]) {
        const before = Array.from({ length: n }, (_, i) => past(i));
        await carry(slice([...before, third, { ...third, kickoff: iso(NOW + 60 * MIN) }]));
        expect(carried(), String(n)).not.toContain(third.id);
      }
    });
  }

  it('a tie nobody can read is not kept beside one still to be played', async () => {
    seed(slice([{ ...third, id: '760515', stage: 'NO_SUCH_STAGE' }, third]));
    answers(SEASON);
    await cycle();
    expect(readState('espn', WC)?.fixtures?.map((m) => m.id)).toEqual([third.id, '760517']);
  });

  it('a record nobody can read does not stop a good answer, and is no tie still to be played', async () => {
    // No text, no object; and three that look like a match and do not seal: no name, a day June does not have, no such stage.
    const unsealed = [{ home: { ...FRA, name: null } }, { kickoff: '2026-07-32T19:00:00.000Z' }, { stage: 'NO_SUCH_STAGE' }].map((o) => ({ ...third, ...o }));
    for (const list of [[{ ...third, kickoff: { toString: 0 } }], [null, 7, { ...third, home: null }], ...unsealed.map((m) => [m]), [unsealed[0], unsealed[0]]]) {
      seed({ ...slice(list), fixturesSeason: undefined });
      answers(SEASON);
      await cycle();
      expect(readState('espn', WC)?.fixtures?.map((m) => m.id)).toEqual(['760517']);
      expect(readState('espn', WC)?.fixturesUpdatedAt).toBe(iso(NOW));
    }
  });
});

describe('a union past what the file may hold', () => {
  it('is no answer: the slice stands, still readable, and the attempt paces the next ask', async () => {
    const held = Array.from({ length: 1_024 }, (_, i) => ({ ...third, id: String(800000 + i) }));
    seed(slice(held));
    answers(SEASON);
    await cycle();
    const state = readState('espn', WC);
    expect(state?.fixtures).toHaveLength(1_024);
    expect([state?.fixturesUpdatedAt, state?.fixturesAttemptedAt]).toEqual([iso(NOW - 20 * MIN), iso(NOW)]);
    // One fewer, and the answer fits.
    seed(slice(held.slice(1)));
    await cycle();
    expect(readState('espn', WC)?.fixtures?.map((m) => m.id)).toContain('760517');
  });
});

const TOT = { id: 'espn:367', code: 'TOT', name: 'Tottenham Hotspur' };
const LIV = { id: 'espn:364', code: 'LIV', name: 'Liverpool' };
const club = (id: string, over: Partial<Match> = {}): Match => ({ ...third, id, stage: 'REGULAR', home: LIV, away: TOT, kickoff: iso(NOW - 60 * MIN), status: 'LIVE', minute: 55, score: { home: 0, away: 0 }, ...over });
/** The next match of the followed competition's view. */
const next = (state: CacheState | undefined) => ambientView(state, { now: new Date(NOW), flags: false, defaultCompetition: false, teamKind: 'club' }).next?.id;
const listed = (state: CacheState | undefined) => liveRecordsFromCache(state, NOW, 'club').list;

describe('the live list a writer carries', () => {
  it('a match whose records differ in `events` alone is carried by neither, and the list is not whole', async () => {
    seed({ live: [{ ...club('1'), events: [] }, club('2'), club('1')] }, EPL);
    expect(listed(readState('espn', EPL)).items.map((m) => m.id)).toEqual(['2']);
    await throttle(EPL);
    const state = readState('espn', EPL);
    expect([state?.live.map((m) => m.id), state?.liveComplete]).toEqual([['2'], false]);
    expect(listed(state).items.map((m) => m.id)).toEqual(['2']);
  });

  it('equal records are one and the list stays as whole as it was; a record with no id is carried', async () => {
    for (const liveComplete of [true, false, undefined]) {
      seed({ live: [club('1'), club('2'), club('1'), { note: 1 }, { note: 1 }], liveComplete }, EPL);
      await throttle(EPL);
      const state = readState('espn', EPL);
      expect([state?.live.map((m) => m.id), state?.liveComplete]).toEqual([['1', '2', undefined, undefined], liveComplete]);
    }
  });

  it('an empty id is an id like any other: two records of it that differ go, and the ones with no id stay', async () => {
    seed({ live: [{ ...club(''), minute: 1 }, club(''), null, { note: 1 }, { id: 7 }, club('2')] }, EPL);
    await throttle(EPL);
    expect(readState('espn', EPL)?.live).toEqual([null, { note: 1 }, { id: 7 }, club('2')]);
  });

  it('a knockout refresh that reads nothing live carries it by the same rule', async () => {
    seed({ ...slice([third]), live: [{ ...club('1'), events: [] }, club('1')] });
    answers(SEASON);
    await cycle();
    expect([readState('espn', WC)?.live, readState('espn', WC)?.liveComplete]).toEqual([[], false]);
  });
});

describe('the finished matches a writer carries', () => {
  const done = (id: string, home: number, over: Partial<Match> = {}, at = NOW - MIN) => ({ match: club(id, { status: 'FT', score: { home, away: 0 }, ...over }), at: iso(at) });
  const PLAYED: [string, unknown, unknown][] = [
    ['two scores', done('1', 0), done('1', 1)],
    ['two stamps', done('1', 0), done('1', 0, {}, NOW - 2 * MIN)],
    ['one expired', done('1', 0, {}, NOW - 60 * MIN), done('1', 1)],
    ['one that does not seal', done('1', 0, { kickoff: 'not a time' }), done('1', 0)],
    ['`events` alone', done('1', 0, { events: [] }), done('1', 0)],
  ];
  const ids = () => (readState('espn', EPL)?.play?.finished ?? []).map((e) => e.match.id);
  const CYCLES: [string, () => Promise<unknown>][] = [
    ['a cycle whose reads fail', () => {
      failing();
      return cycle(EPL);
    }],
    ['a throttle', () => throttle(EPL)],
  ];
  for (const [how, carry] of CYCLES) {
    it(`${how}: a match whose entries differ is carried by neither, in any order; equal entries are one`, async () => {
      for (const [what, a, b] of PLAYED) {
        for (const finished of [[a, b, done('2', 2)], [b, done('2', 2), a]]) {
          seed({ play: { seen: [], finished } }, EPL);
          await carry();
          expect(ids(), what).toEqual(['2']);
        }
      }
      seed({ play: { seen: [], finished: [done('1', 0), done('2', 2), done('1', 0)] } }, EPL);
      await carry();
      expect(ids()).toEqual(['1', '2']);
    });
  }

  for (const [how, carry] of CYCLES) {
    it(`${how}: a match whose finished entries differ is still known to have been played: it is not the next one`, async () => {
      const due = club('1', { status: 'SCHEDULED', kickoff: iso(NOW - 5 * MIN), minute: undefined, score: undefined });
      const nextWeek = { ...due, id: '3', kickoff: iso(NOW + 7 * 24 * 60 * MIN) };
      for (const [what, a, b] of PLAYED) {
        for (const finished of [[a, b], [b, a]]) {
          seed({ play: { seen: [], finished }, schedule: { failures: 0, fixtures: [due, nextWeek] } }, EPL);
          expect(next(readState('espn', EPL)), what).toBe('3');
          await carry();
          expect(next(readState('espn', EPL)), what).toBe('3');
          expect(ids(), what).toEqual([]);
        }
      }
    });
  }

  it('its place in the record is `seen`, at the latest time believed; two expired entries leave nothing', async () => {
    const seen = () => readState('espn', EPL)?.play?.seen;
    seed({ play: { seen: [{ id: '5', at: iso(NOW) }], finished: [done('1', 0, {}, NOW - 3 * MIN), done('2', 2), done('1', 1, {}, NOW - MIN), done('1', 1, {}, NOW - 2 * MIN), done('1', 2, {}, NOW - 60 * MIN), done('1', 2, {}, NOW + MIN)] } }, EPL);
    await throttle(EPL);
    expect(seen()).toEqual([{ id: '5', at: iso(NOW) }, { id: '1', at: iso(NOW - MIN) }]);
    seed({ play: { seen: [], finished: [done('1', 0, {}, NOW - 60 * MIN), done('1', 1, {}, NOW - 61 * MIN)] } }, EPL);
    await throttle(EPL);
    expect(seen()).toEqual([]);
    // Another match seen keeps its entry, a finished one of it nobody believes or not.
    seed({ play: { seen: [{ id: '2', at: iso(NOW) }], finished: [done('1', 0), done('1', 1), done('2', 2, {}, NOW - 60 * MIN)] } }, EPL);
    await throttle(EPL);
    expect(seen()).toEqual([{ id: '2', at: iso(NOW) }, { id: '1', at: iso(NOW - MIN) }]);
    // One already seen keeps its entry; a record whose `seen` is no list gets one.
    seed({ play: { seen: [{ id: '1', at: iso(NOW - 2 * MIN) }], finished: [done('1', 0), done('1', 1)] } }, EPL);
    await throttle(EPL);
    expect(seen()).toEqual([{ id: '1', at: iso(NOW - 2 * MIN) }]);
    seed({ play: { seen: 7, finished: [done('1', 0), done('1', 1)] } }, EPL);
    await throttle(EPL);
    expect(seen()).toEqual([{ id: '1', at: iso(NOW - MIN) }]);
  });

  it('an entry past the 64 its readers examine is not carried: a write brings none into their view', async () => {
    const copies = Array.from({ length: 64 }, () => done('8', 1));
    for (const [how, carry] of CYCLES) {
      seed({ play: { seen: [], finished: [...copies, done('9', 2)] } }, EPL);
      expect([...playRecordIds(readState('espn', EPL)?.play, NOW)]).toEqual(['8']);
      await carry();
      expect(ids(), how).toEqual(['8']);
    }
  });

  it('its place is one the readers look at: past 64 entries nobody believes, and, in a full list, in place of the oldest', async () => {
    const seenIds = () => [...playRecordIds(readState('espn', EPL)?.play, NOW)];
    const full = Array.from({ length: 64 }, (_, i) => ({ id: String(100 + i), at: iso(NOW - (70 - i) * MIN) }));
    for (const [, carry] of CYCLES) {
      seed({ play: { seen: Array.from({ length: 64 }, () => null), finished: [done('1', 0), done('1', 1)] } }, EPL);
      await carry();
      expect(seenIds()).toEqual(['1']);
      const old = Array.from({ length: 63 }, (_, i) => ({ id: String(200 + i), at: iso(NOW - 7 * 60 * MIN) }));
      seed({ play: { seen: [{ id: '2', at: iso(NOW) }, ...old], finished: [done('1', 0), done('1', 1)] } }, EPL);
      await carry();
      expect(seenIds()).toEqual(['2', '1']);
      seed({ play: { seen: full, finished: [done('1', 0), done('1', 1)] } }, EPL);
      await carry();
      expect(seenIds()).toEqual([...full.slice(1).map((e) => e.id), '1']);
    }
  });

  it('a record of play that is no record of play is carried as it is by a throttle, and nothing throws', async () => {
    for (const play of [null, 7, [], { seen: [] }, { finished: 7 }, { finished: [null, 7, { match: null }] }]) {
      seed({ play }, EPL);
      await throttle(EPL);
      expect((readState('espn', EPL) as unknown as { play: unknown }).play).toEqual(play);
    }
  });
});

describe('the schedule\'s display records a writer carries', () => {
  it('a fixture whose records differ in `events` alone is carried by neither; equal ones are one', async () => {
    const f = club('1', { status: 'SCHEDULED', kickoff: iso(NOW + 60 * MIN) });
    const shown = () => sealFixtures(readState('espn', EPL)?.schedule?.fixtures, 'club').items.map((m) => m.id);
    seed({ schedule: { failures: 0, fixtures: [{ ...f, events: [] }, f, { ...f, id: '2' }] } }, EPL);
    expect(shown()).toEqual(['2']);
    await throttle(EPL);
    expect(shown()).toEqual(['2']);
    seed({ schedule: { failures: 0, fixtures: [f, { ...f }] } }, EPL);
    await throttle(EPL);
    expect(readState('espn', EPL)?.schedule?.fixtures).toHaveLength(1);
  });
});

it('a snapshot with one record per id, the kind a refresher writes, is carried byte for byte', () => {
  const finished = [{ match: club('9', { status: 'FT', score: { home: 1, away: 0 } }), at: iso(NOW - MIN) }];
  for (const over of [{}, { play: { seen: [{ id: '1', at: iso(NOW) }], finished } }, { ...slice([third, past(1)]), schedule: { failures: 0, fixtures: [club('3')] } }]) {
    seed({ live: [club('1'), club('2')], ...over });
    const state = readState('espn', WC) as CacheState;
    expect(JSON.stringify(carriedState(state, NOW))).toBe(JSON.stringify(state));
  }
});
