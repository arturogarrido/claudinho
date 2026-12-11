/** Codex footer refresh boundary. The CLI owns all football rendering and selection. */
import { spawn as spawnChild } from 'node:child_process';
import type { EventEmitter } from 'node:events';
import type { Readable } from 'node:stream';

export const NEUTRAL = '⚽ —';
export const RESOURCE_URI = 'ui://claudinho/footer';
const MAX_OUTPUT = 1024 * 1024;
const MAX_LINE = 16 * 1024 - 32; // leaves room for the explicit demo label
const MAX_AGE_MS = 2000;
const DEADLINE_MS = 700;
/**
 * The pace mirrors `delayAfter` in `packages/plugin/hooks/register.tsx` (a minute after a run that gave no answer
 * included), with two deliberate differences: no 15 s or 5 min tier (Codex polls about each second; that poll is the
 * floor), and `next: null` waits a minute.
 */
const SOON_MS = 120_000;
const MINUTE_MS = 60_000;

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => x !== null && typeof x === 'object' && !Array.isArray(x);
/** ES2024's `String.prototype.isWellFormed` (Node 20 on); this package's lib is ES2022. */
const wellFormed = (s: string) => (s as string & { isWellFormed(): boolean }).isWellFormed();

/** The envelope and its line: a bounded read of the CLI's object, never a second football formatter. */
function readEnvelope(text: string): { line: string; value: Obj } {
  const value: unknown = JSON.parse(text);
  const line = isObj(value) ? value.line : undefined;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: reject terminal control sequences in the CLI boundary.
  if (typeof line !== 'string' || !wellFormed(line) || Buffer.byteLength(line) > MAX_LINE || /[\u0000-\u001f\u007f-\u009f]/u.test(line)) {
    throw new Error('Invalid ambient line');
  }
  return { line, value: value as Obj };
}

/** A bounded read of the CLI envelope, never a second football formatter. */
export function ambientLine(text: string): string {
  return readEnvelope(text).line;
}

/**
 * How long after a good envelope the next refresh may start, read from its own fields: at once (the next read) while
 * a match is listed live or finished, the line is syncing, or a kickoff is two minutes away or past; else a minute.
 */
function waitAfter(value: Obj, now: number): number {
  const also: unknown[] = Array.isArray(value.also) ? value.also : [];
  return [value, ...also].some((snapshot) => isObj(snapshot) && isSoon(snapshot, now)) ? 0 : MINUTE_MS;
}

/** A match in play, just finished or syncing, or a kickoff at most 2 minutes away: in the object, or in one `also` entry. */
function isSoon(value: Obj, now: number): boolean {
  const live = isObj(value.live) && Array.isArray(value.live.items) && value.live.items.length > 0;
  const finished = Array.isArray(value.finished) && value.finished.length > 0;
  if (live || finished || value.syncing === true) return true;
  const kickoff = isObj(value.next) && typeof value.next.kickoff === 'string' ? Date.parse(value.next.kickoff) : Number.NaN;
  return Number.isFinite(kickoff) && kickoff - now <= SOON_MS;
}

export function footerResource(line: string) {
  return { contents: [{ uri: RESOURCE_URI, mimeType: 'application/json', text: JSON.stringify(line) }] };
}

export interface FooterChild extends EventEmitter { stdout: Readable; kill(signal: NodeJS.Signals): boolean }
export type FooterSpawn = (command: string, args: string[], options: {
  env: NodeJS.ProcessEnv; stdio: ['ignore', 'pipe', 'ignore']; windowsHide: boolean;
}) => FooterChild;
export interface FooterOptions {
  command?: string; args?: string[]; env?: NodeJS.ProcessEnv; demo?: boolean; spawn?: FooterSpawn;
}

/**
 * Reads never await a subprocess. One refresh is scheduled after the read returns, once the pace allows it: the last
 * good envelope's (`waitAfter`), or a minute after a failed refresh ended (its child reaped, or the spawn's throw),
 * whatever came before; the demo refreshes on every read. A line is shown until 2 s after that refresh was due.
 */
export function createFooter({ command = 'claudinho', args = [], env = process.env, demo = false, spawn = spawnChild } : FooterOptions = {}) {
  // Node consumes NODE_OPTIONS before the wrapper can clear it: isolate at spawn, not just in the child.
  const childEnv = demo
    ? Object.fromEntries(['PATH', 'SystemRoot', 'WINDIR', 'TMPDIR', 'TEMP', 'TMP']
      .filter((key) => env[key] !== undefined).map((key) => [key, env[key]]))
    // The line across every team the user follows (`claudinho follow --also`); a CLI before it ignores the variable.
    : { ...env, CLAUDINHO_AMBIENT_ALSO: '1' };
  let line = NEUTRAL;
  let validUntil = 0;
  let dueAt = 0;
  let pending: ReturnType<typeof setTimeout> | undefined;
  let active: FooterChild | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  // Expiry clears the line and never moves the pace; a failure clears it and waits (the demo has no pace).
  const clear = () => { line = NEUTRAL; validUntil = 0; };
  const afterFailure = () => { clear(); dueAt = performance.now() + (demo ? 0 : MINUTE_MS); };
  const refresh = () => {
    pending = undefined;
    if (closed || active) return;
    let child: FooterChild;
    try {
      child = spawn(command, [...args, '--no-color', 'ambient', '--json'], {
        env: childEnv, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true,
      });
    } catch {
      afterFailure();
      return;
    }
    active = child;
    let failing = false;
    let bytes = 0;
    const chunks: Buffer[] = [];
    // The line clears at once; the wait starts when the child is reaped.
    const fail = () => { failing = true; clear(); };
    const kill = () => { fail(); child.kill('SIGKILL'); };
    deadline = setTimeout(kill, DEADLINE_MS);
    child.stdout.on('data', (chunk: Buffer) => {
      if (failing) return;
      bytes += chunk.length;
      if (bytes > MAX_OUTPUT) { kill(); return; }
      chunks.push(chunk);
    });
    child.on('error', fail);
    child.on('close', (code: number | null) => {
      clearTimeout(deadline);
      deadline = undefined;
      active = undefined; // only after reaping; a timeout alone never admits another child
      if (closed) return;
      if (failing || code !== 0) { afterFailure(); return; }
      try {
        // Bytes that are not UTF-8 fail the refresh, never decode to a replacement character.
        const envelope = readEnvelope(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
        line = envelope.line;
        dueAt = performance.now() + (demo ? 0 : waitAfter(envelope.value, Date.now()));
        validUntil = dueAt + MAX_AGE_MS;
      } catch { afterFailure(); }
    });
  };
  return {
    read() {
      const now = performance.now();
      if (closed || now >= validUntil) clear();
      const result = demo ? `[DEMO] ${line}` : line;
      if (!closed && !active && pending === undefined && now >= dueAt) pending = setTimeout(refresh, 0);
      return result;
    },
    close() {
      closed = true;
      clearTimeout(pending);
      clearTimeout(deadline);
      active?.kill('SIGKILL');
      clear();
    },
  };
}
