/**
 * The ambient surfaces across the SAVED teams ("your teams, wherever they
 * play"): the statusline, the hook, `vibe`, and `ambient --json` for a reader
 * that asks (`CLAUDINHO_AMBIENT_ALSO=1`). Beside the main competition's
 * snapshot each reads the snapshot of every extra entry (`follow --also`), and
 * from it that entry's team alone. It is so only while the saved choice
 * decides and no CLAUDINHO_TEAM is set; otherwise, with no extra entry, and for
 * a reader that did not ask, every byte is the one it was and no other
 * snapshot is opened. The lines are the maintainer's approved mocks.
 *
 * Everything goes through the commands: a config file, cache files, a clock.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Match } from '@claudinho/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Every file opened, so a case can say which snapshots a surface read. */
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
// No case starts a process: the refresher is someone else's test.
vi.mock('node:child_process', async (importOriginal) => {
  const mod = await importOriginal<typeof import('node:child_process')>();
  return { ...mod, spawn: vi.fn(() => ({ unref() {} })) };
});

import { type CacheState, cachePath, writeState } from '../src/cache';
import { cmdAmbient, cmdHook, cmdPrompt, cmdVibe } from '../src/commands';
import { resolveConfig } from '../src/config';
import { makeT } from '../src/i18n';

const MIN = 60_000;
const HOUR = 60 * MIN;
const NOW = new Date('2026-12-09T19:07:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();

const team = (id: number, code: string, name: string) => ({ id: `espn:${id}`, code, name });
const ARS = team(359, 'ARS', 'Arsenal');
const BOU = team(349, 'BOU', 'AFC Bournemouth');
const MCI = team(382, 'MCI', 'Manchester City');
const EVE = team(368, 'EVE', 'Everton');
const LIV = team(364, 'LIV', 'Liverpool');
const TOT = team(367, 'TOT', 'Tottenham Hotspur');
const RMA = team(86, 'RMA', 'Real Madrid');
const INT = team(110, 'INT', 'Internazionale');
const PSG = team(160, 'PSG', 'Paris Saint-Germain');
const GDL = team(219, 'GDL', 'Guadalajara');
const PAC = team(234, 'PAC', 'Pachuca');
const AME = team(227, 'AME', 'América');
const TOL = team(223, 'TOL', 'Toluca');
const MEX = team(203, 'MEX', 'Mexico');
const JAM = team(1038, 'JAM', 'Jamaica');
type Side = ReturnType<typeof team>;

const CUP_KICKOFF = Date.parse('2026-12-09T20:00:00.000Z');
const LEAGUE_KICKOFF = Date.parse('2026-12-13T14:00:00.000Z');

const fixture = (id: string, home: Side, away: Side, kickoff: number, over: Partial<Match> = {}): Match => ({
  id,
  stage: 'REGULAR',
  kickoff: iso(kickoff),
  venue: 'A Ground',
  home,
  away,
  status: 'SCHEDULED',
  updatedAt: NOW.toISOString(),
  ...over,
});
const inPlay = (id: string, home: Side, away: Side, score: [number, number], minute: number, at = NOW.getTime()): Match =>
  fixture(id, home, away, at - minute * MIN, { status: 'LIVE', minute, score: { home: score[0], away: score[1] } });

const LEAGUE = fixture('1001', ARS, BOU, LEAGUE_KICKOFF);
const CUP = fixture('2001', ARS, RMA, CUP_KICKOFF, { stage: 'LEAGUE' });
const CUP_LIVE = inPlay('2001', ARS, RMA, [1, 0], 34);
const CITY = inPlay('1002', MCI, EVE, [2, 1], 70);
const ANFIELD = inPlay('1003', LIV, TOT, [0, 0], 68);
const CHIVAS = inPlay('3001', GDL, PAC, [1, 0], 28);
const MEXICO = inPlay('4001', MEX, JAM, [0, 0], 12);

let tmp: string;
const ENV = ['XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'CLAUDINHO_COMPETITION', 'CLAUDINHO_TEAM', 'CLAUDINHO_LANG', 'CLAUDINHO_FLAGS', 'CLAUDINHO_MAX', 'CLAUDINHO_COMPACT', 'CLAUDINHO_AMBIENT_ALSO', 'LANG'] as const;
const saved: Record<string, string | undefined> = {};
const outSpy = vi.spyOn(process.stdout, 'write');
let writes: string[] = [];
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'claudinho-ambient-across-'));
  for (const k of ENV) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  process.env.XDG_CONFIG_HOME = join(tmp, 'config');
  process.env.XDG_CACHE_HOME = join(tmp, 'cache');
  process.env.CLAUDINHO_FLAGS = 'on';
  outSpy.mockImplementation((c: unknown) => {
    writes.push(String(c));
    return true;
  });
});
afterEach(() => {
  outSpy.mockReset();
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  rmSync(tmp, { recursive: true, force: true });
});

/** The saved choice. */
const follow = (competition: string, pinned: object | undefined, ...also: Array<[string, object]>) => {
  mkdirSync(join(tmp, 'config', 'claudinho'), { recursive: true });
  const config = { version: 1, competition, ...(pinned ? { team: pinned } : {}), ...(also.length ? { also: also.map(([c, t]) => ({ competition: c, team: t })) } : {}) };
  writeFileSync(join(tmp, 'config', 'claudinho', 'config.json'), JSON.stringify(config));
};
/** A competition's snapshot as the refresher leaves it: the live list just read (or `ago` before), the schedule ahead. */
const cache = (competition: string, what: { live?: Match[]; ahead?: Match[]; ago?: number; now?: Date; over?: Partial<CacheState> }) => {
  const now = (what.now ?? NOW).getTime();
  const at = iso(now - (what.ago ?? 0));
  const ahead = what.ahead ?? [];
  writeState(
    {
      updatedAt: at,
      live: what.live ?? [],
      liveComplete: true,
      degraded: false,
      source: 'espn',
      competition,
      schedule: {
        index: ahead.map((m) => ({ id: m.id, kickoff: m.kickoff, on: !['FT', 'POSTPONED', 'CANCELLED'].includes(m.status) })),
        fixtures: ahead,
        updatedAt: at,
        attemptedAt: at,
        failures: 0,
        complete: true,
      },
      ...what.over,
    } as CacheState,
    now,
  );
};
const ctxOf = (now: Date, opts: { competition?: string; lang?: string; json?: boolean } = {}) => {
  const cfg = resolveConfig({ tz: 'America/Los_Angeles', color: false, source: 'espn', flavor: 'off', lang: 'en', ...opts });
  return { cfg, t: makeT(cfg.lang), now };
};
const printed = (run: () => void): string => {
  writes = [];
  run();
  return writes.join('');
};
const line = (now = NOW, opts: { competition?: string } = {}) => printed(() => cmdPrompt(ctxOf(now, opts), { cursor: undefined })).trimEnd();
const hook = (now = NOW) => printed(() => cmdHook(ctxOf(now))).trimEnd();
const ambient = (opts: { now?: Date; columns?: number; lang?: string; competition?: string } = {}) =>
  printed(() => cmdAmbient(ctxOf(opts.now ?? NOW, { ...(opts.lang ? { lang: opts.lang } : {}), ...(opts.competition ? { competition: opts.competition } : {}), json: true }), { columns: opts.columns }));
