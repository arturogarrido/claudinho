/**
 * The disclaimer (0.11 · 2.7, ledger D5 option B): ONE constant in core,
 * `DISCLAIMER`, with `FAN_PROJECT` and `disclaimerLine(host?)` beside it. Every
 * runtime surface imports it; every STATIC copy (the listing JSON files and the
 * public Markdown, which cannot import) is pinned here to the constant, so the
 * sentence cannot drift in one place. The MCP Registry's card is the one stated
 * exception (its description is capped at 100 characters and carries its own
 * words, "Unofficial fan project.", with no disclaimer); each listing host's composition is the constant plus
 * `, nor with <host>` before the period, never a second spelling.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DISCLAIMER, disclaimerLine, FAN_PROJECT, SUPPORTED } from '../src';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');
/** Markdown wraps a sentence across lines, and a Windows checkout reads CRLF: compare on collapsed whitespace. */
const collapsed = (text: string) => text.replace(/\s+/g, ' ');
const json = (rel: string) => JSON.parse(read(rel)) as Record<string, unknown>;

const SENTENCE = 'Not affiliated with FIFA, any confederation, league or club, or Anthropic.';

describe('the disclaimer constant', () => {
  it('is the one sentence, with the fan line and the host composition beside it', () => {
    expect(DISCLAIMER).toBe(SENTENCE);
    expect(FAN_PROJECT).toBe('Independent fan project');
    expect(disclaimerLine()).toBe(SENTENCE);
    expect(disclaimerLine('Cursor')).toBe(
      'Not affiliated with FIFA, any confederation, league or club, or Anthropic, nor with Cursor.',
    );
    expect(DISCLAIMER).not.toMatch(/—/); // no em-dash in public copy
  });

  it('is spelled in no src file but its own (every surface imports it)', () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|mts|js|mjs)$/.test(name) && !p.endsWith(join('core', 'src', 'disclaimer.ts'))) {
          if (/affiliated with/i.test(readFileSync(p, 'utf8'))) offenders.push(p.slice(ROOT.length));
        }
      }
    };
    for (const pkg of ['core', 'cli', 'mcp']) walk(join(ROOT, 'packages', pkg, 'src'));
    expect(offenders).toEqual([]);
  });
});

/**
 * npm keeps the first 255 characters of a description (the packument, `npm view` and the search API, measured on
 * Dec 7, 2026): a longer one is listed cut, before the disclaimer that ends it.
 */
const NPM_DESCRIPTION_MAX = 255;

describe('the static copies carry the constant', () => {
  it('the three npm descriptions end with it, inside the 255 characters npm keeps', () => {
    for (const rel of ['packages/cli/package.json', 'packages/mcp/package.json', 'packages/core/package.json']) {
      const description = json(rel).description;
      expect(typeof description, rel).toBe('string');
      expect(String(description), rel).toMatch(new RegExp(`${escapeRe(disclaimerLine())}$`));
      expect(String(description).length, rel).toBeLessThanOrEqual(NPM_DESCRIPTION_MAX);
    }
  });

  it("the Cursor plugin's description ends with its host composition", () => {
    const plugin = json('.cursor-plugin/plugin.json');
    expect(String(plugin.description)).toMatch(new RegExp(`${escapeRe(disclaimerLine('Cursor'))}$`));
  });

  it("the Claude Code plugin's manifest and its marketplace entry end with the sentence itself (Anthropic is already named in it)", () => {
    const manifest = json('packages/plugin/.claude-plugin/plugin.json');
    expect(String(manifest.description)).toMatch(new RegExp(`${escapeRe(disclaimerLine())}$`));
    const market = json('.claude-plugin/marketplace.json') as { plugins?: Array<{ name?: unknown; description?: unknown }> };
    const entry = (market.plugins ?? []).find((e) => e.name === 'claudinho');
    expect(entry, 'the marketplace lists the plugin').toBeDefined();
    expect(String(entry?.description)).toMatch(new RegExp(`${escapeRe(disclaimerLine())}$`));
  });

  it("the MCP Registry's card is the stated exception: its own fan words with no disclaimer, within the schema's 100 characters, and it lists the selection settings", () => {
    const server = json('packages/mcp/server.json');
    expect(String(server.description)).toBe(
      `Live football scores and fixtures for ${SUPPORTED.length} supported competitions. Unofficial fan project.`,
    );
    expect(String(server.description).length).toBeLessThanOrEqual(100);
    if (typeof server.title === 'string') expect(server.title.length).toBeLessThanOrEqual(100);
    const vars = JSON.stringify(server);
    expect(vars).toContain('CLAUDINHO_COMPETITION');
    expect(vars).toContain('CLAUDINHO_TEAM');
  });

  it('every public document says the sentence, verbatim, once whitespace is collapsed', () => {
    for (const rel of DOCUMENTS) {
      expect(collapsed(read(rel)), rel).toContain(SENTENCE);
    }
  });

  it('no other spelling survives: every "affiliated with" in a public document or a listing string is the sentence', () => {
    const OTHER_SPELLING = /affiliated with(?! FIFA, any confederation, league or club, or Anthropic)/i;
    for (const rel of DOCUMENTS) expect(collapsed(read(rel)), rel).not.toMatch(OTHER_SPELLING);
    const listings: Array<[string, unknown]> = [
      ['packages/cli/package.json', json('packages/cli/package.json').description],
      ['packages/mcp/package.json', json('packages/mcp/package.json').description],
      ['packages/core/package.json', json('packages/core/package.json').description],
      ['packages/mcp/server.json', json('packages/mcp/server.json').description],
      ['.cursor-plugin/plugin.json', json('.cursor-plugin/plugin.json').description],
      ['packages/plugin/.claude-plugin/plugin.json', json('packages/plugin/.claude-plugin/plugin.json').description],
      ['.claude-plugin/marketplace.json', ((json('.claude-plugin/marketplace.json') as { plugins?: Array<{ description?: unknown }> }).plugins ?? [])[0]?.description],
    ];
    for (const [label, text] of listings) expect(collapsed(String(text)), label).not.toMatch(OTHER_SPELLING);
  });
});

/** The ten public documents that carry the sentence. */
const DOCUMENTS = [
  'README.md',
  'packages/plugin/README.md',
  'packages/cli/README.md',
  'packages/mcp/README.md',
  'packages/core/README.md',
  '.cursor-plugin/README.md',
  'CONTRIBUTING.md',
  'PRIVACY.md',
  'SECURITY.md',
  'AGENTS.md',
];

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
