/**
 * `get_next_fixture` with neither a team nor a competition, across the SAVED
 * teams: every followed team in one answer, a block each, the soonest kickoff
 * first; the data keeps the main team's keys and gains `also`, the key
 * `claudinho next --json` has. It is so only while the saved choice decides
 * and the server sets no CLAUDINHO_TEAM; in every other case the answer is the
 * one it was. `list_competitions` says who those teams are, as `followed`.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { attachFetchMeta, EspnAdapter, formatTime, type Match, type ProviderAdapter } from '@claudinho/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod/v3';
import { DISCLAIMER } from '../src/format';
import { buildServer, INSTRUCTIONS, OUTPUT_SCHEMAS } from '../src/server';
import { toolGetNextFixture, toolListCompetitions } from '../src/tools';

const NOW = new Date('2026-12-09T19:07:00.000Z');
const GDL = { id: 'espn:219', code: 'GDL', name: 'Guadalajara' };
const TOT = { id: 'espn:367', code: 'TOT', name: 'Tottenham Hotspur' };
const OSA = { id: 'espn:97', code: 'OSA', name: 'Osasuna' };
const MEX = { code: 'MEX', name: 'Mexico' };
const PAC = { id: 'espn:234', code: 'PAC', name: 'Pachuca' };
const LEE = { id: 'espn:357', code: 'LEE', name: 'Leeds United' };
const VIL = { id: 'espn:102', code: 'VIL', name: 'Villarreal' };
const match = (id: string, kickoff: string, home: Match['home'], away: Match['away']): Match => ({
  id,
  stage: 'REGULAR',
  kickoff,
  venue: 'A stadium',
  home,
  away,
  status: 'SCHEDULED',
  updatedAt: NOW.toISOString(),
});
const CHIVAS = match('800000001', '2026-12-13T03:00:00.000Z', GDL, PAC);
const SPURS = match('800000002', '2026-12-10T20:00:00.000Z', TOT, LEE);
const NAVARRA = match('800000003', '2026-12-11T20:00:00.000Z', OSA, VIL);

type Feed = Match[] | 'down' | 'cut' | 'throws' | 'ended';
/** A season that was over the day before NOW. */
const ENDED = { year: 2026, label: '2026 Premier League', startDate: '2026-02-01T05:00:00.000Z', endDate: '2026-12-08T04:59:00.000Z' };
let reads: string[] = [];
/** One competition's adapter. `throws` fails outside the reads core contains (a broken adapter, not an outage). */
const serving = (competition: string, feed: Feed): ProviderAdapter => {
  const answer = async () => {
    reads.push(competition);
    if (feed === 'down') throw new Error('the feed is down');
    if (feed === 'ended') return attachFetchMeta([] as Match[], { complete: true, omitted: 0, seasons: [ENDED], season: ENDED });
    return feed === 'cut'
      ? attachFetchMeta([] as Match[], { complete: false, omitted: 2, seasons: [] })
      : attachFetchMeta(feed as Match[], { complete: true, omitted: 0, seasons: [] });
  };
  const adapter: ProviderAdapter = { name: 'espn', competition, capabilities: { push: false, latencyHintSec: 0 }, fetchByDate: answer, fetchLive: answer, fetchWindow: answer };
  if (feed === 'throws') {
    Object.defineProperty(adapter, 'fetchWindow', {
      get() {
        throw new Error('not an outage');
      },
    });
  }
  return adapter;
};
const mx = (f: Feed = [CHIVAS]) => serving('mex.1', f);
const epl = (f: Feed = [SPURS]) => serving('eng.1', f);
const esp = (f: Feed = [NAVARRA]) => serving('esp.1', f);