// biome-ignore lint/suspicious/noExplicitAny: the printed object, read as a program reads it.
const asked = (opts: Parameters<typeof ambient>[0] = {}): any => {
  process.env.CLAUDINHO_AMBIENT_ALSO = '1';
  try {
    return JSON.parse(ambient(opts));
  } finally {
    delete process.env.CLAUDINHO_AMBIENT_ALSO;
  }
};

const CL_ARS: [string, object] = ['uefa.champions', ARS];
const NL_MEX: [string, object] = ['concacaf.nations.league', MEX];

describe('the statusline: the approved mocks', () => {
  beforeEach(() => follow('eng.1', ARS, CL_ARS));

  it('just after `follow --also`, with no snapshot of it yet: the line it was', () => {
    cache('eng.1', { ahead: [LEAGUE] });
    expect(line()).toBe('⚽ ARS vs BOU in 3d18h');
  });

  it('an hour before the cup match', () => {
    cache('eng.1', { ahead: [LEAGUE] });
    cache('uefa.champions', { ahead: [CUP] });
    expect(line()).toBe('⚽ ARS vs RMA in 53m');
  });

  it('kickoff, before the first read', () => {
    const now = new Date(CUP_KICKOFF + MIN);
    cache('eng.1', { ahead: [LEAGUE], now });
    cache('uefa.champions', { ahead: [CUP], ago: 20 * MIN, now });
    expect(line(now)).toBe('⚽ ARS vs RMA live · syncing…');
  });

  it('kickoff, read whole and not marked live yet: now', () => {
    const now = new Date(CUP_KICKOFF + MIN);
    cache('eng.1', { ahead: [LEAGUE], now });
    cache('uefa.champions', { ahead: [CUP], now });
    expect(line(now)).toBe('⚽ ARS vs RMA now');
  });

  it('the cup match in play', () => {
    cache('eng.1', { ahead: [LEAGUE] });
    cache('uefa.champions', { live: [CUP_LIVE] });
    expect(line()).toBe("⚽ ARS 1–0 RMA 34'");
  });

  it('the cup match and two league matches in play', () => {
    cache('eng.1', { live: [CITY, ANFIELD], ahead: [LEAGUE] });
    cache('uefa.champions', { live: [CUP_LIVE] });
    expect(line()).toBe("⚽ ARS 1–0 RMA 34' · MCI 2–1 EVE 70' · LIV 0–0 TOT 68'");
  });

  it('two of your teams in play at once, a club and a nation', () => {
    follow('mex.1', GDL, NL_MEX);
    cache('mex.1', { live: [CHIVAS] });
    cache('concacaf.nations.league', { live: [MEXICO] });
    expect(line()).toBe("⚽ GDL 1–0 PAC 28' · 🇲🇽 0–0 🇯🇲 12'");
  });

  it('after full time', () => {
    const now = new Date(CUP_KICKOFF + 2 * HOUR);
    cache('eng.1', { ahead: [LEAGUE], now });
    cache('uefa.champions', { ahead: [{ ...CUP, status: 'FT', score: { home: 1, away: 0 } }], now });
    expect(line(now)).toBe('⚽ ARS vs BOU in 3d16h');
  });

  it('nothing known', () => {
    expect(line()).toBe('⚽ —');
    cache('eng.1', {});
    cache('uefa.champions', {});
    expect(line()).toBe('⚽ —');
  });
});

