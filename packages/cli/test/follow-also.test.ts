/**
 * `claudinho follow --also <competition> --team <name>` and `--drop
 * <competition>`: up to two more teams, each in another competition, saved
 * beside the main one ("your teams, wherever they play"). The team is resolved
 * in ITS competition as `follow <competition> --team` resolves one; every
 * refusal writes nothing and asks for nothing. The report says an extra team
 * is in effect only while the saved choice decides and no CLAUDINHO_TEAM
 * overrides the saved teams, and under an extra entry's own competition its
 * team is the team in effect. The sentences are the maintainer's approved
 * mocks, in four locales.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { attachFetchMeta, EspnAdapter, type Match, type ProviderAdapter } from '@claudinho/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeState } from '../src/cache';
vi.mock('node:child_process', () => ({ spawn: vi.fn(() => ({ unref: vi.fn() })) }));
// Colours on wherever a context asks for them, whatever this process's terminal is (the contexts here do not, but one).
vi.mock('picocolors', async () => {
  const actual = (await vi.importActual('picocolors')) as { default: { createColors: (enabled?: boolean) => unknown } };
  return { default: actual.default.createColors(true) };
});
import { cmdAmbient, cmdFollow, cmdHook, cmdNext, cmdPrompt, cmdVibe, InputError } from '../src/commands';
import { resolveConfig } from '../src/config';
import { makeT } from '../src/i18n';
import { buildProgram } from '../src/program';
import { namedFeed } from '../../core/test/named-feed';

const NOW = new Date('2026-10-10T15:00:00.000Z');
const ARS = { id: 'espn:359', code: 'ARS', name: 'Arsenal' };
const CHE = { id: 'espn:363', code: 'CHE', name: 'Chelsea' };
const GDL = { id: 'espn:219', code: 'GDL', name: 'Guadalajara' };
const MEX_ID = { id: 'espn:203', code: 'MEX', name: 'Mexico' };
const MEX = { code: 'MEX', name: 'Mexico' };
const CL_ARS = { competition: 'uefa.champions', team: ARS };
const NL_MEX = { competition: 'concacaf.nations.league', team: MEX_ID };
const WC_MEX = { competition: 'fifa.world', team: MEX };
const PL_ARS = { version: 1, competition: 'eng.1', team: ARS };

const STATS = ['gamesPlayed', 'wins', 'ties', 'losses', 'pointsFor', 'pointsAgainst', 'pointDifferential', 'points', 'rank'];
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
/** A club competition whose one table holds Arsenal, Chelsea and two clubs coded CAR; every request recorded. */
function feed(competition: string, name: string, during?: () => void) {
  const urls: string[] = [];
  const sides = [
    { id: '359', abbreviation: 'ARS', displayName: 'Arsenal' },
    { id: '363', abbreviation: 'CHE', displayName: 'Chelsea' },
    { id: '7001', abbreviation: 'CAR', displayName: 'Carabobo' },
    { id: '7002', abbreviation: 'CAR', displayName: 'Always Ready' },
  ];
  const fetchImpl = namedFeed(async (input: unknown) => {
    const url = String(input);
    urls.push(url);
    during?.();
    // The competition's own team list (`/teams`): whole, and empty: it adds nobody to what these tests state.
    const listed = /\/soccer\/([^/]+)\/teams(\?|$)/.exec(url);
    if (listed) return json({ sports: [{ slug: 'soccer', leagues: [{ slug: listed[1], teams: [] }] }] });
    if (url.includes('/standings')) {
      return json({ children: [{ name, standings: { entries: sides.map((team, i) => ({ team, stats: STATS.map((s) => ({ name: s, value: s === 'rank' ? i + 1 : 0 })) })) } }] });
    }
    return json({ leagues: [{ season: { year: 2026, displayName: name, startDate: '2026-08-01T04:00Z', endDate: '2027-06-30T03:59Z' } }], events: [] });
  });
  return { adapter: new EspnAdapter({ competition, fetchImpl, now: () => NOW.getTime() }) as ProviderAdapter, urls };
}
const champions = () => feed('uefa.champions', '2026-27 UEFA Champions League');

let tmp: string;
let configFile: string;
const ENV = ['XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'CLAUDINHO_COMPETITION', 'CLAUDINHO_TEAM', 'CLAUDINHO_LANG', 'CLAUDINHO_COMPACT', 'CLAUDINHO_MAX', 'LANG'] as const;
const saved: Record<string, string | undefined> = {};
const outSpy = vi.spyOn(process.stdout, 'write');
let writes: string[] = [];
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'claudinho-also-'));
  for (const k of ENV) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  process.env.XDG_CONFIG_HOME = join(tmp, 'config');
  process.env.XDG_CACHE_HOME = join(tmp, 'cache');
  configFile = join(tmp, 'config', 'claudinho', 'config.json');
  writes = [];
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
const lines = () => writes.join('').split('\n').map((l) => l.trimEnd()).filter(Boolean);
const file = () => JSON.parse(readFileSync(configFile, 'utf8')) as Record<string, unknown>;
const put = (config: unknown) => {
  mkdirSync(join(tmp, 'config', 'claudinho'), { recursive: true });
  writeFileSync(configFile, JSON.stringify(config));
};
type Over = { json?: boolean; lang?: string; competition?: string };
const ctxOf = (adapter?: ProviderAdapter, over: Over = {}) => {
  const cfg = resolveConfig({ tz: 'UTC', color: false, source: 'espn', flavor: 'off', markets: false, ...over });
  return { cfg, t: makeT(cfg.lang), adapter, now: NOW };
};
/** What a command printed, its own lines alone. */
const printed = async (run: () => Promise<void> | void): Promise<string[]> => {
  writes = [];
  await run();
  return lines();
};
const refused = async (run: () => Promise<void>): Promise<string> => {
  const before = existsSync(configFile) ? readFileSync(configFile, 'utf8') : undefined;
  const err = await run().then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(InputError);
  // A refusal writes nothing.
  expect(existsSync(configFile) ? readFileSync(configFile, 'utf8') : undefined).toBe(before);
  return (err as Error).message;
};