let tmp: string;
const ENV = ['XDG_CONFIG_HOME', 'CLAUDINHO_COMPETITION', 'CLAUDINHO_TEAM', 'CLAUDINHO_LANG'] as const;
const saved: Record<string, string | undefined> = {};
beforeEach(() => {
  // Absolute whatever TMPDIR says: the server ignores a relative XDG path and would read the real config.
  tmp = mkdtempSync(resolve(tmpdir(), 'claudinho-mcp-across-'));
  reads = [];
  for (const k of ENV) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  process.env.XDG_CONFIG_HOME = tmp;
});
afterEach(() => {
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  rmSync(tmp, { recursive: true, force: true });
});
const put = (config: unknown) => {
  mkdirSync(join(tmp, 'claudinho'), { recursive: true });
  writeFileSync(join(tmp, 'claudinho', 'config.json'), JSON.stringify(config));
};
const MAIN = { version: 1, competition: 'mex.1', team: GDL };
const ALSO = [
  { competition: 'eng.1', team: TOT },
  { competition: 'esp.1', team: OSA },
];
type Item = { team: unknown; fixture: Match | null; degraded: boolean; source: string | null; competition: { slug: string; chosenBy: string } } & Record<string, unknown>;
type Data = Item & { also?: Item[] };
const ask = async (adapters: ProviderAdapter[], args: Parameters<typeof toolGetNextFixture>[0] = {}) => {
  const r = await toolGetNextFixture({ adapters, now: NOW, tz: 'UTC', lang: 'en', flavor: 'off', ...args });
  z.object(OUTPUT_SCHEMAS.get_next_fixture).strict().parse(r.data);
  return { text: r.text, footer: r.footer, data: r.data as Data };
};
/** The answer for one team alone, by its competition: the text without its footer, and the data. */
const alone = async (config: unknown, adapter: ProviderAdapter) => {
  put(config);
  const r = await ask([adapter]);
  return { block: r.text.slice(0, -r.footer.length), data: r.data };
};
const count = (text: string, part: string) => text.split(part).length - 1;

