/**
 * Which competition the hot path refreshes when several are followed ("your
 * teams, wherever they play"). One refresher per run, as ever: the followed
 * competition most overdue against its own pace (15 s for the main one, 30 s
 * for an extra one), counted for at most four and a half minutes so one that
 * can never be read starves nobody, a tie to one ESPN did not refuse, then to
 * the main one. An extra competition's refresher is started for a live read
 * only while YOUR team can be in play there: you follow a team, not the
 * competition. ESPN is one host, so a throttle met for any of them holds them
 * all; the notes are asked last, and only once a refresh would be started.
 *
 * Everything goes through the commands, on a config file, cache files and a
 * clock; a started refresher is the competition its child would be handed.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { Match } from '@claudinho/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Every file opened, so a case can say which notes and records were asked. */
const opened: string[] = [];
vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return {
    ...fs,
    openSync: ((...args: Parameters<typeof fs.openSync>) => {
      opened.push(String(args[0]));
      return fs.openSync(...args);
    }) as typeof fs.openSync,
  };
});
vi.mock('node:child_process', async (importOriginal) => {
  const mod = await importOriginal<typeof import('node:child_process')>();
  return { ...mod, spawn: vi.fn(() => ({ unref() {} })) };
});

import { attemptRecordPath, backoffNotePath, type CacheState, claimLock, releaseLock, writeBackoffNote, writeState } from '../src/cache';
import { cmdAmbient, cmdHook, cmdPrompt } from '../src/commands';
import { resolveConfig } from '../src/config';
import { makeT } from '../src/i18n';

const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const NOW = Date.parse('2026-12-09T20:30:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();

const team = (id: number, code: string, name: string) => ({ id: `espn:${id}`, code, name });
type Side = { id?: string; code: string; name: string };
const ARS = team(359, 'ARS', 'Arsenal');
const MCI = team(382, 'MCI', 'Manchester City');
const EVE = team(368, 'EVE', 'Everton');
const RMA = team(86, 'RMA', 'Real Madrid');
const INT = team(110, 'INT', 'Internazionale');
const PSG = team(160, 'PSG', 'Paris Saint-Germain');
const MEX = team(203, 'MEX', 'Mexico');
const JAM = team(1038, 'JAM', 'Jamaica');

const fixture = (id: string, home: Side, away: Side, kickoff: number, over: Partial<Match> = {}): Match =>
  ({ id, stage: 'REGULAR', kickoff: iso(kickoff), venue: 'A Ground', home, away, status: 'SCHEDULED', updatedAt: iso(kickoff), ...over }) as Match;
const live = (m: Match): Match => ({ ...m, status: 'LIVE', minute: 30, score: { home: 1, away: 0 } });

const KICKOFF = NOW - 30 * MIN;
/** The main competition's match, your extra team's, and another club's of that extra competition: all on. */
const CITY = fixture('1001', MCI, EVE, KICKOFF);
const CUP = fixture('2001', ARS, RMA, KICKOFF);
const OTHER = fixture('2002', INT, PSG, KICKOFF);
const MEXICO = fixture('4001', MEX, JAM, KICKOFF);

let tmp: string;
const ENV = ['XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'CLAUDINHO_COMPETITION', 'CLAUDINHO_TEAM', 'CLAUDINHO_LANG', 'CLAUDINHO_AMBIENT_ALSO', 'LANG'] as const;
const saved: Record<string, string | undefined> = {};
const outSpy = vi.spyOn(process.stdout, 'write');
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'claudinho-across-refresh-'));
  for (const k of ENV) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  process.env.XDG_CONFIG_HOME = join(tmp, 'config');
  process.env.XDG_CACHE_HOME = join(tmp, 'cache');
  outSpy.mockImplementation(() => true);
  vi.mocked(spawn).mockClear();
  opened.length = 0;
});
afterEach(() => {
  outSpy.mockReset();
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  rmSync(tmp, { recursive: true, force: true });
});

