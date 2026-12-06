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

/** A bounded read of the CLI envelope, never a second football formatter. */
export function ambientLine(text: string): string {
  const value: unknown = JSON.parse(text);
  const line = value && typeof value === 'object' && 'line' in value ? value.line : undefined;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: reject terminal control sequences in the CLI boundary.
  if (typeof line !== 'string' || Buffer.byteLength(line) > MAX_LINE || /[\u0000-\u001f\u007f-\u009f]/u.test(line)) {
    throw new Error('Invalid ambient line');
  }
  return line;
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

/** Reads never await a subprocess. One refresh is scheduled after the read returns. */
export function createFooter({ command = 'claudinho', args = [], env = process.env, demo = false, spawn = spawnChild } : FooterOptions = {}) {
  // Node consumes NODE_OPTIONS before the wrapper can clear it: isolate at spawn, not just in the child.
  const childEnv = demo
    ? Object.fromEntries(['PATH', 'SystemRoot', 'WINDIR', 'TMPDIR', 'TEMP', 'TMP']
      .filter((key) => env[key] !== undefined).map((key) => [key, env[key]]))
    : env;
  let line = NEUTRAL;
  let validUntil = 0;
  let pending: ReturnType<typeof setTimeout> | undefined;
  let active: FooterChild | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  const neutral = () => { line = NEUTRAL; validUntil = 0; };
  const refresh = () => {
    pending = undefined;
    if (closed || active) return;
    let child: FooterChild;
    try {
      child = spawn(command, [...args, '--no-color', 'ambient', '--json'], {
        env: childEnv, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true,
      });
    } catch {
      neutral();
      return;
    }
    active = child;
    let failed = false;
    let bytes = 0;
    const chunks: Buffer[] = [];
    const fail = () => { failed = true; neutral(); };
    const kill = () => { fail(); child.kill('SIGKILL'); };
    deadline = setTimeout(kill, DEADLINE_MS);
    child.stdout.on('data', (chunk: Buffer) => {
      if (failed) return;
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
      if (failed || code !== 0) { neutral(); return; }
      try {
        line = ambientLine(Buffer.concat(chunks).toString('utf8'));
        validUntil = performance.now() + MAX_AGE_MS;
      } catch { neutral(); }
    });
  };
  return {
    read() {
      if (closed || performance.now() >= validUntil) neutral();
      const result = demo ? `[DEMO] ${line}` : line;
      if (!closed && !active && pending === undefined) pending = setTimeout(refresh, 0);
      return result;
    },
    close() {
      closed = true;
      clearTimeout(pending);
      clearTimeout(deadline);
      active?.kill('SIGKILL');
      neutral();
    },
  };
}
