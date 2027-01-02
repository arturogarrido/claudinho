/**
 * MLS on every surface of the CLI, over what ESPN served (`mls-feed.ts`): followed by its name, a club pinned, a date,
 * the live list, the next match, one match, the two tables and, from a cache file, the surfaces that never ask the
 * network. A club has no flag, a 2027 match is the league's, a play-off match is its round's.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EspnAdapter, getMatchesForDate, type Match, type ProviderAdapter } from '@claudinho/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LANGS, MLS_ROUNDS, mlsFeed, mlsMatches, mlsTables, withInPlay } from '../../core/test/mls-feed';
import { ambientView } from '../src/ambient';
import { type CacheState, writeState } from '../src/cache';
import { cmdBracket, cmdFollow, cmdHook, cmdLive, cmdMarkets, cmdMatch, cmdNext, cmdTable, cmdToday, cmdVibe } from '../src/commands';
import { resolveConfig } from '../src/config';
import { makeT } from '../src/i18n';
import { renderPrompt } from '../src/statusline';

// `hook` starts a detached refresher when one is due: someone else's test.
vi.mock('node:child_process', () => ({ spawn: vi.fn(() => ({ unref: vi.fn(), on: vi.fn() })) }));

/** The day before the 2027 season's first match, in Los Angeles. */
const FEB = '2027-02-18T20:00:00.000Z';
/** While its first match is in play. */
const IN_PLAY = '2027-02-20T01:50:00.000Z';
const MIA_CIN = '401932555';
const GALAXY_STL = '401932546';
const TZ = 'America/Los_Angeles';
/** What stands where a club has no flag, and a league's season taken for something else. */
const LEAK = /🏳️|🇺🇸|🇨🇦|🏴|undefined|null|Friendly|Amistoso|Amical|Sprint|sprint/;

const ENV = ['XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'CLAUDINHO_COMPETITION', 'CLAUDINHO_TEAM', 'CLAUDINHO_FLAGS'] as const;
const saved: Record<string, string | undefined> = {};
const outSpy = vi.spyOn(process.stdout, 'write');
let tmp: string;
let writes: string[] = [];
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'claudinho-mls-'));
  for (const k of ENV) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  process.env.XDG_CONFIG_HOME = tmp;
  process.env.XDG_CACHE_HOME = tmp;
  process.env.CLAUDINHO_FLAGS = 'on';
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
/** What a command printed. */
async function said(run: () => unknown): Promise<string> {
  writes = [];
  await run();
  return writes.join('');
}
const adapterAt = (now: string, over?: Parameters<typeof mlsFeed>[1]) => new EspnAdapter(mlsFeed(now, over)) as ProviderAdapter;
/** The command as the edge builds it, for `--competition mls` unless the file is to decide. */
const ctx = (now: string, over: { json?: boolean; lang?: string; competition?: string } = {}, feed?: Parameters<typeof mlsFeed>[1]) => {
  const cfg = resolveConfig({ tz: TZ, color: false, source: 'espn', flavor: 'off', markets: false, competition: 'mls', ...over });
  return { cfg, t: makeT(cfg.lang), adapter: adapterAt(now, feed), now: new Date(now) };
};
const json = async (run: () => unknown) => JSON.parse(await said(run)) as Record<string, unknown>;

describe('following it', () => {
  it('by its alias, its name and its long name; a club by a part of its name; and what is saved', async () => {
    const file = () => JSON.parse(readFileSync(join(tmp, 'claudinho', 'config.json'), 'utf8')) as unknown;
    for (const typed of ['mls', 'MLS', 'Major League Soccer']) {
      const t = await said(() => cmdFollow(typed, { team: 'Galaxy' }, ctx(FEB, { competition: undefined })));
      expect(t, typed).toContain('MLS');
      expect(t, typed).toContain('LA Galaxy');
      expect(file(), typed).toEqual({ version: 1, competition: 'usa.1', team: { id: 'espn:187', code: 'LA', name: 'LA Galaxy' } });
    }
    // The saved club is the one `next` answers for.
    const t = await said(() => cmdNext(undefined, ctx(FEB, { competition: undefined })));
    expect(t).toContain('LA Galaxy');
    expect(t).toContain('St. Louis CITY SC');
    expect(t.split('\n').some((l) => l.trim() === 'MLS')).toBe(true);
  });

  it('`follow --list` has it', async () => {
    expect(await said(() => cmdFollow(undefined, { list: true }, ctx(FEB, { competition: undefined })))).toMatch(/\bmls\b.*MLS/);
  });
});