describe('every followed team in one answer', () => {
  it('a block per team, the soonest first, each what that team alone is answered; one attribution, one disclaimer', async () => {
    const g = await alone(MAIN, mx());
    const t = await alone({ version: 1, competition: 'eng.1', team: TOT }, epl());
    const o = await alone({ version: 1, competition: 'esp.1', team: OSA }, esp());
    put({ ...MAIN, also: ALSO });
    const r = await ask([mx(), epl(), esp()]);
    expect(r.text).toBe(`${[t.block, o.block, g.block].join('\n\n')}\nLive data: ESPN\n\n${DISCLAIMER}`);
    expect(r.text.startsWith('Premier League\n')).toBe(true);
    // The data: the main team's own keys, whatever its place in the text, then the others in the file's order.
    const { also, ...main } = r.data;
    expect(main).toEqual(g.data);
    expect(also).toEqual([t.data, o.data]);
    expect(also?.map((i) => i.competition)).toMatchObject([{ slug: 'eng.1', chosenBy: 'saved' }, { slug: 'esp.1', chosenBy: 'saved' }]);
    // What a cut keeps is the end every answer has.
    expect(r.text.endsWith(r.footer)).toBe(true);
    expect(r.footer).toContain(DISCLAIMER);
  });

  it('an extra team whose competition is between editions says so in its own item and block', async () => {
    put({ ...MAIN, also: ALSO });
    const r = await ask([mx(), epl('ended'), esp()]);
    expect(r.data.betweenEditions).toBeUndefined();
    expect(r.data.also?.map((i) => i.betweenEditions)).toEqual([{ ended: '2026-12-08', label: '2026 Premier League' }, undefined]);
    expect(count(r.text, 'Between editions: the 2026 Premier League edition ended on')).toBe(1);
  });

  it('one team’s broken read and another’s outage stay in their own blocks', async () => {
    const g = await alone(MAIN, mx());
    put({ ...MAIN, also: ALSO });
    const r = await ask([mx(), epl('throws'), esp('down')]);
    const { also, ...main } = r.data;
    expect(main).toEqual(g.data);
    expect(also).toMatchObject([
      { team: { id: 'espn:367' }, fixture: null, degraded: true, source: null, competition: { slug: 'eng.1' } },
      { team: { id: 'espn:97' }, fixture: null, degraded: true, source: null, competition: { slug: 'esp.1' } },
    ]);
    // The team with a fixture first, then the others in the file's order, each said to be an outage.
    const at = ['Liga MX\n', 'Premier League\n', 'LALIGA\n'].map((h) => r.text.indexOf(h));
    expect(at[0]).toBe(0);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(count(r.text, "Couldn't reach the data provider")).toBe(2);
    expect(count(r.text, 'Live data: ESPN')).toBe(1);
    expect(count(r.text, DISCLAIMER)).toBe(1);
  });

  it('a throttle one team meets is that team’s outage, on the real adapter', async () => {
    put({ ...MAIN, also: [ALSO[0]] });
    const throttled = new EspnAdapter({ competition: 'eng.1', fetchImpl: (async () => new Response('', { status: 429 })) as unknown as typeof fetch });
    const r = await ask([mx(), throttled]);
    expect(r.data.degraded).toBe(false);
    expect(r.data.fixture?.id).toBe('800000001');
    expect(r.data.also).toMatchObject([{ fixture: null, degraded: true }]);
  });

  it('the main team’s broken read is the tool’s error, as it was', async () => {
    put({ ...MAIN, also: ALSO });
    await expect(ask([mx('throws'), epl(), esp()])).rejects.toThrow('not an outage');
  });

  it('an outage, "none in the span" and "not whole" say three different things', async () => {
    put({ ...MAIN, also: ALSO });
    const r = await ask([mx('down'), epl([]), esp('cut')]);
    expect(r.text).toContain("Couldn't reach the data provider — no upcoming fixture confirmed for Guadalajara.");
    expect(r.data).toMatchObject({ degraded: true, also: [{ horizon: { days: 14 }, degraded: false }, { partial: { omitted: 2 }, degraded: false }] });
    // The qualifier is printed in its own block, before that block's body.
    const osasuna = r.text.slice(r.text.indexOf('LALIGA\n'));
    expect(osasuna).toMatch(/^LALIGA\n.*2 .*\n\n.*Osasuna/);
    // The provider answered for two of them: named once, by the answers it gave and not by the outage.
    expect(count(r.text, 'Live data: ESPN')).toBe(1);
    expect(r.data).toMatchObject({ source: null, also: [{ source: 'espn' }, { source: 'espn' }] });
  });

  it('no team pinned in the main competition: the others are answered, and the main keys say no team', async () => {
    put({ version: 1, competition: 'mex.1', also: ALSO });
    const r = await ask([mx(), epl(), esp()]);
    expect(r.data).toMatchObject({ team: '', fixture: null, degraded: false, source: null, competition: { slug: 'mex.1' } });
    expect(r.data.also?.map((i) => i.fixture?.id)).toEqual(['800000002', '800000003']);
    expect(r.text).not.toContain('Liga MX');
    expect(reads).not.toContain('mex.1');
    expect(r.text.startsWith('Premier League\n')).toBe(true);
  });

  it('a World Cup nation as an extra team: `also` names the team, not a bare code', async () => {
    put({ ...MAIN, also: [{ competition: 'fifa.world', team: MEX }] });
    const r = await ask([mx(), serving('fifa.world', [])], { now: new Date('2026-06-01T00:00:00Z') });
    expect(r.data.also?.[0]).toMatchObject({ team: MEX, competition: { slug: 'fifa.world' } });
    expect(r.data.also?.[0]?.fixture).not.toBeNull();
  });

  it('every adapter is found before any is asked, and one clock serves them all', async () => {
    put({ ...MAIN, also: ALSO });
    await expect(ask([mx(), epl()])).rejects.toThrow(/esp\.1/);
    expect(reads).toEqual([]);
    let clocks = 0;
    const clocked = (adapter: ProviderAdapter, ms: number) => ({
      ...adapter,
      now: () => {
        clocks++;
        return ms;
      },
    });
    const main = clocked(mx(), NOW.getTime());
    const other = clocked(epl(), Date.parse('2030-01-01T00:00:00Z'));
    put({ ...MAIN, also: [ALSO[0]] });
    const r = await ask([main, other], { now: undefined });
    expect(r.data.also?.[0]?.fixture?.id).toBe('800000002');
    expect(clocks).toBe(1);
  });

  it('in the request’s language', async () => {
    put({ ...MAIN, also: [ALSO[0]] });
    const r = await ask([mx(), epl('throws')], { lang: 'es' });
    expect(r.text).not.toContain("Couldn't reach");
    expect(r.text).not.toContain('Next up');
    expect(count(r.text, 'Tottenham Hotspur')).toBeGreaterThan(0);
    expect(r.text).toContain('Datos en vivo: ESPN');
  });

  it('the provider is named when it answered for an extra team alone', async () => {
    put({ ...MAIN, also: ALSO });
    const r = await ask([mx('down'), epl(), esp('down')]);
    expect(r.data).toMatchObject({ fixture: null, source: null, also: [{ source: 'espn' }, { source: null }] });
    expect(count(r.text, 'Live data: ESPN')).toBe(1);
  });

  it('in the request’s timezone, every block', async () => {
    // A zone no CI machine runs in: a block that lost the argument would print the machine's own time.
    const tz = 'Pacific/Chatham';
    put({ ...MAIN, also: ALSO });
    const r = await ask([mx(), epl(), esp()], { tz });
    for (const m of [CHIVAS, SPURS, NAVARRA]) expect(r.text).toContain(formatTime(m.kickoff, { tz }));
  });

  it('the teams are read at the same time: no read ends before every team’s has begun', async () => {
    put({ ...MAIN, also: ALSO });
    const begun = new Set<string>();
    let release = () => {};
    const all = new Promise<void>((resolve) => {
      release = resolve;
    });
    const waiting = (adapter: ProviderAdapter): ProviderAdapter => ({
      ...adapter,
      fetchWindow: async (...args) => {
        begun.add(adapter.competition);
        if (begun.size === 3) release();
        await all;
        return (adapter.fetchWindow as NonNullable<ProviderAdapter['fetchWindow']>)(...args);
      },
    });
    const r = await ask([waiting(mx()), waiting(epl()), waiting(esp())]);
    expect([r.data.fixture?.id, ...(r.data.also ?? []).map((i) => i.fixture?.id)]).toEqual(['800000001', '800000002', '800000003']);
  });
});

