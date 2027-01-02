/** The Liga AUF Uruguaya's table on the CLI, in both forms of its year, over what ESPN served (`uruguay-feed.ts`). */
import { EspnAdapter, type ProviderAdapter } from '@claudinho/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { uruguayFeed, uruguayTables } from '../../core/test/uruguay-feed';
import { cmdNext, cmdTable } from '../src/commands';
import { resolveConfig } from '../src/config';
import { makeT } from '../src/i18n';

const NOW = '2027-01-28T15:00:00.000Z';
const LANGS = ['en', 'es', 'pt', 'fr'] as const;
const outSpy = vi.spyOn(process.stdout, 'write');
let writes: string[] = [];
beforeEach(() => {
  outSpy.mockImplementation((c: unknown) => {
    writes.push(String(c));
    return true;
  });
});
afterEach(() => void outSpy.mockReset());
async function said(run: (ctx: Parameters<typeof cmdTable>[1]) => unknown, over: { json?: boolean; lang?: string } = {}, tables?: unknown): Promise<string> {
  writes = [];
  const cfg = resolveConfig({ tz: 'America/Montevideo', color: false, source: 'espn', flavor: 'off', markets: false, competition: 'liga-auf', ...over });
  await run({ cfg, t: makeT(cfg.lang), adapter: new EspnAdapter(uruguayFeed(NOW, tables).options) as ProviderAdapter, now: new Date(NOW) });
  return writes.join('');
}

describe('table', () => {
  it('a stage in groups: both tables, all sixteen clubs, in four languages', async () => {
    for (const lang of LANGS) {
      const t = await said((c) => cmdTable(undefined, c), { lang });
      expect(t, lang).toMatch(/2027 Liga AUF Uruguaya, Group 1 \(G1\)[\s\S]*Peñarol[\s\S]*Group 2 \(G2\)[\s\S]*Nacional/);
      expect(t.split('\n').filter((l) => /^│ .*│ +0 │ +0 │/.test(l)), lang).toHaveLength(16);
      expect(t, lang).not.toMatch(/undefined|null|unavailable|🏳️/);
    }
  });

  it('one group by its key; the league’s one table is no table while the groups are played', async () => {
    const one = await said((c) => cmdTable('g2', c));
    expect(one).toContain('Nacional');
    expect(one).not.toContain('Peñarol');
    expect(await said((c) => cmdTable('LEAGUE', c))).toContain('No group found for LEAGUE.');
  });

  it('--json: each table with its key, its label and its rows', async () => {
    const all = JSON.parse(await said((c) => cmdTable(undefined, c), { json: true }));
    expect(all).toMatchObject({ degraded: false, source: 'espn', competition: { slug: 'uru.1' } });
    expect(all).not.toHaveProperty('incomplete');
    expect(all.tables.map((t: { group: string; label: string; standings: unknown[] }) => [t.group, t.label, t.standings.length])).toEqual([
      ['G1', '2027 Liga AUF Uruguaya, Group 1', 8], ['G2', '2027 Liga AUF Uruguaya, Group 2', 8],
    ]);
  });

  it('the Apertura: one table, as before', async () => {
    const t = await said((c) => cmdTable(undefined, c), {}, uruguayTables('apertura-2026'));
    expect(t).toContain('Torneo Apertura 2026 (LEAGUE)');
    expect(t).toContain('Peñarol');
  });
});

describe('next, by a part of a club’s name', () => {
  it('answers from the two groups; a part three clubs share is a question', async () => {
    expect(await said((c) => cmdNext('Plaza', c))).toMatch(/Plaza Colonia[\s\S]*Rentistas/);
    expect(await said((c) => cmdNext('Colón FC', c))).toMatch(/Boston River[\s\S]*Colón FC/);
    const which = await said((c) => cmdNext('Montevideo', c));
    for (const club of ['Montevideo City Torque', 'Montevideo Wanderers', 'Racing (Montevideo)']) expect(which).toContain(club);
  });
});