const EPL = 'eng.1';
const UCL = 'uefa.champions';
const CNL = 'concacaf.nations.league';
const follow = (competition: string, pinned: Side | undefined, ...also: Array<[string, Side]>) => {
  mkdirSync(join(tmp, 'config', 'claudinho'), { recursive: true });
  writeFileSync(
    join(tmp, 'config', 'claudinho', 'config.json'),
    JSON.stringify({ version: 1, competition, ...(pinned ? { team: pinned } : {}), also: also.map(([c, t]) => ({ competition: c, team: t })) }),
  );
};
interface Seed {
  /** Age of the live read. */
  age?: number;
  live?: Match[];
  /** The schedule's fixtures, each with its display record. */
  ahead?: Match[];
  /** Index entries whose display record was cut (the records are capped, the index is not). */
  bare?: Match[];
  /** Age of the last discovery. */
  discovered?: number;
  schedule?: Record<string, unknown>;
  over?: Partial<CacheState>;
  at?: number;
}
const cache = (competition: string, seed: Seed = {}) => {
  const now = seed.at ?? NOW;
  const ahead = seed.ahead ?? [];
  const found = iso(now - (seed.discovered ?? 5 * MIN));
  writeState(
    {
      updatedAt: iso(now - (seed.age ?? 0)),
      live: seed.live ?? [],
      liveComplete: true,
      degraded: false,
      source: 'espn',
      competition,
      schedule: {
        index: [...ahead, ...(seed.bare ?? [])].map((m) => ({ id: m.id, kickoff: m.kickoff, on: true })),
        fixtures: ahead,
        updatedAt: found,
        attemptedAt: found,
        failures: 0,
        complete: true,
        ...seed.schedule,
      },
      ...seed.over,
    } as CacheState,
    now,
  );
};
const ctxOf = (now: number, source = 'espn') => {
  const cfg = resolveConfig({ tz: 'UTC', color: false, source, flavor: 'off', lang: 'en', json: true });
  return { cfg, t: makeT('en'), now: new Date(now) };
};
/** The competition whose refresher one run of a command starts; `undefined` for none. */
const started = (now = NOW, run: (now: number) => void = (at) => cmdPrompt(ctxOf(at), { cursor: undefined })): string | undefined => {
  vi.mocked(spawn).mockClear();
  run(now);
  const calls = vi.mocked(spawn).mock.calls as unknown as Array<[string, string[], { env: NodeJS.ProcessEnv }]>;
  expect(calls.length).toBeLessThanOrEqual(1);
  return calls[0]?.[2].env.CLAUDINHO_COMPETITION;
};
const asking = (run: () => void) => {
  process.env.CLAUDINHO_AMBIENT_ALSO = '1';
  try {
    run();
  } finally {
    delete process.env.CLAUDINHO_AMBIENT_ALSO;
  }
};

