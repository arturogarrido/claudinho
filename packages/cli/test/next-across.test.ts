/**
 * `claudinho next` with no team across the SAVED teams ("your teams, wherever
 * they play"): one block per team, the soonest kickoff first, each under its
 * competition's mode line; `--json` keeps today's object for the main
 * competition's team and gains `also`, the extra entries' answers in the file's
 * order. It is so only while the saved choice decides and no CLAUDINHO_TEAM is
 * set; under a flag, the environment, an argument, or with no extra entry, the
 * answer is the one it was, byte for byte. The layout is the maintainer's
 * approved mock.
 */
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { attachFetchMeta, EspnAdapter, type Match, type ProviderAdapter } from '@claudinho/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backoffInEffect, readCurrentState, writeBackoffNote } from '../src/cache';
import { cmdNext, InputError } from '../src/commands';
import { resolveConfig } from '../src/config';
import { makeT } from '../src/i18n';
import { namedFeed } from '../../core/test/named-feed';

const NOW = new Date('2026-12-09T19:07:00.000Z');
const ARS = { id: 'espn:359', code: 'ARS', name: 'Arsenal' };
const GDL = { id: 'espn:219', code: 'GDL', name: 'Guadalajara' };
const MEX_ID = { id: 'espn:203', code: 'MEX', name: 'Mexico' };
const MEX = { code: 'MEX', name: 'Mexico' };
const RMA = { id: 'espn:86', code: 'RMA', name: 'Real Madrid' };
const BOU = { id: 'espn:349', code: 'BOU', name: 'AFC Bournemouth' };
const PAC = { id: 'espn:234', code: 'PAC', name: 'Pachuca' };
const JAM = { id: 'espn:1038', code: 'JAM', name: 'Jamaica' };

const CL_ARS = { competition: 'uefa.champions', team: ARS };
const NL_MEX = { competition: 'concacaf.nations.league', team: MEX_ID };
const PL = { version: 1, competition: 'eng.1', team: ARS };

const match = (over: Partial<Match>): Match => ({
  id: '800000001',
  stage: 'REGULAR',
  kickoff: '2026-12-13T14:00:00.000Z',
  venue: 'Emirates Stadium',
  home: ARS,
  away: BOU,
  status: 'SCHEDULED',
  updatedAt: NOW.toISOString(),
  ...over,
});
const LEAGUE = match({});
const CUP = match({ id: '800000002', stage: 'LEAGUE', kickoff: '2026-12-09T20:00:00.000Z', away: RMA });
const NATIONS = match({ id: '800000003', stage: 'GROUP', group: 'A-A', kickoff: '2026-12-11T01:00:00.000Z', home: MEX_ID, away: JAM, venue: 'Estadio Azteca' });
const CHIVAS = match({ id: '800000004', kickoff: '2026-12-10T03:00:00.000Z', home: GDL, away: PAC, venue: 'Estadio Akron' });

/** One competition's adapter: its matches ahead, or an outage; every read counted. */
let reads: string[] = [];
function serving(competition: string, matches: Match[] | 'down' | 'cut'): ProviderAdapter {
  const answer = async () => {
    reads.push(competition);
    if (matches === 'down') throw new Error('the feed is down');
    return matches === 'cut'
      ? attachFetchMeta([] as Match[], { complete: false, omitted: 2, seasons: [] })
      : attachFetchMeta(matches, { complete: true, omitted: 0, seasons: [] });
  };
  return { name: 'espn', competition, capabilities: { push: false, latencyHintSec: 0 }, fetchByDate: answer, fetchLive: answer, fetchWindow: answer };
}

let tmp: string;
const ENV = ['XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'CLAUDINHO_COMPETITION', 'CLAUDINHO_TEAM', 'CLAUDINHO_LANG', 'CLAUDINHO_NO_STAR', 'LANG'] as const;
const saved: Record<string, string | undefined> = {};
const outSpy = vi.spyOn(process.stdout, 'write');
let writes: string[] = [];
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'claudinho-across-'));
  for (const k of ENV) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  process.env.XDG_CONFIG_HOME = join(tmp, 'config');
  process.env.XDG_CACHE_HOME = join(tmp, 'cache');
  reads = [];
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

