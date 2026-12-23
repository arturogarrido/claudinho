/**
 * An extra team's answer, against the main competition's reader of the same
 * snapshot. The extra reader takes a shortcut (another club's record is left
 * out before its seal, which is what a seal costs on the hot path), and a
 * shortcut can disagree. The first half compares the two, the main reader
 * the oracle, over random snapshots built as a refresh builds them: sealed
 * records, one per id in a list, the schedule in kickoff order, every side
 * with its id and a name core knows, one pairing per id across the lists. The differences known outside that (a
 * side with no id, a nation core does not know, more than 64 live records, an
 * id whose live record and fixture are different pairings) are
 * in the guide. The second half reads damaged files, where the extra reader
 * owes safety: it never throws, prints one clean line, shows no other team's
 * match, and reads a bounded number of records.
 */
import { allFixtures, hasLiveWindow, type Match, type Pin, worldCupTeamId } from '@claudinho/core';
import { describe, expect, it } from 'vitest';
import { ambientView } from '../src/ambient';
import type { CacheState } from '../src/cache';
import { isPicked, promptLine, renderPrompt } from '../src/statusline';

const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();

/** One snapshot read twice: as the main competition's, your team picked, and as an extra team's. */
const both = (state: CacheState, team: Pin, bundle: boolean, now: Date) => {
  const facts = { defaultCompetition: bundle, teamKind: bundle ? ('nation' as const) : ('club' as const) };
  const opts = { now, flags: true, ...facts, pick: { team }, pin: team };
  const competition = bundle ? 'fifa.world' : 'uefa.champions';
  const quiet = { now, flags: true, defaultCompetition: false, teamKind: 'club' as const };
  const also = [{ competition, team, state, ...facts }];
  const view = ambientView(undefined, { ...quiet, also });
  const entry = view.also?.[0];
  if (!entry) throw new Error('no entry');
  return { main: ambientView(state, opts), line: promptLine(state, opts), entry, view, extraLine: renderPrompt(undefined, { ...quiet, also }) };
};

const CLUBS = [['359', 'ARS', 'Arsenal'], ['86', 'RMA', 'Real Madrid'], ['110', 'INT', 'Internazionale'], ['160', 'PSG', 'Paris Saint-Germain']] as const;
const NATIONS = [['203', 'MEX', 'Mexico'], ['451', 'KOR', 'South Korea'], ['467', 'RSA', 'South Africa'], ['478', 'FRA', 'France']] as const;

/** One competition's world: its teams, your team in it, the clock, and bundled ids: your team's group matches, and knockout slots the feed fills. */
const worldOf = (bundle: boolean) => ({
  teams: (bundle ? NATIONS : CLUBS) as ReadonlyArray<readonly [string, string, string]>,
  now: new Date(bundle ? '2026-06-11T18:30:00.000Z' : '2026-12-09T20:00:00.000Z'),
  team: (bundle ? { code: 'MEX', name: 'Mexico' } : { id: 'espn:359', code: 'ARS', name: 'Arsenal' }) as Pin,
  bundled: {
    yours: allFixtures().filter((m) => m.home.code === 'MEX' || m.away.code === 'MEX').map((m) => m.id),
    // Some of every round: a tie's place in the bundle's order is the tie-break at one kickoff.
    knockout: allFixtures().filter((m) => m.stage !== 'GROUP').map((m) => m.id).filter((_, i, all) => i % 6 === 0 || i === all.length - 1),
  },
});

/** mulberry32: every step in 32-bit integers, so the sequence does not repeat within a run. */
const random = (from: number) => {
  let seed = from;
  const r = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    r,
    pick: <T>(a: readonly T[]): T => a[Math.floor(r() * a.length)] as T,
    list: <T>(max: number, f: () => T): T[] => Array.from({ length: Math.floor(r() * max) }, f),
  };
};

const RUNS = 4000;
const KICKOFFS = [-130, -100, -20, 0, 15, 60, 600, 4000];

