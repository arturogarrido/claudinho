/**
 * What Codex's own config editor would leave unreadable. Where it edits a table written inline (`key = { … }`) it
 * writes a header for it, and puts what stood above the key, a comment or an empty line, inside the header's brackets
 * (`[# mine`, then `mcp_servers.claudinho-footer ]`): Codex accepts the edit, and nobody can read the file after it.
 * Measured on Codex 0.180.0. Here the file is only looked at, for tables so written, and only after Codex read it: it
 * is TOML, so what is a key, a value and a text is told by TOML's own tokens, never by how a line looks.
 */

/** A comment, a line's end, a sign, spaces, or a word: every token but a text. */
const TOKEN = /#[^\n]*|\n|[[\]{}=.]|[^\S\n]+|[^\s"'#[\]{}=.]+/y;

/** Where the text that opens at a quote ends: one of many lines after its last quote, else its closing quote or its line. */
function textEnd(text: string, from: number): number {
  const quote = text.charAt(from);
  const long = text.startsWith(quote.repeat(3), from);
  const close = long ? quote.repeat(3) : quote;
  let at = from + close.length;
  while (at < text.length) {
    if (quote === '"' && text[at] === '\\') at += 2;
    else if (text.startsWith(close, at)) {
      at += close.length;
      // Up to two quotes of its own may stand before the three that close it.
      for (let own = 0; long && own < 2 && text[at] === quote; own += 1) at += 1;
      return at;
    } else if (!long && text[at] === '\n') return at;
    else at += 1;
  }
  return text.length;
}

/** The tokens of a TOML file, each character read once: no pattern goes over a text again, however it ends. */
function* tokens(text: string): Generator<string> {
  for (let at = 0; at < text.length; ) {
    TOKEN.lastIndex = at;
    const quoted = text[at] === '"' || text[at] === "'";
    const end = quoted ? textEnd(text, at) : at + (TOKEN.exec(text)?.[0].length ?? 1);
    yield text.slice(at, end);
    at = end;
  }
}

/** A part of a key as TOML reads it, without its quotes; a tab, a line's end and the like are a space, which no key looked for has. */
function part(token: string): string {
  if (token.startsWith("'")) return token.slice(1, -1);
  if (!token.startsWith('"')) return token;
  return token.slice(1, -1).replace(/\\(?:x(.{2})|u(.{4})|U(.{8})|(.))/g, (_all, x?: string, u?: string, long?: string, one?: string) => (one === undefined ? String.fromCodePoint(Number.parseInt(x ?? u ?? long ?? '', 16)) : /["\\]/.test(one) ? one : ' '));
}

/** A table written inline, by its whole key; `gap`: right under a comment or an empty line. */
export interface InlineTable { readonly key: string; readonly gap: boolean }

export function inlineTables(text: string): InlineTable[] {
  const found: InlineTable[] = [];
  let table: string[] = [];
  let gap = false;
  /** The key, or the header, of the statement being read, and where in it this is. */
  let key: string[] = [];
  let at: 'key' | 'header' | 'equals' | 'value' = 'key';
  let depth = 0;
  for (const token of tokens(text)) {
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
      if (at === 'equals' && token === '{') found.push({ key: [...table, ...key].join('.'), gap });
      at = 'value';
      if (token === '[' || token === '{') depth += 1;
      else if (token === ']' || token === '}') depth -= 1;
    }
  }
  return found;
}