const put = (config: unknown) => {
  mkdirSync(join(tmp, 'config', 'claudinho'), { recursive: true });
  writeFileSync(join(tmp, 'config', 'claudinho', 'config.json'), JSON.stringify(config));
};
const ctxOf = (adapters: ProviderAdapter[], opts: { json?: boolean; competition?: string; lang?: string; flavor?: string } = {}, now: Date | null = NOW) => {
  const cfg = resolveConfig({ tz: 'America/Los_Angeles', color: false, source: 'espn', flavor: 'full', lang: 'en', ...opts });
  const [adapter, ...rest] = adapters;
  return { cfg, t: makeT(cfg.lang), adapter, adapters: rest, ...(now ? { now } : {}) };
};
const run = async (ctx: ReturnType<typeof ctxOf>, team?: string): Promise<string> => {
  writes = [];
  await cmdNext(team, ctx);
  return writes.join('');
};
const jsonOf = async (adapters: ProviderAdapter[]) => JSON.parse(await run(ctxOf(adapters, { json: true })));
/** What `next` prints for one competition alone, its rows between the frame (header, mode line) and the footer. */
const blockOf = async (config: unknown, adapter: ProviderAdapter): Promise<string[]> => {
  put(config);
  const lines = (await run(ctxOf([adapter]))).split('\n');
  return lines.slice(4, lines.findIndex((l, i) => i > 4 && l === ''));
};

const epl = (m: Match[] | 'down' | 'cut' = [LEAGUE]) => serving('eng.1', m);
const ucl = (m: Match[] | 'down' | 'cut' = [CUP]) => serving('uefa.champions', m);
const cnl = (m: Match[] | 'down' | 'cut' = [NATIONS]) => serving('concacaf.nations.league', m);
const mx = (m: Match[] | 'down' | 'cut' = [CHIVAS]) => serving('mex.1', m);

