import { SUPPORTED } from '@claudinho/core';

/** The competitions the framing names; the rest are counted from the supported table. */
const NAMED = ['the World Cup', 'the Premier League', 'LALIGA', 'the Champions League'];

/**
 * The CLI's one line (0.11 · 2.7), said by `--help` and `star` and by the root
 * package.json. The cli package's npm description is a shorter form of it: npm
 * keeps 255 characters of a description and the disclaimer ends it, so the whole
 * description fits (the cli public-copy test). The count is interpolated from the supported table
 * (`SUPPORTED.length` less the competitions named), so a new row changes it with
 * no edit here; the static copies of the same sentence (the listings, the
 * READMEs) are pinned to the table by core's public-copy test.
 */
export const TAGLINE = `Live football scores, fixtures and standings in your terminal, and the score in your Claude Code or Cursor CLI statusline and Codex CLI footer, for the competition you follow: ${NAMED.join(', ')} and ${SUPPORTED.length - NAMED.length} more.`;
