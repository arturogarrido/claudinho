import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ProviderAdapter } from '../src/adapters/types';
import { bundleApplies } from '../src/competition';
import {
  getBracket,
  getKnockoutFixtures,
  getMatchById,
  getMatchesForDate,
  getNextFixtureForTeam,
  marketFixtureForTeam,
} from '../src/live';
import { fixturesByDate } from '../src/schedule';
import type { Match } from '../src/types';

/**
 * Audit A03 (P2), CONTAINED: under any competition other than the bundled
 * World Cup, the date/detail/next/bracket paths still read the bundled
 * skeleton — an empty foreign day showed 104 World Cup fixtures with foreign
 * attribution (S1), a non-bundled id never fetched (S2), a September `next`
 * fetched the June–July window (S3). Now the bundle is merged ONLY when it
 * applies; off-bundle, the paths that are built on it never read it, and the
 * date path is live-only. Since 0.11 (2.1c) `next` and `match <id>` read the
 * competition's own schedule ahead (discovery, around the day asked: never the
 * World Cup's knockout window), and `bracket` says which of three things it is
 * (no bracket for a league season like this one; not offered yet elsewhere).
 */
const NOW = new Date('2026-09-15T00:00:00Z');
const foreign: Match = {
  id: '999999001',
  stage: 'FRIENDLY',
  kickoff: '2026-09-16T20:00:00.000Z',
  venue: '',
  home: { code: 'ARS', name: 'Arsenal', flag: '🏳️' },
  away: { code: 'CHE', name: 'Chelsea', flag: '🏳️' },
  status: 'SCHEDULED',
  updatedAt: '2026-09-15T00:00:00.000Z',
};
const calls: string[] = [];
const adapter: ProviderAdapter = {
  name: 'synthetic-other-competition',
  competition: 'eng.1',
  capabilities: { push: false, latencyHintSec: 0 },
  async fetchByDate(d) {
    calls.push(`date:${d}`);
    return [foreign];
  },
  async fetchLive() {
    calls.push('live');
    return [];
  },
  async fetchWindow(a, b) {
    calls.push(`window:${a}-${b}`);
    return [foreign];
  },
};
const WC_OPENER_ID = '760415';

// Since 0.11 (2.0) the competition is the ADAPTER'S, not the environment's: the
// environment is deliberately left at its default here, so these cases would
// fail if any path below still asked it.
const ORIG = process.env.CLAUDINHO_COMPETITION;
beforeEach(() => {
  delete process.env.CLAUDINHO_COMPETITION;
  calls.length = 0;
});
afterEach(() => {
  if (ORIG === undefined) delete process.env.CLAUDINHO_COMPETITION;
  else process.env.CLAUDINHO_COMPETITION = ORIG;
});

describe('off-bundle (an adapter for eng.1)', () => {
  it('bundleApplies is false', () => {
    expect(bundleApplies(adapter.competition)).toBe(false);
  });

  it('S1: a World Cup date shows no World Cup fixture — the day is live-only', async () => {
    const r = await getMatchesForDate(adapter, '2026-06-11');
    expect(r.degraded).toBe(false);
    expect(fixturesByDate('2026-06-11', r.matches, 'UTC')).toEqual([]);
    expect(r.matches.some((m) => m.id === WC_OPENER_ID)).toBe(false);
    expect(r.matches.map((m) => m.id)).toEqual([foreign.id]); // what the provider served
  });

  it('S2: a World Cup id is never the bundled fixture; only this competition\u2019s schedule ahead is read', async () => {
    const r = await getMatchById(adapter, WC_OPENER_ID, NOW);
    expect(r.match).toBeUndefined();
    expect(r.source).toBe(adapter.name); // the schedule that was read
    // Discovery's month around NOW, nothing of June or July.
    expect(calls).toEqual(['window:2026-09-01-2026-09-30']);
  });

  it('S3: next never fetches the World Cup knockout window', async () => {
    const r = await getNextFixtureForTeam(adapter, 'MEX', NOW);
    expect(r.fixture).toBeUndefined();
    expect(r.source).toBe(adapter.name); // the schedule that was read
    expect(calls).toEqual(['window:2026-09-01-2026-09-30']);
  });

  it('the bracket: a league with none says so; a competition that may have one is not offered yet; no topology, no fetch, no attribution', async () => {
    const r = await getBracket(adapter);
    expect(r.inapplicable).toBe(true);
    expect(r.unsupported).toBeUndefined();
    expect(r.view.stages).toEqual([]);
    expect(r.source).toBeUndefined();
    expect(r.view.source).toBeUndefined();
    const cup = await getBracket({ ...adapter, competition: 'ger.1' });
    expect(cup.unsupported).toBe(true);
    expect(cup.view.stages).toEqual([]);
    expect(calls).toEqual([]);
  });

  it('knockout fixtures and the market fixture are unsupported too', async () => {
    const ko = await getKnockoutFixtures(adapter, NOW);
    expect(ko.fixtures).toEqual([]);
    expect(ko.unsupported).toBe(true);
    const mk = await marketFixtureForTeam(adapter, 'MEX', NOW);
    expect(mk.match).toBeUndefined();
    expect(mk.unsupported).toBe(true);
    expect(calls).toEqual([]);
  });
});

describe('on the bundle (default competition) — unchanged', () => {
  beforeEach(() => {
    delete process.env.CLAUDINHO_COMPETITION;
  });

  it('the bracket still renders the World Cup topology', async () => {
    const r = await getBracket({ ...adapter, competition: 'fifa.world' });
    expect(r.unsupported).toBeUndefined();
    expect(r.view.stages.reduce((n, s) => n + s.matches.length, 0)).toBe(32);
  });
});