describe('the text: one block per saved team, the soonest first', () => {
  it('one team in two competitions: the approved mock, one header', async () => {
    put({ ...PL, also: [CL_ARS] });
    expect(await run(ctxOf([epl(), ucl()]))).toBe(
      [
        '',
        'Next up for Arsenal',
        '  Champions League',
        '',
        '  Arsenal                 vs  Real Madrid   Wed 12:00   COYG!',
        '  League phase · in 53m',
        '',
        '  Premier League',
        '',
        '  Arsenal                 vs  AFC Bournemouth   Sun 06:00   COYG!',
        '  League · in 3d18h',
        '',
        'Live data: ESPN',
        'Not affiliated with FIFA, any confederation, league or club, or Anthropic.',
        '',
      ].join('\n'),
    );
  });

  it('two teams: each under its own header, whichever is the main one', async () => {
    put({ version: 1, competition: 'mex.1', team: GDL, also: [CL_ARS] });
    expect(await run(ctxOf([mx(), ucl()], { flavor: 'off' }))).toBe(
      [
        '',
        'Next up for Arsenal',
        '  Champions League',
        '',
        '  Arsenal                 vs  Real Madrid   Wed 12:00',
        '  League phase · in 53m',
        '',
        'Next up for Guadalajara',
        '  Liga MX',
        '',
        '  Guadalajara             vs  Pachuca   Wed 19:00',
        '  League · in 7h53m',
        '',
        'Live data: ESPN',
        'Not affiliated with FIFA, any confederation, league or club, or Anthropic.',
        '',
      ].join('\n'),
    );
    for (const config of [
      { version: 1, competition: 'mex.1', team: GDL, also: [NL_MEX] },
      { version: 1, competition: 'concacaf.nations.league', team: MEX_ID, also: [{ competition: 'mex.1', team: GDL }] },
    ]) {
      put(config);
      const order = config.competition === 'mex.1' ? [mx(), cnl()] : [cnl(), mx()];
      const lines = (await run(ctxOf(order))).split('\n');
      const heads = lines.filter((l) => /^Next up for |^ {2}(Liga MX|Concacaf Nations League)$/.test(l));
      expect(heads).toEqual(['Next up for Guadalajara', '  Liga MX', 'Next up for Mexico', '  Concacaf Nations League']);
    }
  });

  it('a team whose matches another team\'s splits has its header again', async () => {
    put({ ...PL, also: [NL_MEX, CL_ARS] });
    const lines = (await run(ctxOf([epl(), cnl(), ucl()]))).split('\n');
    expect(lines.filter((l) => l.startsWith('Next up for '))).toEqual(['Next up for Arsenal', 'Next up for Mexico', 'Next up for Arsenal']);
  });

  it('one header stands over two answers for one team, by the provider\'s id, whatever the names and codes', async () => {
    type Saved = { competition: string; team: { id?: string; code: string; name: string } };
    const heads = async (main: Saved, ...also: Saved[]) => {
      put({ version: 1, ...main, also });
      const said = await run(ctxOf([main, ...also].map((e) => serving(e.competition, []))));
      return said.split('\n').filter((l) => l.startsWith('Next up for '));
    };
    const of = (competition: string) => (code: string, name: string, id?: string): Saved => ({ competition, team: { ...(id && { id }), code, name } });
    const [worldCup, nations, gold, friendly, ligaMx] = ['fifa.world', 'concacaf.nations.league', 'concacaf.gold', 'fifa.friendly', 'mex.1'].map(of);
    const usa = worldCup!('USA', 'United States');
    const feedUsa = nations!('USA', 'United States of America', 'espn:660');

    // Two ids: equal is one team, under another name and another code too; different is two, under the same ones too.
    expect(await heads(feedUsa, gold!('US', 'Estados Unidos', 'espn:660'))).toEqual(['Next up for United States of America']);
    expect(await heads(feedUsa, gold!('USA', 'United States of America', 'espn:9002'))).toHaveLength(2);

    // The World Cup's nation is saved without an id: core holds it, so a feed's name for the nation decides nothing.
    expect(await heads(usa, feedUsa)).toEqual(['Next up for United States']);
    expect(await heads(feedUsa, usa)).toEqual(['Next up for United States of America']);
    expect(await heads(worldCup!('IRN', 'Iran'), friendly!('IRN', 'IR Iran', 'espn:469'))).toEqual(['Next up for Iran']);
    expect(await heads(friendly!('ESP', 'España', 'espn:164'), worldCup!('ESP', 'Spain'))).toEqual(['Next up for España']);
    // By its code, never by the name it was saved under.
    expect(await heads(worldCup!('USA', 'Los Yanquis'), feedUsa)).toEqual(['Next up for Los Yanquis']);

    // ...and neither does another team's: a club, a youth side (its feed may name it by the code alone), another nation.
    for (const other of [ligaMx!('USA', 'United States', 'espn:9001'), gold!('USA', 'United States U-23', 'espn:9002'), gold!('USA', 'USA', 'espn:9002'), NL_MEX]) {
      expect(await heads(usa, other), other.team.name).toHaveLength(2);
      expect(await heads(other, usa), other.team.name).toHaveLength(2);
    }
    expect(await heads(gold!('USA', 'USA', 'espn:9002'), usa, feedUsa)).toEqual(['Next up for USA', 'Next up for United States']);

    // A World Cup code core holds no id for proves nothing.
    expect(await heads(worldCup!('JAM', 'Jamaica'), nations!('JAM', 'Jamaica', 'espn:1038'))).toHaveLength(2);
    expect(await heads(nations!('JAM', 'Jamaica', 'espn:1038'), worldCup!('JAM', 'Jamaica'))).toHaveLength(2);
  });

  it('two clubs with one name and one code are two teams: their ids say so', async () => {
    const river = (competition: string, id: string) => ({ competition, team: { id, code: 'RIV', name: 'River Plate' } });
    put({ version: 1, ...river('uru.1', 'espn:3449'), also: [river('conmebol.libertadores', 'espn:16')] });
    const said = await run(ctxOf([serving('uru.1', []), serving('conmebol.libertadores', [])]));
    expect(said.split('\n').filter((l) => l.startsWith('Next up for '))).toEqual(['Next up for River Plate', 'Next up for River Plate']);
  });

  it('a hand-written id on the World Cup\'s nation never files another team\'s answer under it', async () => {
    put({ version: 1, competition: 'fifa.world', team: { ...MEX, id: ARS.id }, also: [{ competition: 'eng.1', team: ARS }] });
    const said = await run(ctxOf([serving('fifa.world', []), epl([])]));
    expect(said).toContain('Next up for Mexico\n  World Cup\n');
    expect(said).toContain('Next up for Arsenal\n  Premier League\n');
  });

  it('a block is, row for row, what `next` prints for that competition alone', async () => {
    const league = await blockOf(PL, epl());
    const cup = await blockOf({ version: 1, competition: 'uefa.champions', team: ARS }, ucl());
    const none = await blockOf({ version: 1, competition: 'mex.1', team: GDL }, mx([]));
    const cut = await blockOf({ version: 1, competition: 'concacaf.nations.league', team: MEX_ID }, cnl('cut'));
    expect([league.length, cup.length, none.length, cut.length]).toEqual([2, 2, 1, 2]);
    put({ ...PL, also: [CL_ARS, { competition: 'mex.1', team: GDL }] });
    expect((await run(ctxOf([epl(), ucl(), mx([])]))).split('\n')).toEqual(expect.arrayContaining([...league, ...cup, ...none]));
    put({ ...PL, also: [NL_MEX] });
    expect((await run(ctxOf([epl(), cnl('cut')]))).split('\n')).toEqual(expect.arrayContaining([...league, ...cut]));
  });

  it('a match in play comes before a later kickoff, and says no countdown', async () => {
    put({ ...PL, also: [CL_ARS] });
    const live = { ...LEAGUE, kickoff: '2026-12-09T18:30:00.000Z', status: 'LIVE' as const, minute: 37, score: { home: 1, away: 0 } };
    const said = await run(ctxOf([epl([live]), ucl()]));
    expect(said.indexOf('Premier League')).toBeGreaterThan(-1);
    expect(said.indexOf('Premier League')).toBeLessThan(said.indexOf('Champions League'));
    expect(said).toContain('1–0');
  });

  it('the same kickoff: the file\'s order, the main one first', async () => {
    put({ version: 1, competition: 'mex.1', team: GDL, also: [NL_MEX, CL_ARS] });
    const at = '2026-12-12T20:00:00.000Z';
    const said = await run(ctxOf([mx([{ ...CHIVAS, kickoff: at }]), cnl([{ ...NATIONS, kickoff: at }]), ucl([{ ...CUP, kickoff: at }])]));
    const places = ['Liga MX', 'Concacaf Nations League', 'Champions League'].map((n) => said.indexOf(n));
    expect(places).toEqual([...places].sort((a, b) => a - b));
    expect(places[0]).toBeGreaterThan(-1);
  });

  it('a team with no match to show comes after those with one, in the file\'s order, and an outage in one leaves the others', async () => {
    put({ ...PL, also: [NL_MEX, CL_ARS] });
    const said = await run(ctxOf([epl('down'), cnl([]), ucl()]));
    const places = ['Champions League', 'Premier League', 'Concacaf Nations League'].map((n) => said.indexOf(`  ${n}\n`));
    expect(places).toEqual([...places].sort((a, b) => a - b));
    expect(places[0]).toBeGreaterThan(-1);
    expect(said).toContain('Real Madrid');
    expect(said).toContain("couldn't reach the data provider");
    expect(said).toMatch(/14 days/);
    // One footer, whatever the number of blocks.
    expect(said.split('Live data: ESPN')).toHaveLength(2);
    expect(said.split('Not affiliated with FIFA')).toHaveLength(2);
  });

  it('nothing to show for anyone: no provider named, the disclaimer once', async () => {
    put({ ...PL, also: [CL_ARS] });
    const said = await run(ctxOf([epl('down'), ucl('down')]));
    expect(said).not.toContain('Live data');
    expect(said.split('Not affiliated with FIFA')).toHaveLength(2);
    expect(said.split("couldn't reach the data provider")).toHaveLength(3);
  });

  it('the other three languages', async () => {
    put({ ...PL, also: [CL_ARS] });
    for (const [lang, head] of [['es', 'Próximo partido de Arsenal'], ['pt', 'Próximo jogo de Arsenal'], ['fr', makeT('fr')('next.label', { team: 'Arsenal' })]] as const) {
      const said = await run(ctxOf([epl(), ucl()], { lang }));
      expect(said, lang).toContain(`${head}\n  Champions League\n`);
      expect(said, lang).toContain('\n  Premier League\n');
    }
  });

  it('each row carries its own team\'s cry: the competition\'s kind of team, and that competition\'s pin between two', async () => {
    // Arsenal's league is a clubs' one and Arsenal is pinned in it: neither decides for the others.
    put({ ...PL, also: [NL_MEX, { competition: 'mex.1', team: PAC }] });
    const said = await run(ctxOf([epl(), cnl(), mx()]));
    expect(said).toMatch(/Mexico .*¿Y si sí\?\n/);
    expect(said).toMatch(/Guadalajara +vs +Pachuca .*¡Tuzos!\n/);
    expect(said).toMatch(/AFC Bournemouth .*COYG!\n/);
  });

  it('a first answer from the bundled schedule names no provider; one a live read served does, once', async () => {
    put({ version: 1, competition: 'fifa.world', team: MEX, also: [{ competition: 'eng.1', team: ARS }] });
    const june = new Date('2026-06-01T00:00:00.000Z');
    const opener = await run(ctxOf([serving('fifa.world', [])], { competition: 'world-cup' }, june));
    expect(opener).toContain('South Africa');
    expect(opener).not.toContain('Live data');
    const said = await run(ctxOf([serving('fifa.world', []), epl([{ ...LEAGUE, kickoff: '2026-06-13T14:00:00.000Z' }])], {}, june));
    expect(said.indexOf('South Africa')).toBeLessThan(said.indexOf('AFC Bournemouth'));
    expect(said.indexOf('South Africa')).toBeGreaterThan(-1);
    expect(said.split('Live data: ESPN')).toHaveLength(2);
  });

  it('a competition outside the supported set says it is experimental', async () => {
    put({ ...PL, also: [{ competition: 'esp.copa_del_rey', team: RMA }] });
    const copa = match({ id: '800000009', stage: 'OTHER', home: RMA, away: BOU, kickoff: '2026-12-10T20:00:00.000Z' });
    expect(await run(ctxOf([epl(), serving('esp.copa_del_rey', [copa])]))).toContain('Next up for Real Madrid\n  esp.copa_del_rey · experimental\n');
  });

  it('it ends with the star nudge, on the runs any score command does', async () => {
    const tty = Object.getOwnPropertyDescriptor(process.stdout, 'isTTY');
    put({ ...PL, also: [CL_ARS] });
    const starred: number[] = [];
    try {
      Object.defineProperty(process.stdout, 'isTTY', { value: true, configurable: true });
      for (let i = 1; i <= 10; i++) if ((await run(ctxOf([epl(), ucl()]))).includes('claudinho star')) starred.push(i);
    } finally {
      if (tty) Object.defineProperty(process.stdout, 'isTTY', tty);
      else delete (process.stdout as { isTTY?: boolean }).isTTY;
    }
    expect(starred).toEqual([5, 10]);
  });

  it('a raised World Cup sign-off never closes an answer about other competitions', async () => {
    const tty = Object.getOwnPropertyDescriptor(process.stdout, 'isTTY');
    put({ version: 1, competition: 'fifa.world', team: MEX, also: [CL_ARS] });
    try {
      Object.defineProperty(process.stdout, 'isTTY', { value: true, configurable: true });
      const alone = await run(ctxOf([serving('fifa.world', [])], { competition: 'world-cup' }));
      const across = await run(ctxOf([serving('fifa.world', []), ucl()]));
      expect(alone).toContain('VibingLaVidaLoca');
      expect(across).not.toContain('VibingLaVidaLoca');
      expect(across).toContain('Next up for Arsenal\n  Champions League\n');
      expect(across).toContain('Next up for Mexico\n  World Cup\n');
    } finally {
      if (tty) Object.defineProperty(process.stdout, 'isTTY', tty);
      else delete (process.stdout as { isTTY?: boolean }).isTTY;
    }
  });
});