describe('follow --also', () => {
  it('adds a team in another competition, resolved there, and prints the approved report', async () => {
    put(PL_ARS);
    const { adapter, urls } = champions();
    const said = await printed(() => cmdFollow(undefined, { also: 'champions-league', team: 'Arsenal' }, ctxOf(adapter)));
    expect(file()).toEqual({ ...PL_ARS, also: [CL_ARS] });
    expect(said).toEqual(['  Following: Premier League', '  Team: Arsenal (ARS)', '  Also: Arsenal (ARS) in Champions League', `  Saved in ${configFile}`]);
    // Resolved from the Champions League's own reads.
    expect(urls.some((u) => u.includes('uefa.champions') && u.includes('/standings'))).toBe(true);
    if (process.platform !== 'win32') expect(statSync(configFile).mode & 0o777).toBe(0o600);
  });

  it('the World Cup\'s nation is added offline, with no id', async () => {
    put(PL_ARS);
    await cmdFollow(undefined, { also: 'world-cup', team: 'Mexico' }, ctxOf());
    expect(file()).toEqual({ ...PL_ARS, also: [WC_MEX] });
  });

  it('a second extra team is added after the first, and the competition is saved as its slug', async () => {
    put({ ...PL_ARS, also: [WC_MEX] });
    await cmdFollow(undefined, { also: 'ucl', team: 'ars' }, ctxOf(champions().adapter));
    expect(file()).toEqual({ ...PL_ARS, also: [WC_MEX, CL_ARS] });
  });

  it('another team in a competition already extra replaces that entry\'s team, in its place, with both places taken', async () => {
    put({ ...PL_ARS, also: [CL_ARS, WC_MEX] });
    await cmdFollow(undefined, { also: 'champions-league', team: 'Chelsea' }, ctxOf(champions().adapter));
    expect(file()).toEqual({ ...PL_ARS, also: [{ competition: 'uefa.champions', team: CHE }, WC_MEX] });
  });

  it('the main competition needs no team of its own', async () => {
    put({ version: 1, competition: 'eng.1' });
    const said = await printed(() => cmdFollow(undefined, { also: 'world-cup', team: 'Mexico' }, ctxOf()));
    expect(file()).toEqual({ version: 1, competition: 'eng.1', also: [WC_MEX] });
    expect(said).toEqual(['  Following: Premier League', '  Also: Mexico (MEX) in World Cup', `  Saved in ${configFile}`]);
  });

  it('--json carries the file as saved, the extra entries in it', async () => {
    put(PL_ARS);
    writes = [];
    await cmdFollow(undefined, { also: 'world-cup', team: 'Mexico' }, ctxOf(undefined, { json: true }));
    const j = JSON.parse(writes.join(''));
    expect(j.saved).toEqual({ ...PL_ARS, also: [WC_MEX] });
    expect(j.competition).toMatchObject({ slug: 'eng.1', chosenBy: 'saved' });
  });
});

