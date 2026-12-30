import { type ChildProcess, spawn } from 'node:child_process';
import { inspectCommand, printCommands } from './typed';

export type CodexRequest = (method: string, params: Record<string, unknown>) => Promise<unknown>;
/** The bytes of one reply line (its newline excluded): each reply is bounded, never the session. */
export const REPLY_LIMIT = 2 * 1024 * 1024;
/**
 * On a result that is an object: the bytes of the reply line it came in (its newline excluded), the count the limit
 * checked. Not enumerable, so the result reads and serializes as Codex sent it.
 */
export const REPLY_BYTES = Symbol('claudinho.codex.replyBytes');
const TIMEOUT = 15_000;
const NOT_STARTED = 'Could not start Codex. Install/update Codex CLI and ensure codex is on PATH, then retry.';

/** Codex answered a request with an error: its configuration cannot be read, usually. */
export class CodexRejected extends Error {}

/** A reply line over `REPLY_LIMIT`: the session stops, and nothing further is requested. */
export class ReplyTooLarge extends Error {
  constructor() {
    super(`Codex config response exceeded the setup limit. No further changes were requested. To set up or remove the footer by hand, ${printCommands()} prints the steps without starting Codex.`);
    this.name = 'ReplyTooLarge';
  }
}

/** Stop a program doctor or `init codex` started, on Windows with what its shell started. */
export function stopProgram(child: ChildProcess): void {
  if (process.platform === 'win32' && child.pid) {
    const killer = spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' });
    killer.on('error', () => { child.kill('SIGKILL'); });
  } else child.kill('SIGKILL');
  // An installer's shim runs the real program, which can outlive it and hold our pipes: let go of them.
  child.stdin?.destroy();
  child.stdout?.destroy();
}

/** Bounded local config session. No thread is started and no model is called. */
export async function openCodexRpc() {
  const windows = process.platform === 'win32';
  // Only constant command text enters the Windows shell (npm installs codex.cmd).
  const child = spawn('codex', ['app-server'], { env: process.env, shell: windows, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  let buffer = '';
  let bytes = 0; // of the incomplete line in `buffer`
  let id = 0;
  let stopped = false;
  let writing = false;
  let pending: { id: number; method: string; resolve(value: unknown): void; reject(error: Error): void } | undefined;
  const kill = () => stopProgram(child);
  // Once stopped (failed, closed or exited), nothing more is read, rejected or killed: one kill, however many chunks.
  const fail = (reason: string | Error) => {
    if (stopped) return;
    stopped = true;
    pending?.reject(typeof reason === 'string' ? new Error(reason) : reason);
    pending = undefined;
    kill();
  };
  const timer = setTimeout(() => fail(writing
    ? `Codex setup timed out during a config write; it may have completed. Inspect it with ${inspectCommand()}, then run the same command again, as you ran it, to confirm.`
    : 'Codex setup timed out. Check that codex app-server starts normally, then retry.'), TIMEOUT);
  child.on('error', () => fail(NOT_STARTED));
  // Node gives a child without pipes where the system had no file left to open.
  if (!child.stdin || !child.stdout) { stopped = true; clearTimeout(timer); throw new Error(NOT_STARTED); }
  child.stdin.on('error', () => fail('Codex closed the setup connection. Update Codex and retry; inspect its config if a write was in progress.'));
  child.on('close', () => { clearTimeout(timer); stopped = true; pending?.reject(new Error('Codex exited before confirming setup. Check Codex configuration and retry.')); pending = undefined; });
  child.stdout.setEncoding('utf8');
  /** One complete line of `size` bytes: the pending request's reply, or a notification ignored. False once it has failed the session. */
  const receive = (line: string, size: number): boolean => {
    if (!line.trim()) return true;
    let msg: { id?: number; result?: unknown; error?: unknown };
    try { msg = JSON.parse(line); }
    catch { fail('Codex returned an unreadable setup response. Update Codex and retry.'); return false; }
    if (pending && msg?.id === pending.id) {
      const current = pending; pending = undefined;
      if (msg.error || !Object.hasOwn(msg, 'result')) current.reject(new CodexRejected(`Codex rejected ${current.method}. Configuration may be invalid, managed, or changed since it was read. Inspect it in Codex and retry.`));
      else {
        // The count the limit checked, beside the result: a re-encoding of it is not what Codex sent (`0.0` becomes `0`).
        if (msg.result !== null && typeof msg.result === 'object') Object.defineProperty(msg.result, REPLY_BYTES, { value: size, enumerable: false });
        current.resolve(msg.result);
      }
    }
    return true;
  };
  child.stdout.on('data', (chunk: string) => {
    if (stopped) return;
    // Counted a piece at a time, so a line over the limit fails whether it ends in this chunk or not.
    for (let start = 0; ;) {
      const end = chunk.indexOf('\n', start);
      const piece = end < 0 ? chunk.slice(start) : chunk.slice(start, end);
      bytes += Buffer.byteLength(piece);
      if (bytes > REPLY_LIMIT) { fail(new ReplyTooLarge()); return; }
      if (end < 0) { buffer += piece; return; }
      const line = buffer + piece;
      const size = bytes;
      buffer = ''; bytes = 0; start = end + 1;
      if (!receive(line, size)) return;
    }
  });
  const request: CodexRequest = (method, params) => new Promise((resolve, reject) => {
    if (stopped || pending) { reject(new Error('Codex setup connection is unavailable. Retry setup.')); return; }
    writing ||= method === 'config/batchWrite';
    pending = { id: ++id, method, resolve, reject };
    child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
  });
  const close = async () => {
    clearTimeout(timer);
    if (stopped && child.exitCode !== null) return;
    stopped = true;
    child.stdin.end();
    await new Promise<void>((resolve) => {
      const hard = setTimeout(() => { kill(); resolve(); }, 500);
      child.once('close', () => { clearTimeout(hard); resolve(); });
    });
  };
  let info: unknown;
  try {
    // The initialize result as Codex sent it (its `userAgent` names its version).
    info = await request('initialize', { clientInfo: { name: 'claudinho-setup', version: process.env.CLAUDINHO_VERSION ?? '0.0.0' }, capabilities: {} });
    child.stdin.write('{"method":"initialized"}\n');
  } catch (error) { await close(); throw error; }
  return { request, close, info };
}