describe('`--json`: the main team as today, the others under `also`', () => {
  it('each answer has today\'s keys and its own competition, in the file\'s order', async () => {
    const alone = async (config: unknown, a: ProviderAdapter) => {
      put(config);
      return jsonOf([a]);
    };
    const league = await alone(PL, epl());
    const cup = await alone({ version: 1, competition: 'uefa.champions', team: ARS }, ucl());
    const nations = await alone({ version: 1, ...NL_MEX }, cnl());
    put({ ...PL, also: [NL_MEX, CL_ARS] });
    const j = await jsonOf([epl(), cnl(), ucl()]);
    const { also, ...main } = j;
    expect(main).toEqual(league);
    expect(also).toEqual([nations, cup]);
    expect(also[1]).toMatchObject({ team: ARS, fixture: { id: CUP.id }, degraded: false, source: 'espn' });
    expect(also[1].competition).toEqual({ slug: 'uefa.champions', alias: 'champions-league', name: 'Champions League', chosenBy: 'saved' });
  });

  it('a verdict is the answer\'s it belongs to', async () => {
    put({ ...PL, also: [NL_MEX, CL_ARS] });
    const j = await jsonOf([epl(), cnl('cut'), ucl('down')]);
    expect(j).not.toHaveProperty('partial');
    expect(j.degraded).toBe(false);
    expect(j.also[0]).toMatchObject({ fixture: null, degraded: false, partial: { omitted: 2 } });
    expect(j.also[1]).toMatchObject({ fixture: null, degraded: true, source: null });
    expect(j.also[1]).not.toHaveProperty('partial');
  });

  it('an extra entry\'s `team` is an object, the World Cup\'s too', async () => {
    put({ ...PL, also: [{ competition: 'fifa.world', team: MEX }] });
    const j = await jsonOf([epl(), serving('fifa.world', [])]);
    expect(j.also[0].team).toMatchObject(MEX);
  });
});

