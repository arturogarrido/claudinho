/**
 * What an agent is told when the provider answers with another league's data: the same as when it answers nothing.
 * Never that league's match under the competition asked (core's `other-league.test.ts` holds the rule).
 */
import { EspnAdapter } from '@claudinho/core';
import { describe, expect, it } from 'vitest';
import { toolGetNextFixture, toolGetStandings, toolGetToday } from '../src/tools';

const NOW = new Date('2026-12-30T12:00:00.000Z');
const side = (id: string, abbreviation: string, displayName: string, homeAway: string) => ({ homeAway, score: '0', team: { id, abbreviation, displayName } });
const PREMIER_LEAGUE = {
  uid: 's:600~l:700',
  leagues: [{ slug: 'eng.1', uid: 's:600~l:700', season: { year: 2026, displayName: '2026-27 English Premier League' } }],
  events: [
    {
      id: '9001',
      date: '2026-12-30T20:00Z',
      season: { slug: '2026-27-english-premier-league' },
      status: { type: { name: 'STATUS_SCHEDULED', state: 'pre' }, period: 0 },
      competitions: [{ competitors: [side('363', 'CHE', 'Chelsea', 'home'), side('359', 'ARS', 'Arsenal', 'away')] }],
    },
  ],
  children: [
    {
      name: '2026-27 English Premier League',
      standings: {
        entries: [
          {
            team: { id: '363', abbreviation: 'CHE', displayName: 'Chelsea' },
            stats: ['gamesPlayed', 'wins', 'ties', 'losses', 'pointsFor', 'pointsAgainst', 'pointDifferential', 'points', 'rank'].map((name) => ({ name, value: name === 'rank' ? 1 : 0 })),
          },
        ],
      },
    },
  ],
};

const args = (body: unknown) => ({
  competition: 'champions-league',
  lang: 'en' as const,
  tz: 'UTC',
  now: NOW,
  adapter: new EspnAdapter({
    competition: 'uefa.champions',
    fetchImpl: (async () => new Response(JSON.stringify(body))) as unknown as typeof fetch,
    now: () => NOW.getTime(),
  }),
});
const TOOLS = [
  ['get_next_fixture', (body: unknown) => toolGetNextFixture({ ...args(body), team: 'Chelsea' })],
  ['get_today', (body: unknown) => toolGetToday(args(body))],
  ['get_standings', (body: unknown) => toolGetStandings(args(body))],
] as const;

describe('the Premier League’s answers to a Champions League request', () => {
  it.each(TOOLS)('%s returns none of it, and is what an answer nobody can read gives', async (_name, tool) => {
    const crossed = await tool(PREMIER_LEAGUE);
    const unread = await tool({});
    expect(crossed).toEqual(unread);
    expect(crossed.data).toMatchObject({ competition: { slug: 'uefa.champions' }, degraded: true });
    expect(JSON.stringify(crossed)).not.toContain('Arsenal');
  });
});
