/**
 * What a writer CARRIES of a snapshot that lists one match more than once. The readers name no match whose records
 * differ (`cache-one-per-id.test.ts`, `cache-fixtures-one-per-id.test.ts`); a writer that reads the snapshot, keeps
 * its lists and writes them again must not turn such a pair into one record a reader then names. Three things did:
 * a partial knockout answer, which dropped the copy whose kickoff had passed and kept the other; the record of play,
 * which kept the first of two finished entries it believed; and the write itself, which strips `events` and writes a
 * number JSON has no form for as `null`, so two records that differed there alone came back equal.
 *
 * The rule (`carriedState`): the lists are read as they are in the file, whole; equal records of an id are one, an id
 * whose records differ is carried by none, and a live list that lost one is not whole. The record of play is carried
 * entry by entry instead: of a match whose finished entries differ each keeps the id and its stamp alone, so nobody
 * can list it and the entries still say it was played. Every writer that carries is driven here: the two refresh lanes and the throttle a command writes.
 */
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { allFixtures, type Match, type ProviderAdapter } from '@claudinho/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ambientView } from '../src/ambient';
import { CACHE_VERSION, type CacheState, cachePath, MAX_STATE_BYTES, readState } from '../src/cache';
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

/** The file as someone left it: written as text, so nothing is stripped on the way in. `"@1e400"` is the number, `"@nested"` 12,000 arrays one in the other. */
function seed(over: Record<string, unknown>, competition = WC): void {
  const path = cachePath('espn', competition);
  rmSync(dirname(path), { recursive: true, force: true }); // no lock, note or record of an earlier case
  mkdirSync(dirname(path), { recursive: true });
  const state = { version: CACHE_VERSION, updatedAt: iso(NOW), live: [], liveComplete: true, degraded: false, source: 'espn', competition, ...over };
  writeFileSync(path, JSON.stringify(state).replaceAll('"@1e400"', '1e400').replaceAll('"@nested"', () => `${'['.repeat(12_000)}0${']'.repeat(12_000)}`));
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
    // No text, no object; and five that no fixture reader names: no team code, an empty one, no name, a day July does not have, no such stage.
    const unsealed = [{ home: { id: FRA.id, name: FRA.name } }, { home: { ...FRA, code: '' } }, { home: { ...FRA, name: null } }, { kickoff: '2026-07-32T19:00:00.000Z' }, { stage: 'NO_SUCH_STAGE' }].map((o) => ({ ...third, ...o }));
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
/** The followed competition's view at `at`. */
const view = (state: CacheState | undefined, at = NOW) => ambientView(state, { now: new Date(at), flags: false, defaultCompetition: false, teamKind: 'club' });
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
  const state = () => readState('espn', EPL) as CacheState;
  const kept = () => state().play?.finished;
  const due = club('1', { status: 'SCHEDULED', kickoff: iso(NOW - 5 * MIN), minute: undefined, score: undefined });
  const nextWeek = { ...due, id: '3', kickoff: iso(NOW + 7 * 24 * 60 * MIN) };
  const schedule = { failures: 0, fixtures: [due, nextWeek] };
  /** What the ambient view says at `at`: the finished matches it lists, and the next one. */
  const says = (at = NOW) => {
    const v = view(state(), at);
    return [v.finished.map((m) => m.id), v.next?.id];
  };
  const CYCLES: [string, () => Promise<unknown>][] = [
    ['a cycle whose reads fail', () => {
      failing();
      return cycle(EPL);
    }],
    ['a throttle', () => throttle(EPL)],
  ];
  for (const [how, carry] of CYCLES) {
    it(`${how}: entries of one match that differ keep no score, in any order, and the readers list neither`, async () => {
      for (const [what, a, b] of PLAYED) {
        for (const finished of [[a, b, done('2', 2)], [b, done('2', 2), a]]) {
          seed({ play: { seen: [], finished }, schedule }, EPL);
          expect(says(), what).toEqual([['2'], '3']);
          for (let write = 0; write < 2; write++) {
            await carry();
            expect(says(), what).toEqual([['2'], '3']);
            const bare = finished.filter((e) => e === a || e === b).map((e) => ({ match: (e as { match: Match }).match.kickoff === 'not a time' ? { id: '1' } : { id: '1', status: 'FT' }, at: (e as { at: string }).at }));
            expect(kept()?.filter((e) => e.match.id === '1'), what).toEqual(how === 'a throttle' ? bare : [bare.find((e) => e.match.status && e.at >= iso(NOW - 9 * MIN))]);
          }
        }
      }
    });

    it(`${how}: nothing the record says of a match changes until its entries expire, whatever \`seen\` holds`, async () => {
      const full = Array.from({ length: 64 }, (_, i) => ({ id: String(100 + i), at: iso(NOW - (i + 1) * MIN) }));
      const SEEN: [string, unknown[]][] = [
        ['its old entry about to expire', [{ id: '1', at: iso(NOW - 6 * 60 * MIN + 2 * MIN) }]],
        ['a full list, the newest first', full],
        ['a full list, its own entry the oldest', [{ id: '1', at: iso(NOW - 90 * MIN) }, ...full.slice(1)]],
      ];
      for (const [what, seenBefore] of SEEN) {
        seed({ play: { seen: seenBefore, finished: [{ match: { id: '1' }, at: iso(NOW) }, done('1', 0, {}, NOW), done('1', 1, {}, NOW - 5 * MIN), done('9', 0), done('9', 1)] }, schedule }, EPL);
        const times = [0, 1, 3, 8].map((m) => NOW + m * MIN);
        const before = times.map((t) => [...playRecordIds(state().play, t)].sort());
        expect(before[3]).toContain('1');
        await carry();
        expect(times.map((t) => [...playRecordIds(state().play, t)].sort()), what).toEqual(before);
        expect(times.map((t) => says(t)[1]), what).toEqual(['3', '3', '3', '3']);
      }
    });

    it(`${how}: an entry past the 64 the readers examine does not come into their view`, async () => {
      for (const first of [Array.from({ length: 64 }, () => done('8', 1)), Array.from({ length: 64 }, () => done('8', 1, {}, NOW - 60 * MIN))]) {
        seed({ play: { seen: [], finished: [...first, done('9', 2)] }, schedule: { failures: 0, fixtures: [nextWeek] } }, EPL);
        const before = says();
        await carry();
        expect(says()).toEqual(before);
      }
    });
  }

  for (const [how, carry] of CYCLES) {
    it(`${how}: what told the entries apart costs the snapshot nothing, near the file's size bound or nested past what JSON can write`, async () => {
      const goal = (n: number) => ({ ...done('1', 1), match: { ...done('1', 1).match, events: [{ note: 'x'.repeat(n) }] } });
      const play = (n: number) => ({ play: { seen: [], finished: [done('1', 1), goal(n), done('2', 2)] }, schedule });
      seed(play(0), EPL);
      const size = readFileSync(cachePath('espn', EPL)).length;
      seed(play(MAX_STATE_BYTES - 8 - size), EPL);
      expect(readFileSync(cachePath('espn', EPL))).toHaveLength(MAX_STATE_BYTES - 8);
      expect(says()).toEqual([['2'], '3']);
      await carry();
      expect(says()).toEqual([['2'], '3']);

      seed({ play: { seen: [], finished: [done('1', 1), { ...done('1', 0), match: { ...done('1', 0).match, events: '@nested' } }, done('2', 2)] }, schedule }, EPL);
      expect(says()).toEqual([['2'], '3']);
      await carry();
      expect(says()).toEqual([['2'], '3']);
      expect(kept()?.map((e) => e.match.id)).toEqual(how === 'a throttle' ? ['1', '1', '2'] : ['1', '2']);
    });
  }

  it('the snapshot never grows by it: a stamp that is no text is left out', async () => {
    seed({ play: { seen: [], finished: [{ match: { id: '1' } }, { match: { id: '1' }, at: 5 }, { match: { id: '1' }, at: { x: '@nested' } }] } }, EPL);
    await throttle(EPL);
    expect(kept()).toEqual([{ match: { id: '1' } }, { match: { id: '1' } }, { match: { id: '1' } }]);
  });

  it('a refresh keeps nothing of a finished entry nobody can read, so it costs a readable one neither its place nor the file\'s bound', async () => {
    const good = done('2', 2);
    for (const lost of [{ match: { id: '1' }, at: iso(NOW) }, done('1', 0, { kickoff: 'not a time' }), null]) {
      const play = (n: number) => ({ play: { seen: [], finished: [lost, good] }, schedule: { ...schedule, fixtures: [{ ...due, id: '2', note: 'x'.repeat(n) }, nextWeek] } });
      seed(play(0), EPL);
      const size = readFileSync(cachePath('espn', EPL)).length;
      seed(play(MAX_STATE_BYTES - size), EPL);
      expect(readFileSync(cachePath('espn', EPL))).toHaveLength(MAX_STATE_BYTES);
      expect(says()).toEqual([['2'], '3']);
      failing();
      await cycle(EPL);
      expect(kept()).toEqual([good]);
      expect(says()).toEqual([['2'], '3']);
    }
  });

  it('a throttle writes the record as the file holds it: 65 matches stay 65', async () => {
    const finished = Array.from({ length: 65 }, (_, i) => done(String(i + 1), 1));
    seed({ play: { seen: [], finished } }, EPL);
    await throttle(EPL);
    expect(kept()).toEqual(finished);
  });

  it('entries that differ go together, once none is believed', async () => {
    seed({ play: { seen: [], finished: [done('1', 0, {}, NOW - 60 * MIN), done('1', 1, {}, NOW - 61 * MIN), done('2', 2)] } }, EPL);
    failing();
    await cycle(EPL);
    expect(kept()?.map((e) => e.match.id)).toEqual(['2']);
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
    expect(JSON.stringify(carriedState(state))).toBe(JSON.stringify(state));
  }
});