describe('when it is one answer, as it was', () => {
  it('no extra entry, a flag, the environment, CLAUDINHO_TEAM or an argument: byte for byte, and only that competition is read', async () => {
    const cases: [name: string, env: Record<string, string>, opts: { competition?: string }, team: string | undefined, adapter: () => ProviderAdapter][] = [
      ['a flag naming the main one', {}, { competition: 'premier-league' }, undefined, epl],
      ['a flag naming an extra one', {}, { competition: 'champions-league' }, undefined, ucl],
      ['the environment', { CLAUDINHO_COMPETITION: 'eng.1' }, {}, undefined, epl],
      ['CLAUDINHO_TEAM', { CLAUDINHO_TEAM: 'Arsenal' }, {}, undefined, epl],
      ['an argument', {}, {}, 'Arsenal', epl],
    ];
    for (const [name, env, opts, team, adapter] of cases) {
      for (const json of [false, true]) {
        Object.assign(process.env, env);
        // The same request with a file that has no extra entry (under the extra one's flag, pinned there as the main one).
        put(opts.competition === 'champions-league' ? { version: 1, ...CL_ARS } : PL);
        const before = await run(ctxOf([adapter()], { ...opts, json }), team);
        put({ ...PL, also: [CL_ARS] });
        reads = [];
        expect(await run(ctxOf([adapter()], { ...opts, json }), team), `${name} json=${json}`).toBe(before);
        expect(new Set(reads).size, name).toBe(1);
        expect(before).not.toContain('"also"');
        for (const k of Object.keys(env)) delete process.env[k];
      }
    }
  });

  it('a CLAUDINHO_TEAM that names no team is refused as today, nothing read', async () => {
    put({ ...PL, also: [CL_ARS] });
    process.env.CLAUDINHO_TEAM = ' ';
    await expect(run(ctxOf([epl(), ucl()]))).rejects.toThrow(/CLAUDINHO_TEAM names no team/);
    expect(reads).toEqual([]);
  });

  it('no team saved anywhere is the usage sentence, as today', async () => {
    put({ version: 1, competition: 'eng.1' });
    await expect(run(ctxOf([epl()]))).rejects.toThrow(/^Usage: claudinho next <team>/);
  });
});

