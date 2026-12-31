/**
 * What a person sees when the provider answers with another league's data: the same as when it answers nothing. Never
 * that league's match under the competition asked (core's `other-league.test.ts` holds the rule).
 */
import { EspnAdapter } from '@claudinho/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cmdNext, cmdTable, cmdToday } from '../src/commands';
import { makeT } from '../src/i18n';
import { described } from './config-of';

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

let dir: string;
const ORIG = process.env.XDG_CACHE_HOME;
let out: string[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'claudinho-other-league-'));
  process.env.XDG_CACHE_HOME = dir;
  out = [];
  vi.spyOn(process.stdout, 'write').mockImplementation((s) => {
    out.push(String(s));
    return true;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  if (ORIG === undefined) delete process.env.XDG_CACHE_HOME;
  else process.env.XDG_CACHE_HOME = ORIG;
  rmSync(dir, { recursive: true, force: true });
});

const ctx = (json: boolean, body: unknown) => {
  const cfg = described({ lang: 'en', tz: 'UTC', json, color: false, source: 'espn', competition: 'uefa.champions', flavor: 'off', markets: false });
  const fetchImpl = (async () => new Response(JSON.stringify(body))) as unknown as typeof fetch;
  return { cfg, t: makeT('en'), now: NOW, marketProvider: undefined, adapter: new EspnAdapter({ competition: 'uefa.champions', fetchImpl, now: () => NOW.getTime() }) };
};
const COMMANDS: [string, (c: ReturnType<typeof ctx>) => Promise<unknown>][] = [
  ['next Chelsea', (c) => cmdNext('Chelsea', c)],
  ['today', (c) => cmdToday(undefined, c)],
  ['table', (c) => cmdTable(undefined, c)],
];

describe('the Premier League’s answers to a Champions League request', () => {
  it.each(COMMANDS)('%s shows none of it, and is what an answer nobody can read gives', async (_name, command) => {
    for (const json of [false, true]) {
      out = [];
      await command(ctx(json, PREMIER_LEAGUE));
      const said = out.join('');
      out = [];
      await command(ctx(json, {}));
      expect(said).toBe(out.join(''));
      expect(said).not.toContain('Arsenal');
      if (json) expect(JSON.parse(said)).toMatchObject({ competition: { slug: 'uefa.champions' }, degraded: true });
    }
  });
});
