/**
 * What a person typed or set, as a command repeats it: a path in it can name
 * them, and what is printed ends up in a bug report. Light on purpose: the
 * program loads it for every command, the statusline's included.
 */
import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename } from 'node:path';
import { humanLabel } from '@claudinho/core';

/** Where a path really is, as the system resolves it (a link, then its `..`); undefined for what cannot be reached. */
export function real(path: string): string | undefined {
  try {
    return realpathSync.native(path);
  } catch {
    return undefined;
  }
}

/** The units read of a text; what `humanLabel` reads of one too. */
const MAX_UNITS = 4096;
/** The columns printed of it. */
const MAX_COLUMNS = 400;

const literal = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** On one line, without what a terminal does not show. No column is cut here: a cut can fall inside a name. */
const printed = (raw: string): string => humanLabel(raw, MAX_UNITS * 2).replace(/\s+/g, ' ');
/** In one letter case, whichever it was in: `ß`, `ẞ` and `SS` are `ss`, and a `ς` that ends a word is a `σ`. */
const fold = (raw: string): string => raw.toLowerCase().toUpperCase().toLowerCase().replaceAll('ς', 'σ').normalize('NFC');

/** A folder as a pattern finds it: in any letter case, with doubled separators or `.` folders, and never as the start of a longer name. */
const spelled = (folder: string): string =>
  `${folder.split(/[\\/]+/).filter((part, i) => i === 0 || part).map(literal).join('[\\\\/]+(?:\\.[\\\\/]+)*')}(?![\\p{L}\\p{M}\\p{N}_.-])`;

/** The text with each of these folders as `~`, where a path starts with it. */
const homeless = (text: string, homes: readonly string[]): string =>
  [...homes].sort((a, b) => b.length - a.length).reduce((said, home) => said.replace(new RegExp(`(?<![^\\s"'\`=:,;(])${spelled(home)}`, 'giu'), '~'), text);

/**
 * Text as it may be pasted in an issue, on one line: the home folder is `~`. Where the user's name is still a word of a
 * path (`/Users/Shared/../ana`, `/Users/ana.bak`), only the last part is kept, and not that when it holds the name. A
 * text with no folder in it is no path, and is said as it is.
 *
 * The home folder is looked for as it is written, then as both are printed: a character that cleaning drops, or a space
 * that wrapping makes a plain one, must not hide the name from this, nor be what is left of it.
 */
export function tilde(text: string): string {
  if (!/[\\/]/.test(text)) return text;
  // Of a text longer than is read, not the part the bound cuts into.
  const read = (text.length > MAX_UNITS ? text.slice(0, MAX_UNITS - 1).replace(/[^\\/]*$/, '…') : text).normalize('NFC');
  const home = homedir();
  const homes = [...new Set([home, real(home) ?? home])].map((h) => h.normalize('NFC')).filter((h) => basename(h));
  const written = homeless(read, homes);
  const seen = homes.filter((h) => printed(basename(h))).map(printed);
  const said = homeless(printed(written), seen);
  const cut = (whole: string): string => humanLabel(whole, MAX_COLUMNS);
  if (seen.length === 0) return cut(said);
  // Inside the home folder a folder of that name is no person's (nvm's `node`), unless `..` leads out of it, the whole
  // home folder is written again there, or a mark that can part two paths is, one that cleaning dropped included.
  const inside = /^~([\\/][\p{L}\p{M}\p{N}_.\\/-]*)?$/u.test(said) && !/[\\/]\.\.([\\/]|$)/.test(said) && printed(written) === written && !seen.some((h) => new RegExp(spelled(fold(h)), 'u').test(fold(said)));
  const person = new RegExp(`(?<![\\p{L}\\p{N}])(${seen.map((h) => literal(fold(basename(h)))).join('|')})(?![\\p{L}\\p{N}])`, 'u');
  if (inside || !person.test(fold(said))) return cut(said);
  const last = said.split(/[\\/]+/).at(-1) ?? '';
  return person.test(fold(last)) ? '…' : cut(`…/${last}`);
}