/** The snapshot's frame round its lists, as a refresher of that competition writes it. */
const snapshot = (bundle: boolean, at: string, o: { live: unknown; ahead: unknown; play: unknown; liveComplete: unknown; degraded: unknown }) =>
  ({
    updatedAt: at,
    live: o.live,
    liveComplete: o.liveComplete,
    degraded: o.degraded,
    source: 'espn',
    competition: bundle ? 'fifa.world' : 'uefa.champions',
    play: o.play,
    ...(bundle
      ? { fixtures: o.ahead }
      : {
          schedule: {
            index: Array.isArray(o.ahead)
              ? [...new Map(o.ahead.filter((m) => m?.id).map((m) => [m.id, { id: m.id, kickoff: m.kickoff, on: hasLiveWindow(m.status) }])).values()]
              : o.ahead,
            fixtures: o.ahead,
            updatedAt: at,
            attemptedAt: at,
            failures: 0,
            complete: true,
          },
        }),
  }) as unknown as CacheState;

describe('the extra reader against the main one', () => {
  for (const bundle of [false, true]) {
    const where = bundle ? 'the World Cup' : 'a club competition';

    it(`${where}: ${RUNS} random well-formed snapshots, the same live matches, full times, next fixture and syncing match of your team`, { timeout: 60_000 }, () => {
      const { team, bundled, ...world } = worldOf(bundle);
      const { r, pick, list } = random(bundle ? 2026 : 359);
      // A code ESPN could abbreviate with points: a World Cup pin has no id, so the code alone says whose the match is.
      const teams = bundle ? [...world.teams, ['660', 'U.S.', 'United States'] as const] : world.teams;
      let { now } = world;
      const sideOf = ([id, code, name]: readonly [string, string, string]) => ({ id: `espn:${id}`, code, name });
      // One pairing per id in a snapshot: a group match's is the bundle's, any other's is the first drawn for it.
      const groupPairs = new Map(allFixtures().filter((m) => m.stage === 'GROUP').map((m) => [m.id, [m.home, m.away].map(({ code, name }) => ({ id: worldCupTeamId(code), code, name }))]));
      const pairs = new Map<string, ReturnType<typeof sideOf>[]>();
      // One record per id in a list, the schedule in kickoff order. The World Cup's refresher caches knockout ties alone, from the end of its group stage.
      const records = (statuses: readonly string[], kickoffs: readonly number[], stage: string, taken = new Set<string>()) => () => {
        const id = bundle && r() < 0.6 ? pick(stage === 'GROUP' ? bundled.yours : bundled.knockout) : String(2000 + Math.floor(r() * 12));
        const kickoff = iso(now.getTime() + (pick(kickoffs) + pick([0, 0, 3])) * MIN);
        const home = pick(teams);
        const status = pick(statuses);
        const away = pick(teams.filter((t) => t !== home));
        if (taken.has(id)) return undefined;
        taken.add(id);
        const pair = (bundle && groupPairs.get(id)) || pairs.get(id) || [sideOf(home), sideOf(away)];
        pairs.set(id, pair as ReturnType<typeof sideOf>[]);
        return {
          id,
          stage,
          kickoff,
          venue: 'G',
          home: pair[0],
          away: pair[1],
          status,
          ...(status === 'SCHEDULED' || status === 'POSTPONED' ? {} : { score: { home: 1, away: 0 }, minute: 20 }),
          updatedAt: iso(now.getTime()),
        };
      };
      const present = <T>(a: ReadonlyArray<T | undefined>): T[] => a.filter((x) => x !== undefined);
      const seen = { live: 0, finished: 0, next: 0, syncing: 0 };
      const distinct = new Set<string>();
      for (let i = 0; i < RUNS; i++) {
        pairs.clear();
        const knockout = bundle && r() < 0.6;
        if (bundle) now = new Date(knockout ? '2026-06-28T18:30:00.000Z' : pick(['2026-06-11T18:30:00.000Z', '2026-06-11T19:40:00.000Z']));
        const stage = knockout ? 'R32' : bundle ? 'GROUP' : 'LEAGUE';
        const ahead = present(list(10, bundle ? records(['SCHEDULED'], KICKOFFS, 'R32') : records(['SCHEDULED', 'SCHEDULED', 'SCHEDULED', 'POSTPONED', 'FT'], KICKOFFS, stage)));
        const live = present(list(4, records(['LIVE', 'LIVE', 'HT'], [-100, -60, -20], stage)));
        // Only a whole live read takes a match back in play out of the finished ones.
        const liveComplete = r() < 0.7;
        const over = new Set(liveComplete ? live.map((m) => m.id) : []);
        const state = snapshot(bundle, iso(now.getTime() - pick([0, 1, 10]) * MIN), {
          live,
          ahead: bundle && !knockout ? [] : ahead.sort((a, b) => a.kickoff.localeCompare(b.kickoff)),
          play: {
            seen: live.map((m) => ({ id: m.id, at: iso(now.getTime() - MIN) })),
            finished: present(list(3, records(['FT'], [-130, -110], stage, over))).map((match) => ({ match, at: iso(now.getTime() - MIN) })),
          },
          liveComplete,
          degraded: r() < 0.1,
        });
        const { main, line, entry, view } = both(state, team, bundle, now);
        const told = JSON.stringify(state);
        distinct.add(told);
        expect(entry.live.items, told).toEqual(main.live.items.filter((m) => m.picked));
        expect(entry.live.complete, told).toBe(main.live.complete);
        expect(entry.finished, told).toEqual(main.finished.filter((m) => isPicked(m, { team })));
        expect(entry.next, told).toEqual(main.next && isPicked(main.next, { team }) ? main.next : null);
        if (main.live.items.length === 0) {
          const yours = line.syncing && line.lead !== undefined && isPicked(line.lead.match, { team });
          expect(entry.syncing, told).toBe(yours);
          if (yours) {
            seen.syncing++;
            expect(view.lead?.id, told).toBe(line.lead?.match.id);
          }
        }
        seen.live += entry.live.items.length;
        seen.finished += entry.finished.length;
        if (entry.next) seen.next++;
      }
      expect(distinct.size).toBeGreaterThan(RUNS * 0.8);
      for (const [what, n] of Object.entries(seen)) expect(n, what).toBeGreaterThan(50);
    });

    it(`${where}: ${RUNS} random damaged snapshots never throw, print one clean line and show no other team's match`, { timeout: 60_000 }, () => {
      const { teams, now, team, bundled } = worldOf(bundle);
      const { r, pick, list } = random(bundle ? 7 : 11);
      const junk = [null, undefined, 7, 'x', true, {}, [], { length: 3 }];
      const hostile = ['\u001b[31mred', 'two\nlines', '\u202eback', 'a'.repeat(5000), '', '\u{1F3F4}\u{E0067}\u{E007F}'];
      const side = () => {
        const [id, code, name] = pick(teams);
        const ids = [`espn:${id}`, `espn:${id}`, undefined, 'INVALID', 'espn:9999', Number(id), pick(hostile)];
        const codes = [code, code, code, code.toLowerCase(), `${code}\u200b`, pick(teams)[1], pick(hostile)];
        return r() < 0.06 ? pick([...junk, { name }]) : { id: pick(ids), code: pick(codes), name: r() < 0.1 ? pick(hostile) : name, flag: pick(hostile) };
      };
      const match = (statuses: readonly string[]) => ({
        id: r() < 0.05 ? pick([...junk, ...hostile]) : bundle && r() < 0.6 ? pick([...bundled.yours, ...bundled.knockout]) : String(2000 + Math.floor(r() * 6)),
        stage: pick(['GROUP', 'LEAGUE', 'x']),
        kickoff: r() < 0.05 ? pick([...junk, ...hostile]) : iso(now.getTime() + pick(KICKOFFS) * MIN),
        venue: pick(['G', ...hostile]),
        home: side(),
        away: side(),
        status: pick(statuses),
        ...(r() < 0.8 ? { score: pick([{ home: 1, away: 0 }, { home: 1, away: 0 }, { home: -1, away: 'x' }, null]), minute: pick([20, -5, 'x', 1e9]) } : {}),
        updatedAt: pick([iso(now.getTime()), 'x']),
      });
      const records = (max: number, statuses: readonly string[]) =>
        r() < 0.05 ? pick(junk) : list(max, () => (r() < 0.05 ? pick(junk) : match(statuses)));
      const seen = { live: 0, finished: 0, next: 0, syncing: 0 };
      for (let i = 0; i < RUNS; i++) {
        const state = snapshot(bundle, r() < 0.05 ? String(pick(hostile)) : iso(now.getTime() - pick([0, 1, 10, -600]) * MIN), {
          live: records(4, ['LIVE', 'LIVE', 'HT', 'SCHEDULED', 'x']),
          ahead: records(8, ['SCHEDULED', 'SCHEDULED', 'SCHEDULED', 'POSTPONED', 'FT', 'x']),
          play: r() < 0.05 ? pick(junk) : { seen: pick(junk), finished: r() < 0.05 ? pick(junk) : list(3, () => (r() < 0.1 ? pick(junk) : { match: match(['FT']), at: iso(now.getTime() - MIN) })) },
          liveComplete: pick([true, true, false, undefined, 'x']),
          degraded: pick([false, false, true, 'x']),
        });
        const told = JSON.stringify(state);
        const { entry, extraLine, view } = both(state, team, bundle, now);
        for (const text of [extraLine, view.line, ...(view.context ?? '').split('\n')]) {
          expect(text, told).not.toMatch(/[\p{Cc}\p{Zl}\p{Zp}\u200b\u202a-\u202e\u2066-\u2069]/u);
          expect(text.length, told).toBeLessThan(400);
        }
        for (const m of [...entry.live.items, ...entry.finished, ...(entry.next ? [entry.next] : [])]) expect(isPicked(m, { team }), told).toBe(true);
        if (view.lead) expect(view.lead.competition, told).toBe(bundle ? 'fifa.world' : 'uefa.champions');
        seen.live += entry.live.items.length;
        seen.finished += entry.finished.length;
        if (entry.next) seen.next++;
        if (entry.syncing) seen.syncing++;
      }
      for (const [what, n] of Object.entries(seen)) expect(n, what).toBeGreaterThan(50);
    });
  }

  it('however many other teams\' records come before: your tie, and a replacement of one of your fixtures', () => {
    const mexico: Pin = { code: 'MEX', name: 'Mexico' };
    const others = allFixtures().filter((m) => m.stage === 'GROUP' && m.home.code !== 'MEX' && m.away.code !== 'MEX').slice(0, 64);
    expect(others).toHaveLength(64);
    const cached = (now: Date, last: object) => ({ updatedAt: now.toISOString(), live: [], liveComplete: true, degraded: false, source: 'espn', competition: 'x', fixtures: [...others, last] }) as unknown as CacheState;
    const record = (id: string, home: object, away: object, kickoff: string, stage: string) => ({ id, stage, kickoff, venue: 'G', home, away, status: 'SCHEDULED', updatedAt: kickoff });

    const july = new Date('2026-07-19T12:00:00.000Z');
    const final = record('760517', mexico, { code: 'FRA', name: 'France' }, '2026-07-19T19:00:00.000Z', 'F');
    expect(both(cached(july, final), mexico, true, july).extraLine).toBe('⚽ 🇲🇽 vs 🇫🇷 in 7h0m');

    const june = new Date('2026-06-11T18:00:00.000Z');
    const replaced = record('760415', { code: 'FRA', name: 'France' }, { code: 'RSA', name: 'South Africa' }, '2026-06-11T19:00:00.000Z', 'GROUP');
    expect(both(cached(june, replaced), mexico, true, june).extraLine).toBe('⚽ 🇲🇽 vs 🇰🇷 in 7d7h');
  });

  it('another club\'s record is never sealed: that is what keeps two more snapshots inside the hot path\'s budget', () => {
    const now = new Date('2026-12-09T20:00:00.000Z');
    const team: Pin = { id: 'espn:359', code: 'ARS', name: 'Arsenal' };
    const sides = (n: number) => ({ id: `espn:${9000 + n}`, code: `C${n}`, name: `Club ${n}` });
    let sealed = 0;
    const other = (n: number, status: string) => ({
      id: String(5000 + n),
      stage: 'LEAGUE',
      kickoff: iso(now.getTime() + (status === 'LIVE' ? -30 : 60) * MIN),
      home: sides(2 * n),
      away: sides(2 * n + 1),
      status,
      updatedAt: now.toISOString(),
      get venue() {
        sealed++;
        return 'G';
      },
    });
    const many = (status: string) => Array.from({ length: 64 }, (_, n) => other(n, status)) as unknown as Match[];
    const state = {
      updatedAt: now.toISOString(),
      live: many('LIVE'),
      liveComplete: true,
      degraded: false,
      source: 'espn',
      competition: 'uefa.champions',
      schedule: { index: [], fixtures: many('SCHEDULED'), updatedAt: now.toISOString(), attemptedAt: now.toISOString(), failures: 0, complete: true },
    } as unknown as CacheState;
    const also = [{ competition: 'uefa.champions', team, state, defaultCompetition: false, teamKind: 'club' as const }];
    const entry = ambientView(undefined, { now, flags: true, defaultCompetition: false, teamKind: 'club', also }).also?.[0];
    expect(entry).toMatchObject({ live: { shown: 0, complete: true }, next: null });
    expect(sealed).toBe(0);
  });

  it('records that seal and do not say whose they are cost at most 64 seals a list, the main reader\'s bound', () => {
    const now = new Date('2026-12-09T20:00:00.000Z');
    const at = now.toISOString();
    const team: Pin = { id: 'espn:359', code: 'ARS', name: 'Arsenal' };
    const seals = (n: number) => {
      const sealed = new Set<string>();
      const nameless = (id: number, status: string) => ({
        id: String(id),
        stage: 'LEAGUE',
        kickoff: iso(now.getTime() + (status === 'LIVE' ? -30 : 60) * MIN),
        home: { code: 'INT', name: 'Internazionale' },
        away: { code: 'PSG', name: 'Paris Saint-Germain' },
        status,
        ...(status === 'LIVE' ? { score: { home: 1, away: 0 } } : {}),
        updatedAt: at,
        get venue() {
          sealed.add(String(id));
          return 'G';
        },
      });
      const many = (status: string, from: number) => Array.from({ length: n }, (_, i) => nameless(from + i, status)) as unknown as Match[];
      const schedule = { index: [], fixtures: many('SCHEDULED', 8000), updatedAt: at, attemptedAt: at, failures: 0, complete: true };
      const state = { updatedAt: at, live: many('LIVE', 5000), liveComplete: true, degraded: false, source: 'espn', competition: 'x', schedule } as unknown as CacheState;
      const also = [{ competition: 'uefa.champions', team, state, defaultCompetition: false, teamKind: 'club' as const }];
      const entry = ambientView(undefined, { now, flags: true, defaultCompetition: false, teamKind: 'club', also }).also?.[0];
      return { sealed, entry };
    };
    const few = seals(20);
    expect(few.sealed.size).toBe(40);
    expect(few.entry?.live).toMatchObject({ shown: 0, complete: false });
    const many = seals(400);
    expect(many.sealed.size).toBe(128);
    expect(many.entry?.live).toMatchObject({ shown: 0, truncated: true, complete: false });
  });

  it('a fixture past the 512 records a read examines is not reached: the scan is bounded, however many are another club\'s', () => {
    const now = new Date('2026-12-09T20:00:00.000Z');
    const team: Pin = { id: 'espn:359', code: 'ARS', name: 'Arsenal' };
    const fixture = (id: number, home: object) => ({ id: String(id), stage: 'LEAGUE', kickoff: iso(now.getTime() + 60 * MIN), venue: 'G', home, away: { id: 'espn:86', code: 'RMA', name: 'Real Madrid' }, status: 'SCHEDULED', updatedAt: now.toISOString() });
    const behind = (others: number) => {
      const at = now.toISOString();
      const fixtures = [...Array.from({ length: others }, (_, n) => fixture(5000 + n, { id: 'espn:110', code: 'INT', name: 'Internazionale' })), fixture(2001, team)];
      return both({ updatedAt: at, live: [], liveComplete: true, degraded: false, source: 'espn', competition: 'x', schedule: { index: [], fixtures, updatedAt: at, attemptedAt: at, failures: 0, complete: true } } as unknown as CacheState, team, false, now).extraLine;
    };
    expect(behind(511)).toBe('⚽ ARS vs RMA in 1h0m');
    expect(behind(512)).toBe('⚽ —');
  });
});
