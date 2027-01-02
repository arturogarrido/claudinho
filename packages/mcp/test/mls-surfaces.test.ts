/**
 * MLS through the MCP tools, over what ESPN served (`core/test/mls-feed.ts`): each tool's text and its data, against the
 * strict output schemas. A club has no flag, a 2027 match is the league's, a play-off match is its round's.
 */
import { EspnAdapter, FakeMarketProvider, selectedCompetition } from '@claudinho/core';
import { describe, expect, it } from 'vitest';
import { z } from 'zod/v3';
import { LANGS, MLS_ROUNDS, mlsFeed, mlsMatches, mlsTables, withInPlay } from '../../core/test/mls-feed';
import { OUTPUT_SCHEMAS } from '../src/server';
import {
  standingsResourceText,
  toolGetBracket,
  toolGetLive,
  toolGetMarketSignal,
  toolGetMatch,
  toolGetNextFixture,
  toolGetStandings,
  toolGetToday,
  toolListCompetitions,
} from '../src/tools';

const FEB = '2027-02-18T20:00:00.000Z';
const IN_PLAY = '2027-02-20T01:50:00.000Z';
const MIA_CIN = '401932555';
const GALAXY_STL = '401932546';
const LEAK = /🏳️|🇺🇸|🇨🇦|🏴|undefined|Friendly|Amistoso|Amical|[Ss]print/;
const adapterAt = (now: string, over?: Parameters<typeof mlsFeed>[1]) => new EspnAdapter(mlsFeed(now, over));
const args = (now: string, over?: Parameters<typeof mlsFeed>[1]) => ({
  competition: 'mls',
  tz: 'America/Los_Angeles',
  flavor: 'off' as const,
  adapter: adapterAt(now, over),
  marketProvider: new FakeMarketProvider(),
  now: new Date(now),
});
const strict = (tool: keyof typeof OUTPUT_SCHEMAS, data: unknown) => z.object(OUTPUT_SCHEMAS[tool]).strict().parse(data);

describe('the season', () => {
  it('a date, the next match and one match: the text names MLS first, the stage is the league\'s, and nothing stands for a flag or a stadium', async () => {
    for (const [lang, league] of [['en', 'League'], ['es', 'Liga'], ['pt', 'Liga'], ['fr', 'Championnat']] as const) {
      const today = await toolGetToday({ ...args(FEB), date: '2027-02-19', lang });
      const next = await toolGetNextFixture({ ...args(FEB), team: 'Galaxy', lang });
      const match = await toolGetMatch({ ...args(FEB), id: MIA_CIN, lang });
      expect(today.text, lang).toContain('Inter Miami CF');
      expect(next.text, lang).toContain('St. Louis CITY SC');
      for (const r of [next, match]) expect(r.text, lang).toMatch(new RegExp(`(^|\\W)${league}(\\W|$)`));
      for (const r of [today, next, match]) {
        expect(r.text, lang).toMatch(/^MLS · /);
        expect(r.text, lang).not.toMatch(LEAK);
        expect(r.text, lang).not.toMatch(/(^|\n)\s*·|·\s*(\n|$)|·\s+·/);
      }
    }
  });

  it('the data: the competition, the stage, no round, no flag, and the strict schemas', async () => {
    const today = await toolGetToday({ ...args(FEB), date: '2027-02-19' });
    const next = await toolGetNextFixture({ ...args(FEB), team: 'Galaxy' });
    const match = await toolGetMatch({ ...args(FEB), id: MIA_CIN });
    for (const [tool, r] of [['get_today', today], ['get_next_fixture', next], ['get_match', match]] as const) {
      expect(() => strict(tool, r.data), tool).not.toThrow();
      expect((r.data as Record<string, unknown>).competition, tool).toMatchObject({ slug: 'usa.1', alias: 'mls', name: 'MLS', chosenBy: 'flag' });
      expect(JSON.stringify(r.data), tool).not.toContain('"flag":');
    }
    expect((next.data as Record<string, unknown>).fixture).toMatchObject({ id: GALAXY_STL, stage: 'REGULAR' });
    const m = (match.data as Record<string, unknown>).match;
    expect(m).toMatchObject({ id: MIA_CIN, stage: 'REGULAR' });
    for (const key of ['round', 'stageLabel']) expect(m).not.toHaveProperty(key);
  });

  it('a match in play', async () => {
    const r = await toolGetLive(args(IN_PLAY, { matches: withInPlay(MIA_CIN) }));
    expect(r.text).toContain('Inter Miami CF 2–1 FC Cincinnati');
    expect((r.data as Record<string, unknown>).matches).toMatchObject([{ id: MIA_CIN, status: 'LIVE' }]);
    expect(() => strict('get_live', r.data)).not.toThrow();
  });

  it('a name two clubs share comes back as candidates', async () => {
    const r = await toolGetNextFixture({ ...args(FEB), team: 'New York' });
    expect(((r.data as { candidates?: Array<{ name: string }> }).candidates ?? []).map((c) => c.name).sort()).toEqual(['New York City FC', 'Red Bull New York']);
  });
});