it('a schedule slice whose fixtures are no list is carried as it is, and nothing throws', () => {
  const state = { version: CACHE_VERSION, updatedAt: iso(NOW), live: [], degraded: false, source: 'espn', competition: EPL };
  for (const schedule of [{ failures: 0, fixtures: 7 }, { failures: 0 }, null, 7]) {
    expect(carriedState({ ...state, schedule } as unknown as CacheState)).toEqual({ ...state, schedule });
  }
});

it('a write that grows the snapshot past its bound still leaves one its readers accept, with the attempt that paces the next ask', async () => {
  const wide = 'A'.repeat(100);
  const ahead = (id: string) => ({ id, stage: 'REGULAR', kickoff: '2026-07-14T20:30Z', venue: 'V', home: { code: 'LIV', name: 'Liverpool' }, away: { code: 'TOT', name: 'Tottenham' }, status: 'SCHEDULED' });
  const last = { ...ahead('64'), venue: wide, city: wide, country: wide, home: { code: 'AAA', name: wide }, away: { code: 'BBB', name: 'B'.repeat(100) } };
  // The duplicate gives its place among the 64 to a longer record, and each kickoff is written longer than it was read.
  const fixtures = [...Array.from({ length: 63 }, (_, i) => ahead(String(i + 1))), ahead('1'), last];
  const file = () => readFileSync(cachePath('espn', EPL)).length;
  const put = (n: number) => seed({ live: [{ ...club('900'), note: 'x'.repeat(n) }], schedule: { failures: 0, fixtures } }, EPL);
  put(0);
  const empty = file();
  let over = 0;
  for (const spare of [0, 40, 300, 1000, 2000]) {
    put(MAX_STATE_BYTES - empty - spare);
    failing();
    await cycle(EPL);
    expect(file()).toBeLessThanOrEqual(MAX_STATE_BYTES);
    const state = readState('espn', EPL);
    expect(state?.schedule?.attemptedAt, String(spare)).toBe(iso(NOW));
    expect(state?.live.map((m) => m.id)).toEqual(['900']);
    const left = state?.schedule?.fixtures?.length ?? 0;
    expect(left).toBeGreaterThan(50);
    if (left < 64) over += 1;
  }
  expect(over).toBeGreaterThan(0);
});

