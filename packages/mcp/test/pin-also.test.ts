/**
 * The extra entries on MCP ("your teams, wherever they play"): the server reads
 * the same file with core's reader and asks the same two rules. A request for
 * an extra entry's competition, with no `team`, answers for the team pinned
 * there; the main competition's answers do not move; and the no-team sentence
 * names every saved team that is another competition's. No tool and no schema
 * changes (`tools/list` is compared by bytes outside this file).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { attachFetchMeta, type Match, type ProviderAdapter } from '@claudinho/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { toolGetNextFixture } from '../src/tools';

const NOW = new Date('2026-10-10T15:00:00Z');
const ARS = { id: 'espn:359', code: 'ARS', name: 'Arsenal' };
const GDL = { id: 'espn:219', code: 'GDL', name: 'Guadalajara' };
const MEX = { id: 'espn:203', code: 'MEX', name: 'Mexico' };
const fixture = (id: string, home: Match['home'], away: Match['away']): Match => ({
  id,
  stage: 'REGULAR',
  venue: 'Emirates Stadium',
  kickoff: '2026-10-11T14:00:00.000Z',
  home,
  away,
  status: 'SCHEDULED',
  updatedAt: NOW.toISOString(),
});
const whole = (ms: Match[]) => attachFetchMeta(ms, { complete: true, omitted: 0, seasons: [] });
const serving = (competition: string, m: Match): ProviderAdapter => ({
  name: 'espn',
  competition,
  capabilities: { push: false, latencyHintSec: 0 },
  fetchByDate: async () => whole([m]),
  fetchLive: async () => whole([]),
  fetchWindow: async () => whole([m]),
});
const CUP = fixture('800000001', ARS, { id: 'espn:86', code: 'RMA', name: 'Real Madrid' });
const LEAGUE = fixture('800000002', GDL, { id: 'espn:227', code: 'AME', name: 'América' });

let tmp: string;
const ENV = ['XDG_CONFIG_HOME', 'CLAUDINHO_COMPETITION', 'CLAUDINHO_TEAM'] as const;
const saved: Record<string, string | undefined> = {};
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'claudinho-mcp-also-'));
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
const data = async (args: Parameters<typeof toolGetNextFixture>[0]) => (await toolGetNextFixture(args)).data as { team: unknown; fixture: Match | null; competition: unknown };

describe('get_next_fixture with no team', () => {
  it('for an extra entry\'s competition answers for the team pinned there', async () => {
    put({ version: 1, competition: 'mex.1', team: GDL, also: [{ competition: 'uefa.champions', team: ARS }] });
    const d = await data({ competition: 'champions-league', adapter: serving('uefa.champions', CUP), now: NOW });
    expect(d.team).toMatchObject({ id: 'espn:359' });
    expect(d.fixture?.id).toBe('800000001');
    expect(d.competition).toMatchObject({ slug: 'uefa.champions', chosenBy: 'flag' });
  });

  it('for the saved competition answers for the main team, as before', async () => {
    put({ version: 1, competition: 'mex.1', team: GDL, also: [{ competition: 'uefa.champions', team: ARS }] });
    const d = await data({ adapter: serving('mex.1', LEAGUE), now: NOW });
    expect(d.team).toMatchObject({ id: 'espn:219' });
    expect(d.fixture?.id).toBe('800000002');
  });

  it('where no saved team is this competition\'s, the error names each one and its competition', async () => {
    const laliga = () => toolGetNextFixture({ competition: 'laliga', adapter: serving('esp.1', CUP), now: NOW }).then(() => '', (e: Error) => e.message);
    put({ version: 1, competition: 'mex.1', team: GDL, also: [{ competition: 'concacaf.nations.league', team: MEX }, { competition: 'uefa.champions', team: ARS }] });
    expect(await laliga()).toBe(
      "No team given, and the pinned teams, Guadalajara (Liga MX), Mexico (Concacaf Nations League), Arsenal (Champions League), are not this competition's: pass `team`, or the user runs `claudinho follow <alias> --team <name>`.",
    );
    // One saved team, in an extra entry: the sentence one pinned team always had.
    put({ version: 1, competition: 'mex.1', also: [{ competition: 'uefa.champions', team: ARS }] });
    expect(await laliga()).toBe("No team given, and the pinned team is Champions League's (Arsenal), not this competition's: pass `team`, or the user runs `claudinho follow <alias> --team <name>`.");
  });
});