describe('matches in play: yours first, the others as today', () => {
  it('your main team in play: the extra teams beside it, the league\'s others counted', () => {
    follow('mex.1', GDL, NL_MEX);
    cache('mex.1', { live: [inPlay('3002', AME, TOL, [1, 1], 40), CHIVAS, inPlay('3003', PAC, TOL, [0, 2], 41)] });
    cache('concacaf.nations.league', { live: [MEXICO] });
    expect(line()).toBe("⚽ GDL 1–0 PAC 28' · 🇲🇽 0–0 🇯🇲 12' +2");
  });

  it('CLAUDINHO_MAX limits the league\'s others, never your own matches', () => {
    follow('mex.1', GDL, NL_MEX, CL_ARS);
    cache('mex.1', { live: [CHIVAS] });
    cache('concacaf.nations.league', { live: [MEXICO] });
    cache('uefa.champions', { live: [CUP_LIVE] });
    process.env.CLAUDINHO_MAX = '1';
    expect(line()).toBe("⚽ GDL 1–0 PAC 28' · 🇲🇽 0–0 🇯🇲 12' · ARS 1–0 RMA 34'");
    follow('eng.1', ARS, CL_ARS);
    cache('eng.1', { live: [CITY, ANFIELD] });
    expect(line()).toBe("⚽ ARS 1–0 RMA 34' +2");
    process.env.CLAUDINHO_MAX = '2';
    expect(line()).toBe("⚽ ARS 1–0 RMA 34' · MCI 2–1 EVE 70' +1");
  });

  it('CLAUDINHO_MAX below your extra matches, none of the main team\'s in play: yours all the same', () => {
    follow('eng.1', undefined, CL_ARS, NL_MEX);
    cache('eng.1', { live: [CITY] });
    cache('uefa.champions', { live: [CUP_LIVE] });
    cache('concacaf.nations.league', { live: [MEXICO] });
    process.env.CLAUDINHO_MAX = '1';
    expect(line()).toBe("⚽ ARS 1–0 RMA 34' · 🇲🇽 0–0 🇯🇲 12' +1");
  });

  it('a team plays one match at a time: a second one its snapshot claims is with the others', () => {
    follow('eng.1', undefined, CL_ARS);
    cache('eng.1', { live: [CITY] });
    cache('uefa.champions', { live: [CUP_LIVE, inPlay('2009', INT, ARS, [0, 0], 3)] });
    expect(line()).toBe("⚽ ARS 1–0 RMA 34' · MCI 2–1 EVE 70' · INT 0–0 ARS 3'");
    process.env.CLAUDINHO_MAX = '1';
    expect(line()).toBe("⚽ ARS 1–0 RMA 34' +2");
  });

  it('a side with no id is your team by its code and name; by another label it is unread, never another club\'s', () => {
    follow('eng.1', undefined, CL_ARS);
    cache('eng.1', { live: [CITY] });
    const { id: _ars, ...arsenal } = ARS;
    const { id: _int, ...inter } = INT;
    cache('uefa.champions', { live: [{ ...CUP_LIVE, home: arsenal }] });
    expect(line()).toBe("⚽ ARS 1–0 RMA 34' · MCI 2–1 EVE 70'");
    cache('uefa.champions', { live: [{ ...CUP_LIVE, home: inter }] });
    expect(line()).toBe("⚽ MCI 2–1 EVE 70' +more");
  });

  it('your team is known by what the one constructor makes of the record, never by its raw spelling', () => {
    follow('eng.1', undefined, CL_ARS);
    cache('eng.1', { live: [CITY] });
    // An id that is no id is dropped by the seal: the code and the name decide, as for the main competition.
    for (const id of ['INVALID', '', 'espn:', 359]) {
      cache('uefa.champions', { live: [{ ...CUP_LIVE, home: { ...ARS, id } as never }] });
      expect(line(), String(id)).toBe("⚽ ARS 1–0 RMA 34' · MCI 2–1 EVE 70'");
    }
    cache('eng.1', { ahead: [LEAGUE] });
    cache('uefa.champions', { ahead: [{ ...CUP, home: { ...ARS, id: 'INVALID' } as never }], over: { play: { seen: [], finished: [{ match: { ...CUP_LIVE, id: '2008', status: 'FT', home: { ...ARS, id: 'INVALID' } }, at: iso(NOW.getTime() - MIN) }] } } as never });
    expect(line()).toBe('⚽ ARS vs RMA in 53m');
    expect(asked().also[0].finished.map((m: { id: string }) => m.id)).toEqual(['2008']);
    // A nation followed at the World Cup, by its code, upper-cased by the seal.
    const now = new Date('2026-06-11T20:00:00.000Z');
    const mexico = { ...inPlay('760415', { code: 'mex', name: 'Mexico' } as Side, { code: 'RSA', name: 'South Africa' } as Side, [1, 0], 50, now.getTime()), stage: 'GROUP' as const };
    const others = { ...mexico, id: '760416', home: { code: 'KOR', name: 'South Korea' } as Side, away: { code: 'cze', name: 'Czechia' } as Side };
    follow('eng.1', undefined, ['fifa.world', { code: 'MEX', name: 'Mexico' }]);
    cache('fifa.world', { live: [others, mexico], now });
    expect(line(now)).toBe("⚽ 🇲🇽 1–0 🇿🇦 50'");
    expect(asked({ now }).also[0].live).toMatchObject({ total: 1, complete: true });
  });

  it('the extra teams in the file\'s order', () => {
    cache('uefa.champions', { live: [CUP_LIVE] });
    cache('concacaf.nations.league', { live: [MEXICO] });
    follow('mex.1', GDL, CL_ARS, NL_MEX);
    expect(line()).toBe("⚽ ARS 1–0 RMA 34' · 🇲🇽 0–0 🇯🇲 12'");
    follow('mex.1', GDL, NL_MEX, CL_ARS);
    expect(line()).toBe("⚽ 🇲🇽 0–0 🇯🇲 12' · ARS 1–0 RMA 34'");
  });

  it('the extra competition\'s other matches are neither shown nor counted', () => {
    follow('eng.1', ARS, CL_ARS);
    cache('eng.1', { ahead: [LEAGUE] });
    cache('uefa.champions', { live: [inPlay('2002', INT, PSG, [3, 3], 60), CUP_LIVE, inPlay('2003', PSG, INT, [0, 0], 1)] });
    expect(line()).toBe("⚽ ARS 1–0 RMA 34'");
    cache('uefa.champions', { live: [inPlay('2002', INT, PSG, [3, 3], 60)] });
    expect(line()).toBe('⚽ ARS vs BOU in 3d18h');
  });

  it('your team by its id, whatever another club is coded', () => {
    follow('eng.1', undefined, CL_ARS);
    cache('uefa.champions', { live: [inPlay('2004', team(2670, 'ARS', 'Arsenal Tula'), PSG, [2, 0], 50)] });
    expect(line()).toBe('⚽ —');
    cache('uefa.champions', { live: [inPlay('2005', INT, { ...ARS, code: 'AFC', name: 'The Arsenal' }, [0, 1], 50)] });
    expect(line()).toBe("⚽ INT 0–1 AFC 50'");
  });

  it('a live match beats another competition still syncing', () => {
    follow('eng.1', undefined, CL_ARS);
    cache('eng.1', { ahead: [fixture('1004', MCI, EVE, NOW.getTime() - 5 * MIN)], ago: 10 * MIN });
    expect(line()).toBe('⚽ MCI vs EVE live · syncing…');
    cache('uefa.champions', { live: [CUP_LIVE] });
    expect(line()).toBe("⚽ ARS 1–0 RMA 34' +more");
  });

  it('a match of yours that can be on and that its snapshot cannot confirm is never hidden by another\'s live line', () => {
    follow('eng.1', undefined, CL_ARS);
    cache('eng.1', { live: [CITY] });
    const on = fixture('2001', ARS, RMA, NOW.getTime() - 10 * MIN);
    const [alone, marked] = ["⚽ MCI 2–1 EVE 70'", "⚽ MCI 2–1 EVE 70' +more"];
    const more = '(more live matches may not be shown)';
    // Read in part, refused, or too old: syncing by itself, so `+more` behind a live line.
    for (const unsure of [{ over: { liveComplete: false } }, { over: { degraded: true, liveComplete: false } }, { ago: 10 * MIN }]) {
      cache('uefa.champions', { ahead: [on], ...unsure });
      expect(line(), JSON.stringify(unsure)).toBe(marked);
      expect(hook().split('\n').at(-1), JSON.stringify(unsure)).toBe(more);
    }
    // Read whole and not marked live yet: nothing is hidden. Nor with no match of yours in its window, however the
    // snapshot was left (one just followed has read nothing live yet; the last read of a finished match can have failed).
    cache('uefa.champions', { ahead: [on] });
    expect(line()).toBe(alone);
    for (const ahead of [[], [CUP], [fixture('2002', INT, PSG, NOW.getTime() - 10 * MIN)]]) {
      for (const unsure of [{ over: { liveComplete: false } }, { over: { degraded: true, liveComplete: false } }, { ago: HOUR }]) {
        cache('uefa.champions', { ahead, ...unsure });
        expect(line(), JSON.stringify(unsure)).toBe(alone);
        expect(hook(), JSON.stringify(unsure)).not.toContain(more);
      }
    }
  });

  it('a competition with a live match read is never also syncing: the main one followed alone says what it always said', () => {
    // Its live read left a record out, and your match there kicked off ten minutes ago: known limits of one competition.
    const bou = fixture('1001', ARS, BOU, NOW.getTime() - 10 * MIN);
    const part = { live: [CITY], ahead: [bou], over: { liveComplete: false } };
    follow('eng.1', ARS);
    cache('eng.1', part);
    const alone = [line(), hook()];
    expect(alone[0]).toBe("⚽ MCI 2–1 EVE 70'");
    expect(alone[1]).not.toContain('may not be shown');
    follow('eng.1', ARS, CL_ARS);
    cache('uefa.champions', {});
    expect([line(), hook()]).toEqual(alone);
  });

  it('an extra snapshot too old to show: its score is gone, as the main one\'s would be', () => {
    follow('eng.1', ARS, CL_ARS);
    cache('eng.1', { ahead: [LEAGUE] });
    cache('uefa.champions', { live: [CUP_LIVE], ago: 6 * MIN });
    expect(line()).toBe('⚽ ARS vs BOU in 3d18h');
  });

  it('an extra list that could not be read whole says so beside a live line, unless your match was in it', () => {
    follow('eng.1', undefined, CL_ARS);
    cache('eng.1', { live: [CITY] });
    cache('uefa.champions', { live: [null as never, {} as never] });
    expect(line()).toBe("⚽ MCI 2–1 EVE 70' +more");
    cache('uefa.champions', { live: [null as never, CUP_LIVE] });
    expect(line()).toBe("⚽ ARS 1–0 RMA 34' · MCI 2–1 EVE 70'");
  });

  it('the records examined in an extra list are bounded, as the main one\'s are', () => {
    follow('eng.1', undefined, CL_ARS);
    cache('eng.1', { live: [CITY] });
    const others = Array.from({ length: 512 }, (_, i) => inPlay(String(5000 + i), INT, PSG, [0, 0], 1));
    cache('uefa.champions', { live: [...others, CUP_LIVE] });
    expect(line()).toBe("⚽ MCI 2–1 EVE 70' +more");
    cache('uefa.champions', { live: [...others.slice(1), CUP_LIVE] });
    expect(line()).toBe("⚽ ARS 1–0 RMA 34' · MCI 2–1 EVE 70'");
  });
});