it('a finished entry whose record a second read of the file would refuse does not give the match its stamp: the score read after it stays', async () => {
  const at = Date.parse('2026-06-28T19:07:00.000Z');
  const tie = allFixtures().find((m) => m.id === '760486') as Match;
  const ft = (home: number, kickoff: string) => ({ ...tie, kickoff, home: { code: 'KOR', name: 'South Korea' }, away: { code: 'CAN', name: 'Canada' }, status: 'FT', score: { home, away: 0 }, updatedAt: iso(at) });
  // With its offset the first kickoff is February 29 of year 0, a date the calendar check refuses.
  const finished = [{ match: ft(1, '0000-03-01T00:30+01:00'), at: iso(at - 9 * MIN) }, { match: ft(2, tie.kickoff), at: iso(at - MIN) }];
  seed({ updatedAt: iso(at - MIN), fixtures: [], fixturesUpdatedAt: iso(at), fixturesAttemptedAt: iso(at), play: { seen: [{ id: '760486', at: iso(at - MIN) }], finished } });
  const event = raw('760486', '2026-06-28T19:00Z', 'round-of-32', { name: 'STATUS_FULL_TIME', state: 'post' });
  const sides = event.competitions[0]?.competitors as unknown as { score?: string }[];
  for (const [i, side] of sides.entries()) side.score = i === 0 ? '3' : '0';
  vi.stubGlobal('fetch', async (url: unknown) => new Response(JSON.stringify({ leagues: [{ season: SEASON }], events: /dates=20260628(&|$)/.test(String(url)) ? [event] : [] }), { status: 200 }));
  for (const minute of [0, 1, 2]) {
    await runRefresh({ source: 'espn', competition: WC, now: new Date(at + minute * MIN), jitterMs: 0 });
    const kept = readState('espn', WC)?.play?.finished;
    expect(kept?.map((e) => [e.match.id, e.match.score?.home, e.at]), String(minute)).toEqual([['760486', 3, iso(at - MIN)]]);
  }
});