describe('follow --also, refused: nothing written, nothing asked', () => {
  it('without a team', async () => {
    put(PL_ARS);
    const { adapter, urls } = champions();
    expect(await refused(() => cmdFollow(undefined, { also: 'ucl' }, ctxOf(adapter)))).toBe('An extra competition needs a team: claudinho follow --also champions-league --team <name>');
    expect(urls).toEqual([]);
  });

  it('for the competition already followed', async () => {
    put(PL_ARS);
    const { adapter, urls } = feed('eng.1', '2026-27 English Premier League');
    for (const team of ['Arsenal', undefined]) {
      expect(await refused(() => cmdFollow(undefined, { also: 'premier-league', ...(team ? { team } : {}) }, ctxOf(adapter)))).toBe(
        'Premier League is your saved competition: claudinho follow premier-league --team <name> pins a team there.',
      );
    }
    expect(urls).toEqual([]);
  });

  it('for a fourth competition, the three followed named in order', async () => {
    put({ ...PL_ARS, also: [CL_ARS, NL_MEX] });
    const { adapter, urls } = feed('esp.1', '2026-27 LALIGA');
    expect(await refused(() => cmdFollow(undefined, { also: 'laliga', team: 'Barcelona' }, ctxOf(adapter)))).toBe(
      'You have three saved already (Premier League, Champions League, Concacaf Nations League). Drop one first: claudinho follow --drop <competition>',
    );
    expect(urls).toEqual([]);
  });

  it('with no competition followed yet', async () => {
    expect(await refused(() => cmdFollow(undefined, { also: 'world-cup', team: 'Mexico' }, ctxOf()))).toBe('Save a competition first: claudinho follow <alias>. Then add this one.');
    expect(existsSync(configFile)).toBe(false);
  });

  it('for a value that is no competition: the sentence `follow <value>` refuses it with', async () => {
    put(PL_ARS);
    const plain = await refused(() => cmdFollow('nope', {}, ctxOf()));
    expect(await refused(() => cmdFollow(undefined, { also: 'nope', team: 'Arsenal' }, ctxOf()))).toBe(plain);
    expect(await refused(() => cmdFollow(undefined, { drop: 'nope' }, ctxOf()))).toBe(plain);
  });

  it('for a team that is ambiguous or unknown there, as `follow <competition> --team` refuses it', async () => {
    put(PL_ARS);
    expect(await refused(() => cmdFollow(undefined, { also: 'champions-league', team: 'CAR' }, ctxOf(champions().adapter)))).toMatch(/Carabobo.*Always Ready|Always Ready.*Carabobo/);
    expect(await refused(() => cmdFollow(undefined, { also: 'champions-league', team: 'Nowhere FC' }, ctxOf(champions().adapter)))).toMatch(/Nowhere FC/);
    expect(await refused(() => cmdFollow(undefined, { also: 'world-cup', team: 'ZZZ' }, ctxOf()))).toMatch(/ZZZ/);
  });

  it('with an argument that does not belong, or an empty value: the usage line, which names both options', async () => {
    put({ ...PL_ARS, also: [WC_MEX] });
    const usage = makeT('en')('follow.usage');
    expect(usage).toContain('--also');
    expect(usage).toContain('--drop');
    const calls: Array<[string | undefined, Parameters<typeof cmdFollow>[1]]> = [
      ['laliga', { also: 'world-cup', team: 'Mexico' }],
      ['off', { also: 'world-cup', team: 'Mexico' }],
      [undefined, { also: 'world-cup', team: 'Mexico', list: true }],
      [undefined, { also: 'laliga', drop: 'world-cup', team: 'Mexico' }],
      [undefined, { also: '', team: 'Mexico' }],
      [undefined, { also: 'world-cup', team: '' }],
      // The main one, whose own refusal would say something else.
      [undefined, { also: 'epl', team: '' }],
      ['laliga', { drop: 'world-cup' }],
      ['off', { drop: 'world-cup' }],
      [undefined, { drop: 'world-cup', team: 'Mexico' }],
      [undefined, { drop: 'world-cup', list: true }],
      [undefined, { drop: '' }],
    ];
    // Under an environment that names a competition an empty value must not fall through to it.
    process.env.CLAUDINHO_COMPETITION = 'laliga';
    for (const [target, opts] of calls) {
      expect(await refused(() => cmdFollow(target, opts, ctxOf())), JSON.stringify([target, opts])).toBe(usage);
    }
  });
});

