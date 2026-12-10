/**
 * HOT-PATH BUDGET GUARD — the <150ms statusline constraint, made executable.
 *
 * Two contracts:
 *  1. The built `prompt` binary, fed a fresh seeded cache, completes well inside
 *     an order-of-magnitude bound on its FASTEST of N runs — where the bound is
 *     calibrated against bare Node startup measured under the SAME machine load.
 *     Its job is to catch a heavy top-level import or accidental sync work
 *     sneaking onto the hot path, not to certify 150ms.
 *  2. In-process, `cmdPrompt`/`cmdHook` with a FRESH cache perform zero network
 *     calls and spawn zero refreshers — the hot path is cache-read + render only.
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Match } from '@claudinho/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeState } from '../src/cache';
import { cmdAmbient, cmdHook, cmdPrompt } from '../src/commands';
import type { CliConfig } from '../src/config';
import { described } from './config-of';
import * as cursorPayload from '../src/cursorPayload';
import { makeT } from '../src/i18n';

// Only `spawn` is stubbed — `execFileSync` (used to run the real binary below)
// stays real via the importOriginal spread.
vi.mock('node:child_process', async (importOriginal) => {
  const mod = await importOriginal<typeof import('node:child_process')>();
  return { ...mod, spawn: vi.fn(() => ({ unref() {} })) };
});

const DIST = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'dist', 'index.js');

function cfg(over: Partial<CliConfig> = {}): CliConfig {
  return described({
    lang: 'en',
    tz: undefined,
    json: false,
    color: false,
    source: 'espn',
    competition: 'fifa.world',
    flavor: 'off',
    markets: true,
    ...over,
  });
}

function liveMex(now: Date): Match {
  return {
    id: '760491',
    stage: 'GROUP',
    group: 'A',
    kickoff: now.toISOString(),
    venue: 'Estadio Banorte',
    home: { code: 'MEX', name: 'Mexico', flag: '🇲🇽' },
    away: { code: 'ECU', name: 'Ecuador', flag: '🇪🇨' },
    status: 'LIVE',
    minute: 30,
    score: { home: 1, away: 0 },
    updatedAt: now.toISOString(),
  };
}

/** Fresh on BOTH cadences (live + fixtures) → the hot path has nothing to refresh. */
function seedFreshCache(): void {
  const now = new Date();
  writeState({
    updatedAt: now.toISOString(),
    live: [liveMex(now)],
    degraded: false,
    source: 'espn',
    competition: 'fifa.world',
    fixtures: [liveMex(now)],
    fixturesUpdatedAt: now.toISOString(),
  });
}

const ARSENAL = { id: 'espn:359', code: 'ARS', name: 'Arsenal' };
const MEXICO = { id: 'espn:203', code: 'MEX', name: 'Mexico' };
const JAMAICA = { id: 'espn:1038', code: 'JAM', name: 'Jamaica' };
const ATLETICO = { id: 'espn:1068', code: 'ATM', name: 'Atlético Madrid' };
/** A club's match in play in a competition off the bundle. */
function liveOff(id: string, home: Match['home'], away: Match['away'], now: Date): Match {
  return { ...liveMex(now), id, stage: 'LEAGUE', group: undefined, home, away };
}

/**
 * Three followed competitions, each snapshot fresh and as full as the
 * refresher leaves one on a busy day (a live list, 64 display records), with
 * your team's match in each. Returns the config `follow --also` would have
 * written.
 */
function seedThree() {
  const now = new Date();
  const at = now.toISOString();
  seedFreshCache();
  for (const [competition, mine, rival] of [['uefa.champions', ARSENAL, ATLETICO], ['concacaf.nations.league', MEXICO, JAMAICA]] as const) {
    const other = (i: number) => ({ id: `espn:${9000 + i}`, code: `C${i}`, name: `Club ${i}` });
    const others = Array.from({ length: 64 }, (_, i) => liveOff(String(800000 + i), other(2 * i), other(2 * i + 1), now));
    writeState({
      updatedAt: at,
      live: [...others.slice(0, 20), liveOff('900001', mine, rival, now)],
      liveComplete: true,
      degraded: false,
      source: 'espn',
      competition,
      schedule: {
        index: others.map((m) => ({ id: m.id, kickoff: m.kickoff, on: true })),
        fixtures: others.map((m) => ({ ...m, status: 'SCHEDULED' as const })),
        updatedAt: at,
        attemptedAt: at,
        failures: 0,
        complete: true,
      },
    });
  }
  return {
    version: 1 as const,
    competition: 'fifa.world',
    team: { code: 'MEX', name: 'Mexico' },
    also: [
      { competition: 'uefa.champions', team: ARSENAL },
      { competition: 'concacaf.nations.league', team: MEXICO },
    ],
  };
}