describe('the main competition has no team', () => {
  it('the extra teams answer, and nothing is said of the main competition\'s next match', async () => {
    put({ version: 1, competition: 'eng.1', also: [CL_ARS] });
    const said = await run(ctxOf([epl(), ucl()]));
    expect(said).toContain('Next up for Arsenal\n  Champions League\n');
    expect(said).not.toContain('Premier League');
    expect(reads).not.toContain('eng.1');
    const j = await jsonOf([epl(), ucl()]);
    expect(j).toMatchObject({ team: null, fixture: null, source: null, competition: { slug: 'eng.1' } });
    // Nothing was read for it, so nothing says how that read went.
    expect(j).not.toHaveProperty('degraded');
    expect(j.also).toHaveLength(1);
    expect(j.also[0]).toMatchObject({ team: ARS, fixture: { id: CUP.id }, degraded: false });
  });
});

describe('the reads', () => {
  /** A real adapter, its requests counted: a throttle window is the adapter's own. */
  const counted = (competition: string, clock = NOW) => {
    const urls: string[] = [];
    const fetchImpl = namedFeed(async (input: unknown) => {
      urls.push(String(input));
      return new Response(JSON.stringify({ leagues: [{ season: { year: 2026, displayName: 'x', startDate: '2026-08-01T04:00Z', endDate: '2027-06-30T03:59Z' } }], events: [] }), { status: 200 });
    });
    return { adapter: new EspnAdapter({ competition, fetchImpl, now: () => clock.getTime() }) as ProviderAdapter, urls };
  };

  it('a throttle met in ANY of the followed competitions holds them all: one host, nothing asked, each answer degraded', async () => {
    for (const throttled of ['eng.1', 'uefa.champions', 'concacaf.nations.league']) {
      rmSync(join(tmp, 'cache'), { recursive: true, force: true });
      mkdirSync(join(tmp, 'cache', 'claudinho'), { recursive: true });
      expect(writeBackoffNote('espn', throttled, NOW.getTime() + 600_000, NOW.getTime())).toBe(true);
      const before = readdirSync(join(tmp, 'cache', 'claudinho'));
      put({ ...PL, also: [CL_ARS, NL_MEX] });
      const all = [counted('eng.1'), counted('uefa.champions'), counted('concacaf.nations.league')];
      const j = await jsonOf(all.map((a) => a.adapter));
      expect(all.flatMap((a) => a.urls), throttled).toEqual([]);
      expect([j.degraded, j.also[0].degraded, j.also[1].degraded], throttled).toEqual([true, true, true]);
      // The other scopes' files are not written: the deadline is the one that met it.
      expect(readdirSync(join(tmp, 'cache', 'claudinho'))).toEqual(before);
    }
  });

  it('two scopes throttled: the later deadline arms them all', async () => {
    mkdirSync(join(tmp, 'cache', 'claudinho'), { recursive: true });
    const until = (minutes: number) => NOW.getTime() + minutes * 60_000;
    expect(writeBackoffNote('espn', 'eng.1', until(5), NOW.getTime())).toBe(true);
    expect(writeBackoffNote('espn', 'uefa.champions', until(20), NOW.getTime())).toBe(true);
    put({ ...PL, also: [CL_ARS, NL_MEX] });
    const armed: number[] = [];
    const arm = (a: ProviderAdapter): ProviderAdapter => ({ ...a, armCooldown: (at: number) => void armed.push(at) });
    await run(ctxOf([arm(epl()), arm(ucl()), arm(cnl())]));
    expect(armed).toEqual([until(20), until(20), until(20)]);
  });

  it('one look at the throttles arms them all: one written while the command sets up holds every team or none', async () => {
    put({ ...PL, also: [CL_ARS, NL_MEX] });
    const all = [counted('eng.1'), counted('uefa.champions'), counted('concacaf.nations.league')];
    const first = all[0]!.adapter;
    const listen = first.onCooldown!.bind(first);
    // Another Claudinho process meets a throttle just after the first adapter is set up.
    first.onCooldown = (listener) => {
      mkdirSync(join(tmp, 'cache', 'claudinho'), { recursive: true });
      expect(writeBackoffNote('espn', 'uefa.champions', NOW.getTime() + 600_000, NOW.getTime())).toBe(true);
      return listen(listener);
    };
    await run(ctxOf(all.map((a) => a.adapter)));
    expect(new Set(all.map((a) => a.urls.length > 0)).size).toBe(1);
  });

  it('a throttle one team\'s read meets is written in its own competition alone', async () => {
    put({ ...PL, also: [CL_ARS, NL_MEX] });
    const refusing = new EspnAdapter({
      competition: 'uefa.champions',
      fetchImpl: namedFeed(async () => new Response('', { status: 429, headers: { 'retry-after': '600' } })),
      now: () => NOW.getTime(),
    }) as ProviderAdapter;
    const said = await run(ctxOf([epl(), refusing, cnl()]));
    expect(said).toContain('AFC Bournemouth');
    expect(said).toContain("couldn't reach the data provider");
    const held = (competition: string) => backoffInEffect(readCurrentState('espn', competition), 'espn', competition, NOW.getTime());
    expect(held('uefa.champions')).toBe(NOW.getTime() + 600_000);
    expect(held('eng.1')).toBeUndefined();
    expect(held('concacaf.nations.league')).toBeUndefined();
  });

  it('the teams are read at the same time: no read waits for another\'s answer', async () => {
    put({ ...PL, also: [CL_ARS] });
    // Each competition answers only once the other has been asked: read one after the other, neither ever would.
    const asked = new Set<string>();
    let bothAsked = () => {};
    const both = new Promise<void>((resolve) => {
      bothAsked = resolve;
    });
    const together = (a: ProviderAdapter): ProviderAdapter => ({
      ...a,
      fetchWindow: async (from, to) => {
        if (asked.add(a.competition).size === 2) bothAsked();
        await both;
        return a.fetchWindow!(from, to);
      },
    });
    const said = await run(ctxOf([together(epl()), together(ucl())]));
    expect(said).toContain('Real Madrid');
    expect(said).toContain('AFC Bournemouth');
  });

  it('with no adapter injected, each team is asked of its own competition', async () => {
    put({ ...PL, also: [CL_ARS, NL_MEX] });
    const asked: string[] = [];
    vi.stubGlobal('fetch', namedFeed(async (input: unknown) => {
      asked.push(/soccer\/([^/]+)\//.exec(String(input))?.[1] ?? String(input));
      return new Response(JSON.stringify({ leagues: [], events: [] }), { status: 200 });
    }));
    try {
      await run(ctxOf([]));
    } finally {
      vi.unstubAllGlobals();
    }
    expect(new Set(asked)).toEqual(new Set(['eng.1', 'uefa.champions', 'concacaf.nations.league']));
  });

  it('a throttle in a competition nobody follows here holds nothing', async () => {
    mkdirSync(join(tmp, 'cache', 'claudinho'), { recursive: true });
    expect(writeBackoffNote('espn', 'ita.1', NOW.getTime() + 600_000, NOW.getTime())).toBe(true);
    put({ ...PL, also: [CL_ARS] });
    const all = [counted('eng.1'), counted('uefa.champions')];
    await run(ctxOf(all.map((a) => a.adapter)));
    for (const a of all) expect(a.urls.length).toBeGreaterThan(0);
  });

  it('one clock for every answer: the main adapter\'s, when the command is given none', async () => {
    put({ ...PL, also: [CL_ARS] });
    const league = counted('eng.1');
    const cup = counted('uefa.champions', new Date('2027-02-20T12:00:00.000Z'));
    const ctx = ctxOf([league.adapter, cup.adapter], {}, null);
    expect(ctx).not.toHaveProperty('now');
    await run(ctx);
    // The extra entry's span is the request's December, not its own adapter's February.
    const months = cup.urls.filter((url) => url.includes('/scoreboard'));
    expect(months.length).toBeGreaterThan(0);
    for (const url of months) expect(url).toContain('dates=202612');
  });

  it('an injected adapter for the main competition alone never lets an extra entry reach the network', async () => {
    put({ ...PL, also: [CL_ARS] });
    const fetched = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network'));
    await expect(run(ctxOf([epl()]))).rejects.toThrow(InputError);
    expect(fetched).not.toHaveBeenCalled();
    expect(reads).toEqual([]);
    fetched.mockRestore();
  });
});