describe('the play-offs', () => {
  it('each round of 2026 by its own name in four languages, and as the data states it', async () => {
    for (const { slugs, stage, round, names } of MLS_ROUNDS) {
      for (const slug of slugs) {
        const e = mlsMatches()['2026'].events.find((m) => m.season.slug === slug);
        if (!e) throw new Error(`no recorded match of ${slug}`);
        for (const [i, lang] of LANGS.entries()) {
          const r = await toolGetMatch({ ...args(e.date), id: e.id, lang });
          expect(r.text, `${slug} ${lang}`).toContain(names[i]);
          expect((r.data as Record<string, unknown>).match, slug).toMatchObject({ stage, round });
          expect(() => strict('get_match', r.data), slug).not.toThrow();
        }
      }
    }
  });
});

describe('the tables', () => {
  it('both, one by its key, the resource too', async () => {
    const all = await toolGetStandings(args(FEB));
    expect(all.text).toContain('Eastern Conference (EAST)');
    expect(all.text).toContain('Western Conference (WEST)');
    expect(all.text).not.toMatch(LEAK);
    expect((all.data as { tables: Array<{ group: string; standings: unknown[] }> }).tables.map((t) => [t.group, t.standings.length])).toEqual([['EAST', 15], ['WEST', 15]]);
    const west = await toolGetStandings({ ...args(FEB), group: 'west' });
    expect(west.text).toContain('LA Galaxy');
    expect(west.text).not.toContain('Inter Miami');
    for (const r of [all, west]) expect(() => strict('get_standings', r.data)).not.toThrow();
    const resource = await standingsResourceText('EAST', adapterAt(FEB), selectedCompetition('usa.1', 'env'));
    expect(resource).toMatch(/^MLS/);
    expect(resource).toContain('Inter Miami CF');
  });

  it('one conference missing from the answer: the rest is said not to be all, and the missing one is unavailable', async () => {
    const tables = mlsTables();
    tables.children = tables.children.filter((c) => c.name !== 'Western Conference');
    const all = await toolGetStandings(args(FEB, { tables }));
    expect(all.data).toMatchObject({ incomplete: true, degraded: false });
    expect((await toolGetStandings({ ...args(FEB, { tables }), group: 'WEST' })).data).toMatchObject({ degraded: true });
  });
});

describe('what it offers', () => {
  it('list_competitions: scores, the next match and tables; no bracket and no market signals yet', async () => {
    const r = toolListCompetitions({ competition: 'mls' });
    const row = (r.data as { competitions: Array<Record<string, unknown>> }).competitions.find((c) => c.alias === 'mls');
    expect(row).toMatchObject({ slug: 'usa.1', name: 'MLS' });
    expect(row?.capabilities).toMatchObject({ scores: 'offered', next: 'offered', standings: 'offered', bracket: 'not-offered-yet', markets: 'not-offered-yet' });
    expect((await toolGetBracket(args(FEB))).data).toMatchObject({ unsupported: true });
    expect((await toolGetMarketSignal({ ...args(FEB), team: 'LA' })).data).toMatchObject({ unsupported: true });
  });
});