describe('syncing: yours first, and only your match of an extra competition', () => {
  const now = new Date(CUP_KICKOFF + 5 * MIN);

  it('another club\'s match in the extra competition\'s window is not yours to sync', () => {
    follow('eng.1', ARS, CL_ARS);
    cache('eng.1', { ahead: [LEAGUE], now });
    cache('uefa.champions', { ahead: [fixture('2002', INT, PSG, CUP_KICKOFF)], ago: 20 * MIN, now });
    expect(line(now)).toBe('⚽ ARS vs BOU in 3d17h');
  });

  it('a hold of the extra competition with no fixture of yours in its window is not a match of yours', () => {
    follow('eng.1', ARS, CL_ARS);
    cache('eng.1', { ahead: [LEAGUE], now });
    cache('uefa.champions', { ago: 20 * MIN, now, over: { schedule: { attemptedAt: iso(now.getTime()), failures: 0, inPlayUntil: iso(now.getTime() + HOUR) } } });
    expect(line(now)).toBe('⚽ ARS vs BOU in 3d17h');
  });

  it('both syncing: your match named, the others counted', () => {
    follow('eng.1', ARS, CL_ARS);
    cache('eng.1', { ahead: [fixture('1004', MCI, EVE, CUP_KICKOFF), fixture('1005', LIV, TOT, CUP_KICKOFF)], ago: 20 * MIN, now });
    cache('uefa.champions', { ahead: [CUP, fixture('2002', INT, PSG, CUP_KICKOFF)], ago: 20 * MIN, now });
    expect(line(now)).toBe('⚽ ARS vs RMA live · syncing… +2');
  });

  it('a read that was not whole is not "nothing on": your match is syncing', () => {
    follow('eng.1', ARS, CL_ARS);
    cache('eng.1', { ahead: [LEAGUE], now });
    cache('uefa.champions', { ahead: [CUP], now, over: { liveComplete: false } });
    expect(line(now)).toBe('⚽ ARS vs RMA live · syncing…');
  });
});