describe('another `follow` that writes while this one resolves its team', () => {
  // Two terminals, or an agent running two commands at once: the team's reads take seconds.
  const meanwhile = (config: unknown) => feed('uefa.champions', '2026-27 UEFA Champions League', () => put(config)).adapter;

  it('`--also` adds to the file as it is when it writes, so both teams stay', async () => {
    put(PL_ARS);
    await cmdFollow(undefined, { also: 'champions-league', team: 'Arsenal' }, ctxOf(meanwhile({ ...PL_ARS, also: [WC_MEX] })));
    expect(file()).toEqual({ ...PL_ARS, also: [WC_MEX, CL_ARS] });
  });

  it('the main team another command pinned meanwhile stays', async () => {
    put({ version: 1, competition: 'eng.1' });
    await cmdFollow(undefined, { also: 'champions-league', team: 'Arsenal' }, ctxOf(meanwhile(PL_ARS)));
    expect(file()).toEqual({ ...PL_ARS, also: [CL_ARS] });
  });

  it('`follow <competition> --team` keeps the extra entry written meanwhile', async () => {
    put(PL_ARS);
    await cmdFollow('champions-league', { team: 'Chelsea' }, ctxOf(meanwhile({ ...PL_ARS, also: [WC_MEX] })));
    expect(file()).toEqual({ version: 1, competition: 'uefa.champions', team: CHE, also: [WC_MEX] });
  });

  it('an entry whose team changes keeps its place in the file as it is then', async () => {
    put({ ...PL_ARS, also: [CL_ARS] });
    await cmdFollow(undefined, { also: 'champions-league', team: 'Chelsea' }, ctxOf(meanwhile({ ...PL_ARS, also: [WC_MEX, CL_ARS] })));
    expect(file()).toEqual({ ...PL_ARS, also: [WC_MEX, { competition: 'uefa.champions', team: CHE }] });
  });

  // Run one command whose reads take time, with the file as another command leaves it meanwhile (undefined: removed).
  const refused = async (before: unknown, now: unknown, target: string | undefined, opts: Record<string, string>, lang = 'en') => {
    put(before);
    const adapter = feed('uefa.champions', '2026-27 UEFA Champions League', () => (now === undefined ? rmSync(configFile, { force: true }) : put(now))).adapter;
    const ctx = ctxOf(adapter);
    const err = await cmdFollow(target, opts, { ...ctx, cfg: { ...ctx.cfg, lang }, t: makeT(lang) }).then(() => undefined, (e: unknown) => e);
    expect(err, JSON.stringify(now)).toBeInstanceOf(InputError);
    expect(existsSync(configFile) ? file() : undefined).toEqual(now);
    return (err as Error).message;
  };

  it('an extra entry dropped meanwhile stays dropped, and none is brought back for a file that is no saved choice by then', async () => {
    const main = { version: 1, competition: 'uefa.champions' };
    const done = { ...main, team: ARS };
    for (const [before, now, target, opts, want] of [
      [{ ...PL_ARS, also: [WC_MEX] }, PL_ARS, undefined, { also: 'champions-league', team: 'Arsenal' }, { ...PL_ARS, also: [CL_ARS] }],
      [{ ...PL_ARS, also: [WC_MEX] }, PL_ARS, 'champions-league', { team: 'Arsenal' }, done],
      [{ ...main, also: [WC_MEX] }, main, undefined, { team: 'Arsenal' }, done],
      [{ ...PL_ARS, also: [WC_MEX] }, { version: 2 }, 'champions-league', { team: 'Arsenal' }, done],
    ] as const) {
      put(before);
      await cmdFollow(target, opts, ctxOf(meanwhile(now)));
      expect(file(), JSON.stringify([now, target, opts])).toEqual(want);
    }
  });

  it('`follow --team` pins it beside the extra entries as they are then', async () => {
    put({ version: 1, competition: 'uefa.champions' });
    await cmdFollow(undefined, { team: 'Arsenal' }, ctxOf(meanwhile({ version: 1, competition: 'champions-league', also: [WC_MEX] })));
    expect(file()).toEqual({ version: 1, competition: 'uefa.champions', team: ARS, also: [WC_MEX] });
  });

  it('`follow --team`, which names no competition, undoes neither a switch nor `follow off`: it saves nothing and says so', async () => {
    const before = { version: 1, competition: 'uefa.champions' };
    const run = (now: unknown, lang?: string) => refused(before, now, undefined, { team: 'Arsenal' }, lang);
    const switched = { version: 1, competition: 'eng.1', team: CHE, also: [WC_MEX] };
    expect(await run(switched)).toBe('The saved competition changed while the team was being looked up, so nothing was saved. Run it again.');
    expect(await run(switched, 'es')).toBe('La competición guardada cambió mientras se buscaba el equipo, así que no se guardó nada. Repite el comando.');
    expect(await run(switched, 'pt')).toBe('A competição salva mudou enquanto o time era procurado, então nada foi salvo. Repita o comando.');
    expect(await run(switched, 'fr')).toBe("La compétition enregistrée a changé pendant la recherche de l'équipe : rien n'a été enregistré. Relancez la commande.");
    for (const gone of [undefined, { version: 2 }]) expect(await run(gone)).toBe(makeT('en')('follow.teamUsage'));
  });

  it('`follow <competition> --team`, which names one, saves it whatever the saved choice is by then', async () => {
    for (const now of [{ version: 1, competition: 'eng.1', team: CHE }, { version: 2 }]) {
      put({ version: 1, competition: 'mex.1' });
      await cmdFollow('champions-league', { team: 'Arsenal' }, ctxOf(meanwhile(now)));
      expect(file()).toEqual({ version: 1, competition: 'uefa.champions', team: ARS });
    }
  });

  it('the refusals are asked again of that file: the last place taken, the competition made the main one, the choice forgotten', async () => {
    const t = makeT('en');
    const run = (now: unknown) => refused(PL_ARS, now, undefined, { also: 'champions-league', team: 'Arsenal' });
    expect(await run({ ...PL_ARS, also: [WC_MEX, NL_MEX] })).toBe(t('follow.alsoFull', { list: 'Premier League, World Cup, Concacaf Nations League' }));
    expect(await run({ version: 1, competition: 'uefa.champions' })).toBe(t('follow.alsoIsMain', { competition: 'Champions League', alias: 'champions-league' }));
    expect(await run(undefined)).toBe(t('follow.alsoNoMain'));
  });
});

describe('follow --drop', () => {
  it('removes one entry and prints the approved report, the other entry kept', async () => {
    put({ ...PL_ARS, also: [CL_ARS, WC_MEX] });
    const said = await printed(() => cmdFollow(undefined, { drop: 'champions-league' }, ctxOf()));
    expect(file()).toEqual({ ...PL_ARS, also: [WC_MEX] });
    expect(said).toEqual(['  Following: Premier League', '  Team: Arsenal (ARS)', '  Also: Mexico (MEX) in World Cup', '  Removed from your saved teams: Arsenal in Champions League.']);
  });

  it('the last entry dropped leaves the file as it was before any was added: no `also` key', async () => {
    put({ ...PL_ARS, also: [CL_ARS] });
    const said = await printed(() => cmdFollow(undefined, { drop: 'ucl' }, ctxOf()));
    expect(file()).toEqual(PL_ARS);
    expect(said).toEqual(['  Following: Premier League', '  Team: Arsenal (ARS)', '  Removed from your saved teams: Arsenal in Champions League.']);
  });

  it('--json names what was dropped', async () => {
    put({ ...PL_ARS, also: [CL_ARS] });
    writes = [];
    await cmdFollow(undefined, { drop: 'champions-league' }, ctxOf(undefined, { json: true }));
    const j = JSON.parse(writes.join(''));
    expect(j.dropped).toEqual(CL_ARS);
    expect(j.saved).toEqual(PL_ARS);
    writes = [];
    await cmdFollow(undefined, {}, ctxOf(undefined, { json: true }));
    expect(Object.hasOwn(JSON.parse(writes.join('')), 'dropped')).toBe(false);
  });

  it('the main competition, and one not followed, are refused, nothing written', async () => {
    put({ ...PL_ARS, also: [CL_ARS] });
    expect(await refused(() => cmdFollow(undefined, { drop: 'epl' }, ctxOf()))).toBe('Premier League is your saved competition: claudinho follow <alias> changes it, and claudinho follow off forgets it.');
    expect(await refused(() => cmdFollow(undefined, { drop: 'laliga' }, ctxOf()))).toBe('You have no extra team in LALIGA: claudinho follow shows the ones you have.');
    rmSync(configFile);
    expect(await refused(() => cmdFollow(undefined, { drop: 'laliga' }, ctxOf()))).toBe('You have no extra team in LALIGA: claudinho follow shows the ones you have.');
  });
});