let dir: string;
const origEnv = {
  cache: process.env.XDG_CACHE_HOME,
  comp: process.env.CLAUDINHO_COMPETITION,
  team: process.env.CLAUDINHO_TEAM,
  flags: process.env.CLAUDINHO_FLAGS,
};
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'claudinho-latency-'));
  process.env.XDG_CACHE_HOME = dir;
  delete process.env.CLAUDINHO_COMPETITION;
  delete process.env.CLAUDINHO_TEAM;
  process.env.CLAUDINHO_FLAGS = 'on';
  // In-process cmdPrompt must never read real stdin — readFileSync(0) hangs on
  // Windows workers (open writerless pipe). The spawned-binary test below
  // exercises the real drain with an explicit EOF (`input: ''`).
  vi.spyOn(cursorPayload, 'readCursorPayload').mockReturnValue(undefined);
  vi.mocked(spawn).mockClear();
});
afterEach(() => {
  const { cache, comp, team, flags } = origEnv;
  if (cache === undefined) delete process.env.XDG_CACHE_HOME;
  else process.env.XDG_CACHE_HOME = cache;
  if (comp === undefined) delete process.env.CLAUDINHO_COMPETITION;
  else process.env.CLAUDINHO_COMPETITION = comp;
  if (team === undefined) delete process.env.CLAUDINHO_TEAM;
  else process.env.CLAUDINHO_TEAM = team;
  if (flags === undefined) delete process.env.CLAUDINHO_FLAGS;
  else process.env.CLAUDINHO_FLAGS = flags;
  rmSync(dir, { recursive: true, force: true });
});