describe('the countdown: the soonest of yours', () => {
  it("a nation followed off the World Cup never counts down to the World Cup's bundled schedule", () => {
    // Mexico opens the bundled World Cup this day; the Nations League's snapshot holds no match of theirs.
    const june = new Date('2026-06-11T16:00:00.000Z');
    follow('eng.1', undefined, NL_MEX);
    cache('eng.1', { now: june });
    cache('concacaf.nations.league', { now: june });
    expect(line(june)).toBe('⚽ —');
    expect(asked({ now: june }).also[0].next).toBeNull();
  });

  const soon = fixture('1004', MCI, EVE, NOW.getTime() + 2 * HOUR);
  const cupLater = { ...CUP, kickoff: iso(NOW.getTime() + 5 * 24 * HOUR) };

  it('your main team\'s match when it is the sooner', () => {
    follow('eng.1', ARS, CL_ARS);
    cache('eng.1', { ahead: [soon, LEAGUE] });
    cache('uefa.champions', { ahead: [cupLater] });
    expect(line()).toBe('⚽ ARS vs BOU in 3d18h');
  });

  it('a due match is "now" until ITS snapshot\'s record of play holds it, on the line and in its entry', () => {
    follow('eng.1', ARS, CL_ARS);
    const due = fixture('2001', ARS, RMA, NOW.getTime() - 10 * MIN);
    const seen = { seen: [{ id: '2001', at: iso(NOW.getTime() - 5 * MIN) }], finished: [] };
    // The main competition's record says nothing of another competition's match.
    cache('eng.1', { ahead: [LEAGUE], over: { play: seen } as never });
    cache('uefa.champions', { ahead: [due] });
    expect(line()).toBe('⚽ ARS vs RMA now');
    expect(asked().also[0].next).toMatchObject({ id: '2001' });
    cache('eng.1', { ahead: [LEAGUE] });
    cache('uefa.champions', { ahead: [due], over: { play: seen } as never });
    expect(line()).toBe('⚽ ARS vs BOU in 3d18h');
    expect(asked().also[0].next).toBeNull();
  });

  it('a tie goes to the main competition', () => {
    follow('eng.1', ARS, CL_ARS);
    cache('eng.1', { ahead: [LEAGUE] });
    cache('uefa.champions', { ahead: [{ ...CUP, kickoff: LEAGUE.kickoff }] });
    expect(line()).toBe('⚽ ARS vs BOU in 3d18h');
  });

  it('no team pinned in the main competition: its next match is yours too', () => {
    follow('eng.1', undefined, CL_ARS);
    cache('eng.1', { ahead: [soon, LEAGUE] });
    cache('uefa.champions', { ahead: [cupLater] });
    expect(line()).toBe('⚽ MCI vs EVE in 2h0m');
    cache('uefa.champions', { ahead: [CUP] });
    expect(line()).toBe('⚽ ARS vs RMA in 53m');
  });

  it('your main team with nothing ahead: your other team\'s match before the league\'s next one', () => {
    follow('eng.1', ARS, CL_ARS);
    cache('eng.1', { ahead: [soon] });
    cache('uefa.champions', { ahead: [cupLater] });
    expect(line()).toBe('⚽ ARS vs RMA in 5d0h');
  });

  it('nothing of yours ahead anywhere: the league\'s next one, as today; never the extra competition\'s', () => {
    follow('eng.1', ARS, CL_ARS);
    cache('eng.1', { ahead: [soon] });
    cache('uefa.champions', { ahead: [fixture('2002', INT, PSG, NOW.getTime() + HOUR)] });
    expect(line()).toBe('⚽ MCI vs EVE in 2h0m');
  });

  it('a finished World Cup as the main competition: your other team\'s match, else the sign-off', () => {
    follow('fifa.world', { code: 'MEX', name: 'Mexico' }, CL_ARS);
    cache('fifa.world', {});
    expect(line()).toContain('World Cup 2026');
    const signOff = line();
    cache('uefa.champions', {});
    expect(line()).toBe(signOff);
    cache('uefa.champions', { ahead: [CUP] });
    expect(line()).toBe('⚽ ARS vs RMA in 53m');
  });

  it('a World Cup nation followed beside another competition: that nation\'s bundled fixture, never anyone\'s first one', () => {
    const now = new Date('2026-06-10T12:00:00.000Z');
    follow('eng.1', undefined, ['fifa.world', { code: 'BRA', name: 'Brazil' }]);
    expect(line(now)).toMatch(/^⚽ (🇧🇷 vs \S+|\S+ vs 🇧🇷) in 3d/);
    follow('eng.1', undefined, ['fifa.world', { code: 'XXX', name: 'Nobody' }]);
    expect(line(now)).toBe('⚽ —');
  });

  it('a World Cup nation whose tie the cache does not hold: no placeholder, nothing to sync', () => {
    const now = new Date('2026-07-19T19:10:00.000Z');
    follow('eng.1', undefined, ['fifa.world', { code: 'MEX', name: 'Mexico' }]);
    expect(line(now)).toBe('⚽ —');
    const unresolved = { ...fixture('760517', { code: 'MEX', name: 'Mexico' } as Side, { code: 'W101', name: 'Winner SF2' } as Side, Date.parse('2026-07-19T19:00:00.000Z')), stage: 'F' as const };
    cache('fifa.world', { now, ago: 10 * MIN, over: { schedule: undefined, fixtures: [unresolved], fixturesUpdatedAt: iso(now.getTime() - 10 * MIN) } });
    expect(line(now)).toBe('⚽ —');
  });

  it('a World Cup pairing the feed replaced is gone for an extra team as it is for the main one', () => {
    const now = new Date('2026-06-11T18:00:00.000Z');
    const replaced = { ...fixture('760415', { code: 'FRA', name: 'France' } as Side, { code: 'RSA', name: 'South Africa' } as Side, Date.parse('2026-06-11T19:00:00.000Z')), stage: 'GROUP' as const };
    cache('fifa.world', { now, over: { schedule: undefined, fixtures: [replaced], fixturesUpdatedAt: now.toISOString() } });
    const mexico = { code: 'MEX', name: 'Mexico' };
    follow('fifa.world', mexico);
    const main = line(now);
    expect(main).toMatch(/^⚽ 🇲🇽 vs 🇰🇷 in 7d/);
    follow('eng.1', undefined, ['fifa.world', mexico]);
    expect(line(now)).toBe(main);
    expect(asked({ now }).lead.id).not.toBe('760415');
  });

  it('a finished World Cup as an extra one says nothing', () => {
    follow('eng.1', undefined, ['fifa.world', { code: 'MEX', name: 'Mexico' }]);
    cache('fifa.world', {});
    expect(line()).toBe('⚽ —');
  });
});

describe('when the extra teams are not in effect, every byte is the one it was and no other snapshot is opened', () => {
  const seeds = () => {
    cache('eng.1', { live: [CITY, inPlay('1006', ARS, BOU, [0, 2], 50)], ahead: [LEAGUE] });
    cache('uefa.champions', { live: [CUP_LIVE], ahead: [CUP] });
  };
  const all = (opts: { competition?: string } = {}) => {
    opened.length = 0;
    const out = [line(NOW, opts), printed(() => cmdHook(ctxOf(NOW, opts))), JSON.parse(printed(() => cmdVibe(ctxOf(NOW, { ...opts, json: true })))).live, ambient(opts)];
    return { out, extra: opened.filter((p) => p === cachePath('espn', 'uefa.champions')).length };
  };

  it('CLAUDINHO_TEAM, CLAUDINHO_COMPETITION, the flag', () => {
    for (const [name, set, opts] of [
      ['CLAUDINHO_TEAM', { CLAUDINHO_TEAM: 'MCI' }, {}],
      ['CLAUDINHO_TEAM it cannot read', { CLAUDINHO_TEAM: 'Arsenal' }, {}],
      ['CLAUDINHO_COMPETITION', { CLAUDINHO_COMPETITION: 'premier-league' }, {}],
      ['--competition', {}, { competition: 'premier-league' }],
    ] as const) {
      seeds();
      Object.assign(process.env, set);
      follow('eng.1', ARS);
      const before = all(opts);
      follow('eng.1', ARS, CL_ARS);
      process.env.CLAUDINHO_AMBIENT_ALSO = '1';
      const after = all(opts);
      delete process.env.CLAUDINHO_AMBIENT_ALSO;
      expect(after.out, name).toEqual(before.out);
      expect(after.extra, name).toBe(0);
      for (const k of Object.keys(set)) delete process.env[k];
    }
  });

  it('in effect, the extra snapshot is opened once by each surface that shows it', () => {
    seeds();
    follow('eng.1', ARS, CL_ARS);
    const key = cachePath('espn', 'uefa.champions');
    for (const run of [() => line(), () => hook(), () => printed(() => cmdVibe(ctxOf(NOW))), () => asked()]) {
      opened.length = 0;
      run();
      expect(opened.filter((p) => p === key)).toHaveLength(1);
    }
  });
});

