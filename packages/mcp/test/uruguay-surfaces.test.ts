/** The Liga AUF Uruguaya's two groups through the MCP tools, over what ESPN served (`core/test/uruguay-feed.ts`). */
import { EspnAdapter, selectedCompetition } from '@claudinho/core';
import { describe, expect, it } from 'vitest';
import { z } from 'zod/v3';
import { uruguayFeed, uruguayTables } from '../../core/test/uruguay-feed';
import { OUTPUT_SCHEMAS } from '../src/server';
import { standingsResourceText, toolGetStandings } from '../src/tools';

const NOW = '2027-01-28T15:00:00.000Z';
const adapter = (tables?: unknown) => new EspnAdapter(uruguayFeed(NOW, tables).options);
const ask = (group?: string, tables?: unknown) => toolGetStandings({ competition: 'liga-auf', adapter: adapter(tables), now: new Date(NOW), group });
const strict = (data: unknown) => z.object(OUTPUT_SCHEMAS.get_standings).strict().parse(data);

describe('get_standings', () => {
  it('both groups with no key, one by its key, and the one table of an Apertura', async () => {
    const all = await ask();
    expect(all.text).toMatch(/^Liga AUF Uruguaya[\s\S]*Group 1 \(G1\)[\s\S]*Peñarol[\s\S]*Group 2 \(G2\)[\s\S]*Nacional/);
    expect((all.data as { tables: Array<{ group: string; standings: unknown[] }> }).tables.map((t) => [t.group, t.standings.length])).toEqual([['G1', 8], ['G2', 8]]);
    const g1 = await ask('g1');
    expect(g1.text).toContain('Peñarol');
    expect(g1.text).not.toContain('Nacional');
    const apertura = await ask(undefined, uruguayTables('apertura-2026'));
    expect(apertura.text).toContain('Torneo Apertura 2026 (LEAGUE)');
    for (const r of [all, g1, apertura]) expect(() => strict(r.data)).not.toThrow();
  });

  it('one group missing: the other is said not to be all, and the missing one is unavailable', async () => {
    const tables = uruguayTables('inicial-2027');
    tables.children.pop();
    expect((await ask(undefined, tables)).data).toMatchObject({ incomplete: true, degraded: false });
    expect((await ask('G2', tables)).data).toMatchObject({ degraded: true });
  });

  it('the resource reads one group', async () => {
    const t = await standingsResourceText('G2', adapter(), selectedCompetition('uru.1', 'env'));
    expect(t).toMatch(/^Liga AUF Uruguaya/);
    expect(t).toContain('Nacional');
  });
});