describe('in every other case the answer is one team’s, with no `also`', () => {
  const one = async (args: Parameters<typeof toolGetNextFixture>[0], adapters: ProviderAdapter[]) => {
    const r = await ask(adapters, args);
    expect(r.data).not.toHaveProperty('also');
    return r;
  };
  it('a competition named: that competition’s team', async () => {
    put({ ...MAIN, also: ALSO });
    expect((await one({ competition: 'premier-league' }, [epl()])).data.fixture?.id).toBe('800000002');
    // The main one too, named: one competition was asked for.
    expect((await one({ competition: 'liga-mx' }, [mx()])).data.fixture?.id).toBe('800000001');
    expect(new Set(reads)).toEqual(new Set(['eng.1', 'mex.1']));
  });
  it('a team named: the main competition’s', async () => {
    put({ ...MAIN, also: ALSO });
    expect((await one({ team: 'Guadalajara' }, [mx()])).data.fixture?.id).toBe('800000001');
    expect(new Set(reads)).toEqual(new Set(['mex.1']));
  });
  it('the server’s CLAUDINHO_TEAM, and its CLAUDINHO_COMPETITION', async () => {
    put({ ...MAIN, also: ALSO });
    process.env.CLAUDINHO_TEAM = 'Guadalajara';
    await one({}, [mx()]);
    // Set to a value that names no team, it still overrides every saved team.
    process.env.CLAUDINHO_TEAM = '  ';
    await expect(ask([mx(), epl(), esp()])).rejects.toThrow('CLAUDINHO_TEAM names no team');
    delete process.env.CLAUDINHO_TEAM;
    process.env.CLAUDINHO_COMPETITION = 'laliga';
    expect((await one({}, [esp()])).data.fixture?.id).toBe('800000003');
  });
  it('no extra team saved', async () => {
    put(MAIN);
    await one({}, [mx()]);
  });
  it('a competition nobody can read is a rejection, with a team or without one', async () => {
    put({ ...MAIN, also: ALSO });
    for (const team of [undefined, 'Arsenal']) {
      const answer = toolGetNextFixture({ competition: 'NO_SUCH', ...(team ? { team } : {}) });
      await expect(answer).rejects.toThrow(/NO_SUCH/);
    }
  });
});

