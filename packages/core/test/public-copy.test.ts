/**
 * Public copy (0.11 · 2.7): the framing every listing says, the counts it
 * carries, the keywords, and the dash rule. The framing names four competitions
 * and counts the rest ("and N more"): the digit is `SUPPORTED.length - 4` and
 * the names are rows of the table, so a new row fails here until every
 * copy is updated; "15" or "fifteen" counting the supported set is pinned the
 * same way. No em-dash (U+2014) in authored prose: the listing strings and the
 * public Markdown outside fenced blocks and inline code, with the quoted voice
 * example `— ¡GOOOOL!` the one exception (a renderer's separator, not prose).
 * Every en dash (U+2013: a score, a range, an alt text) stays: each file's count
 * is pinned to the count it had before the sweep.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { capabilitiesOf, SUPPORTED } from '../src';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');
const collapsed = (text: string) => text.replace(/\s+/g, ' ');
const json = (rel: string) => JSON.parse(read(rel)) as Record<string, unknown>;

const NAMED = ['World Cup', 'Premier League', 'LALIGA', 'Champions League'] as const;
/** Every file under a repository-root directory, as root-relative paths (empty when the directory is absent). */
function walk(rel: string): string[] {
  const abs = join(ROOT, rel);
  if (!existsSync(abs)) return [];
  // Forward slashes whatever the platform: the paths are compared as repository paths (`guides/...`).
  return readdirSync(abs, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${rel}/${e.name}`) : [`${rel}/${e.name}`]));
}
const REST = SUPPORTED.length - NAMED.length;
const FRAMING = `the World Cup, the Premier League, LALIGA, the Champions League and ${REST} more`;

/** The files that MUST carry the framing sentence (the Registry's card and core's listing carry the count alone). */
const FRAMED = [
  { rel: 'packages/cli/package.json', text: () => String(json('packages/cli/package.json').description) },
  { rel: 'packages/mcp/package.json', text: () => String(json('packages/mcp/package.json').description) },
  { rel: '.cursor-plugin/plugin.json', text: () => String(json('.cursor-plugin/plugin.json').description) },
  { rel: 'README.md', text: () => collapsed(read('README.md')) },
  { rel: 'packages/cli/README.md', text: () => collapsed(read('packages/cli/README.md')) },
  { rel: 'packages/mcp/README.md', text: () => collapsed(read('packages/mcp/README.md')) },
  { rel: 'packages/core/README.md', text: () => collapsed(read('packages/core/README.md')) },
  { rel: 'AGENTS.md', text: () => collapsed(read('AGENTS.md')) },
  { rel: '.cursor-plugin/README.md', text: () => collapsed(read('.cursor-plugin/README.md')) },
];

describe('the framing', () => {
  it('names four rows of the table and counts the rest', () => {
    const names = new Set(SUPPORTED.map((row) => row.name));
    for (const n of NAMED) expect([...names].some((name) => name.includes(n)), n).toBe(true);
    expect(REST).toBeGreaterThan(0);
  });

  it('is said, with the digit the table gives, in every file that must carry it', () => {
    for (const { rel, text } of FRAMED) expect(text(), rel).toContain(FRAMING);
  });

  it('the files that count the supported set count the table', () => {
    const WORDS: Record<number, string> = { 10: 'ten', 11: 'eleven', 12: 'twelve', 13: 'thirteen', 14: 'fourteen', 15: 'fifteen', 16: 'sixteen', 17: 'seventeen', 18: 'eighteen', 19: 'nineteen', 20: 'twenty' };
    const n = SUPPORTED.length;
    // Every number before "competitions", "supported competitions" or a bare "supported" (core's old listing said
    // "(15 supported)") must be the table's. A file COUNTS the set only with "N competitions" or "N supported
    // competitions": a bare "16 supported" ("16 supported teams") does not (PR #277 round 1).
    const counting = /\b(\d{2}|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty) (?:(?:supported )?competitions\b|supported\b)/gi;
    const counts = /\b(?:\d{2}|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty) (?:supported )?competitions\b/i;
    // Every number is read in the whole file, whitespace collapsed: a stale count anywhere in it fails (`server.json`'s
    // environment help included). A JSON file is read as its parsed strings, each on its own: an escaped space
    // (`\u00a0`) is a space, and two separate strings ("node-22", "competitions") are not one count. The count a JSON
    // listing must STATE is read in its description alone (one in its keywords is not listed).
    const strings = (v: unknown): string[] =>
      typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : [];
    const texts = (rel: string) => (rel.endsWith('.json') ? strings(json(rel)) : [read(rel)]).map(collapsed);
    const listed = (rel: string) => (rel.endsWith('.json') ? collapsed(String(json(rel).description)) : collapsed(read(rel)));
    // The guides (PR C) hold the conventions' moved narration, counts included: every file under guides/ counts the
    // table too (the framing and the dash rule stay on their own lists; a guide may carry em dashes as AGENTS.md does).
    const guides = walk('guides').filter((f) => f.endsWith('.md'));
    expect(guides.length, 'guides/ holds at least one markdown file').toBeGreaterThan(0);
    for (const rel of ['packages/mcp/server.json', 'packages/core/package.json', 'AGENTS.md', 'packages/cli/README.md', 'packages/core/README.md', ...guides]) {
      const hits = texts(rel).flatMap((t) => [...t.matchAll(counting)]).map((m) => String(m[1]).toLowerCase());
      if (!rel.startsWith('guides/')) expect(listed(rel), `${rel} counts the supported set`).toMatch(counts);
      for (const hit of hits) expect(hit === String(n) || hit === WORDS[n], `${rel}: "${hit} competitions"`).toBe(true);
    }
  });
});

describe('the leads claim only what every competition offers', () => {
  // A listing's lead speaks for the whole supported set, so it names standings only while every row has a table. One
  // row has none (`standings: 'none'`, a knockout cup), so the leads say scores and fixtures, and a lead that names
  // standings qualifies them ("standings where offered", core's). The day every row has a table this fails on purpose:
  // the leads may name standings again, and the rule goes.
  const LEADS = [
    { rel: 'package.json', text: () => String(json('package.json').description) },
    { rel: 'packages/cli/src/tagline.ts', text: () => collapsed(read('packages/cli/src/tagline.ts')) },
    ...['packages/cli/package.json', 'packages/mcp/package.json', 'packages/core/package.json', 'packages/mcp/server.json', '.cursor-plugin/plugin.json'].map(
      (rel) => ({ rel, text: () => collapsed(String(json(rel).description)) }),
    ),
    // A README's lead is its first bold run (the package's npm page opens with it).
    ...['packages/cli/README.md', 'packages/mcp/README.md', 'packages/core/README.md', '.cursor-plugin/README.md'].map((rel) => ({
      rel,
      text: () => collapsed(read(rel)).match(/\*\*(.+?)\*\*/)?.[1] ?? '',
    })),
  ];
  const claim = /\b(?:scores|fixtures),?(?: and)? standings\b(?! where offered)/i;

  it('every lead is read', () => {
    for (const { rel, text } of LEADS) expect(text().length, rel).toBeGreaterThan(40);
  });

  it('no lead claims standings for the whole set while a competition has none', () => {
    const everyTable = SUPPORTED.every((row) => capabilitiesOf(row.slug).standings === 'offered');
    expect(everyTable, 'a row has no table (once every row has one, the leads may name standings: drop this rule)').toBe(false);
    for (const { rel, text } of LEADS) expect(text(), rel).not.toMatch(claim);
  });
});

describe('the keywords', () => {
  const ALIASES = SUPPORTED.map((row) => row.alias).filter((a) => a !== 'world-cup');
  for (const rel of ['packages/cli/package.json', 'packages/mcp/package.json', 'packages/core/package.json', '.cursor-plugin/plugin.json']) {
    it(`${rel} carries every competition's alias, keeps world-cup, and has no bare year`, () => {
      const keywords = json(rel).keywords as string[];
      expect(Array.isArray(keywords)).toBe(true);
      for (const alias of ALIASES) expect(keywords, alias).toContain(alias);
      expect(keywords).toContain('world-cup');
      expect(keywords).not.toContain('2026');
    });
  }
});