describe('each followed competition at its own pace', () => {
  beforeEach(() => follow(EPL, undefined, [UCL, ARS]));

  it('nothing due: nothing is started, and no note and no attempt record is opened', () => {
    cache(EPL, { live: [live(CITY)], ahead: [CITY], age: 14 * SEC });
    cache(UCL, { live: [live(CUP)], ahead: [CUP], age: 29 * SEC });
    opened.length = 0;
    expect(started()).toBeUndefined();
    expect(opened.map((p) => basename(p)).filter((f) => /backoff|attempt/.test(f))).toEqual([]);
  });

  it('the main one after 15 seconds, the extra one after 30', () => {
    cache(EPL, { live: [live(CITY)], ahead: [CITY], age: 16 * SEC });
    cache(UCL, { live: [live(CUP)], ahead: [CUP], age: 29 * SEC });
    expect(started()).toBe(EPL);
    cache(EPL, { live: [live(CITY)], ahead: [CITY], age: 14 * SEC });
    expect(started()).toBeUndefined();
    cache(UCL, { live: [live(CUP)], ahead: [CUP], age: 31 * SEC });
    expect(started()).toBe(UCL);
  });

  it('both due: the one further past its own pace', () => {
    cache(EPL, { live: [live(CITY)], ahead: [CITY], age: 20 * SEC });
    cache(UCL, { live: [live(CUP)], ahead: [CUP], age: 40 * SEC });
    expect(started()).toBe(UCL);
    cache(EPL, { live: [live(CITY)], ahead: [CITY], age: 60 * SEC });
    expect(started()).toBe(EPL);
    // Equal: the main one.
    cache(EPL, { live: [live(CITY)], ahead: [CITY], age: 25 * SEC });
    expect(started()).toBe(EPL);
  });

  it('both long overdue (the machine slept): the main one first, however much older the other is', () => {
    cache(EPL, { ahead: [CITY], age: 20 * MIN });
    cache(UCL, { ahead: [CUP], age: 2 * HOUR });
    expect(started()).toBe(EPL);
    // Read, it is no longer due: the other one's turn.
    cache(EPL, { ahead: [CITY], age: SEC });
    expect(started()).toBe(UCL);
  });

  it('a tie goes to one the provider did not refuse on its last read; a refusal that is over counts for nothing else', () => {
    follow(EPL, undefined, [UCL, ARS]);
    const refused = { backoffUntil: iso(NOW - MIN) };
    cache(EPL, { live: [live(CITY)], ahead: [CITY], age: HOUR, over: refused });
    cache(UCL, { live: [live(CUP)], ahead: [CUP], age: HOUR });
    expect(started()).toBe(UCL);
    cache(EPL, { live: [live(CITY)], ahead: [CITY], age: 4 * MIN, over: refused });
    cache(UCL, { live: [live(CUP)], ahead: [CUP], age: 31 * SEC });
    expect(started()).toBe(EPL);
  });

  it('each one\'s hourly discovery', () => {
    cache(EPL, { age: 2 * HOUR, discovered: 30 * MIN });
    cache(UCL, { age: 2 * HOUR, discovered: 59 * MIN });
    expect(started()).toBeUndefined();
    cache(UCL, { age: 2 * HOUR, discovered: 61 * MIN });
    expect(started()).toBe(UCL);
    cache(EPL, { age: 2 * HOUR, discovered: 62 * MIN });
    expect(started()).toBe(EPL);
  });

  it('one just followed has no snapshot: its first read, after the main one\'s own', () => {
    follow(EPL, undefined, [UCL, ARS], [CNL, MEX]);
    expect(started()).toBe(EPL);
    cache(EPL, { live: [live(CITY)], ahead: [CITY], age: 2 * SEC });
    expect(started()).toBe(UCL);
    cache(UCL, { ahead: [], age: 2 * SEC });
    expect(started()).toBe(CNL);
    cache(CNL, { ahead: [], age: 2 * SEC });
    expect(started()).toBeUndefined();
  });

  it('no snapshot of an extra one, the main one a little overdue: the first read of the extra one first', () => {
    cache(EPL, { live: [live(CITY)], ahead: [CITY], age: 20 * SEC });
    expect(started()).toBe(UCL);
  });

  it('one whose snapshot never reads back is paced by its attempt record, and holds nobody up', () => {
    cache(EPL, { live: [live(CITY)], ahead: [CITY], age: 2 * SEC });
    mkdirSync(join(tmp, 'cache', 'claudinho'), { recursive: true });
    writeFileSync(attemptRecordPath('espn', UCL), JSON.stringify({ at: iso(NOW - 10 * SEC), count: 3 }));
    expect(started()).toBeUndefined();
    cache(EPL, { live: [live(CITY)], ahead: [CITY], age: 16 * SEC });
    expect(started()).toBe(EPL);
  });

  it('the hook, and `ambient --json` for a reader that asks; one that does not ask refreshes the main one alone', () => {
    cache(EPL, { live: [live(CITY)], ahead: [CITY], age: 2 * SEC });
    cache(UCL, { live: [live(CUP)], ahead: [CUP], age: 40 * SEC });
    expect(started(NOW, (at) => cmdHook(ctxOf(at)))).toBe(UCL);
    expect(started(NOW, (at) => asking(() => cmdAmbient(ctxOf(at))))).toBe(UCL);
    expect(started(NOW, (at) => cmdAmbient(ctxOf(at)))).toBeUndefined();
  });

  it('never for a team that is not in effect', () => {
    cache(EPL, { live: [live(CITY)], ahead: [CITY], age: 2 * SEC });
    cache(UCL, { live: [live(CUP)], ahead: [CUP], age: 40 * SEC });
    for (const [k, v] of [['CLAUDINHO_TEAM', 'MCI'], ['CLAUDINHO_TEAM', 'Arsenal'], ['CLAUDINHO_COMPETITION', 'premier-league']] as const) {
      process.env[k] = v;
      expect(started(), `${k}=${v}`).toBeUndefined();
      delete process.env[k];
    }
  });

  it('while a refresher runs: none', () => {
    cache(EPL, { ahead: [CITY], age: HOUR });
    cache(UCL, { ahead: [CUP], age: HOUR });
    const held = claimLock(NOW);
    expect(started()).toBeUndefined();
    releaseLock(held);
    expect(started()).toBe(EPL);
  });

  it('a source nobody can ask: once each snapshot exists, nothing on a hundred runs', () => {
    follow(EPL, undefined, [UCL, ARS], [CNL, MEX]);
    for (const competition of [EPL, UCL, CNL]) {
      writeState({ updatedAt: iso(NOW), live: [], liveComplete: false, degraded: true, source: 'nobody', competition, play: { seen: [], finished: [] } }, NOW);
    }
    for (let i = 0; i < 100; i++) expect(started(NOW + i * MIN, (at) => cmdPrompt(ctxOf(at, 'nobody'), { cursor: undefined }))).toBeUndefined();
  });
});