describe('hot path performs no I/O beyond the cache read (in-process)', () => {
  it('cmdPrompt/cmdHook/cmdAmbient with a fresh cache: zero fetches, zero refresher spawns', () => {
    seedFreshCache();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const outSpy = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    try {
      cmdPrompt({ cfg: cfg(), t: makeT('en') });
      cmdHook({ cfg: cfg(), t: makeT('en') });
      cmdAmbient({ cfg: cfg(), t: makeT('en') });
    } finally {
      outSpy.mockRestore();
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(vi.mocked(spawn)).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe('three followed competitions', () => {
  it('cmdPrompt/cmdHook/cmdAmbient with every snapshot fresh: your three matches, zero fetches, zero refresher spawns', () => {
    const config = seedThree();
    const three = () => ({ cfg: cfg({ pin: config.team, userConfig: { path: '', read: { kind: 'read', config } } }), t: makeT('en') });
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    let printed = '';
    const outSpy = vi.spyOn(process.stdout, 'write').mockImplementation((c: unknown) => {
      printed += String(c);
      return true;
    });
    process.env.CLAUDINHO_AMBIENT_ALSO = '1';
    try {
      cmdPrompt(three());
      cmdHook(three());
      cmdAmbient(three());
    } finally {
      delete process.env.CLAUDINHO_AMBIENT_ALSO;
      outSpy.mockRestore();
    }
    expect(printed.split('\n')[0]).toBe("⚽ 🇲🇽 1–0 🇪🇨 30' · ARS 1–0 ATM 30' · 🇲🇽 1–0 🇯🇲 30'");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(vi.mocked(spawn)).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe.skipIf(!existsSync(DIST))('built `prompt` (and `ambient --json`, the plugin\'s timer) stays inside the latency budget', () => {
  // Loose bounds absorb CI-runner noise while still catching an order-of-magnitude
  // regression (the real budget is <150ms; warm p50 measured ~50ms on dev hardware).
  const BOUND_MS = process.platform === 'win32' ? 1500 : 500;

  // Generous it-timeout: under parallel load the 20 sequential spawns can take
  // >5s AGGREGATE (vitest's default) without any single run being slow. A truly
  // hung binary still fails loud via execFileSync's own 15s per-run timeout.
  it(
    `fastest of 10 runs beats max(${BOUND_MS}ms, 10× bare-Node floor) and renders the seeded match`,
    { timeout: 120_000 },
    () => {
      seedFreshCache();
      const env = { ...process.env }; // carries XDG_CACHE_HOME + CLAUDINHO_FLAGS from beforeEach
      const promptTimes: number[] = [];
      const floorTimes: number[] = [];
      const ambientTimes: number[] = [];
      let lastOut = '';
      let lastAmbient = '';
      for (let i = 0; i < 10; i++) {
        // Interleave a bare `node -e ''` with each prompt run so both samples
        // see the same load profile — the floor is the calibration probe.
        let t0 = performance.now();
        execFileSync(process.execPath, ['-e', ''], { env, timeout: 15_000 });
        floorTimes.push(performance.now() - t0);
        t0 = performance.now();
        lastOut = execFileSync(process.execPath, [DIST, 'prompt'], {
          env,
          encoding: 'utf8',
          input: '', // immediate stdin EOF — the Cursor-payload drain must not block
          timeout: 15_000,
        });
        promptTimes.push(performance.now() - t0);
        t0 = performance.now();
        lastAmbient = execFileSync(process.execPath, [DIST, 'ambient', '--json'], { env, encoding: 'utf8', input: '', timeout: 15_000 });
        ambientTimes.push(performance.now() - t0);
      }
      expect(lastOut).toContain('🇲🇽'); // it actually rendered from the seeded cache
      expect((JSON.parse(lastAmbient) as { line: string }).line).toBe(lastOut.trim()); // the same line, as one object
      // MIN of the runs, not the median: co-scheduling noise (e.g. `pnpm -r test`
      // running three suites on one machine) only ever ADDS time, so under load
      // the median measures the machine, not the binary (observed: median 890ms
      // during the 0.9.0 release gate while passing in isolation).
      const fastest = Math.min(...promptTimes);
      // ...and even the fastest run rides the loaded-machine floor when the load
      // is sustained rather than spiky (observed post-min-fix: fastest 656ms
      // under `pnpm -r test`). So the bound is calibrated: bare Node startup,
      // measured under the SAME load, is the floor no Node CLI can beat. Idle,
      // `prompt` costs ~1.5-2.5× the floor (~50ms vs ~30ms warm), so 10× floor
      // is an order-of-magnitude allowance that honest contention — which
      // inflates both samples together — stays under, while a hot-path
      // regression (heavy import, sync work) inflates ONLY the prompt side and
      // blows the ratio. On a quiet machine the absolute bound governs,
      // keeping today's strictness.
      const floor = Math.min(...floorTimes);
      const bound = Math.max(BOUND_MS, floor * 10);
      expect(
        fastest,
        `prompt runs: ${promptTimes.map((t) => t.toFixed(0)).join(', ')}ms; ` +
          `bare-node floor: ${floor.toFixed(0)}ms → bound ${bound.toFixed(0)}ms`,
      ).toBeLessThan(bound);
      // The plugin runs `ambient --json` on its timer: the same reader, the same bound.
      expect(Math.min(...ambientTimes), `ambient runs: ${ambientTimes.map((t) => t.toFixed(0)).join(', ')}ms → bound ${bound.toFixed(0)}ms`).toBeLessThan(bound);
    },
  );

  it('three followed competitions, every snapshot full: the fastest of 10 runs, beside one competition under the same load', { timeout: 120_000 }, () => {
    const config = seedThree();
    const home = join(dir, 'config');
    mkdirSync(join(home, 'claudinho'), { recursive: true });
    const env = { ...process.env, XDG_CONFIG_HOME: home };
    const run = (saved: object) => {
      writeFileSync(join(home, 'claudinho', 'config.json'), JSON.stringify(saved));
      const t0 = performance.now();
      const line = execFileSync(process.execPath, [DIST, 'prompt'], { env, encoding: 'utf8', input: '', timeout: 15_000 });
      return { ms: performance.now() - t0, line: line.trim() };
    };
    const { also: _also, ...alone } = config;
    const one: number[] = [];
    const three: number[] = [];
    for (let i = 0; i < 10; i++) {
      one.push(run(alone).ms);
      const r = run(config);
      three.push(r.ms);
      expect(r.line).toBe("⚽ 🇲🇽 1–0 🇪🇨 30' · ARS 1–0 ATM 30' · 🇲🇽 1–0 🇯🇲 30'");
    }
    // Two more files read and a few records sealed: a regression alarm against the same binary with one competition.
    const bound = Math.max(BOUND_MS, Math.min(...one) * 2);
    expect(Math.min(...three), `one: ${one.map((t) => t.toFixed(0)).join(', ')}ms; three: ${three.map((t) => t.toFixed(0)).join(', ')}ms`).toBeLessThan(bound);
  });
});
