/**
 * An extra team's answer is the one the MAIN competition's reader gives for
 * that team from the same snapshot. The extra reader takes a shortcut (another
 * club's record is left out before its seal, which is what a seal costs on the
 * hot path), and a shortcut can disagree: so the main reader is the oracle here,
 * over random snapshots that hold what a damaged file can (ids that are no id,
 * codes in lower case, sides with neither, one match listed twice under two
 * pairings, a bundled World Cup fixture the feed replaced, junk).
 */
import { allFixtures, type Match, type Pin } from '@claudinho/core';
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
  const entry = ambientView(undefined, { ...quiet, also }).also?.[0];
  if (!entry) throw new Error('no entry');
  return { main: ambientView(state, opts), line: promptLine(state, opts), entry, extraLine: renderPrompt(undefined, { ...quiet, also }) };
};

const CLUBS = [['359', 'ARS', 'Arsenal'], ['86', 'RMA', 'Real Madrid'], ['110', 'INT', 'Internazionale'], ['160', 'PSG', 'Paris Saint-Germain']] as const;
const NATIONS = [['203', 'MEX', 'Mexico'], ['451', 'KOR', 'South Korea'], ['467', 'RSA', 'South Africa'], ['478', 'FRA', 'France']] as const;

describe('the extra reader against the main one', () => {
  for (const bundle of [false, true]) {
    it(`${bundle ? 'the World Cup' : 'a club competition'}: 4,000 random snapshots, the same live matches, full times, next fixture and syncing match of your team`, { timeout: 60_000 }, () => {
      let seed = bundle ? 2026 : 359;
      const r = () => {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        return seed / 0x7fffffff;
      };
      const pick = <T>(a: readonly T[]): T => a[Math.floor(r() * a.length)] as T;
      const teams: ReadonlyArray<readonly [string, string, string]> = bundle ? NATIONS : CLUBS;
      const now = new Date(bundle ? '2026-06-11T18:30:00.000Z' : '2026-12-09T20:00:00.000Z');
      const team: Pin = bundle ? { code: 'MEX', name: 'Mexico' } : { id: 'espn:359', code: 'ARS', name: 'Arsenal' };
      const bundled = allFixtures().filter((m) => m.home.code === 'MEX' || m.away.code === 'MEX').map((m) => m.id);
      const side = () => {
        const [id, code, name] = pick(teams);
        const ids = bundle ? [undefined] : [`espn:${id}`, `espn:${id}`, `espn:${id}`, undefined, 'INVALID', 'espn:9999', Number(id)];
        const codes = [code, code, code, code.toLowerCase(), `${code}\u200b`, pick(teams)[1]];
        return r() < 0.04 ? pick([null, {}, 7, { name }]) : { id: pick(ids), code: pick(codes), name };
      };
      const match = (id: string, status: string) => ({
        id,
        stage: bundle ? 'GROUP' : 'LEAGUE',
        kickoff: iso(now.getTime() + pick([-100, -20, 0, 15, 60, 600, 4000]) * MIN),
        venue: 'G',
        home: side(),
        away: side(),
        status,
        ...(status === 'SCHEDULED' ? {} : { score: { home: 1, away: 0 }, minute: 20 }),
        updatedAt: iso(now.getTime()),
      });
      const list = <T>(max: number, f: () => T): T[] => Array.from({ length: Math.floor(r() * max) }, f);
      // Few ids, so a list names one match under two pairings; on the bundle, the ids of Mexico's own fixtures among them.
      const id = () => (bundle && r() < 0.6 ? pick(bundled) : String(2000 + Math.floor(r() * 6)));
      const seen = { live: 0, finished: 0, next: 0, syncing: 0 };
      for (let i = 0; i < 4000; i++) {
        const at = iso(now.getTime() - pick([0, 1, 10]) * MIN);
        const ahead = list(8, () => (r() < 0.05 ? pick([null, 'x', {}]) : match(id(), pick(['SCHEDULED', 'SCHEDULED', 'SCHEDULED', 'POSTPONED', 'FT'])))) as Match[];
        const state = {
          updatedAt: at,
          live: list(4, () => (r() < 0.05 ? pick([null, 7, {}]) : match(id(), pick(['LIVE', 'LIVE', 'HT', 'SCHEDULED'])))) as Match[],
          liveComplete: r() < 0.7,
          degraded: r() < 0.1,
          source: 'espn',
          competition: 'x',
          play: { seen: [], finished: list(3, () => 0).map((_, n) => ({ match: match(String(3000 + n), 'FT'), at: iso(now.getTime() - MIN) })) },
          ...(bundle
            ? { fixtures: ahead }
            : {
                schedule: {
                  index: [...new Map(ahead.filter((m) => m?.id).map((m) => [m.id, { id: m.id, kickoff: m.kickoff, on: true }])).values()],
                  fixtures: ahead,
                  updatedAt: at,
                  attemptedAt: at,
                  failures: 0,
                  complete: true,
                },
              }),
        } as unknown as CacheState;
        const { main, line, entry } = both(state, team, bundle, now);
        const told = `snapshot ${i}: ${JSON.stringify(state)}`;
        expect(entry.live.items, told).toEqual(main.live.items.filter((m) => m.picked));
        expect(entry.finished, told).toEqual(main.finished.filter((m) => isPicked(m, { team })));
        expect(entry.next, told).toEqual(main.next && isPicked(main.next, { team }) ? main.next : null);
        if (main.live.items.length === 0) {
          const yours = line.syncing && line.lead !== undefined && isPicked(line.lead.match, { team });
          expect(entry.syncing, told).toBe(yours);
          if (yours) seen.syncing++;
        }
        seen.live += entry.live.items.length;
        seen.finished += entry.finished.length;
        if (entry.next) seen.next++;
      }
      for (const [what, n] of Object.entries(seen)) expect(n, what).toBeGreaterThan(50);
    });
  }

  it('however many other teams\' records come before: your tie, and a replacement of one of your fixtures', () => {
    const mexico: Pin = { code: 'MEX', name: 'Mexico' };
    const others = allFixtures().filter((m) => m.stage === 'GROUP' && m.home.code !== 'MEX' && m.away.code !== 'MEX').slice(0, 64);
    expect(others).toHaveLength(64);
    const snapshot = (now: Date, last: object) => ({ updatedAt: now.toISOString(), live: [], liveComplete: true, degraded: false, source: 'espn', competition: 'x', fixtures: [...others, last] }) as unknown as CacheState;
    const record = (id: string, home: object, away: object, kickoff: string, stage: string) => ({ id, stage, kickoff, venue: 'G', home, away, status: 'SCHEDULED', updatedAt: kickoff });

    const july = new Date('2026-07-19T12:00:00.000Z');
    const final = record('760517', mexico, { code: 'FRA', name: 'France' }, '2026-07-19T19:00:00.000Z', 'F');
    expect(both(snapshot(july, final), mexico, true, july).extraLine).toBe('⚽ 🇲🇽 vs 🇫🇷 in 7h0m');

    const june = new Date('2026-06-11T18:00:00.000Z');
    const replaced = record('760415', { code: 'FRA', name: 'France' }, { code: 'RSA', name: 'South Africa' }, '2026-06-11T19:00:00.000Z', 'GROUP');
    expect(both(snapshot(june, replaced), mexico, true, june).extraLine).toBe('⚽ 🇲🇽 vs 🇰🇷 in 7d7h');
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

  it('records that do not say whose they are cost at most the 64 seals the main reader makes, in each list', () => {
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
