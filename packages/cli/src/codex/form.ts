/**
 * What Codex's own config editor would leave unreadable. Where it edits a table written inline (`key = { … }`) it
 * writes a header for it, and puts what stood above the key, a comment or an empty line, inside the header's brackets
 * (`[# mine`, then `mcp_servers.claudinho-footer ]`): Codex accepts the edit, and nobody can read the file after it.
 * Measured on Codex 0.180.0. Here the file is only looked at, for tables so written: Codex says what is in it.
 */

/** The parts of a dotted key, without their quotes. */
const parts = (key: string): string[] => (key.match(/"[^"]*"|'[^']*'|[^\s.]+/g) ?? []).map((part) => part.replace(/^(["'])(.*)\1$/, '$2'));

/** The tables written inline under a comment or an empty line, each by its whole key. */
export function inlineUnderGap(text: string): string[] {
  const found: string[] = [];
  let table: string[] = [];
  let gap = false;
  for (const line of text.split('\n').map((raw) => raw.trim())) {
    const header = /^\[\[?([^[\]]+)\]/.exec(line)?.[1];
    const inline = /^([\w\s."'-]+?)\s*=\s*\{/.exec(line)?.[1];
    if (header !== undefined) table = parts(header);
    else if (gap && inline !== undefined) found.push([...table, ...parts(inline)].join('.'));
    gap = line === '' || line.startsWith('#');
  }
  return found;
}