describe('the season', () => {
  it('a date, the next match and one match say "League" in four languages, with no stadium, no flag and no empty separator', async () => {
    for (const [lang, league] of [['en', 'League'], ['es', 'Liga'], ['pt', 'Liga'], ['fr', 'Championnat']] as const) {
      const today = await said(() => cmdToday('2027-02-19', ctx(FEB, { lang })));
      const next = await said(() => cmdNext('Galaxy', ctx(FEB, { lang })));
      const match = await said(() => cmdMatch(MIA_CIN, ctx(FEB, { lang })));
      expect(today, lang).toContain('Inter Miami CF');
      expect(today, lang).toContain('FC Cincinnati');
      expect(next, lang).toContain('LA Galaxy');
      for (const t of [next, match]) expect(t, lang).toMatch(new RegExp(`(^|\\s)${league}(\\s|$)`, 'm'));
      for (const t of [today, next, match]) {
        expect(t, lang).not.toMatch(LEAK);
        expect(t, lang).not.toMatch(/(^|\n)\s*·|·\s*(\n|$)|·\s+·/);
        expect(t, lang).toMatch(/(^|\n)\s*MLS · /);
      }
    }
  });

  it('a match in play: the live list, and the match by its id', async () => {
    const feed = { matches: withInPlay(MIA_CIN) };
    const live = await said(() => cmdLive(ctx(IN_PLAY, {}, feed)));
    expect(live).toContain('Inter Miami CF');
    expect(live).toContain('2–1');
    expect(live).not.toMatch(LEAK);
    expect(await said(() => cmdMatch(MIA_CIN, ctx(IN_PLAY, {}, feed)))).toContain('Inter Miami CF 2–1 FC Cincinnati');
  });

  it('`--json`: the competition, the stage, no round, no flag', async () => {
    const today = await json(() => cmdToday('2027-02-19', ctx(FEB, { json: true })));
    expect(today.competition).toMatchObject({ slug: 'usa.1', alias: 'mls', name: 'MLS', chosenBy: 'flag' });
    const m = (today.matches as Match[]).find((x) => x.id === MIA_CIN);
    expect(m).toMatchObject({ stage: 'REGULAR', home: { id: 'espn:20232', code: 'MIA', name: 'Inter Miami CF' } });
    for (const key of ['round', 'stageLabel']) expect(m).not.toHaveProperty(key);
    expect(m?.home).not.toHaveProperty('flag');
    const next = await json(() => cmdNext('Galaxy', ctx(FEB, { json: true })));
    expect(next.fixture).toMatchObject({ id: GALAXY_STL, stage: 'REGULAR' });
  });

  it('a name two clubs share is a question, and a club it does not have is unknown', async () => {
    const t = await said(() => cmdNext('New York', ctx(FEB)));
    expect(t).toContain('New York City FC');
    expect(t).toContain('Red Bull New York');
    expect((await json(() => cmdNext('Arsenal', ctx(FEB, { json: true })))).unknownTeam).toBeDefined();
  });
});

describe('the play-offs', () => {
  it('each round of 2026 by its own name, in four languages, in text and in --json', async () => {
    for (const { slugs, stage, round, names } of MLS_ROUNDS) {
      for (const slug of slugs) {
        const e = mlsMatches()['2026'].events.find((m) => m.season.slug === slug);
        if (!e) throw new Error(`no recorded match of ${slug}`);
        for (const [i, lang] of LANGS.entries()) expect(await said(() => cmdMatch(e.id, ctx(e.date, { lang }))), `${slug} ${lang}`).toContain(names[i]);
        expect((await json(() => cmdMatch(e.id, ctx(e.date, { json: true })))).match, slug).toMatchObject({ stage, round });
      }
    }
  });
});