describe('the hook', () => {
  it('the approved mock: your match first, under its competition\'s name', () => {
    follow('eng.1', ARS, CL_ARS);
    cache('eng.1', { live: [CITY] });
    cache('uefa.champions', { live: [CUP_LIVE] });
    expect(hook()).toBe(["[Claudinho — live football scores right now]", "Arsenal 1–0 Real Madrid (34') · Champions League", "Manchester City 2–1 Everton (70')"].join('\n'));
  });

  it('your main team first, its line as it was', () => {
    follow('mex.1', GDL, NL_MEX);
    cache('mex.1', { live: [inPlay('3002', AME, TOL, [1, 1], 40), CHIVAS] });
    cache('concacaf.nations.league', { live: [MEXICO] });
    expect(hook().split('\n').slice(1)).toEqual(["Guadalajara 1–0 Pachuca (28')", "🇲🇽 Mexico 0–0 Jamaica 🇯🇲 (12') · Concacaf Nations League", "América 1–1 Toluca (40')"]);
  });

  it('an extra competition\'s club is never renamed to the nation that shares its code', () => {
    follow('fifa.world', { code: 'MEX', name: 'Mexico' }, ['esp.1', team(88, 'ESP', 'Espanyol')]);
    cache('fifa.world', {});
    cache('esp.1', { live: [inPlay('6001', team(88, 'ESP', 'Espanyol'), RMA, [1, 0], 9)] });
    expect(hook().split('\n')[1]).toBe("Espanyol 1–0 Real Madrid (9') · LALIGA");
  });

  it('nothing of yours or the league\'s in play: nothing', () => {
    follow('eng.1', ARS, CL_ARS);
    cache('eng.1', { ahead: [LEAGUE] });
    cache('uefa.champions', { live: [inPlay('2002', INT, PSG, [3, 3], 60)] });
    expect(hook()).toBe('');
  });

  it('the block keeps its bound of 12 records, yours among them', () => {
    follow('eng.1', undefined, CL_ARS);
    cache('eng.1', { live: Array.from({ length: 12 }, (_, i) => inPlay(String(7000 + i), MCI, EVE, [0, 0], i + 1)) });
    cache('uefa.champions', { live: [CUP_LIVE] });
    const lines = hook().split('\n');
    expect(lines[1]).toContain('Champions League');
    expect(lines).toHaveLength(14);
    expect(lines[13]).toBe('(+1 more not shown)');
  });

  it('an extra list not read whole, your match not in it: the block says more may be missing', () => {
    follow('eng.1', undefined, CL_ARS);
    cache('eng.1', { live: [CITY] });
    cache('uefa.champions', { live: [null as never] });
    expect(hook().split('\n').at(-1)).toBe('(more live matches may not be shown)');
  });
});

describe('vibe', () => {
  it('its live segment is your match, whichever competition it is in', () => {
    follow('eng.1', ARS, CL_ARS);
    cache('eng.1', { live: [CITY] });
    cache('uefa.champions', { live: [CUP_LIVE] });
    expect(JSON.parse(printed(() => cmdVibe(ctxOf(NOW, { json: true })))).live).toBe("ARS 1–0 RMA 34'");
  });
});

describe('`ambient --json` for a reader that did not ask', () => {
  it('prints today\'s bytes, whatever the file and the other snapshots hold, before it opens any of them', () => {
    const worlds: Array<() => void> = [
      () => undefined,
      () => cache('eng.1', { ahead: [LEAGUE] }),
      () => cache('eng.1', { live: [CITY, ANFIELD] }),
      () => cache('eng.1', { ahead: [fixture('1004', MCI, EVE, NOW.getTime() - 5 * MIN)], ago: 10 * MIN }),
      () => cache('eng.1', { over: { degraded: true } }),
    ];
    for (const world of worlds) {
      rmSync(join(tmp, 'cache'), { recursive: true, force: true });
      world();
      cache('uefa.champions', { live: [CUP_LIVE], ahead: [CUP] });
      follow('eng.1', ARS);
      const before = ambient();
      follow('eng.1', ARS, CL_ARS);
      for (const value of [undefined, '', '0', 'true', 'yes', ' 1']) {
        if (value === undefined) delete process.env.CLAUDINHO_AMBIENT_ALSO;
        else process.env.CLAUDINHO_AMBIENT_ALSO = value;
        opened.length = 0;
        let openedThen: string[] | undefined;
        const write = outSpy.getMockImplementation();
        outSpy.mockImplementation((...args) => {
          openedThen ??= [...opened];
          return write?.(...args) ?? true;
        });
        expect(ambient(), `CLAUDINHO_AMBIENT_ALSO=${value}`).toBe(before);
        expect(openedThen).toContain(cachePath('espn', 'eng.1'));
        expect(openedThen).not.toContain(cachePath('espn', 'uefa.champions'));
        if (write) outSpy.mockImplementation(write);
      }
      delete process.env.CLAUDINHO_AMBIENT_ALSO;
    }
  });

  it('a reader that asks with no extra team saved: the same bytes', () => {
    follow('eng.1', ARS);
    cache('eng.1', { live: [CITY], ahead: [LEAGUE] });
    const before = ambient();
    process.env.CLAUDINHO_AMBIENT_ALSO = '1';
    expect(ambient()).toBe(before);
  });
});

