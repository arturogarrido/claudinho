/**
 * A match whose kickoff has passed is never announced as one to come (core
 * `kickoffPassed`): `today` and `match` on the bundled record when the live read
 * failed, and `next` on a match the provider still calls scheduled the day
 * after. A rally cry stays, and so do the phrase and the countdown while the
 * match can still be on.
 */
import { EspnAdapter, FakeMarketProvider, FLAVOR_BANKS, type Match, type ProviderAdapter, t as i18n } from '@claudinho/core';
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

  it('the day after its kickoff: its stage alone under the line, no "now" and no phrase', async () => {
    for (const lang of ['en', 'es', 'pt', 'fr']) {
      const lines = (await ask('REGULAR', '2026-10-11T12:00:00Z', lang)).split('\n');
      const row = lines.findIndex((l) => l.includes('Necaxa') && l.includes('Puebla'));
      expect(row, lang).toBeGreaterThan(0);
      expect(phrases(lang, lines.join('\n')), lang).toEqual([]);
      expect(lines[row + 1]?.trim(), lang).not.toBe('');
      expect(lines[row + 1], lang).not.toContain(i18n(lang, 'countdown.now'));
    }
  });

  it('with no stage to say, no empty line of spaces is left', async () => {
    const text = await ask('GROUP', '2026-10-11T12:00:00Z');
    expect(text.split('\n').filter((l) => l !== '' && l.trim() === '')).toEqual([]);
  });

  it('half an hour after kickoff it still says "now", with its phrase', async () => {
    const text = await ask('REGULAR', '2026-10-10T14:30:00Z');
    expect(text).toContain(' · now');
    expect(phrases('en', text)).toHaveLength(1);
  });
});