describe('an extra competition is read live only while your team can be in play there', () => {
  const extra = (seed: Seed) => {
    cache(EPL, { live: [], ahead: [], age: 2 * SEC });
    cache(UCL, { age: 40 * SEC, ...seed });
    return started();
  };
  beforeEach(() => follow(EPL, undefined, [UCL, ARS]));

  it('your team\'s fixture in its window: yes; another club\'s: no, however old the live list', () => {
    expect(extra({ ahead: [OTHER, CUP] })).toBe(UCL);
    expect(extra({ ahead: [OTHER], age: 20 * MIN })).toBeUndefined();
    expect(extra({ ahead: [OTHER], live: [live(OTHER)], age: 20 * MIN })).toBeUndefined();
  });

  it('your team\'s fixture outside its window: no', () => {
    expect(extra({ ahead: [fixture('2001', ARS, RMA, NOW + MIN)] })).toBeUndefined();
    expect(extra({ ahead: [fixture('2001', ARS, RMA, NOW - 141 * MIN)] })).toBeUndefined();
  });

  it('a fixture in its window nobody can name is maybe yours: yes', () => {
    expect(extra({ ahead: [OTHER], bare: [fixture('2003', ARS, RMA, KICKOFF)] })).toBe(UCL);
    // A record that names one side alone, the other a blank: not two clubs.
    expect(extra({ ahead: [{ ...OTHER, away: null } as unknown as Match] })).toBe(UCL);
    // The unnamed one is not on now: nothing is.
    expect(extra({ ahead: [OTHER], bare: [fixture('2003', ARS, RMA, NOW + HOUR)] })).toBeUndefined();
  });

  it('a display record of yours in its window that the index does not hold: the line says syncing, so yes', () => {
    expect(extra({ ahead: [OTHER, CUP], over: { degraded: true }, schedule: { index: [{ id: '2002', kickoff: OTHER.kickoff, on: true }] } })).toBe(UCL);
    expect(String(outSpy.mock.calls.at(-1)?.[0])).toContain('ARS vs RMA live · syncing…');
    // Its competition's own gate closed (the index has it off, nothing else is on): no, or the refresher would find nothing to do.
    expect(extra({ ahead: [CUP], schedule: { index: [{ id: '2001', kickoff: CUP.kickoff, on: false }] } })).toBeUndefined();
  });

  it('a held match nobody saw in the list: one discovery read in play, or none known at all', () => {
    const late = NOW - 150 * MIN;
    const hold = { schedule: { inPlayUntil: iso(NOW + HOUR) } };
    const [mine, theirs] = [fixture('2001', ARS, RMA, late), fixture('2002', INT, PSG, late)];
    const seen = { over: { play: { seen: [{ id: '2002', at: iso(NOW - MIN) }], finished: [] } } };
    expect(extra({ ahead: [live(mine), theirs], ...hold, ...seen })).toBe(UCL);
    expect(extra({ ahead: [mine, live(theirs)], ...hold, ...seen })).toBeUndefined();
    expect(extra({ ahead: [mine, theirs], ...hold })).toBe(UCL);
  });

  it('two records of one id that disagree: maybe yours', () => {
    expect(extra({ ahead: [CUP, { ...OTHER, id: '2001', kickoff: iso(NOW + HOUR) }] })).toBe(UCL);
  });

  it('a match seen in play that outlasts its window is read while it is yours, or nobody can say whose', () => {
    const late = NOW - 150 * MIN;
    const hold = { schedule: { inPlayUntil: iso(NOW + HOUR) } };
    const [mine, theirs] = [fixture('2001', ARS, RMA, late), fixture('2002', INT, PSG, late)];
    expect(extra({ ahead: [mine, theirs], live: [live(theirs), live(mine)], ...hold })).toBe(UCL);
    expect(extra({ ahead: [mine, theirs], live: [live(theirs)], ...hold })).toBeUndefined();
    // A failed read empties the list; the record of play still holds what was seen.
    const seen = (id: string) => ({ ...hold, over: { degraded: true, liveComplete: false, play: { seen: [{ id, at: iso(NOW - 5 * MIN) }], finished: [] } } });
    expect(extra({ ahead: [mine, theirs], ...seen('2001') })).toBe(UCL);
    expect(extra({ ahead: [mine, theirs], ...seen('2002') })).toBeUndefined();
    expect(extra({ ahead: [theirs], ...seen('2999') })).toBe(UCL);
  });

  it('a live read owed after a failed discovery: yes', () => {
    expect(extra({ ahead: [], schedule: { probe: true } })).toBe(UCL);
  });

  it('whenever the line says your extra team is syncing, its competition is the one read', () => {
    for (const seed of [{ ahead: [CUP], age: 10 * MIN }, { ahead: [CUP], age: 40 * SEC, over: { liveComplete: false } }, { ahead: [CUP], age: 40 * SEC, over: { degraded: true } }] satisfies Seed[]) {
      expect(extra(seed)).toBe(UCL);
      expect(outSpy.mock.calls.map((c) => String(c[0])).at(-1)).toContain('ARS vs RMA live · syncing…');
    }
  });

  it('the main competition keeps its own gate: any club\'s match', () => {
    cache(EPL, { ahead: [CITY], age: 16 * SEC });
    cache(UCL, { ahead: [], age: 2 * SEC });
    follow(EPL, ARS, [UCL, ARS]);
    expect(started()).toBe(EPL);
  });

  it('the World Cup\'s knockout pairings, every 15 minutes with no match on, whether it is the main one or an extra one', () => {
    const now = Date.parse('2026-06-28T12:00:00.000Z'); // the group stage is over, the first tie is hours away
    const pairings = (age: number) => cache('fifa.world', { at: now, over: { fixtures: [fixture('760486', MEX, JAM, now + 7 * HOUR, { stage: 'R32' })], fixturesUpdatedAt: iso(now - age), fixturesAttemptedAt: iso(now - age) } });
    for (const set of [() => follow('fifa.world', undefined), () => follow(EPL, undefined, ['fifa.world', { code: 'MEX', name: 'Mexico' }])]) {
      set();
      cache(EPL, { at: now });
      pairings(14 * MIN);
      expect(started(now)).toBeUndefined();
      pairings(16 * MIN);
      expect(started(now)).toBe('fifa.world');
    }
  });

  it('the World Cup followed beside another competition: the bundled schedule\'s windows, at the extra pace; nothing once it is over', () => {
    const opener = Date.parse('2026-06-11T19:30:00.000Z');
    follow(EPL, undefined, ['fifa.world', { code: 'MEX', name: 'Mexico' }]);
    const world = (at: number, age: number) => {
      cache(EPL, { at, age: 2 * SEC });
      const stamp = iso(at);
      cache('fifa.world', { at, age, schedule: undefined, over: { schedule: undefined, fixtures: [], fixturesUpdatedAt: stamp, fixturesAttemptedAt: stamp } });
      return started(at);
    };
    expect(world(opener, 29 * SEC)).toBeUndefined();
    expect(world(opener, 31 * SEC)).toBe('fifa.world');
    expect(world(NOW, 30 * 24 * HOUR)).toBeUndefined();
  });
});