/** Authored prose: the text outside fenced blocks and inline code. */
function prose(markdown: string): string {
  return markdown.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
}

const PUBLIC_MARKDOWN = [
  'README.md',
  'packages/cli/README.md',
  'packages/mcp/README.md',
  'packages/core/README.md',
  'CONTRIBUTING.md',
  'PRIVACY.md',
  'SECURITY.md',
  '.cursor-plugin/README.md',
];
/** The one em-dash that is not prose: the voice example quotes the renderer's own separator. */
const VOICE_EXAMPLE = '— ¡GOOOOL!';

describe('no em-dash in authored prose', () => {
  for (const rel of PUBLIC_MARKDOWN) {
    it(`${rel}: none outside fenced blocks and inline code (the quoted voice example excepted)`, () => {
      const text = prose(read(rel)).split(VOICE_EXAMPLE).join('');
      const lines = text.split('\n').filter((l) => l.includes('—'));
      expect(lines, lines.slice(0, 3).join(' | ')).toEqual([]);
    });
  }

  it('none in the listing strings', () => {
    const strings = [
      String(json('package.json').description),
      String(json('packages/cli/package.json').description),
      String(json('packages/mcp/package.json').description),
      String(json('packages/core/package.json').description),
      String(json('packages/mcp/server.json').description),
      String(json('.cursor-plugin/plugin.json').description),
    ];
    for (const s of strings) expect(s, s.slice(0, 60)).not.toMatch(/—/);
  });
});

describe('every en dash stays (a score, a range, an alt text)', () => {
  // The counts each file had before the sweep (Oct 5, 2026, main f48fd45): a sweep that touched one fails here.
  // README.md: 8 → 14 on Oct 6, 2026, when the statusline example became the real eight-match line of the
  // Nations League capture (eight scores); the three dashes of the old hero alt and comment left with it.
  // Oct 14, 2026, the README refresh: every dash is a score. README.md 14 → 4 (the statusline line left; the
  // match demo and the plugin's toasts and pane came in), the CLI README 7 → 13 (the Champions League today and
  // share demos), the MCP README 1 → 0 (the old demo's alt left), and the plugin README joins at 12 (its toasts).
  // Oct 17, 2026, the 0.12.0 port: the plugin README 12 → 13 (the Spanish toast's score in its `language` section).
  // Nov 10, 2026, plugin 0.7.0: the plugin README 13 → 12 (the "With CLI 0.11.2" section left, with its example score).
  // 0.15.0, the share cards removed: the CLI README 13 → 12 (the card demo's score left with its section).
  const BEFORE: Record<string, number> = {
    'README.md': 4,
    'packages/cli/README.md': 12,
    'packages/mcp/README.md': 0,
    'packages/plugin/README.md': 12,
    'packages/core/README.md': 0,
    'CONTRIBUTING.md': 0,
    'PRIVACY.md': 0,
    'SECURITY.md': 0,
    '.cursor-plugin/README.md': 0,
  };
  for (const [rel, n] of Object.entries(BEFORE)) {
    it(`${rel}: ${n}`, () => {
      expect((read(rel).match(/–/g) ?? []).length).toBe(n);
    });
  }
});