describe('what a change of the main competition does to the extra entries', () => {
  it('`follow <another>` keeps them; the main team goes, as it always did', async () => {
    put({ ...PL_ARS, also: [CL_ARS, WC_MEX] });
    await cmdFollow('laliga', {}, ctxOf());
    expect(file()).toEqual({ version: 1, competition: 'esp.1', also: [CL_ARS, WC_MEX] });
  });

  it('`follow <the same>` keeps them too', async () => {
    put({ ...PL_ARS, also: [CL_ARS] });
    await cmdFollow('premier-league', {}, ctxOf());
    expect(file()).toEqual({ version: 1, competition: 'eng.1', also: [CL_ARS] });
  });

  it('`follow --team <another>` changes the main team alone', async () => {
    put({ version: 1, competition: 'fifa.world', team: MEX, also: [CL_ARS] });
    await cmdFollow(undefined, { team: 'Canada' }, ctxOf());
    expect(file()).toEqual({ version: 1, competition: 'fifa.world', team: { code: 'CAN', name: 'Canada' }, also: [CL_ARS] });
  });

  it('`follow <an extra one>` makes it the main one WITH the team pinned there, and it is no longer extra', async () => {
    put({ ...PL_ARS, also: [WC_MEX, CL_ARS] });
    const said = await printed(() => cmdFollow('world-cup', {}, ctxOf()));
    expect(file()).toEqual({ version: 1, competition: 'fifa.world', team: MEX, also: [CL_ARS] });
    expect(said).toEqual(['  Following: World Cup', '  Team: Mexico (MEX)', '  Also: Arsenal (ARS) in Champions League', `  Saved in ${configFile}`]);
    // An id written by hand beside that nation's code goes with the entry, not into the main team.
    put({ ...PL_ARS, also: [{ competition: 'fifa.world', team: { id: 'espn:206', ...MEX } }] });
    await cmdFollow('world-cup', {}, ctxOf());
    expect(file()).toEqual({ version: 1, competition: 'fifa.world', team: MEX });
    put({ version: 1, competition: 'fifa.world', team: MEX, also: [CL_ARS] });
    // Followed again, now as the main one: today's rule, the team goes.
    await cmdFollow('world-cup', {}, ctxOf());
    expect(file()).toEqual({ version: 1, competition: 'fifa.world', also: [CL_ARS] });
  });

  it('`follow <an extra one> --team <another>` takes the team named', async () => {
    put({ ...PL_ARS, also: [WC_MEX] });
    await cmdFollow('world-cup', { team: 'Canada' }, ctxOf());
    expect(file()).toEqual({ version: 1, competition: 'fifa.world', team: { code: 'CAN', name: 'Canada' } });
  });

  it('`follow off` forgets them with the rest', async () => {
    put({ ...PL_ARS, also: [CL_ARS] });
    await cmdFollow('off', {}, ctxOf());
    expect(existsSync(configFile)).toBe(false);
  });
});