describe('ESPN is one host: a throttle met for one followed competition holds them all', () => {
  beforeEach(() => {
    follow(EPL, undefined, [UCL, ARS], [CNL, MEX]);
    cache(EPL, { live: [live(CITY)], ahead: [CITY], age: 20 * SEC });
    cache(UCL, { live: [live(CUP)], ahead: [CUP], age: 2 * SEC });
    cache(CNL, { live: [live(MEXICO)], ahead: [MEXICO], age: 2 * SEC });
  });

  it('in the note of any of them, whichever is due', () => {
    expect(started()).toBe(EPL);
    for (const competition of [EPL, UCL, CNL]) {
      writeBackoffNote('espn', competition, NOW + 5 * MIN, NOW);
      expect(started(), competition).toBeUndefined();
      rmSync(backoffNotePath('espn', competition));
      expect(started(), competition).toBe(EPL);
    }
  });

  it('in the snapshot of any of them', () => {
    cache(CNL, { live: [live(MEXICO)], ahead: [MEXICO], age: 2 * SEC, over: { backoffUntil: iso(NOW + 5 * MIN) } as Partial<CacheState> });
    expect(started()).toBeUndefined();
    expect(started(NOW + 5 * MIN + SEC)).toBe(EPL);
  });

  it('each note is opened once, and only when a refresh would be started', () => {
    const notes = () => opened.filter((p) => [EPL, UCL, CNL].some((c) => p === backoffNotePath('espn', c)));
    for (const competition of [EPL, UCL, CNL]) writeBackoffNote('espn', competition, NOW + SEC, NOW);
    opened.length = 0;
    expect(started(NOW + 2 * SEC)).toBe(EPL);
    expect(notes()).toHaveLength(3);
    cache(EPL, { live: [live(CITY)], ahead: [CITY], age: 2 * SEC });
    opened.length = 0;
    expect(started()).toBeUndefined();
    expect(notes()).toEqual([]);
  });

  it('with no extra team in effect, the main one\'s alone, as before', () => {
    writeBackoffNote('espn', UCL, NOW + 5 * MIN, NOW);
    process.env.CLAUDINHO_COMPETITION = 'premier-league';
    expect(started()).toBe(EPL);
  });
});

