import { spawn } from 'node:child_process';

export type CodexRequest = (method: string, params: Record<string, unknown>) => Promise<unknown>;
const LIMIT = 2 * 1024 * 1024;
const TIMEOUT = 15_000;

/** Bounded local config session. No thread is started and no model is called. */
export async function openCodexRpc() {
  const windows = process.platform === 'win32';
  // Only constant command text enters the Windows shell (npm installs codex.cmd).
  const child = spawn('codex', ['app-server'], { env: process.env, shell: windows, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  let buffer = '';
  let bytes = 0;
  let id = 0;
  let stopped = false;
  let writing = false;
  let pending: { id: number; method: string; resolve(value: unknown): void; reject(error: Error): void } | undefined;
  const kill = () => {
    if (windows && child.pid) {
      const killer = spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' });
      killer.on('error', () => { child.kill('SIGKILL'); });
    } else child.kill('SIGKILL');
  };
  // Once stopped (failed, closed or exited), nothing more is read, rejected or killed: one kill, however many chunks.
  const fail = (message: string) => {
    if (stopped) return;
    stopped = true;
    pending?.reject(new Error(message));
    pending = undefined;
    kill();
  };
  const timer = setTimeout(() => fail(writing
    ? 'Codex setup timed out during a config write; it may have completed. Inspect codex mcp get claudinho-footer and rerun setup to confirm.'
    : 'Codex setup timed out. Check that codex app-server starts normally, then retry.'), TIMEOUT);
  child.on('error', () => fail('Could not start Codex. Install/update Codex CLI and ensure codex is on PATH, then retry.'));
  child.stdin.on('error', () => fail('Codex closed the setup connection. Update Codex and retry; inspect its config if a write was in progress.'));
  child.on('close', () => { clearTimeout(timer); stopped = true; pending?.reject(new Error('Codex exited before confirming setup. Check Codex configuration and retry.')); pending = undefined; });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    if (stopped) return;
    bytes += Buffer.byteLength(chunk);
    if (bytes > LIMIT) { fail('Codex config response exceeded the setup limit. No further changes were requested.'); return; }
    buffer += chunk;
    for (;;) {
      const end = buffer.indexOf('\n');
      if (end < 0) break;
      const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
      if (!line.trim()) continue;
      let msg: { id?: number; result?: unknown; error?: unknown };
      try { msg = JSON.parse(line); }
      catch { fail('Codex returned an unreadable setup response. Update Codex and retry.'); return; }
      if (pending && msg?.id === pending.id) {
        const current = pending; pending = undefined;
        if (msg.error || !Object.hasOwn(msg, 'result')) current.reject(new Error(`Codex rejected ${current.method}. Configuration may be invalid, managed, or changed since it was read. Inspect it in Codex and retry.`));
        else current.resolve(msg.result);
      }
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