describe('through the server’s own adapters', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('a throttle one team meets stops the next request for every team', async () => {
    put({ ...MAIN, also: ALSO });
    let requests = 0;
    vi.stubGlobal('fetch', async (url: string | URL) => {
      requests++;
      return String(url).includes('/eng.1/') ? new Response('', { status: 429, headers: { 'Retry-After': '600' } }) : new Response('{}', { status: 200 });
    });
    const first = await toolGetNextFixture({ now: NOW, tz: 'UTC' });
    expect((first.data as Data).also?.[0]).toMatchObject({ competition: { slug: 'eng.1' }, degraded: true });
    expect(requests).toBeGreaterThan(0);
    const armed = requests;
    const second = (await toolGetNextFixture({ now: NOW, tz: 'UTC' })).data as Data;
    expect(requests).toBe(armed);
    expect([second.degraded, ...(second.also ?? []).map((i) => i.degraded)]).toEqual([true, true, true]);
  });
});

describe('`list_competitions` says whose teams they are', () => {
  const list = (args: Parameters<typeof toolListCompetitions>[0] = {}) => {
    const r = toolListCompetitions(args);
    z.object(OUTPUT_SCHEMAS.list_competitions).strict().parse(r.data);
    return { text: r.text, followed: (r.data as { followed: unknown }).followed };
  };
  const ALL = [
    { competition: { slug: 'mex.1', alias: 'liga-mx', name: 'Liga MX' }, team: GDL },
    { competition: { slug: 'eng.1', alias: 'premier-league', name: 'Premier League' }, team: TOT },
    { competition: { slug: 'esp.1', alias: 'laliga', name: 'LALIGA' }, team: OSA },
  ];
  const LINE = '\nFollowing: Guadalajara · liga-mx, Tottenham Hotspur · premier-league, Osasuna · laliga\nCurrent: ';

  it('the main one first, then the file’s order; whatever competition the request names', () => {
    put({ ...MAIN, also: ALSO });
    expect(list().followed).toEqual(ALL);
    expect(list().text).toContain(LINE);
    expect(list({ competition: 'champions-league' }).followed).toEqual(ALL);
    expect(list({ competition: 'champions-league' }).text).toContain(LINE);
  });
  it('one team, or an extra one alone; a slug the table does not hold is named by its slug', () => {
    put(MAIN);
    expect(list().followed).toEqual([ALL[0]]);
    put({ version: 1, competition: 'mex.1', also: [{ competition: 'usa.1', team: OSA }] });
    expect(list().followed).toEqual([{ competition: { slug: 'usa.1', name: 'usa.1', experimental: true }, team: OSA }]);
    expect(list().text).toContain('\nFollowing: Osasuna · usa.1\n');
  });
  it('empty, with no line, when nothing is saved or the server’s environment decides', () => {
    const none = (args?: { competition?: string }) => {
      expect(list(args).followed).toEqual([]);
      expect(list(args).text).not.toContain('Following');
    };
    none();
    put({ version: 1, competition: 'mex.1' });
    none();
    put({ ...MAIN, also: ALSO });
    process.env.CLAUDINHO_TEAM = 'Arsenal';
    none();
    none({ competition: 'laliga' });
    process.env.CLAUDINHO_TEAM = '  ';
    none();
    delete process.env.CLAUDINHO_TEAM;
    process.env.CLAUDINHO_COMPETITION = 'laliga';
    none();
    none({ competition: 'liga-mx' });
  });
});

