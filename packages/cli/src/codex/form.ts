/**
 * What Codex's own config editor would leave unreadable. Where it edits a table written inline (`key = { … }`) it
 * writes a header for it, and puts what stood above the key, a comment or an empty line, inside the header's brackets
 * (`[# mine`, then `mcp_servers.claudinho-footer ]`): Codex accepts the edit, and nobody can read the file after it.
 * Measured on Codex 0.180.0. Here the file is only looked at, for tables so written, and only after Codex read it: it
 * is TOML, so what is a key, a value and a text is told by TOML's own tokens, never by how a line looks.
 */

/** A text (of many lines or one, by either quote), a comment, a line's end, a sign, spaces, or a word. */
const TOKEN = /"""(?:[^"\\]+|\\[\s\S]|"(?!""))*"{3,5}|'''(?:[^']+|'(?!''))*'{3,5}|"(?:[^"\\\n]+|\\.)*"|'[^'\n]*'|#[^\n]*|\n|[[\]{}=.]|[^\S\n]+|[^\s"'#[\]{}=.]+/g;

/** A part of a key as TOML reads it, without its quotes. */
function part(token: string): string {
  if (token.startsWith("'")) return token.slice(1, -1);
  if (!token.startsWith('"')) return token;
  return token.slice(1, -1).replace(/\\(?:x(.{2})|u(.{4})|U(.{8})|(.))/g, (_all, x?: string, u?: string, long?: string, one?: string) => one ?? String.fromCodePoint(Number.parseInt(x ?? u ?? long ?? '', 16)));
}

/** The tables written inline right under a comment or an empty line, each by its whole key. */
export function inlineUnderGap(text: string): string[] {
  const found: string[] = [];
  let table: string[] = [];
  let gap = false;
  /** The key, or the header, of the statement being read, and where in it this is. */
  let key: string[] = [];
  let at: 'key' | 'header' | 'equals' | 'value' = 'key';
  let depth = 0;
  for (const [token] of text.matchAll(TOKEN)) {
    if (token === '\n') {
      if (depth > 0) continue;
      if (at === 'header') table = key;
      // A line with no key on it is empty, or a comment.
      gap = key.length === 0;
      key = [];
      at = 'key';
    } else if (token.trim() === '' || token.startsWith('#')) continue;
    else if (at === 'key' || at === 'header') {
      if (token === '[') at = 'header';
      else if (token === '=') at = 'equals';
      else if (token !== ']' && token !== '.') key.push(part(token));
    } else {
      if (at === 'equals' && token === '{' && gap) found.push([...table, ...key].join('.'));
      at = 'value';
      if (token === '[' || token === '{') depth += 1;
      else if (token === ']' || token === '}') depth -= 1;
    }
  }
  return found;
}