describe('the report: which team is in effect, and which are only saved', () => {
  const CONFIG = { version: 1, competition: 'mex.1', team: GDL, also: [NL_MEX, CL_ARS] };
  const show = (over: Over = {}) => printed(() => cmdFollow(undefined, {}, ctxOf(undefined, over)));

  it('a bare `follow`: the team, then one line per extra team', async () => {
    put(CONFIG);
    expect(await show()).toEqual([
      '  Following: Liga MX',
      '  Team: Guadalajara (GDL)',
      '  Also: Mexico (MEX) in Concacaf Nations League',
      '  Also: Arsenal (ARS) in Champions League',
      `  Config file: ${configFile}`,
    ]);
  });

  it('under a flag naming an extra entry\'s competition: ITS team is in effect, every other saved team is said to be saved', async () => {
    put(CONFIG);
    const said = await show({ competition: 'concacaf-nations-league' });
    expect(said.slice(0, 5)).toEqual([
      '  Following: Concacaf Nations League · from the command line',
      '  Team: Mexico (MEX)',
      '  Saved choice: Liga MX',
      '  Saved team: Guadalajara (GDL)',
      '  Saved extra team: Arsenal (ARS) in Champions League',
    ]);
    expect(said.join('\n')).not.toContain('Also:');
  });

  it('under the environment naming the main competition: its team is in effect, the extra ones are only saved', async () => {
    put(CONFIG);
    process.env.CLAUDINHO_COMPETITION = 'liga-mx';
    expect((await show()).slice(0, 4)).toEqual([
      '  Following: Liga MX · from the environment',
      '  Team: Guadalajara (GDL)',
      '  Saved extra team: Mexico (MEX) in Concacaf Nations League',
      '  Saved extra team: Arsenal (ARS) in Champions League',
    ]);
  });

  it('under the environment naming a competition with no saved team: none is in effect', async () => {
    put(CONFIG);
    process.env.CLAUDINHO_COMPETITION = 'laliga';
    expect((await show()).slice(0, 5)).toEqual([
      '  Following: LALIGA · from the environment',
      '  Saved choice: Liga MX',
      '  Saved team: Guadalajara (GDL)',
      '  Saved extra team: Mexico (MEX) in Concacaf Nations League',
      '  Saved extra team: Arsenal (ARS) in Champions League',
    ]);
  });

  it('under CLAUDINHO_TEAM, readable or not, no saved team is in effect', async () => {
    put(CONFIG);
    for (const team of ['ARS', '\u200B']) {
      process.env.CLAUDINHO_TEAM = team;
      expect((await show()).slice(0, 4), JSON.stringify(team)).toEqual([
        '  Following: Liga MX',
        '  Saved team: Guadalajara (GDL)',
        '  Saved extra team: Mexico (MEX) in Concacaf Nations League',
        '  Saved extra team: Arsenal (ARS) in Champions League',
      ]);
    }
  });

  it('CLAUDINHO_TEAM wins over the saved team of an EXTRA entry\'s competition, and says so; it is only "the team" where none is saved', async () => {
    put({ version: 1, competition: 'mex.1', also: [CL_ARS] });
    process.env.CLAUDINHO_TEAM = 'CHE';
    process.env.CLAUDINHO_COMPETITION = 'champions-league';
    const t = makeT('en');
    expect((await show()).join('\n')).toContain(t('follow.teamEnvWins'));
    delete process.env.CLAUDINHO_COMPETITION;
    expect((await show()).join('\n')).toContain(t('follow.teamEnv'));
  });

  it('under a refused environment every saved team is only saved', async () => {
    put(CONFIG);
    process.env.CLAUDINHO_COMPETITION = 'nope';
    const said = (await show()).join('\n');
    expect(said).not.toContain('  Team: ');
    expect(said).not.toContain('Also:');
    expect(said).toContain('  Saved team: Guadalajara (GDL)');
    expect(said).toContain('  Saved extra team: Mexico (MEX) in Concacaf Nations League');
  });

  it('a write under the environment: what the NEXT command follows, the extra team only saved', async () => {
    put(PL_ARS);
    process.env.CLAUDINHO_COMPETITION = 'laliga';
    const said = await printed(() => cmdFollow(undefined, { also: 'world-cup', team: 'Mexico' }, ctxOf()));
    expect(said[0]).toBe('  Following: LALIGA · from the environment');
    expect(said).toContain('  Saved extra team: Mexico (MEX) in World Cup');
    expect(said.join('\n')).not.toContain('Also:');
  });

  it('a saved team that is not in effect is dimmed, an extra one like the main one', async () => {
    put(CONFIG);
    const ctx = ctxOf(undefined, { competition: 'laliga' });
    const said = await printed(() => cmdFollow(undefined, {}, { ...ctx, cfg: { ...ctx.cfg, color: true } }));
    for (const label of ['Saved team: Guadalajara', 'Saved extra team: Arsenal']) {
      expect(said.find((l) => l.includes(label))?.startsWith('\u001b[2m'), label).toBe(true);
    }
  });

  it('the labels in the other three languages', async () => {
    put({ ...PL_ARS, also: [CL_ARS] });
    const want = {
      es: ['  También: Arsenal (ARS) en Champions League', '  Equipo adicional guardado: Arsenal (ARS) en Champions League', '  Quitado de tus equipos guardados: Arsenal en Champions League.'],
      pt: ['  Também: Arsenal (ARS) em Champions League', '  Time adicional salvo: Arsenal (ARS) em Champions League', '  Removido dos seus times salvos: Arsenal em Champions League.'],
      fr: ['  Aussi : Arsenal (ARS) en Champions League', '  Équipe supplémentaire enregistrée : Arsenal (ARS) en Champions League', '  Retiré de vos équipes enregistrées : Arsenal en Champions League.'],
    };
    for (const [lang, [also, kept, dropped]] of Object.entries(want)) {
      put({ ...PL_ARS, also: [CL_ARS] });
      expect(await show({ lang }), lang).toContain(also);
      expect(await show({ lang, competition: 'laliga' }), lang).toContain(kept);
      expect(await printed(() => cmdFollow(undefined, { drop: 'ucl' }, ctxOf(undefined, { lang }))), lang).toContain(dropped);
    }
  });

  it('a team\'s name is printed as it is, never read as part of the sentence', async () => {
    put({ ...PL_ARS, also: [{ competition: 'uefa.champions', team: { ...ARS, name: 'Club {competition}' } }] });
    expect(await show()).toContain('  Also: Club {competition} (ARS) in Champions League');
  });

  it('every new sentence is written in the other three languages, not left in English', () => {
    const vars = { alias: 'champions-league', competition: 'Champions League', list: 'A, B, C', team: 'Arsenal' };
    for (const key of ['follow.alsoNeedsTeam', 'follow.alsoIsMain', 'follow.alsoFull', 'follow.alsoNoMain', 'follow.dropMain', 'follow.dropNone', 'follow.list.titleAlso']) {
      const en = makeT('en')(key, vars);
      expect(en, key).not.toBe(key);
      for (const lang of ['es', 'pt', 'fr']) {
        const said = makeT(lang)(key, vars);
        expect(said, `${lang} ${key}`).not.toBe(en);
        expect(said, `${lang} ${key}`).not.toBe(key);
        expect(said, `${lang} ${key}`).not.toMatch(/\{\w+\}/);
      }
    }
  });
});

