import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { allTeams, RALLY_CRIES, TEAM_KIND, worldCupTeamId } from '../src';

/**
 * The provider's id of each nation of the bundled World Cup. The bundle's
 * teams carry none, so it is written down, and this holds it to what the
 * provider served: the recorded tables of every competition nations play.
 */
const dir = fileURLToPath(new URL('./fixtures/standings/', import.meta.url));

/** `espn:<id>` by code, as each recorded table of a nations' competition serves it. */
function recorded(): { file: string; code: string; id: string }[] {
  const rows: { file: string; code: string; id: string }[] = [];
  for (const file of readdirSync(dir).filter((f) => TEAM_KIND[f.replace(/\.json$/, '')] === 'nation')) {
    const walk = (value: unknown): void => {
      if (!value || typeof value !== 'object') return;
      const { abbreviation, displayName, id } = value as Record<string, unknown>;
      if (typeof abbreviation === 'string' && typeof displayName === 'string' && id !== undefined) rows.push({ file, code: abbreviation, id: `espn:${String(id)}` });
      for (const v of Object.values(value)) walk(v);
    };
    walk(JSON.parse(readFileSync(`${dir}${file}`, 'utf8')));
  }
  return rows;
}

describe('worldCupTeamId', () => {
  it('holds one id for every nation of the bundle, each its own', () => {
    const ids = allTeams().map((t) => worldCupTeamId(t.code));
    expect(ids.filter((id) => id === undefined || !/^espn:\d+$/.test(id))).toEqual([]);
    expect(new Set(ids).size).toBe(allTeams().length);
  });

  it('is the id the provider serves for that nation, the same in every competition recorded', () => {
    const rows = recorded().filter((r) => worldCupTeamId(r.code) !== undefined);
    expect(rows.filter((r) => r.id !== worldCupTeamId(r.code))).toEqual([]);
    const world = rows.filter((r) => r.file === 'fifa.world.json').map((r) => r.code);
    expect(new Set(world)).toEqual(new Set(allTeams().map((t) => t.code)));
    expect(new Set(rows.map((r) => r.file)).size).toBeGreaterThan(3);
  });

  it('agrees with the rally cries, which are keyed by it', () => {
    for (const cry of RALLY_CRIES.filter((c) => c.kind === 'nation' && worldCupTeamId(c.code) !== undefined)) {
      expect(worldCupTeamId(cry.code), cry.name).toBe(cry.id);
    }
  });

  it('holds none for a code the bundle does not field', () => {
    for (const code of ['JAM', 'usa', '', 'constructor', '__proto__']) expect(worldCupTeamId(code), code).toBeUndefined();
  });
});
