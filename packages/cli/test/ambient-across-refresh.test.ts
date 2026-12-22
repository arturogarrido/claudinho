/**
 * Which competition the hot path refreshes when several are followed ("your
 * teams, wherever they play"). One refresher per run, as ever. Of the followed
 * competitions with a read due (the main one's live list after 15 s, an extra
 * one's after 30), it is the one that has waited longest since its last TURN: a
 * refresher spends its turn when it takes the lock, before it asks anything, so
 * nothing it then meets can keep another competition waiting, and one that finds
 * the lock held spends nothing. Every reader chooses among all the followed
 * ones, whatever it shows. An extra
 * competition's refresher is started for a live read only while YOUR team can
 * be in play there: you follow a team, not the competition. ESPN is one host,
 * so a throttle met for any of them holds them all; the notes are asked last,
 * and only once a refresh would be started.
 *
 * Everything goes through the commands, on a config file, cache files and a
 * clock; a started refresher is the competition its child would be handed.
 */
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

import { attemptRecordPath, backoffNotePath, cacheDir, cachePath, type CacheState, claimLock, isLockFresh, releaseLock, turnRecordPath, writeBackoffNote, writeState, writeTurn } from '../src/cache';
import { cmdAmbient, cmdHook, cmdPrompt } from '../src/commands';
import { resolveConfig } from '../src/config';
import { makeT } from '../src/i18n';
import { buildProgram } from '../src/program';
import { runRefresh } from '../src/refresh';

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
/** The record of turns, as the refreshers leave it: how long ago each one had its last. */
const turns = (ages: Record<string, number>, now = NOW) => {
  mkdirSync(cacheDir(), { recursive: true });
  writeFileSync(turnRecordPath('espn'), JSON.stringify(Object.fromEntries(Object.entries(ages).map(([c, age]) => [c, iso(now - age)]))));
};
/** What a refresher does once it holds its lock (`runRefresh`, tested below). */
const took = (competition: string, at: number) => writeTurn('espn', [EPL, UCL, CNL], competition, at);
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
    expect(opened.map((p) => basename(p)).filter((f) => /backoff|attempt|turn/.test(f))).toEqual([]);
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

  it('both due: the one that has waited longest since its last turn; equal, the main one', () => {
    cache(EPL, { live: [live(CITY)], ahead: [CITY], age: HOUR });
    cache(UCL, { live: [live(CUP)], ahead: [CUP], age: HOUR });
    for (const [main, extra, first] of [
      [20 * SEC, 40 * SEC, UCL],
      [60 * SEC, 40 * SEC, EPL],
      [40 * SEC, 40 * SEC, EPL],
      [20 * MIN, 2 * HOUR, UCL],
    ] as const) {
      turns({ [EPL]: main, [UCL]: extra });
      expect(started(), `${main} ${extra}`).toBe(first);
    }
  });

  it('a turn is spent whatever came of it: with nothing ever read back, each one is started in turn', () => {
    follow(EPL, undefined, [UCL, ARS], [CNL, MEX]);
    const refused = { degraded: true, backoffUntil: iso(NOW - MIN) } as Partial<CacheState>;
    for (const seeds of [
      () => {},
      () => [EPL, UCL, CNL].map((c) => cache(c, { age: 2 * HOUR, discovered: 2 * HOUR })),
      () => [EPL, UCL].map((c) => cache(c, { age: 2 * HOUR, discovered: 2 * HOUR, over: refused })),
      () => cache(EPL, { live: [live(CITY)], ahead: [CITY], age: HOUR }),
    ]) {
      rmSync(join(tmp, 'cache'), { recursive: true, force: true });
      seeds();
      const order = Array.from({ length: 9 }, (_, i) => {
        const competition = started(NOW + i * MIN);
        if (competition) took(competition, NOW + i * MIN);
        return competition;
      });
      for (let i = 0; i < 9; i += 3) expect([...order.slice(i, i + 3)].sort(), order.join()).toEqual([CNL, EPL, UCL].sort());
    }
  });

  it('the record of turns is opened only to choose between two, and never written, by a run', () => {
    const asked = () => opened.filter((p) => p === turnRecordPath('espn')).length;
    const runs = (n: number) => {
      opened.length = 0;
      return Array.from({ length: n }, () => started());
    };
    cache(EPL, { live: [live(CITY)], ahead: [CITY], age: 16 * SEC });
    cache(UCL, { live: [live(CUP)], ahead: [CUP], age: 2 * SEC });
    expect(runs(3)).toEqual([EPL, EPL, EPL]);
    expect(asked()).toBe(0);
    // The other one's snapshot never reads back, and its attempt record says it is too early: nothing to choose.
    rmSync(cachePath('espn', UCL));
    writeFileSync(attemptRecordPath('espn', UCL), JSON.stringify({ at: iso(NOW - MIN), count: 30 }));
    expect(runs(3)).toEqual([EPL, EPL, EPL]);
    expect(asked()).toBe(0);
    rmSync(attemptRecordPath('espn', UCL));
    expect(runs(3)).toEqual([UCL, UCL, UCL]);
    expect(asked()).toBe(3);
    expect(existsSync(turnRecordPath('espn'))).toBe(false);
  });

  it('the refresher spends its turn once it holds the lock, before it asks anything; one that finds it held spends nothing', async () => {
    const record = () => (existsSync(turnRecordPath('espn')) ? (JSON.parse(readFileSync(turnRecordPath('espn'), 'utf8')) as unknown) : undefined);
    let atFirstRequest: unknown;
    const asked = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      atFirstRequest ??= record();
      return new Response('{}', { status: 500 });
    });
    const opener = Date.parse('2026-06-11T19:30:00.000Z');
    const quiet = Date.parse('2026-12-09T20:30:00.000Z');
    try {
      for (const [competition, at, asks] of [
        [EPL, NOW, true], // a discovery, then a live read
        ['fifa.world', opener, true], // the bundled competition, in a match's window
        ['fifa.world', quiet, false], // and outside every one: its idle snapshot
      ] as const) {
        const beside = [UCL, CNL];
        const before = { [UCL]: iso(at - MIN), 'esp.1': iso(at - MIN) };
        const reset = () => {
          rmSync(join(tmp, 'cache'), { recursive: true, force: true });
          turns({ [UCL]: MIN, 'esp.1': MIN }, at);
          asked.mockClear();
          atFirstRequest = undefined;
        };
        reset();
        await runRefresh({ source: 'espn', competition, now: new Date(at), jitterMs: 0, beside });
        // The followed ones alone are kept.
        expect(record(), competition).toEqual({ [competition]: iso(at), [UCL]: iso(at - MIN) });
        expect(asked.mock.calls.length > 0).toBe(asks);
        if (asks) expect(atFirstRequest).toEqual(record());
        // The lock is another refresher's.
        reset();
        const held = claimLock();
        await runRefresh({ source: 'espn', competition, now: new Date(at), jitterMs: 0, beside });
        expect(record()).toEqual(before);
        releaseLock(held);
        // Followed alone: no record.
        rmSync(turnRecordPath('espn'));
        await runRefresh({ source: 'espn', competition, now: new Date(at), jitterMs: 0 });
        expect(record()).toBeUndefined();
      }
    } finally {
      asked.mockRestore();
    }
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('a record that cannot be read is made anew', () => {
    turns({});
    chmodSync(turnRecordPath('espn'), 0);
    const order = [0, 1, 2, 3].map((i) => {
      const competition = started(NOW + i * MIN);
      took(competition as string, NOW + i * MIN);
      return competition;
    });
    expect(order).toEqual([EPL, UCL, EPL, UCL]);
  });

  it('a record nobody can use is no record: the last live read decides, and one never read goes first', () => {
    cache(EPL, { live: [live(CITY)], ahead: [CITY], age: 40 * SEC });
    cache(UCL, { live: [live(CUP)], ahead: [CUP], age: 90 * SEC });
    for (const bad of ['', '{', 'null', '[]', '7', JSON.stringify({ [EPL]: iso(NOW + HOUR), [UCL]: iso(NOW + HOUR) }), JSON.stringify({ [EPL]: 5, [UCL]: 'yesterday' }), `{"${UCL}":"${iso(NOW - SEC)}"${' '.repeat(5000)}}`]) {
      writeFileSync(turnRecordPath('espn'), bad);
      expect(started(), bad.slice(0, 40)).toBe(UCL);
    }
    cache(EPL, { live: [live(CITY)], ahead: [CITY], age: 95 * SEC });
    writeFileSync(turnRecordPath('espn'), JSON.stringify({ [EPL]: { toString: 1, valueOf: 1 }, [UCL]: 'yesterday' }));
    expect(started()).toBe(EPL);
    rmSync(turnRecordPath('espn'));
    rmSync(cachePath('espn', UCL));
    expect(started()).toBe(UCL);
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

  it('every surface chooses alike, `ambient --json` for a reader that did not ask for the extra teams included: its output alone differs', () => {
    cache(EPL, { live: [live(CITY)], ahead: [CITY], age: 2 * SEC });
    cache(UCL, { live: [live(CUP)], ahead: [CUP], age: 40 * SEC });
    const printed = () => JSON.parse(String(outSpy.mock.calls.at(-1)?.[0])) as Record<string, unknown>;
    expect(started()).toBe(UCL);
    expect(started(NOW, (at) => cmdHook(ctxOf(at)))).toBe(UCL);
    expect(started(NOW, (at) => asking(() => cmdAmbient(ctxOf(at))))).toBe(UCL);
    expect(printed()).toHaveProperty('also');
    expect(started(NOW, (at) => cmdAmbient(ctxOf(at)))).toBe(UCL);
    expect(printed()).not.toHaveProperty('also');
    expect(JSON.stringify(printed())).not.toContain('ARS');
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

  it('another club\'s matches, however many there are: each one is looked up', () => {
    const many = Array.from({ length: 40 }, (_, i) => fixture(`3${100 + i}`, INT, PSG, KICKOFF));
    expect(extra({ ahead: many, live: many.map(live) })).toBeUndefined();
    expect(extra({ ahead: many })).toBeUndefined();
    expect(extra({ ahead: [...many, CUP], live: many.map(live) })).toBe(UCL);
    // Past its window, one the schedule's records do not name is named by the live list alone.
    const late = Array.from({ length: 40 }, (_, i) => fixture(`3${100 + i}`, INT, PSG, NOW - 150 * MIN));
    const held = { ahead: [], schedule: { inPlayUntil: iso(NOW + HOUR) } };
    expect(extra({ ...held, live: late.map(live) })).toBeUndefined();
    expect(extra({ ...held, live: [...late, fixture('2001', ARS, RMA, NOW - 150 * MIN)].map(live) })).toBe(UCL);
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

  it('another club\'s match alone opens nothing, however the live list does: failed, not whole, empty, or with no list at all', () => {
    const late = NOW - 150 * MIN;
    const hold = { schedule: { inPlayUntil: iso(NOW + HOUR) } };
    const theirs = live(fixture('2002', INT, PSG, late));
    const seen = { play: { seen: [{ id: '2002', at: iso(NOW - MIN) }], finished: [] } };
    for (const ahead of [[live(OTHER)], [theirs], [theirs, fixture('2001', ARS, RMA, NOW + 72 * HOUR)], [theirs, fixture('2001', ARS, RMA, NOW - 6 * HOUR)]]) {
      for (const over of [{}, { liveComplete: false }, { liveComplete: undefined }, { liveComplete: false, degraded: true }, { liveComplete: false, ...seen }]) {
        expect(extra({ ahead, age: 10 * MIN, ...hold, over }), JSON.stringify([ahead.length, over])).toBeUndefined();
      }
    }
  });

  it('past its window, a whole live list read after the schedule settles it; one read before it does not', () => {
    const late = NOW - 150 * MIN;
    const hold = { schedule: { inPlayUntil: iso(NOW + HOUR) } };
    const [mine, theirs] = [fixture('2001', ARS, RMA, late), fixture('2002', INT, PSG, late)];
    const after = { ahead: [mine, theirs], live: [live(theirs)], age: MIN, ...hold };
    expect(extra({ ...after, discovered: MIN })).toBeUndefined();
    expect(extra({ ...after, discovered: MIN - 1 })).toBe(UCL);
    for (const liveComplete of [false, undefined]) expect(extra({ ...after, discovered: MIN, over: { liveComplete } })).toBe(UCL);
    expect(extra({ ...after, schedule: { ...hold.schedule, updatedAt: undefined } })).toBe(UCL);
    // The schedule has yours finished: no list is asked.
    expect(extra({ ...after, discovered: MIN - 1, schedule: { ...hold.schedule, index: [{ id: '2001', kickoff: mine.kickoff, on: false }, { id: '2002', kickoff: theirs.kickoff, on: true }] }, ahead: [{ ...mine, status: 'FT', score: { home: 1, away: 0 } }, theirs] })).toBeUndefined();
  });

  it('discovery finds your match in play past its window: it is read live in the same cycle, else on the next runs (a throttle came between, or the last live read was seconds old)', async () => {
    const late = NOW - 150 * MIN;
    const event = (m: Match) => {
      const status = { clock: 6000, displayClock: "105'", period: 3, type: { id: '2', name: 'STATUS_IN_PROGRESS', state: 'in', completed: false, shortDetail: "105'" } };
      const side = (homeAway: string, t: Side) => ({ homeAway, score: '1', team: { id: t.id?.split(':')[1], abbreviation: t.code, displayName: t.name } });
      return { id: m.id, date: m.kickoff, name: 'x', season: { year: 2026, slug: 'league-phase' }, status, competitions: [{ id: m.id, date: m.kickoff, venue: { fullName: 'A Ground' }, status, competitors: [side('home', m.home), side('away', m.away)] }] };
    };
    for (const [what, lastRead] of [['nothing', 10 * MIN], ['a throttle', 10 * MIN], ['a live read', 5 * SEC]] as const) {
      rmSync(join(tmp, 'cache'), { recursive: true, force: true });
      const asked = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
        if (what === 'a throttle') writeBackoffNote('espn', EPL, NOW + 5 * MIN, NOW);
        return new Response(JSON.stringify({ leagues: [{ slug: UCL, season: { year: 2026, displayName: '2026-27', startDate: '2026-07-01T04:00Z', endDate: '2027-07-01T03:59Z' } }], events: [event(fixture('2001', ARS, RMA, late))] }), { status: 200, headers: { 'content-type': 'application/json' } });
      });
      try {
        cache(EPL, { age: 2 * SEC });
        // The last whole list is another club's alone.
        cache(UCL, { age: lastRead, discovered: 2 * HOUR, ahead: [OTHER], live: [live(OTHER)] });
        await runRefresh({ source: 'espn', competition: UCL, now: new Date(NOW), jitterMs: 0, beside: [EPL] });
        const after = JSON.parse(readFileSync(cachePath('espn', UCL), 'utf8')) as CacheState;
        expect(after.live.map((m) => m.id), what).toEqual([what === 'nothing' ? '2001' : '2002']);
        expect(started(NOW + (what === 'a throttle' ? 5 * MIN : 40 * SEC)), what).toBe(UCL);
      } finally {
        asked.mockRestore();
      }
    }
  });

  it('your match read finished: its competition is not read again inside its window, whoever else plays there, and its line does not say syncing (PR #283, round 5)', async () => {
    // The live trial (Dec 12, 2026): LALIGA was read 123 more times in 24 minutes after Barcelona's full time.
    const late = NOW - 115 * MIN; // its window ends at NOW + 25 minutes
    const [mine, theirs] = [fixture('2001', ARS, RMA, late), fixture('2002', INT, PSG, NOW - 30 * MIN)];
    const event = (m: Match, state: 'in' | 'post') => {
      const type = state === 'in' ? { id: '2', name: 'STATUS_IN_PROGRESS', state: 'in', completed: false, shortDetail: "60'" } : { id: '28', name: 'STATUS_FULL_TIME', state: 'post', completed: true, shortDetail: 'FT' };
      const status = { clock: 3600, displayClock: state === 'in' ? "60'" : "90'+5'", period: 2, type };
      const side = (homeAway: string, t: Side, score: string) => ({ homeAway, score, team: { id: t.id?.split(':')[1], abbreviation: t.code, displayName: t.name } });
      return { id: m.id, date: m.kickoff, name: 'x', season: { year: 2026, slug: 'league-phase' }, status, competitions: [{ id: m.id, date: m.kickoff, venue: { fullName: 'A Ground' }, status, competitors: [side('home', m.home, '2'), side('away', m.away, '1')] }] };
    };
    for (const state of ['post', 'in'] as const) {
      rmSync(join(tmp, 'cache'), { recursive: true, force: true });
      const asked = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: unknown) => {
        // ESPN files both under the Eastern day they kick off on (Dec 9); the other two days hold nothing: a whole read.
        const day = new URL(String(input)).searchParams.get('dates');
        const events = day === '20261209' ? [event(mine, state), event(theirs, 'in')] : [];
        return new Response(JSON.stringify({ leagues: [{ slug: UCL, season: { year: 2026, displayName: '2026-27', startDate: '2026-07-01T04:00Z', endDate: '2027-07-01T03:59Z' } }], events }), { status: 200, headers: { 'content-type': 'application/json' } });
      });
      try {
        cache(EPL, { age: 2 * SEC });
        cache(UCL, { age: 40 * SEC, discovered: 10 * MIN, ahead: [mine, theirs], live: [live(mine), live(theirs)], schedule: { inPlayUntil: iso(NOW + HOUR) } });
        expect(started(), state).toBe(UCL);
        await runRefresh({ source: 'espn', competition: UCL, now: new Date(NOW), jitterMs: 0, beside: [EPL] });
        const after = JSON.parse(readFileSync(cachePath('espn', UCL), 'utf8')) as CacheState;
        expect(after.liveComplete, state).toBe(true);
        expect(after.schedule?.index?.find((e) => e.id === '2001')?.on, state).toBe(state === 'in');
        // Another club's match keeps the competition's own gate open; yours alone decides whether it is read for you.
        expect(started(NOW + 40 * SEC), state).toBe(state === 'in' ? UCL : undefined);
        // Six minutes on, the snapshot is no longer fresh: the line names your match as syncing only while it can be on.
        cache(EPL, { age: 2 * SEC, at: NOW + 6 * MIN });
        started(NOW + 6 * MIN);
        const line = String(outSpy.mock.calls.at(-1)?.[0]);
        if (state === 'in') expect(line).toContain('ARS vs RMA live · syncing…');
        else expect(line).not.toContain('ARS vs RMA');
      } finally {
        asked.mockRestore();
      }
    }
  });

  it('your match read finished by a read that is not whole: still read for you, and the next whole read records its full time at once (found in review)', async () => {
    const late = NOW - 115 * MIN;
    const mine = fixture('2001', ARS, RMA, late);
    const status = { clock: 5700, displayClock: "90'+5'", period: 2, type: { id: '28', name: 'STATUS_FULL_TIME', state: 'post', completed: true, shortDetail: 'FT' } };
    const side = (homeAway: string, t: Side, score: string) => ({ homeAway, score, team: { id: t.id?.split(':')[1], abbreviation: t.code, displayName: t.name } });
    const final = { id: mine.id, date: mine.kickoff, name: 'x', season: { year: 2026, slug: 'league-phase' }, status, competitions: [{ id: mine.id, date: mine.kickoff, venue: { fullName: 'A Ground' }, status, competitors: [side('home', ARS, '2'), side('away', RMA, '1')] }] };
    let unreadable = true;
    const asked = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: unknown) => {
      const day = new URL(String(input)).searchParams.get('dates');
      const events = day === '20261209' ? [final, ...(unreadable ? [{ id: 'not an id', date: iso(NOW) }] : [])] : [];
      return new Response(JSON.stringify({ leagues: [{ slug: UCL, season: { year: 2026, displayName: '2026-27', startDate: '2026-07-01T04:00Z', endDate: '2027-07-01T03:59Z' } }], events }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    const snapshot = () => JSON.parse(readFileSync(cachePath('espn', UCL), 'utf8')) as CacheState;
    try {
      cache(EPL, { age: 2 * SEC });
      cache(UCL, { age: 40 * SEC, discovered: 10 * MIN, ahead: [mine], live: [live(mine)], over: { play: { seen: [{ id: '2001', at: iso(NOW - MIN) }], finished: [] } } as Partial<CacheState> });
      await runRefresh({ source: 'espn', competition: UCL, now: new Date(NOW), jitterMs: 0, beside: [EPL] });
      expect(snapshot().liveComplete).toBe(false);
      expect(snapshot().schedule?.index?.find((e) => e.id === '2001')?.on).toBe(true);
      expect(snapshot().play?.finished).toEqual([]);
      cache(EPL, { age: 2 * SEC, at: NOW + 31 * SEC });
      expect(started(NOW + 31 * SEC)).toBe(UCL);
      unreadable = false;
      await runRefresh({ source: 'espn', competition: UCL, now: new Date(NOW + 31 * SEC), jitterMs: 0, beside: [EPL] });
      expect(snapshot().liveComplete).toBe(true);
      expect(snapshot().schedule?.index?.find((e) => e.id === '2001')?.on).toBe(false);
      // Recorded by this read, at its own time (the refresher's clock runs on from the cycle's start).
      expect(snapshot().play?.finished.map((e) => e.match.id)).toEqual(['2001']);
      const at = Date.parse(snapshot().play?.finished[0]?.at ?? '');
      expect(at >= NOW + 31 * SEC && at < NOW + 32 * SEC).toBe(true);
      cache(EPL, { age: 2 * SEC, at: NOW + 62 * SEC });
      expect(started(NOW + 62 * SEC)).toBeUndefined();
    } finally {
      asked.mockRestore();
    }
  });

  it('your final read by the schedule while the record of play still has it in play: read until a whole live read records its full time, under the same bounds (found in review, round 6)', () => {
    const late = NOW - 133 * MIN;
    const ft = (m: Match): Match => ({ ...m, status: 'FT', score: { home: 2, away: 1 } });
    const [final, theirs] = [ft(fixture('2001', ARS, RMA, late)), ft(fixture('2002', INT, PSG, late))];
    const seenAt = (id: string, ms = NOW - MIN) => ({ id, at: iso(ms) });
    // The schedule read the final; the live read of that cycle failed: its list is empty and says nothing.
    const afterRead = (seen: Array<{ id: string; at: string }>, ahead = [final, theirs], over: Partial<CacheState> = { degraded: true, liveComplete: false }) =>
      extra({ ahead, schedule: { inPlayUntil: iso(NOW + HOUR), index: ahead.map((m) => ({ id: m.id, kickoff: m.kickoff, on: false })) }, over: { ...over, play: { seen, finished: [] } } });
    expect(afterRead([seenAt('2001')])).toBe(UCL);
    // ...or it was not whole (a record nobody could read).
    expect(afterRead([seenAt('2001')], [final, theirs], { liveComplete: false })).toBe(UCL);
    // Nothing seen in play: nothing owed. Another club's match seen in play opens nothing; one with no schedule and no record is nobody's.
    expect(afterRead([])).toBeUndefined();
    expect(afterRead([seenAt('2002')])).toBeUndefined();
    expect(afterRead([seenAt('2999')])).toBeUndefined();
    // Six hours after its kickoff; a stamp ahead of the clock, or six hours old: not believed.
    expect(afterRead([seenAt('2001')], [ft(fixture('2001', ARS, RMA, NOW - 6 * HOUR)), theirs])).toBeUndefined();
    expect(afterRead([seenAt('2001', NOW + MIN)])).toBeUndefined();
    expect(afterRead([seenAt('2001', NOW - 6 * HOUR)])).toBeUndefined();
    // A whole list read after the schedule that leaves it out is the last word, for a match seen in play as for one on.
    expect(afterRead([seenAt('2001')], [final, theirs], { liveComplete: true, degraded: false })).toBeUndefined();
  });

  it('the schedule reads your final in the cycle whose live read fails or is not whole: your competition is read again at its own pace, and the next whole read records full time (found in review, round 6)', async () => {
    // The runner's scene: full time recorded an hour late, at the next schedule cycle, where a healthy feed records it at once.
    const late = NOW - 133 * MIN;
    const mine = fixture('2001', ARS, RMA, late);
    const status = { clock: 5700, displayClock: "90'+5'", period: 2, type: { id: '28', name: 'STATUS_FULL_TIME', state: 'post', completed: true, shortDetail: 'FT' } };
    const side = (homeAway: string, t: Side, score: string) => ({ homeAway, score, team: { id: t.id?.split(':')[1], abbreviation: t.code, displayName: t.name } });
    const final = { id: mine.id, date: mine.kickoff, name: 'x', season: { year: 2026, slug: 'league-phase' }, status, competitions: [{ id: mine.id, date: mine.kickoff, venue: { fullName: 'A Ground' }, status, competitors: [side('home', ARS, '2'), side('away', RMA, '1')] }] };
    const snapshot = () => JSON.parse(readFileSync(cachePath('espn', UCL), 'utf8')) as CacheState;
    for (const fault of ['failed', 'not whole'] as const) {
      rmSync(join(tmp, 'cache'), { recursive: true, force: true });
      let faulty = true;
      const asked = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: unknown) => {
        const day = new URL(String(input)).searchParams.get('dates') ?? '';
        if (day.length === 8 && faulty && fault === 'failed') return new Response('{}', { status: 500 });
        const unreadable = day.length === 8 && faulty ? [{ id: 'not an id', date: iso(NOW) }] : [];
        const events = day === '202612' || day === '20261209' ? [final, ...unreadable] : unreadable;
        return new Response(JSON.stringify({ leagues: [{ slug: UCL, season: { year: 2026, displayName: '2026-27', startDate: '2026-07-01T04:00Z', endDate: '2027-07-01T03:59Z' } }], events }), { status: 200, headers: { 'content-type': 'application/json' } });
      });
      try {
        cache(EPL, { age: 2 * SEC });
        cache(UCL, { age: 40 * SEC, discovered: 2 * HOUR, ahead: [mine], live: [live(mine)], schedule: { inPlayUntil: iso(NOW + HOUR) }, over: { play: { seen: [{ id: '2001', at: iso(NOW - MIN) }], finished: [] } } as Partial<CacheState> });
        await runRefresh({ source: 'espn', competition: UCL, now: new Date(NOW), jitterMs: 0, beside: [EPL] });
        // The schedule read the final; the live read recorded nothing.
        expect(snapshot().schedule?.index?.find((e) => e.id === '2001')?.on, fault).toBe(false);
        expect(snapshot().liveComplete, fault).toBe(false);
        expect(snapshot().play?.finished, fault).toEqual([]);
        cache(EPL, { age: 2 * SEC, at: NOW + 31 * SEC });
        expect(started(NOW + 31 * SEC), fault).toBe(UCL);
        faulty = false;
        await runRefresh({ source: 'espn', competition: UCL, now: new Date(NOW + 31 * SEC), jitterMs: 0, beside: [EPL] });
        expect(snapshot().play?.finished.map((e) => e.match.id), fault).toEqual(['2001']);
        cache(EPL, { age: 2 * SEC, at: NOW + 62 * SEC });
        expect(started(NOW + 62 * SEC), fault).toBeUndefined();
      } finally {
        asked.mockRestore();
      }
    }
  });

  it('the live list alone has your match, the schedule only your next one: its refresher is started', () => {
    const next = fixture('2003', ARS, PSG, NOW + 3 * 24 * HOUR);
    for (const since of [60 * MIN, 150 * MIN]) {
      const [mine, theirs] = [fixture('2001', ARS, RMA, NOW - since), fixture('2002', INT, PSG, NOW - since)];
      expect(extra({ ahead: [next, theirs], live: [live(theirs), live(mine)], schedule: { inPlayUntil: iso(NOW + HOUR) } }), String(since)).toBe(UCL);
      expect(extra({ ahead: [next, theirs], live: [live(theirs)], schedule: { inPlayUntil: iso(NOW + HOUR) } }), String(since)).toBeUndefined();
    }
  });

  it('the schedule finds full time seconds after a live read: one more live read takes the score off and records it, then none', async () => {
    const [mine, theirs] = [fixture('2001', ARS, RMA, NOW - 141 * MIN), fixture('2002', INT, PSG, NOW - 111 * MIN)];
    const over = { clock: 5400, displayClock: "90'", period: 2, type: { id: '28', name: 'STATUS_FULL_TIME', state: 'post', completed: true, shortDetail: 'FT' } };
    const on = { clock: 5400, displayClock: "90'", period: 2, type: { id: '2', name: 'STATUS_IN_PROGRESS', state: 'in', completed: false, shortDetail: "90'" } };
    const event = (m: Match, status: object) => {
      const side = (homeAway: string, t: Side) => ({ homeAway, score: '1', team: { id: t.id?.split(':')[1], abbreviation: t.code, displayName: t.name } });
      return { id: m.id, date: m.kickoff, name: 'x', season: { year: 2026, slug: 'league-phase' }, status, competitions: [{ id: m.id, date: m.kickoff, venue: { fullName: 'A Ground' }, status, competitors: [side('home', m.home), side('away', m.away)] }] };
    };
    const day = mine.kickoff.slice(0, 10).replaceAll('-', '');
    let live3 = 0; // a live read is three requests, a day each; the schedule's names a month
    const asked = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const dates = new URL(String(url)).searchParams.get('dates') ?? '';
      if (dates.length === 8) live3++;
      const events = dates.length === 6 || dates === day ? [event(mine, over), event(theirs, on)] : [];
      return new Response(JSON.stringify({ leagues: [{ slug: UCL, season: { year: 2026, displayName: '2026-27', startDate: '2026-07-01T04:00Z', endDate: '2027-07-01T03:59Z' } }], events }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    const stored = () => JSON.parse(readFileSync(cachePath('espn', UCL), 'utf8')) as CacheState;
    const cycle = (at: number) => runRefresh({ source: 'espn', competition: UCL, now: new Date(at), jitterMs: 0, beside: [EPL] });
    try {
      cache(UCL, { age: 4 * SEC, discovered: 2 * HOUR, ahead: [mine, theirs], live: [live(mine), live(theirs)], over: { play: { seen: [{ id: '2001', at: iso(NOW - 4 * SEC) }], finished: [] } } });
      await cycle(NOW); // the schedule alone: the live list is 4 seconds old
      expect([stored().schedule?.index?.find((e) => e.id === '2001')?.on, stored().live.map((m) => m.id), live3]).toEqual([false, ['2001', '2002'], 0]);
      const at = NOW + 40 * SEC;
      cache(EPL, { at, age: 2 * SEC });
      expect(started(at)).toBe(UCL);
      await cycle(at);
      expect([stored().live.map((m) => m.id), stored().play?.finished.map((f) => f.match.id), live3]).toEqual([['2002'], ['2001'], 3]);
      cache(EPL, { at: at + 40 * SEC, age: 2 * SEC });
      expect(started(at + 40 * SEC)).toBeUndefined();
    } finally {
      asked.mockRestore();
    }
  });

  it('two records of one id that disagree: maybe yours', () => {
    const index = [{ id: '2001', kickoff: CUP.kickoff, on: true }];
    expect(extra({ ahead: [CUP, { ...OTHER, id: '2001', kickoff: iso(NOW + HOUR) }], schedule: { index } })).toBe(UCL);
  });

  it('a match that outlasts its window is read while it is yours: in the live list, or after a read that failed', () => {
    const late = NOW - 150 * MIN;
    const hold = { schedule: { inPlayUntil: iso(NOW + HOUR) } };
    const [mine, theirs] = [fixture('2001', ARS, RMA, late), fixture('2002', INT, PSG, late)];
    expect(extra({ ahead: [mine, theirs], live: [live(theirs), live(mine)], ...hold })).toBe(UCL);
    expect(extra({ ahead: [mine, theirs], live: [live(theirs)], ...hold })).toBeUndefined();
    // A failed read empties the list, and says nothing of yours.
    const seen = (id: string) => ({ ...hold, over: { degraded: true, liveComplete: false, play: { seen: [{ id, at: iso(NOW - 5 * MIN) }], finished: [] } } });
    expect(extra({ ahead: [mine, theirs], ...seen('2001') })).toBe(UCL);
    // One the record of play alone remembers, in no schedule and no list, is nobody's fixture.
    expect(extra({ ahead: [theirs], ...seen('2999') })).toBeUndefined();
    // Nothing of yours kicked off in the last six hours, or it is off: the failed read hides nothing of yours.
    expect(extra({ ahead: [theirs], ...seen('2002') })).toBeUndefined();
    expect(extra({ ahead: [fixture('2001', ARS, RMA, NOW - 7 * HOUR), theirs], ...seen('2002') })).toBeUndefined();
    expect(extra({ ahead: [fixture('2001', ARS, RMA, NOW + HOUR), theirs], ...seen('2002') })).toBeUndefined();
  });

  it('a list that is not whole can have left your match out: past its window it is asked again, until a whole one leaves it out', () => {
    const late = NOW - 150 * MIN;
    const hold = { schedule: { inPlayUntil: iso(NOW + HOUR) } };
    const [mine, theirs] = [fixture('2001', ARS, RMA, late), fixture('2002', INT, PSG, late)];
    const partial = { over: { liveComplete: false } };
    expect(extra({ ahead: [mine, theirs], live: [live(theirs)], ...hold, ...partial })).toBe(UCL);
    expect(extra({ ahead: [theirs], live: [live(theirs)], ...hold, ...partial })).toBeUndefined();
    expect(extra({ ahead: [{ ...mine, status: 'FT', score: { home: 1, away: 0 } }, theirs], live: [live(theirs)], ...hold, ...partial, schedule: { ...hold.schedule, index: [{ id: '2001', kickoff: mine.kickoff, on: false }, { id: '2002', kickoff: theirs.kickoff, on: true }] } })).toBeUndefined();
    expect(extra({ ahead: [mine, theirs], live: [live(theirs)], ...hold })).toBeUndefined();
    expect(extra({ ahead: [fixture('2001', ARS, RMA, NOW - 6 * HOUR + MIN), theirs], live: [live(theirs)], ...hold, ...partial })).toBe(UCL);
    // Its window has just ended and no list held anything in play; the other club's window keeps the competition open.
    const just = fixture('2001', ARS, RMA, NOW - 141 * MIN);
    expect(extra({ ahead: [just, OTHER], ...partial })).toBe(UCL);
    expect(extra({ ahead: [just, OTHER] })).toBeUndefined();
  });

  it('a match of yours the provider leaves in play for ever: no more than six hours past its kickoff, whoever else plays', () => {
    const stuck = (since: number, over: Partial<CacheState> = {}) => {
      const mine = fixture('2001', ARS, RMA, NOW - since);
      return extra({ ahead: [live(mine), OTHER], live: [live(mine), live(OTHER)], schedule: { inPlayUntil: iso(NOW + HOUR) }, over: { play: { seen: [{ id: '2001', at: iso(NOW - MIN) }], finished: [] }, ...over } });
    };
    expect(stuck(6 * HOUR - MIN)).toBe(UCL);
    expect(stuck(6 * HOUR)).toBeUndefined();
    expect(stuck(6 * HOUR, { liveComplete: false })).toBeUndefined();
    // Only the live list names it; then one whose kickoff was moved later than its live record says.
    const old = live(fixture('2001', ARS, RMA, NOW - 6 * HOUR));
    const hold = { schedule: { inPlayUntil: iso(NOW + HOUR) } };
    expect(extra({ ahead: [OTHER], live: [old, live(OTHER)], ...hold })).toBeUndefined();
    expect(extra({ ahead: [OTHER, fixture('2001', ARS, RMA, NOW - 3 * HOUR)], live: [old, live(OTHER)], ...hold })).toBe(UCL);
  });

  it('stamps that are no stamps: nothing throws, and the main competition is refreshed', () => {
    const bad = { toString: 1, valueOf: 1 } as unknown as string;
    const late = fixture('2001', ARS, RMA, NOW - 150 * MIN);
    for (const over of [{}, { liveComplete: false }]) {
      cache(EPL, { live: [live(CITY)], ahead: [CITY], age: 16 * SEC });
      cache(UCL, { live: [{ ...live(late), kickoff: bad }, live(OTHER)], ahead: [{ ...late, kickoff: bad }, OTHER], age: 10 * MIN, schedule: { updatedAt: bad, inPlayUntil: iso(NOW + HOUR) }, over });
      took(UCL, NOW - SEC);
      expect(started()).toBe(EPL);
    }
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

  it('in a snapshot already read: no note and no attempt record is opened to learn it', () => {
    cache(CNL, { live: [live(MEXICO)], ahead: [MEXICO], age: 2 * SEC, over: { backoffUntil: iso(NOW + 5 * MIN) } as Partial<CacheState> });
    rmSync(cachePath('espn', EPL));
    opened.length = 0;
    expect(started()).toBeUndefined();
    expect(opened.map((p) => basename(p)).filter((f) => /backoff|attempt|turn/.test(f))).toEqual([]);
  });

  it('for a reader that did not ask for the extra teams too', () => {
    const plain = (at: number) => cmdAmbient(ctxOf(at));
    expect(started(NOW, plain)).toBe(EPL);
    writeBackoffNote('espn', UCL, NOW + 5 * MIN, NOW);
    expect(started(NOW, plain)).toBeUndefined();
    expect(started(NOW + 5 * MIN + SEC, plain)).toBe(EPL);
  });

  it('the refresher is told of the others, and asks nothing while one of them is refused', async () => {
    const argv = (run?: (at: number) => void) => {
      expect(started(NOW, run)).toBe(EPL);
      return (vi.mocked(spawn).mock.calls[0] as unknown as [string, string[]])[1].slice(1);
    };
    const told = ['_refresh', '--source', 'espn', '--beside', `${UCL},${CNL}`];
    expect(argv()).toEqual(told);
    expect(argv((at) => cmdAmbient(ctxOf(at)))).toEqual(told);

    // Refused between the choice and the child's first step: what the sibling's refresher left is its note, and its snapshot.
    const asked = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{}', { status: 500 }));
    process.env.CLAUDINHO_COMPETITION = EPL;
    const before = readFileSync(cachePath('espn', EPL), 'utf8');
    try {
      for (const refused of [UCL, CNL]) {
        writeBackoffNote('espn', refused, Date.now() + 5 * MIN, Date.now());
        await buildProgram().parseAsync([process.execPath, 'claudinho', ...told]);
        expect(asked, refused).not.toHaveBeenCalled();
        expect(readFileSync(cachePath('espn', EPL), 'utf8')).toBe(before);
        expect(isLockFresh(Date.now())).toBe(false);
        rmSync(backoffNotePath('espn', refused));
        cache(refused, { at: Date.now(), over: { backoffUntil: iso(Date.now() + 5 * MIN) } as Partial<CacheState> });
        await buildProgram().parseAsync([process.execPath, 'claudinho', ...told]);
        expect(asked, `${refused}, its snapshot`).not.toHaveBeenCalled();
        rmSync(cachePath('espn', refused));
      }
      await buildProgram().parseAsync([process.execPath, 'claudinho', ...told]);
      expect(asked).toHaveBeenCalled();
      // The bundled competition's own cycle, in a match's window.
      asked.mockClear();
      const opener = Date.parse('2026-06-11T19:30:00.000Z');
      writeBackoffNote('espn', UCL, opener + 5 * MIN, opener);
      await runRefresh({ source: 'espn', competition: 'fifa.world', now: new Date(opener), jitterMs: 0, beside: [UCL] });
      expect(asked).not.toHaveBeenCalled();
      await runRefresh({ source: 'espn', competition: 'fifa.world', now: new Date(opener), jitterMs: 0 });
      expect(asked).toHaveBeenCalled();
    } finally {
      asked.mockRestore();
    }
  });

  it('the refresher asks their notes again before its second read: one refused meanwhile stops it', async () => {
    // The schedule's month, whose failure owes one live read; on the bundle, the live list, then the pairings.
    const cases = [
      { competition: EPL, now: NOW, seed: () => cache(EPL, { ahead: [CITY], age: HOUR, discovered: 2 * HOUR }) },
      { competition: 'fifa.world', now: Date.parse('2026-07-14T19:30:00Z'), seed: () => {} },
    ];
    for (const { competition, now, seed } of cases) {
      const asks = async (refusedMeanwhile: boolean) => {
        rmSync(join(tmp, 'cache'), { recursive: true, force: true });
        seed();
        const asked = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
          if (refusedMeanwhile) writeBackoffNote('espn', UCL, now + 5 * MIN, now);
          return new Response('{}', { status: 500 });
        });
        try {
          await runRefresh({ source: 'espn', competition, now: new Date(now), jitterMs: 0, beside: [UCL] });
          return asked.mock.calls.length;
        } finally {
          asked.mockRestore();
        }
      };
      const whole = await asks(false);
      const stopped = await asks(true);
      expect(stopped, competition).toBeGreaterThan(0);
      expect(stopped, competition).toBeLessThan(whole);
    }
  });

  it('what the refresher is told is slugs, and no more than a file can follow', async () => {
    const asked = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{}', { status: 500 }));
    process.env.CLAUDINHO_COMPETITION = EPL;
    const notes = async (beside: string) => {
      cache(EPL, { ahead: [CITY], age: HOUR });
      opened.length = 0;
      await buildProgram().parseAsync([process.execPath, 'claudinho', '_refresh', '--source', 'espn', '--beside', beside]);
      return [...new Set(opened.map((f) => basename(f)).filter((f) => f.startsWith('backoff') && !f.includes(EPL)))].sort();
    };
    try {
      expect(await notes(`${UCL},${CNL}`)).toEqual([backoffNotePath('espn', CNL), backoffNotePath('espn', UCL)].map((f) => basename(f)).sort());
      expect(await notes(`../../x,${CNL}`)).toEqual([basename(backoffNotePath('espn', CNL))]);
      expect(await notes(',')).toEqual([]);
      expect(await notes(`${UCL},${CNL},esp.1,ita.1`)).toHaveLength(2);
    } finally {
      asked.mockRestore();
    }
  });

  it('one competition alone: the refresher is started as it always was', () => {
    follow(EPL, undefined);
    expect(started()).toBe(EPL);
    expect((vi.mocked(spawn).mock.calls[0] as unknown as [string, string[]])[1].slice(1)).toEqual(['_refresh', '--source', 'espn']);
  });

  it('with no extra team in effect, the main one\'s alone, as before', () => {
    writeBackoffNote('espn', UCL, NOW + 5 * MIN, NOW);
    process.env.CLAUDINHO_COMPETITION = 'premier-league';
    expect(started()).toBe(EPL);
  });
});

describe('over time', () => {
  type Reader = (at: number) => void;
  const prompt: Reader = (at) => cmdPrompt(ctxOf(at), { cursor: undefined });
  const hook: Reader = (at) => cmdHook(ctxOf(at));
  const plain: Reader = (at) => cmdAmbient(ctxOf(at));
  /**
   * Runs each of `readers` (with its delay) every `gap` for `length`. A
   * refresher one starts reaches its lock 80 ms later: held, it is gone;
   * free, it has its turn and answers `busy` later (or is refused, for each of
   * `refused`: the throttle's five minutes go into its snapshot and its note;
   * into the note alone when the snapshot cannot be `replaced`; or leaves
   * nothing at all, for each of `dead`). `stuck`: the record of turns cannot
   * be written. Returns each competition's reads.
   */
  const run = (
    gap: number | (() => number),
    seeds: Record<string, Match[]>,
    { length = HOUR, refused = [], replaced = true, dead = [], cached = true, readers = [[0, prompt]], busy = 2 * SEC, stuck = false }: { length?: number; refused?: readonly string[]; replaced?: boolean; dead?: readonly string[]; cached?: boolean; readers?: ReadonlyArray<[number, Reader]>; busy?: number; stuck?: boolean } = {},
  ) => {
    const reads: Record<string, number[]> = {};
    const events: Array<{ at: number; reader?: Reader; lock?: string; done?: string }> = [];
    let running = false;
    if (cached) for (const [competition, on] of Object.entries(seeds)) cache(competition, { ahead: on, live: on.map(live) });
    for (let at = NOW; at < NOW + length; at += typeof gap === 'number' ? gap : gap()) for (const [delay, reader] of readers) events.push({ at: at + delay, reader });
    while (events.length > 0) {
      const next = events.reduce((first, event) => (event.at < first.at ? event : first));
      events.splice(events.indexOf(next), 1);
      const { at, reader, lock, done } = next;
      if (done) {
        running = false;
        const on = seeds[done] ?? [];
        const held = at + 5 * MIN;
        if (dead.includes(done)) continue;
        if (!refused.includes(done)) cache(done, { at, ahead: on, live: on.map(live) });
        else {
          if (replaced) cache(done, { at, ahead: on, live: on.map(live), over: { degraded: true, backoffUntil: iso(held) } });
          writeBackoffNote('espn', done, held, at);
        }
      } else if (running) {
        // The lock is held: a run starts nothing, a refresher is gone.
      } else if (lock) {
        running = true;
        if (!stuck) took(lock, at);
        reads[lock] = [...(reads[lock] ?? []), at];
        events.push({ at: at + busy, done: lock });
      } else if (reader) {
        const competition = started(at, reader);
        if (competition) events.push({ at: at + 80, lock: competition });
      }
    }
    return reads;
  };
  const worstGap = (reads: number[] = []) => Math.max(...[NOW, ...reads, NOW + HOUR].map((at, i, all) => at - (all[i - 1] ?? at)));
  /** On for the whole hour. */
  const on = (m: Match) => ({ ...m, kickoff: iso(NOW - 30 * MIN) });

  it('the main league and your cup match both on, a run every 5 seconds: the main one read at least every 35 seconds, the extra one every 45, inside the plan\'s counts', { timeout: 60_000 }, () => {
    follow(EPL, undefined, [UCL, ARS]);
    const reads = run(5 * SEC, { [EPL]: [on(CITY)], [UCL]: [on(CUP)] });
    expect(worstGap(reads[EPL])).toBeLessThanOrEqual(35 * SEC);
    expect(worstGap(reads[UCL])).toBeLessThanOrEqual(45 * SEC);
    // A live read is three requests: at most 720 an hour for the main one, 360 for an extra one.
    expect(reads[EPL]?.length).toBeLessThanOrEqual(240);
    expect(reads[UCL]?.length).toBeLessThanOrEqual(120);
  });

  it('three on at once, a run every 15 seconds (the band\'s): nobody starves', { timeout: 60_000 }, () => {
    follow(EPL, undefined, [UCL, ARS], [CNL, MEX]);
    const reads = run(15 * SEC, { [EPL]: [on(CITY)], [UCL]: [on(CUP)], [CNL]: [on(MEXICO)] });
    for (const competition of [EPL, UCL, CNL]) expect(worstGap(reads[competition]), competition).toBeLessThanOrEqual(75 * SEC);
    expect(Object.values(reads).flat().length).toBeLessThanOrEqual(240);
  });

  /** On from half an hour before the first run to 100 minutes after it. */
  const LONG = { length: 100 * MIN, cached: false };
  const several = { [EPL]: [on(CITY)], [UCL]: [on(CUP)], [CNL]: [on(MEXICO)] };
  const random = (from: number, to: number, seed: number) => () => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return from + Math.floor((seed / 2 ** 31) * (to - from));
  };
  it.each<[string, () => number | (() => number)]>([
    ['every 2 minutes', () => 2 * MIN],
    ['every 3 minutes', () => 3 * MIN],
    ['every 5 minutes', () => 5 * MIN],
    ['every 10 minutes', () => 10 * MIN],
    ['2 to 10 minutes apart', () => random(2 * MIN, 10 * MIN, 283)],
    ['5 seconds to 6 minutes apart', () => random(5 * SEC, 6 * MIN, 42)],
  ])('the hook alone, a prompt %s: the followed ones take turns, the just-followed included', { timeout: 60_000 }, (_, gap) => {
    for (const [extras, n] of [[[[UCL, ARS]], 2], [[[UCL, ARS], [CNL, MEX]], 3]] as Array<[Array<[string, Side]>, number]>) {
      rmSync(join(tmp, 'cache'), { recursive: true, force: true });
      follow(EPL, undefined, ...extras);
      const reads = run(gap(), several, LONG);
      const order = Object.entries(reads).flatMap(([competition, at]) => at.map((t) => [t, competition] as const)).sort((a, b) => a[0] - b[0]).map(([, competition]) => competition);
      expect(order.length).toBeGreaterThanOrEqual(8);
      for (let i = 0; i + n <= order.length; i++) expect(new Set(order.slice(i, i + n)).size, order.join()).toBe(n);
    }
  });

  it.each<[string, ReadonlyArray<[number, Reader]>]>([
    ['the hook and the statusline together', [[0, hook], [50, prompt]]],
    ['the statusline and the hook together', [[0, prompt], [50, hook]]],
    ['`ambient --json` that did not ask, and the statusline together', [[0, plain], [50, prompt]]],
    ['`ambient --json` that did not ask, and the statusline a second later', [[0, plain], [SEC, prompt]]],
    ['all three', [[0, plain], [30, hook], [60, prompt], [SEC, plain]]],
  ])('%s, a prompt every 5 minutes: no turn is lost', { timeout: 60_000 }, (_, readers) => {
    for (const extras of [[[UCL, ARS]], [[UCL, ARS], [CNL, MEX]]] as Array<Array<[string, Side]>>) {
      rmSync(join(tmp, 'cache'), { recursive: true, force: true });
      follow(EPL, undefined, ...extras);
      const followed = [EPL, ...extras.map(([competition]) => competition)];
      const reads = run(5 * MIN, several, { ...LONG, readers, busy: 300 });
      for (const competition of followed) {
        const at = [NOW, ...(reads[competition] ?? []), NOW + 100 * MIN];
        expect(Math.max(...at.slice(1).map((t, i) => t - (at[i] ?? t))), competition).toBeLessThanOrEqual(followed.length * 5 * MIN + 2 * SEC);
      }
    }
  });

  it('a record of turns that cannot be replaced: the last live reads decide, and nobody starves', { timeout: 60_000 }, () => {
    follow(EPL, undefined, [UCL, ARS], [CNL, MEX]);
    turns({ [EPL]: 3 * MIN, [UCL]: 2 * MIN, [CNL]: MIN });
    const reads = run(5 * MIN, several, { ...LONG, stuck: true });
    for (const competition of [EPL, UCL, CNL]) expect(reads[competition]?.length, competition).toBeGreaterThanOrEqual(5);
  });

  it('a run every 65 minutes, nothing on: each hourly discovery in turn, the just-followed one\'s included', () => {
    follow(EPL, undefined, [UCL, ARS]);
    const reads = run(65 * MIN, { [EPL]: [], [UCL]: [] }, { length: 40 * 65 * MIN, cached: false });
    expect(reads[EPL]).toHaveLength(20);
    expect(reads[UCL]).toHaveLength(20);
  });

  it.each([['the main one', EPL], ['the first extra one', UCL], ['the second extra one', CNL]])('three on at once and the refresher of %s dies every time: the others are read as ever', { timeout: 60_000 }, (_, dead) => {
    follow(EPL, undefined, [UCL, ARS], [CNL, MEX]);
    const reads = run(15 * SEC, several, { dead: [dead] });
    for (const competition of [EPL, UCL, CNL]) expect(worstGap(reads[competition]), competition).toBeLessThanOrEqual(75 * SEC);
  });

  it('an extra competition ESPN refuses every time: the main one is still read, once per throttle at the least', { timeout: 60_000 }, () => {
    follow(EPL, undefined, [UCL, ARS]);
    for (const replaced of [true, false]) {
      rmSync(join(tmp, 'cache'), { recursive: true, force: true });
      const reads = run(5 * SEC, { [EPL]: [on(CITY)], [UCL]: [on(CUP)] }, { refused: [UCL], replaced });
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
  ])('three on at once and ESPN refuses %s every time: each one is still asked in its turn', { timeout: 60_000 }, (_, refused) => {
    follow(EPL, undefined, [UCL, ARS], [CNL, MEX]);
    const reads = run(5 * SEC, several, { refused });
    // A throttle holds them all for five minutes. One refused: the others are read between two of its turns. Two: the
    // third is read once in two throttles.
    for (const competition of [EPL, UCL, CNL].filter((c) => !refused.includes(c))) {
      expect(worstGap(reads[competition]), competition).toBeLessThanOrEqual(refused.length * 5 * MIN + 45 * SEC);
      expect(reads[competition]?.length, competition).toBeGreaterThanOrEqual(refused.length === 1 ? 10 : 5);
    }
    for (const competition of refused) expect(reads[competition]?.length, competition).toBeGreaterThanOrEqual(Math.floor(11 / refused.length));
  });
});