describe('follow --list', () => {
  const row = (said: string[], alias: string) => said.find((l) => l.includes(` ${alias} `)) ?? '';

  it('marks the main competition › and an extra one +, and its title says what + is', async () => {
    put({ ...PL_ARS, also: [CL_ARS, WC_MEX] });
    const said = await printed(() => cmdFollow(undefined, { list: true }, ctxOf()));
    expect(said[0]).toBe('  Competitions (claudinho follow <alias>; › the one followed, + an extra one, with your team):');
    expect(row(said, 'premier-league')).toMatch(/^ {2}› /);
    expect(row(said, 'champions-league')).toMatch(/^ {2}\+ /);
    expect(row(said, 'world-cup')).toMatch(/^ {2}\+ /);
    expect(said.filter((l) => /^ {2}\+ /.test(l))).toHaveLength(2);
    expect(row(said, 'laliga')).toMatch(/^ {4}/);
  });

  it('--json carries the same: `also`, the entries', async () => {
    put({ ...PL_ARS, also: [CL_ARS] });
    writes = [];
    await cmdFollow(undefined, { list: true }, ctxOf(undefined, { json: true }));
    expect(JSON.parse(writes.join('')).also).toEqual([CL_ARS]);
  });

  it('an extra entry in a competition outside the table has a row of its own, after the others', async () => {
    const raw = { competition: 'esp.copa_del_rey', team: { id: 'espn:83', code: 'BAR', name: 'Barcelona' } };
    put({ ...PL_ARS, also: [raw, CL_ARS] });
    const said = await printed(() => cmdFollow(undefined, { list: true }, ctxOf()));
    expect(said.filter((l) => /^ {2}\+ /.test(l))).toHaveLength(2);
    expect(said.at(-1)).toMatch(/^ {2}\+ esp\.copa_del_rey +· experimental$/);
  });

  it('a followed competition outside the table is marked › on a row of its own, after the others, whichever way it was chosen', async () => {
    const RAW = 'esp.copa_del_rey';
    const marked = (said: string[]) => said.filter((l) => /^ {2}› /.test(l));
    const last = /^ {2}› esp\.copa_del_rey +· experimental$/;
    put({ version: 1, competition: RAW });
    const saved = await printed(() => cmdFollow(undefined, { list: true }, ctxOf()));
    expect(marked(saved)).toEqual([saved.at(-1)]);
    expect(saved.at(-1)).toMatch(last);
    // Under the environment's choice and the flag's, over a saved one the table holds: the same row, and no other mark.
    put(PL_ARS);
    process.env.CLAUDINHO_COMPETITION = RAW;
    expect(await printed(() => cmdFollow(undefined, { list: true }, ctxOf()))).toEqual(saved);
    delete process.env.CLAUDINHO_COMPETITION;
    expect(await printed(() => cmdFollow(undefined, { list: true }, ctxOf(undefined, { competition: RAW })))).toEqual(saved);
    // A chosen one the table holds has its mark there, and no row is added.
    expect(await printed(() => cmdFollow(undefined, { list: true }, ctxOf()))).toHaveLength(saved.length - 1);
  });

  it('beside extra ones: the followed raw competition first, once, and never marked + too', async () => {
    const team = { id: 'espn:83', code: 'BAR', name: 'Barcelona' };
    const raw = (competition: string) => ({ competition, team });
    put({ version: 1, competition: 'esp.copa_del_rey', also: [raw('esp.super_cup'), CL_ARS] });
    const said = await printed(() => cmdFollow(undefined, { list: true }, ctxOf()));
    expect(said.at(-2)).toMatch(/^ {2}› esp\.copa_del_rey +· experimental$/);
    expect(said.at(-1)).toMatch(/^ {2}\+ esp\.super_cup +· experimental$/);
    // An extra team in the followed competition itself (a file written by hand): the config reader drops it.
    put({ version: 1, competition: 'esp.copa_del_rey', also: [raw('esp.copa_del_rey')] });
    const both = await printed(() => cmdFollow(undefined, { list: true }, ctxOf()));
    expect(both.filter((l) => l.includes('esp.copa_del_rey'))).toEqual([both.at(-1)]);
    expect(both.at(-1)).toMatch(/^ {2}› /);
  });

  it('a raw slug longer than every alias widens the column of every row', async () => {
    const long = `esp.${'copa_'.repeat(8)}rey`;
    put({ version: 1, competition: long });
    const said = await printed(() => cmdFollow(undefined, { list: true }, ctxOf()));
    const columns = new Set(said.slice(1).filter((l) => l.includes(' · ')).map((l) => l.indexOf(' · ')));
    expect([...columns]).toEqual([4 + long.length]);
    expect(said.at(-1)).toBe(`  › ${long} · experimental`);
  });

  it('under CLAUDINHO_TEAM, readable or not, no extra team is in effect: the list is as it was', async () => {
    put(PL_ARS);
    const plain = await printed(() => cmdFollow(undefined, { list: true }, ctxOf()));
    put({ ...PL_ARS, also: [CL_ARS] });
    for (const team of ['CHE', '\u200B']) {
      process.env.CLAUDINHO_TEAM = team;
      expect(await printed(() => cmdFollow(undefined, { list: true }, ctxOf())), JSON.stringify(team)).toEqual(plain);
      writes = [];
      await cmdFollow(undefined, { list: true }, ctxOf(undefined, { json: true }));
      expect(Object.hasOwn(JSON.parse(writes.join('')), 'also')).toBe(false);
    }
  });

  it('with none, or under an override (the extra ones take no part), the list is as it was', async () => {
    put(PL_ARS);
    const plain = await printed(() => cmdFollow(undefined, { list: true }, ctxOf()));
    expect(plain[0]).toBe('  Competitions (claudinho follow <alias>; › the one followed):');
    put({ ...PL_ARS, also: [CL_ARS] });
    process.env.CLAUDINHO_COMPETITION = 'premier-league';
    expect(await printed(() => cmdFollow(undefined, { list: true }, ctxOf()))).toEqual(plain);
    writes = [];
    await cmdFollow(undefined, { list: true }, ctxOf(undefined, { json: true }));
    expect(Object.hasOwn(JSON.parse(writes.join('')), 'also')).toBe(false);
  });
});