describe('a simulated hour', () => {
  /**
   * Runs the statusline every `tick` for an hour; a started refresher answers
   * 2 seconds later (or is refused, for each of `refused`: the throttle's five
   * minutes go into its snapshot, as the refresher leaves it, and its note; into
   * the note alone when the snapshot cannot be `replaced`). Returns each
   * competition's reads.
   */
  const hour = (tick: number, seeds: Record<string, Match[]>, refused: readonly string[] = [], replaced = true) => {
    const reads: Record<string, number[]> = {};
    let running: { competition: string; until: number } | undefined;
    for (const [competition, on] of Object.entries(seeds)) cache(competition, { ahead: on, live: on.map(live) });
    for (let at = NOW; at < NOW + HOUR; at += tick) {
      if (running && at >= running.until) {
        const { competition, until } = running;
        running = undefined;
        const on = seeds[competition] ?? [];
        const held = until + 5 * MIN;
        if (!refused.includes(competition)) cache(competition, { at: until, ahead: on, live: on.map(live) });
        else {
          if (replaced) cache(competition, { at: until, ahead: on, live: on.map(live), over: { degraded: true, backoffUntil: iso(held) } });
          writeBackoffNote('espn', competition, held, until);
        }
      }
      if (running) continue; // its lock is held: no run starts another
      const competition = started(at);
      if (!competition) continue;
      reads[competition] = [...(reads[competition] ?? []), at];
      running = { competition, until: at + 2 * SEC };
    }
    return reads;
  };
  const worstGap = (reads: number[] = []) => Math.max(...[NOW, ...reads, NOW + HOUR].map((at, i, all) => at - (all[i - 1] ?? at)));
  /** On for the whole hour. */
  const on = (m: Match) => ({ ...m, kickoff: iso(NOW - 30 * MIN) });

  it('the main league and your cup match both on, a run every 5 seconds: the main one read at least every 35 seconds, the extra one every 45, inside the plan\'s counts', { timeout: 60_000 }, () => {
    follow(EPL, undefined, [UCL, ARS]);
    const reads = hour(5 * SEC, { [EPL]: [on(CITY)], [UCL]: [on(CUP)] });
    expect(worstGap(reads[EPL])).toBeLessThanOrEqual(35 * SEC);
    expect(worstGap(reads[UCL])).toBeLessThanOrEqual(45 * SEC);
    // A read is three requests: 720 an hour for the main one, 360 for an extra one.
    expect(reads[EPL]?.length).toBeLessThanOrEqual(240);
    expect(reads[UCL]?.length).toBeLessThanOrEqual(120);
  });

  it('three on at once, a run every 15 seconds (the band\'s): nobody starves', { timeout: 60_000 }, () => {
    follow(EPL, undefined, [UCL, ARS], [CNL, MEX]);
    const reads = hour(15 * SEC, { [EPL]: [on(CITY)], [UCL]: [on(CUP)], [CNL]: [on(MEXICO)] });
    for (const competition of [EPL, UCL, CNL]) expect(worstGap(reads[competition]), competition).toBeLessThanOrEqual(75 * SEC);
    expect(Object.values(reads).flat().length).toBeLessThanOrEqual(240);
  });

  it('an extra competition ESPN refuses every time: the main one is still read, once per throttle at the least', { timeout: 60_000 }, () => {
    follow(EPL, undefined, [UCL, ARS]);
    for (const replaced of [true, false]) {
      rmSync(join(tmp, 'cache'), { recursive: true, force: true });
      const reads = hour(5 * SEC, { [EPL]: [on(CITY)], [UCL]: [on(CUP)] }, [UCL], replaced);
      expect(worstGap(reads[EPL]), `replaced ${replaced}`).toBeLessThanOrEqual(5 * MIN + 30 * SEC);
      expect(reads[EPL]?.length, `replaced ${replaced}`).toBeGreaterThanOrEqual(11);
    }
  });

  it.each([
    ['the first extra one', [UCL]],
    ['the second extra one', [CNL]],
    ['the main one', [EPL]],
    ['the main one and the first extra one', [EPL, UCL]],
    ['both extra ones', [UCL, CNL]],
  ])('three on at once and ESPN refuses %s every time: every one is still asked, the refused last', { timeout: 60_000 }, (_, refused) => {
    follow(EPL, undefined, [UCL, ARS], [CNL, MEX]);
    const reads = hour(5 * SEC, { [EPL]: [on(CITY)], [UCL]: [on(CUP)], [CNL]: [on(MEXICO)] }, refused);
    // A throttle holds them all for five minutes, and each one that answers is read between two. The first refusal of
    // each is met before anything says it is refused, so the first wait can be one throttle for each of them.
    for (const competition of [EPL, UCL, CNL].filter((c) => !refused.includes(c))) {
      expect(worstGap(reads[competition]), competition).toBeLessThanOrEqual(refused.length * 5 * MIN + 45 * SEC);
      expect(reads[competition]?.length, competition).toBeGreaterThanOrEqual(10);
    }
    // The refused ones take turns, the one refused longest ago first.
    for (const competition of refused) expect(reads[competition]?.length, competition).toBeGreaterThanOrEqual(Math.floor(11 / refused.length));
  });
});