describe('what an agent is told', () => {
  it('the instructions, the tool and the prompt say a bare request answers for every followed team', async () => {
    const server = buildServer();
    const client = new Client({ name: 't', version: '0' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    try {
      const { tools } = await client.listTools();
      const next = tools.find((x) => x.name === 'get_next_fixture');
      expect(next?.description).toContain('also');
      expect(Object.keys((next?.outputSchema?.properties ?? {}) as object)).toContain('also');
      // When `followed` is empty is said in the schema's own words: an empty list is not a user who follows no team.
      const list = tools.find((x) => x.name === 'list_competitions');
      const field = (list?.outputSchema?.properties as Record<string, { description?: string }> | undefined)?.followed?.description ?? '';
      const empty = /Empty (when none is saved, or .+)$/.exec(field)?.[1] ?? 'the schema no longer says when it is empty';
      expect(empty).toContain('CLAUDINHO_TEAM or CLAUDINHO_COMPETITION');
      expect(list?.description).toContain(`followed: the teams the user follows, each with its competition (empty ${empty})`);
      expect(INSTRUCTIONS).toContain('also');
      expect(INSTRUCTIONS).toContain('followed');
      const mine = (await client.listPrompts()).prompts.find((p) => p.name === 'my_team');
      expect(mine?.description).toBe(
        "Focus on your team's next match in the competition you follow: its date and state, the team's standing when the competition has a table, and, on the World Cup, the prediction-market read.",
      );
      const text = async (args?: Record<string, string>): Promise<string> => {
        const p = await client.getPrompt({ name: 'my_team', ...(args ? { arguments: args } : {}) });
        return (p.messages[0]?.content as { text: string } | undefined)?.text ?? '';
      };
      expect(await text()).toContain('each item of also is one more answer, for its own team in its own competition: do every step below for each answer on its own');
      expect(await text()).toContain('When team is empty beside also, there is no main team: skip the main answer');
      // The error is for no team at all; what follows the fixture is bound to ONE answer's own data, never to the
      // main one's or to whatever the saved choice is by then: a named team's too.
      expect(await text()).toContain('an error because it has no team to answer for');
      for (const t of [await text(), await text({ team: 'Arsenal' })]) {
        expect(t).toContain('If an answer holds no fixture');
        expect(t).toContain('When an answer is degraded or partial, say so.');
        // One team's failed read is that team's: nothing after the fixture stops the others.
        expect(t).toContain('answers an error, say so for that answer and go on.');
        expect(t.lastIndexOf('and stop')).toBeLessThan(t.indexOf('Always state'));
        expect(t).toContain("call get_standings with competition set to the answer's own competition.slug");
        expect(t).toContain("Only when the answer's competition is the World Cup and that answer holds a fixture");
        expect(t).toContain("with competition set to that competition.slug and matchId set to that fixture's id (the answer's own fixture.id)");
        expect(t).not.toMatch(/get_next_fixture returned|get_next_fixture answers no fixture|undefined|\$\{/);
      }
      expect(next?.description).toContain('A tool error when there is no team to answer for');
      // While the server's environment decides there is one team: said wherever every team is promised.
      expect(next?.description).toContain('neither CLAUDINHO_TEAM nor CLAUDINHO_COMPETITION set on the server');
      expect(INSTRUCTIONS).toContain('empty while the server sets CLAUDINHO_TEAM or CLAUDINHO_COMPETITION');
      const properties = (next?.outputSchema?.properties ?? {}) as Record<string, { description?: string }>;
      expect(properties.also?.description).toContain('the server sets neither CLAUDINHO_TEAM nor CLAUDINHO_COMPETITION');
      const arg = mine?.arguments?.find((x) => x.name === 'team');
      expect(arg?.description).toContain('while the server sets neither CLAUDINHO_TEAM nor CLAUDINHO_COMPETITION');
      // The prompt cannot read the environment: it asks for the other teams the answer holds, and promises none.
      expect(await text()).toContain('and the same for each other team of mine the answer holds');
      expect(await text()).not.toContain('each other team I follow');
      expect(INSTRUCTIONS).toContain("the first block need not be the main team's");
      // A named team is one team: nothing about the others.
      expect(await text({ team: 'Arsenal' })).not.toMatch(/of also|beside also|holds also|other team/);
    } finally {
      await client.close();
    }
  });
});