describe('the program hands both options to the command', () => {
  it('`claudinho follow --also world-cup --team Mexico`, then `--drop world-cup`', async () => {
    put(PL_ARS);
    await buildProgram().parseAsync(['node', 'claudinho', 'follow', '--also', 'world-cup', '--team', 'Mexico']);
    expect(file()).toEqual({ ...PL_ARS, also: [WC_MEX] });
    await buildProgram().parseAsync(['node', 'claudinho', 'follow', '--drop', 'world-cup']);
    expect(file()).toEqual(PL_ARS);
  });
});

const match = (over: Partial<Match>): Match => ({
  id: '800000001',
  stage: 'REGULAR',
  venue: 'Emirates Stadium',
  kickoff: '2026-10-11T14:00:00.000Z',
  home: ARS,
  away: CHE,
  status: 'SCHEDULED',
  updatedAt: NOW.toISOString(),
  ...over,
});

describe('a request for an extra entry\'s competition uses the team pinned there', () => {
  it('`--competition champions-league next` answers for it; before, a usage error', async () => {
    put({ version: 1, competition: 'mex.1', team: GDL, also: [CL_ARS] });
    const whole = (ms: Match[]) => attachFetchMeta(ms, { complete: true, omitted: 0, seasons: [] });
    const adapter: ProviderAdapter = {
      name: 'espn',
      competition: 'uefa.champions',
      capabilities: { push: false, latencyHintSec: 0 },
      fetchByDate: async () => whole([match({})]),
      fetchLive: async () => whole([]),
      fetchWindow: async () => whole([match({})]),
    };
    writes = [];
    await cmdNext(undefined, ctxOf(adapter, { competition: 'champions-league', json: true }));
    const j = JSON.parse(writes.join(''));
    expect(j.team).toMatchObject({ id: 'espn:359' });
    expect(j.fixture.id).toBe('800000001');
  });

  it('under a competition no saved team is for, the usage error names every saved team and where it is pinned', async () => {
    put({ version: 1, competition: 'mex.1', team: GDL, also: [NL_MEX, CL_ARS] });
    expect(await refused(() => cmdNext(undefined, ctxOf(undefined, { competition: 'laliga' })))).toBe(
      "Usage: claudinho next <team> (the pinned teams, Guadalajara (Liga MX), Mexico (Concacaf Nations League), Arsenal (Champions League), are not this competition's)",
    );
    // One saved team: the sentence as it was, whichever entry holds it.
    put({ version: 1, competition: 'mex.1', also: [CL_ARS] });
    expect(await refused(() => cmdNext(undefined, ctxOf(undefined, { competition: 'laliga' })))).toBe("Usage: claudinho next <team> (the pinned team, Arsenal, is Champions League's, not this competition's)");
  });

  it('the ambient surfaces prefer it under an override naming its competition, and show it beside the saved choice', () => {
    const live = [
      match({ id: '800000002', kickoff: '2026-10-10T14:10:00.000Z', home: { id: 'espn:83', code: 'BAR', name: 'Barcelona' }, away: { id: 'espn:86', code: 'RMA', name: 'Real Madrid' }, status: 'LIVE', minute: 50, score: { home: 1, away: 0 } }),
      match({ kickoff: '2026-10-10T14:20:00.000Z', status: 'LIVE', minute: 40, score: { home: 2, away: 1 } }),
    ];
    for (const competition of ['uefa.champions', 'mex.1']) {
      writeState({ updatedAt: NOW.toISOString(), live, degraded: false, source: 'espn', competition }, NOW.getTime());
    }
    const surfaces = () => {
      const said = (run: () => void) => {
        writes = [];
        run();
        return writes.join('');
      };
      return {
        prompt: said(() => cmdPrompt(ctxOf(), { cursor: undefined })),
        hook: said(() => cmdHook(ctxOf())),
        vibe: said(() => cmdVibe(ctxOf())),
        ambient: said(() => cmdAmbient(ctxOf())),
      };
    };
    // `vibe` draws its line at random: the same draw each time.
    const draw = vi.spyOn(Math, 'random').mockReturnValue(0);
    put({ version: 1, competition: 'mex.1', team: GDL });
    const before = surfaces();
    for (const said of Object.values(before)) expect(said).toMatch(/BAR|Barcelona/);
    put({ version: 1, competition: 'mex.1', team: GDL, also: [CL_ARS] });
    // Under the saved choice they show it too (`ambient-across.test.ts` is theirs); `ambient --json` for a reader that did not ask does not.
    const beside = surfaces();
    expect(beside.ambient).toBe(before.ambient);
    expect(beside.prompt).toMatch(/^⚽ ARS 2–1 CHE 40' · BAR/);
    expect(beside.hook.split('\n')[1]).toBe("Arsenal 2–1 Chelsea (40') · Champions League");
    expect(beside.vibe).toContain("ARS 2–1 CHE 40'");
    process.env.CLAUDINHO_COMPETITION = 'champions-league';
    const now = surfaces();
    draw.mockRestore();
    expect(now.prompt).toMatch(/^⚽ ARS 2–1 CHE 40'/);
    expect(now.hook.indexOf('Arsenal')).toBeGreaterThan(-1);
    expect(now.hook.indexOf('Arsenal')).toBeLessThan(now.hook.indexOf('Barcelona'));
    expect(now.vibe).toContain('ARS');
    expect(JSON.parse(now.ambient).pick).toEqual(ARS);
  });
});