describe('the tables', () => {
  it('both, each by its name with its key; one by its key, in any case', async () => {
    const all = await said(() => cmdTable(undefined, ctx(FEB)));
    expect(all).toContain('Eastern Conference (EAST)');
    expect(all).toContain('Western Conference (WEST)');
    expect(all).not.toMatch(LEAK);
    for (const key of ['west', 'WEST']) {
      const one = await said(() => cmdTable(key, ctx(FEB)));
      expect(one).toContain('Western Conference (WEST)');
      expect(one).toContain('LA Galaxy');
      expect(one).not.toContain('Eastern');
      expect(one).not.toContain('Inter Miami');
    }
    const j = await json(() => cmdTable('east', ctx(FEB, { json: true })));
    const east = j.tables as { group: string; standings: unknown[] };
    expect([east.group, east.standings.length]).toEqual(['EAST', 15]);
  });

  it('one conference missing from the answer: the other is shown and said not to be all; the missing one is unavailable, never "no such table"', async () => {
    const tables = mlsTables();
    tables.children = tables.children.filter((c) => c.name !== 'Eastern Conference');
    const all = await json(() => cmdTable(undefined, ctx(FEB, { json: true }, { tables })));
    expect(all).toMatchObject({ incomplete: true, degraded: false });
    expect(await json(() => cmdTable('east', ctx(FEB, { json: true }, { tables })))).toMatchObject({ degraded: true });
  });

  it('a value that is no key names the kinds there are, EAST among them', async () => {
    for (const lang of LANGS) await expect(cmdTable('the east', ctx(FEB, { lang })), lang).rejects.toThrow(/LEAGUE \S+ EAST/);
  });
});

describe('what it does not offer', () => {
  it('no bracket and no market signals, each in its own sentence', async () => {
    expect(await said(() => cmdBracket(undefined, {}, ctx(FEB)))).toContain('Not available for this competition yet.');
    expect(await said(() => cmdMarkets('next', 'Galaxy', ctx(FEB)))).toContain('Not available for this competition yet.');
  });
});

describe('the surfaces that only read the cache', () => {
  /** What the refresher would have stored: the matches as the adapter read them, stamped now. */
  async function seed(): Promise<{ state: CacheState; at: Date }> {
    const { matches } = await getMatchesForDate(adapterAt(IN_PLAY, { matches: withInPlay(MIA_CIN) }), '2027-02-19', TZ);
    const at = new Date();
    const m = { ...(matches.find((x) => x.id === MIA_CIN) as Match), kickoff: new Date(at.getTime() - 50 * 60_000).toISOString(), updatedAt: at.toISOString() };
    const state: CacheState = { updatedAt: at.toISOString(), live: [m], liveComplete: true, degraded: false, source: 'espn', competition: 'usa.1' };
    process.env.CLAUDINHO_COMPETITION = 'mls';
    writeState(state);
    return { state, at };
  }
  const cacheCtx = () => {
    const cfg = resolveConfig({ tz: TZ, color: false, source: 'espn', flavor: 'off', markets: false });
    return { cfg, t: makeT('en') };
  };

  it('the statusline by codes; the hook by names; vibe; `ambient --json`', async () => {
    const { state, at } = await seed();
    expect(renderPrompt(state, { defaultCompetition: false, teamKind: 'club', now: at })).toBe("⚽ MIA 2–1 CIN 50'");
    const hook = await said(() => cmdHook(cacheCtx()));
    expect(hook).toContain("Inter Miami CF 2–1 FC Cincinnati (50')");
    expect(await said(() => cmdVibe(cacheCtx()))).toContain('MIA 2–1 CIN');
    const view = ambientView(state, { defaultCompetition: false, teamKind: 'club', now: at });
    expect(JSON.stringify(view)).toContain("MIA 2–1 CIN 50'");
    expect(JSON.stringify(view)).not.toMatch(/🏳️|🇺🇸|"flag"/);
    expect(hook).not.toMatch(LEAK);
  });
});
