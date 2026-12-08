/**
 * The root package.json (private: nobody's listing) says the cli package's
 * first sentence (0.11 · 2.7), and so carries the framing's count: it is pinned
 * to the supported table like every other static copy that carries it, so a
 * new row fails here too until the sentence is updated. The sentence itself is
 * pinned to the CLI's `TAGLINE` by the cli package's public-copy test; this
 * package cannot import it.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SUPPORTED } from '../src';

const root = JSON.parse(readFileSync(fileURLToPath(new URL('../../../package.json', import.meta.url)), 'utf8')) as {
  description?: unknown;
};

describe('the root package.json', () => {
  it('says the framing with the digit the table gives, and no em-dash', () => {
    const description = String(root.description);
    expect(description).toContain(
      `for the competition you follow: the World Cup, the Premier League, LALIGA, the Champions League and ${SUPPORTED.length - 4} more.`,
    );
    expect(description).not.toMatch(/—/);
  });
});