describe('`ambient --json` for a reader that asks', () => {
  const MAIN_KEYS = ['api', 'live', 'finished', 'current', 'next', 'pick', 'competition', 'lang', 'words', 'degraded', 'source', 'updatedAt', 'staleAfter', 'disclaimer'] as const;
  const ENTRY_KEYS = ['competition', 'pick', 'live', 'finished', 'current', 'syncing', 'next', 'degraded', 'source', 'updatedAt', 'staleAfter'];
  const finished = (m: Match, at = NOW.getTime() - MIN) => ({ match: { ...m, status: 'FT' as const, minute: undefined }, at: iso(at) });

  it('today\'s keys, then `lead` and `also`; the main competition\'s own keys keep their values', () => {
    follow('eng.1', ARS, CL_ARS, NL_MEX);
    cache('eng.1', { live: [CITY], ahead: [LEAGUE] });
    cache('uefa.champions', { live: [CUP_LIVE], ahead: [CUP] });
    const plain = JSON.parse(ambient());
    const v = asked();
    expect(Object.keys(v)).toEqual([...Object.keys(plain), 'lead', 'also']);
    for (const k of MAIN_KEYS) expect(v[k], k).toEqual(plain[k]);
    expect(v.api).toBe(1);
  });

  it('its line is the statusline\'s, its context the hook\'s, its parts join to the line', () => {
    follow('eng.1', ARS, CL_ARS);
    cache('eng.1', { live: [CITY, ANFIELD], ahead: [LEAGUE] });
    cache('uefa.champions', { live: [CUP_LIVE] });
    const v = asked();
    expect(v.line).toBe(line());
    expect(v.context).toBe(hook());
    expect(v.lineParts.map((p: { text: string }) => p.text).join('')).toBe(v.line);
    expect(v.lineParts.filter((p: { style?: string }) => p.style === 'strong').map((p: { text: string }) => p.text)).toEqual(['1–0', '2–1', '0–0']);
    expect(v).toMatchObject({ idle: false, empty: false, syncing: false, lead: { competition: 'uefa.champions', id: '2001' } });
  });

  it('an entry is that team\'s matches alone, from its own snapshot', () => {
    follow('eng.1', ARS, CL_ARS);
    cache('eng.1', { ahead: [LEAGUE] });
    const goal = { type: 'GOAL', minute: 30, teamCode: 'ARS', side: 'home', player: 'Saka' };
    cache('uefa.champions', {
      live: [inPlay('2002', INT, PSG, [3, 3], 60), { ...CUP_LIVE, lastGoal: goal } as Match],
      ahead: [fixture('2002', INT, PSG, NOW.getTime() - HOUR), { ...CUP, id: '2010', kickoff: iso(NOW.getTime() + 24 * HOUR) }],
      over: { play: { seen: [], finished: [finished(inPlay('2007', PSG, INT, [0, 1], 90)), finished(inPlay('2008', RMA, ARS, [0, 2], 90))] } } as never,
    });
    const [entry, ...rest] = asked().also;
    expect(rest).toEqual([]);
    expect(Object.keys(entry)).toEqual(ENTRY_KEYS);
    expect(entry.competition).toEqual({ slug: 'uefa.champions', alias: 'champions-league', name: 'Champions League', chosenBy: 'saved' });
    expect(entry.pick).toEqual(ARS);
    expect(entry.live).toMatchObject({ total: 1, shown: 1, truncated: false, complete: true });
    expect(entry.live.items).toHaveLength(1);
    expect(entry.live.items[0]).toMatchObject({ id: '2001', picked: true, pinned: true, pinnedSide: 'home', names: { home: 'Arsenal', away: 'Real Madrid' }, line: "Arsenal 1–0 Real Madrid (34')", lastGoal: { type: 'GOAL', side: 'home' } });
    expect(entry.finished).toHaveLength(1);
    expect(entry.finished[0]).toMatchObject({ id: '2008', status: 'FT', pinnedSide: 'away', line: 'Real Madrid 0–2 Arsenal (FT)' });
    expect(entry.next).toMatchObject({ id: '2010' });
    expect(entry).toMatchObject({ current: true, syncing: false, degraded: false, source: 'espn', updatedAt: NOW.toISOString(), staleAfter: iso(NOW.getTime() + 5 * MIN) });
  });

  it('an entry with no snapshot yet knows nothing, and says so', () => {
    follow('eng.1', ARS, CL_ARS, NL_MEX);
    cache('eng.1', { ahead: [LEAGUE] });
    cache('uefa.champions', { ahead: [CUP] });
    const v = asked();
    expect(v.also.map((e: { competition: { slug: string } }) => e.competition.slug)).toEqual(['uefa.champions', 'concacaf.nations.league']);
    expect(v.also[1]).toMatchObject({ pick: MEX, live: { items: [], total: 0, shown: 0, truncated: false, complete: true }, finished: [], current: false, syncing: false, next: null, degraded: false, source: null, updatedAt: null, staleAfter: null });
  });

  it('your match syncing: the line says so, the main competition\'s snapshot stays current', () => {
    const now = new Date(CUP_KICKOFF + 5 * MIN);
    follow('eng.1', ARS, CL_ARS);
    cache('eng.1', { ahead: [LEAGUE], now });
    cache('uefa.champions', { ahead: [CUP], ago: 20 * MIN, now });
    const v = asked({ now });
    expect(v).toMatchObject({ line: '⚽ ARS vs RMA live · syncing…', syncing: true, current: true, next: { id: '1001' }, lead: { competition: 'uefa.champions', id: '2001' } });
    expect(v.also[0]).toMatchObject({ syncing: true, current: false });
  });

  it('the main competition syncing behind your live match: the line is not the syncing line, and its snapshot is not current', () => {
    follow('eng.1', undefined, CL_ARS);
    cache('eng.1', { ahead: [fixture('1004', MCI, EVE, NOW.getTime() - 5 * MIN)], ago: MIN, over: { liveComplete: false } });
    cache('uefa.champions', { live: [CUP_LIVE] });
    expect(asked()).toMatchObject({ syncing: false, current: false, lead: { competition: 'uefa.champions', id: '2001' } });
  });

  it('`lead` is the match the line names first, whatever the width; none for a line that names none', () => {
    follow('eng.1', ARS, CL_ARS);
    cache('eng.1', { ahead: [LEAGUE] });
    expect(asked().lead).toEqual({ competition: 'eng.1', id: '1001' });
    cache('uefa.champions', { ahead: [CUP] });
    expect(asked().lead).toEqual({ competition: 'uefa.champions', id: '2001' });
    expect(asked({ columns: 4 }).lead).toEqual({ competition: 'uefa.champions', id: '2001' });
    cache('eng.1', { live: [inPlay('1006', ARS, BOU, [0, 2], 50)] });
    cache('uefa.champions', { live: [CUP_LIVE] });
    expect(asked().lead).toEqual({ competition: 'eng.1', id: '1006' });
    rmSync(join(tmp, 'cache'), { recursive: true, force: true });
    expect(asked()).toMatchObject({ line: '⚽ —', empty: true, lead: null });
    // A match can be on and no record says which: the line names none.
    cache('eng.1', { ago: 10 * MIN, over: { schedule: { attemptedAt: NOW.toISOString(), failures: 0, inPlayUntil: iso(NOW.getTime() + HOUR) } } });
    expect(asked()).toMatchObject({ line: '⚽ live · syncing…', syncing: true, lead: null });
  });

  it('what the line is and who served it: a finished World Cup behind your next match', () => {
    follow('fifa.world', { code: 'MEX', name: 'Mexico' }, CL_ARS);
    cache('fifa.world', {});
    expect(asked()).toMatchObject({ idle: true, attribution: null, lead: null });
    cache('uefa.champions', { ahead: [CUP] });
    expect(asked()).toMatchObject({ line: '⚽ ARS vs RMA in 53m', idle: false, empty: false, attribution: 'Live data: ESPN' });
  });

  it('the attribution is the snapshot\'s that served the match named first, never an unrelated one\'s', () => {
    const now = new Date('2026-06-11T19:05:00.000Z');
    follow('eng.1', undefined, ['fifa.world', { code: 'MEX', name: 'Mexico' }]);
    // The bundled schedule alone names the match: no provider did.
    expect(asked({ now })).toMatchObject({ syncing: true, lead: { competition: 'fifa.world' }, attribution: null });
    cache('eng.1', { now });
    expect(asked({ now })).toMatchObject({ syncing: true, lead: { competition: 'fifa.world' }, source: 'espn', attribution: null });
    cache('fifa.world', { now, ago: 10 * MIN, over: { schedule: undefined } });
    expect(asked({ now })).toMatchObject({ syncing: true, lead: { competition: 'fifa.world' }, attribution: 'Live data: ESPN' });
  });

  it('an entry says nothing of another club\'s match: its `syncing` is your team\'s', () => {
    follow('eng.1', ARS, CL_ARS);
    cache('eng.1', { ahead: [LEAGUE] });
    cache('uefa.champions', { ahead: [fixture('2002', INT, PSG, NOW.getTime() - 6 * MIN), { ...CUP, kickoff: iso(NOW.getTime() + 24 * HOUR) }], ago: 10 * MIN });
    expect(asked().also[0]).toMatchObject({ syncing: false, next: { id: '2001' } });
  });

  it('an entry\'s own lines follow the flags setting', () => {
    follow('eng.1', ARS, NL_MEX);
    cache('concacaf.nations.league', { live: [MEXICO], over: { play: { seen: [], finished: [finished({ ...MEXICO, id: '4009' })] } } as never });
    const lines = () => {
      const [entry] = asked().also;
      return [entry.live.items[0].line, entry.finished[0].line];
    };
    expect(lines()).toEqual(["🇲🇽 Mexico 0–0 Jamaica 🇯🇲 (12')", '🇲🇽 Mexico 0–0 Jamaica 🇯🇲 (FT)']);
    process.env.CLAUDINHO_FLAGS = 'off';
    expect(lines()).toEqual(["Mexico 0–0 Jamaica (12')", 'Mexico 0–0 Jamaica (FT)']);
  });

  it('the World Cup followed beside another competition syncs by the bundled schedule, with no snapshot of it', () => {
    const now = new Date('2026-06-11T19:05:00.000Z');
    follow('eng.1', undefined, ['fifa.world', { code: 'MEX', name: 'Mexico' }]);
    cache('eng.1', { now });
    expect(line(now)).toBe('⚽ 🇲🇽 vs 🇿🇦 live · syncing…');
  });

  it('the World Cup as the main competition, its snapshot too old and a match due there: an extra team\'s live line says "more" on both surfaces', () => {
    const now = new Date('2026-06-11T19:05:00.000Z');
    follow('fifa.world', undefined, CL_ARS);
    cache('fifa.world', { now, ago: 10 * MIN, over: { schedule: undefined } });
    cache('uefa.champions', { now, live: [{ ...CUP_LIVE, kickoff: new Date(now.getTime() - 34 * MIN).toISOString() }] });
    expect(line(now)).toBe("⚽ ARS 1–0 RMA 34' +more");
    expect(hook(now).split('\n').at(-1)).toBe('(more live matches may not be shown)');
  });

  it('a syncing line whose tie nobody can name yet: no `lead`', () => {
    const now = new Date('2026-07-19T19:10:00.000Z');
    follow('fifa.world', undefined, CL_ARS);
    cache('fifa.world', { now, ago: 10 * MIN, over: { schedule: undefined } });
    expect(asked({ now })).toMatchObject({ line: '⚽ live · syncing…', syncing: true, lead: null });
  });

  it('a list that could not be read to its end and holds no match of yours is not current', () => {
    follow('eng.1', ARS, CL_ARS);
    cache('eng.1', { live: [null as never] });
    cache('uefa.champions', { live: [...Array.from({ length: 512 }, (_, i) => inPlay(String(5000 + i), INT, PSG, [0, 0], 1)), CUP_LIVE] });
    const v = asked();
    expect(v).toMatchObject({ live: { shown: 0, complete: false }, current: false });
    expect(v.also[0]).toMatchObject({ live: { shown: 0, truncated: true, complete: false }, current: false, syncing: false });
    cache('uefa.champions', { live: [null as never, CUP_LIVE] });
    expect(asked().also[0]).toMatchObject({ live: { shown: 1, complete: false }, current: true });
  });

  it('the attribution when only an extra snapshot exists', () => {
    follow('eng.1', ARS, CL_ARS);
    cache('uefa.champions', { ahead: [CUP] });
    expect(asked()).toMatchObject({ line: '⚽ ARS vs RMA in 53m', source: null, attribution: 'Live data: ESPN' });
  });

  it('the line in the reader\'s language, the context in English', () => {
    follow('eng.1', ARS, CL_ARS);
    cache('eng.1', { ahead: [LEAGUE] });
    cache('uefa.champions', { ahead: [CUP] });
    expect(asked({ lang: 'es' }).line).toBe('⚽ ARS vs RMA en 53m');
    const now = new Date(CUP_KICKOFF + 5 * MIN);
    cache('eng.1', { ahead: [LEAGUE], now });
    cache('uefa.champions', { ahead: [CUP], ago: 20 * MIN, now });
    expect(asked({ lang: 'es', now }).line).toContain('⚽ ARS vs RMA ');
    expect(asked({ lang: 'es', now }).line).not.toContain('syncing');
  });

  it('whole matches are kept while they fit the width, the rest counted', () => {
    follow('eng.1', ARS, CL_ARS);
    cache('eng.1', { live: [CITY, ANFIELD] });
    cache('uefa.champions', { live: [CUP_LIVE] });
    expect(asked({ columns: 30 }).line).toBe("⚽ ARS 1–0 RMA 34' +2");
  });
});
