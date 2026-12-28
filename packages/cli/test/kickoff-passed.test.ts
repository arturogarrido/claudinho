/**
 * A match whose kickoff has passed is never announced as one to come (core
 * `kickoffPassed`): `today` and `match` on the bundled record when the live read
 * failed, and `next` on a match the provider still calls scheduled hours
 * after; the day after, `next` answers with the club's match after it. A rally cry stays, and so do the phrase and the countdown while the
 * match can still be on.
 */
import { EspnAdapter, FakeMarketProvider, FLAVOR_BANKS, type Match, type ProviderAdapter } from '@claudinho/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cmdMatch, cmdNext, cmdToday } from '../src/commands';
import type { CliConfig } from '../src/config';
import { makeT } from '../src/i18n';
import { described } from './config-of';

const outSpy = vi.spyOn(process.stdout, 'write');
let writes: string[] = [];
const TEAM_ENV = process.env.CLAUDINHO_TEAM;
beforeEach(() => {
  writes = [];
  delete process.env.CLAUDINHO_TEAM;
  outSpy.mockImplementation((c: unknown) => {
    writes.push(String(c));
    return true;
  });
});
afterEach(() => {
  outSpy.mockReset();
  if (TEAM_ENV === undefined) delete process.env.CLAUDINHO_TEAM;
  else process.env.CLAUDINHO_TEAM = TEAM_ENV;
});
const run = async (command: () => Promise<unknown>): Promise<string> => {
  writes = [];
  await command();
  return writes.join('');
};
const ctx = (adapter: ProviderAdapter, now: string, over: Partial<CliConfig>) => ({
  cfg: described({ lang: 'en', tz: 'UTC', json: false, color: false, source: 'espn', competition: 'fifa.world', flavor: 'full', markets: false, ...over }),
  t: makeT(over.lang ?? 'en'),
  adapter,
  marketProvider: new FakeMarketProvider(),
  now: new Date(now),
});
const phrases = (lang: string, text: string) => (FLAVOR_BANKS[lang]?.scheduled ?? []).filter((p) => text.includes(p));
const worldCupDown = () =>
  new EspnAdapter({
    competition: 'fifa.world',
    fetchImpl: (async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch,
  }) as ProviderAdapter;

describe('the bundled record of a past match, the feed down', () => {
  it('today on a day of the tournament: no phrase of a match to come, in every language; the cries stay', async () => {
    for (const lang of ['en', 'es', 'pt', 'fr']) {
      const text = await run(() => cmdToday('2026-06-14', ctx(worldCupDown(), '2026-12-27T22:00:00Z', { lang })));
      expect(text, lang).toContain('Haiti');
      expect(phrases(lang, text), lang).toEqual([]);
      expect(text, lang).toContain('Hup Holland Hup!');
    }
  });

  it('the same day before its kickoffs keeps its phrases', async () => {
    const text = await run(() => cmdToday('2026-06-14', ctx(worldCupDown(), '2026-06-13T12:00:00Z', {})));
    expect(phrases('en', text).length).toBeGreaterThan(0);
  });

  it('match <id>: no phrase of a match to come', async () => {
    // Haiti vs Scotland, whose sides carry no cry.
    const past = await run(() => cmdMatch('760418', ctx(worldCupDown(), '2026-12-27T22:00:00Z', {})));
    expect(past).toContain('Haiti vs Scotland');
    expect(phrases('en', past)).toEqual([]);
    const before = await run(() => cmdMatch('760418', ctx(worldCupDown(), '2026-06-13T12:00:00Z', {})));
    expect(phrases('en', before)).toHaveLength(1);
  });
});

describe('next: a match the provider still calls scheduled', () => {
  // Two clubs with no rally cry, so the slot is the phrase's.
  const fixture = (stage: Match['stage']): Match => ({
    id: '800000730',
    stage,
    kickoff: '2026-10-10T14:00:00.000Z',
    venue: 'Estadio Victoria',
    home: { code: 'NEC', name: 'Necaxa', id: 'espn:229' },
    away: { code: 'PUE', name: 'Puebla', id: 'espn:231' },
    status: 'SCHEDULED',
    updatedAt: '2026-10-10T12:00:00.000Z',
  });
  const feed = (m: Match): ProviderAdapter => ({
    name: 'espn',
    competition: 'mex.1',
    capabilities: { push: false, latencyHintSec: 0 },
    async fetchByDate() {
      return [m];
    },
    async fetchLive() {
      return [];
    },
    async fetchWindow() {
      return [m];
    },
  });
  const ask = (stage: Match['stage'], now: string, lang = 'en') =>
    run(() => cmdNext('Necaxa', ctx(feed(fixture(stage)), now, { competition: 'mex.1', lang })));

  /** The fixture's block of `next`: its line, then what is said about it (up to the first empty line). */
  const block = (text: string): string[] => {
    const lines = text.split('\n');
    const row = lines.findIndex((l) => l.includes('Necaxa') && l.includes('Puebla'));
    expect(row).toBeGreaterThan(0);
    const end = lines.indexOf('', row);
    return lines.slice(row, end).map((l) => l.trim().replace(/ {2,}/g, '  '));
  };

  it('five hours after its kickoff: its date, its stage alone under the line, no "now" and no phrase', async () => {
    const said: Record<string, string[]> = {
      en: ['Necaxa  vs  Puebla  Sat, Oct 10, 14:00', 'League'],
      es: ['Necaxa  vs  Puebla  sáb, 10 oct, 14:00', 'Liga'],
      pt: ['Necaxa  vs  Puebla  sáb., 10 de out., 14:00', 'Liga'],
      fr: ['Necaxa  vs  Puebla  sam. 10 oct., 14:00', 'Championnat'],
    };
    for (const lang of ['en', 'es', 'pt', 'fr']) {
      expect(block(await ask('REGULAR', '2026-10-10T19:00:00Z', lang)), lang).toEqual(said[lang]);
    }
  });

  it('a match delayed for hours says its own day, today', async () => {
    expect(block(await ask('REGULAR', '2026-10-10T17:00:00Z'))[0]).toBe('Necaxa  vs  Puebla  Sat, Oct 10, 14:00');
  });

  it('with no stage to say, its line stands alone', async () => {
    expect(block(await ask('GROUP', '2026-10-10T19:00:00Z'))).toEqual(['Necaxa  vs  Puebla  Sat, Oct 10, 14:00']);
  });

  it("the day after, it is passed over: the club's match after it, with its countdown", async () => {
    const ahead: Match = { ...fixture('REGULAR'), id: '800000731', kickoff: '2026-10-17T14:00:00.000Z', away: { code: 'TOL', name: 'Toluca', id: 'espn:223' } };
    const both: ProviderAdapter = { ...feed(fixture('REGULAR')), async fetchWindow() { return [fixture('REGULAR'), ahead]; } };
    const at = (json: boolean) => run(() => cmdNext('Necaxa', ctx(both, '2026-10-11T12:00:00Z', { competition: 'mex.1', json })));
    const text = await at(false);
    expect(text).toContain('Next up for Necaxa');
    expect(text).toMatch(/Necaxa +vs +Toluca +Sat 14:00/);
    expect(text).toContain('League · in 6d2h');
    expect(text).not.toContain('Puebla');
    expect(JSON.parse(await at(true)).fixture.id).toBe('800000731');
  });

  it('match <id> says its date too', async () => {
    const text = await run(() => cmdMatch('800000730', ctx(feed(fixture('REGULAR')), '2026-10-11T12:00:00Z', { competition: 'mex.1' })));
    expect(text).toContain('Kickoff Sat, Oct 10, 14:00');
    expect(phrases('en', text)).toEqual([]);
  });

  it("the date is the viewer's zone's, on both", async () => {
    // 14:00 UTC on Saturday is 03:00 on Sunday in Auckland.
    const over = { competition: 'mex.1', tz: 'Pacific/Auckland' };
    const next = await run(() => cmdNext('Necaxa', ctx(feed(fixture('REGULAR')), '2026-10-10T19:00:00Z', over)));
    expect(block(next)[0]).toBe('Necaxa  vs  Puebla  Sun, Oct 11, 03:00');
    const match = await run(() => cmdMatch('800000730', ctx(feed(fixture('REGULAR')), '2026-10-10T19:00:00Z', over)));
    expect(match).toContain('Kickoff Sun, Oct 11, 03:00');
  });

  it('half an hour after kickoff it still says "now", with its phrase', async () => {
    const text = await ask('REGULAR', '2026-10-10T14:30:00Z');
    expect(text).toContain(' · now');
    expect(text).toContain(' Sat 14:00');
    expect(phrases('en', text)).toHaveLength(1);
  });
});
