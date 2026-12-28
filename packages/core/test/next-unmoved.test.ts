/**
 * `next` off the bundle never answers with a match nobody moved on (Dec 27,
 * 2026): one the provider still lists as scheduled more than six hours after
 * its kickoff (`IN_PLAY_HOLD_MS`) is passed over, for a club asked by name and
 * for a saved team alike. Up to then it stays (a kickoff can be delayed), and a
 * match in play is never passed over.
 */
import { describe, expect, it } from 'vitest';
import { attachFetchMeta, getNextFixtureForTeam, type Match, nextFixtureForPin, type ProviderAdapter } from '../src';

const KICKOFF = '2026-10-10T14:00:00.000Z';
const HOUR = 3_600_000;
const after = (ms: number) => new Date(Date.parse(KICKOFF) + ms);
const necaxa = { code: 'NEC', name: 'Necaxa', id: 'espn:229' };
const match = (id: string, kickoff: string, over: Partial<Match> = {}): Match => ({
  id,
  stage: 'REGULAR',
  kickoff,
  venue: 'Estadio Victoria',
  home: necaxa,
  away: { code: 'PUE', name: 'Puebla', id: 'espn:231' },
  status: 'SCHEDULED',
  updatedAt: '2026-10-10T12:00:00.000Z',
  ...over,
});
const stuck = match('800000730', KICKOFF);
const ahead = match('800000731', '2026-10-17T14:00:00.000Z', { away: { code: 'UNAM', name: 'Pumas UNAM', id: 'espn:233' } });

const feed = (all: Match[], complete = true): ProviderAdapter => ({
  name: 'espn',
  competition: 'mex.1',
  capabilities: { push: false, latencyHintSec: 0 },
  async fetchByDate() {
    return [];
  },
  async fetchLive() {
    return [];
  },
  async fetchWindow(from: string, to: string) {
    const inside = all.filter((m) => m.kickoff.slice(0, 10) >= from && m.kickoff.slice(0, 10) <= to);
    return attachFetchMeta(inside, { complete, seasons: [], omitted: complete ? 0 : 1 });
  },
});

const asked = {
  'by name': (a: ProviderAdapter, now: Date) => getNextFixtureForTeam(a, 'Necaxa', now),
  'a saved team': (a: ProviderAdapter, now: Date) => nextFixtureForPin(a, necaxa, now),
};

for (const [who, next] of Object.entries(asked)) {
  describe(`next, ${who}`, () => {
    it('six hours after its kickoff the match still stands, a millisecond later the one after it is next', async () => {
      const a = feed([stuck, ahead]);
      expect((await next(a, after(6 * HOUR))).fixture?.id).toBe(stuck.id);
      expect((await next(a, after(6 * HOUR + 1))).fixture?.id).toBe(ahead.id);
      expect((await next(a, after(22 * HOUR))).fixture?.id).toBe(ahead.id);
    });

    it('with no other match, a whole read says the span it searched, and names no fixture', async () => {
      const r = await next(feed([stuck]), after(22 * HOUR));
      expect(r.fixture).toBeUndefined();
      expect(r.horizon).toEqual({ days: 14 });
      expect(r.degraded).toBe(false);
      expect(r.source).toBe('espn');
    });

    it('with no other match, a read that was not whole says so, and claims no span', async () => {
      const r = await next(feed([stuck], false), after(22 * HOUR));
      expect(r.fixture).toBeUndefined();
      expect(r.partial).toBeDefined();
      expect(r.horizon).toBeUndefined();
    });

    it('a match in play is never passed over, however long ago it began', async () => {
      for (const status of ['LIVE', 'HT'] as const) {
        const playing = { ...stuck, status, score: { home: 1, away: 0 } };
        expect((await next(feed([playing, ahead]), after(22 * HOUR))).fixture?.id, status).toBe(stuck.id);
      }
    });
  });
}
