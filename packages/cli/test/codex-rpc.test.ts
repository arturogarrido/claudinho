import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const launch = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ spawn: launch }));
import { openCodexRpc } from '../src/codex/rpc';

function processDouble() {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), exitCode: null as number | null,
    kill: vi.fn(() => { child.exitCode = 1; child.emit('close', 1); return true; }),
  });
  return child;
}
beforeEach(() => { vi.useFakeTimers(); launch.mockReset(); });
afterEach(() => vi.useRealTimers());

describe('bounded native Codex config transport', () => {
  it('initializes, ignores notifications, matches responses and closes without starting a thread', async () => {
    const child = processDouble(); launch.mockReturnValue(child);
    const messages: { id?: number; method: string }[] = [];
    child.stdin.on('data', (chunk) => {
      const message = JSON.parse(chunk.toString()); messages.push(message);
      if (message.id) child.stdout.write(`${JSON.stringify({ method: 'notice' })}\n${JSON.stringify({ id: message.id, result: { ok: true } })}\n`);
    });
    child.stdin.on('end', () => { child.exitCode = 0; child.emit('close', 0); });
    const rpc = await openCodexRpc();
    expect(await rpc.request('config/read', { includeLayers: true })).toEqual({ ok: true });
    const closing = rpc.close(); await vi.advanceTimersByTimeAsync(0); await closing;
    expect(messages.map((x) => x.method)).toEqual(['initialize', 'initialized', 'config/read']);
    expect(child.kill).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
  it.each(['hang', 'malformed', 'oversized', 'spawn', 'exit'])('bounds and cleans up %s during initialization', async (failure) => {
    const child = processDouble(); launch.mockReturnValue(child);
    const opened = openCodexRpc();
    const rejected = expect(opened).rejects.toThrow(/Codex/);
    if (failure === 'malformed') child.stdout.write('not JSON\n');
    if (failure === 'oversized') child.stdout.write('x'.repeat(2 * 1024 * 1024 + 1));
    if (failure === 'spawn') child.emit('error', new Error('sensitive detail'));
    if (failure === 'exit') { child.exitCode = 1; child.emit('close', 1); }
    await vi.advanceTimersByTimeAsync(15_500);
    await rejected;
    expect(vi.getTimerCount()).toBe(0);
    if (failure !== 'exit') expect(child.kill).toHaveBeenCalled();
  });
  it('reports a write timeout as uncertain and does not retry the mutation', async () => {
    const child = processDouble(); launch.mockReturnValue(child);
    const writes: string[] = [];
    child.stdin.on('data', (chunk) => {
      const message = JSON.parse(chunk.toString()); writes.push(message.method);
      if (message.method === 'initialize') child.stdout.write(`${JSON.stringify({ id: message.id, result: {} })}\n`);
    });
    const rpc = await openCodexRpc();
    const rejection = expect(rpc.request('config/batchWrite', {})).rejects.toThrow(/may have completed/);
    await vi.advanceTimersByTimeAsync(15_000); await rejection; await rpc.close();
    expect(writes.filter((x) => x === 'config/batchWrite')).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('the transport bounds, each with its own answer', () => {
  it('answers the 2 MiB limit with its own message, before the timeout', async () => {
    const child = processDouble(); launch.mockReturnValue(child);
    const opened = openCodexRpc();
    const rejected = expect(opened).rejects.toThrow(/exceeded the setup limit/);
    child.stdout.write('x'.repeat(2 * 1024 * 1024 + 1));
    await vi.advanceTimersByTimeAsync(10);
    await rejected;
  });
  it('names the manual steps when a reply is over the limit (a config too large to read is still removable by hand)', async () => {
    const child = processDouble(); launch.mockReturnValue(child);
    const opened = openCodexRpc();
    const rejected = expect(opened).rejects.toThrow(/claudinho init codex --print/);
    child.stdout.write('x'.repeat(2 * 1024 * 1024 + 1));
    await vi.advanceTimersByTimeAsync(10);
    await rejected;
  });
  it('kills Codex once, however many chunks arrive past the limit', async () => {
    const child = processDouble();
    child.kill.mockImplementation(() => true); // a process that takes a moment to die
    launch.mockReturnValue(child);
    const opened = openCodexRpc();
    const rejected = expect(opened).rejects.toThrow(/Codex/);
    for (let i = 0; i < 4; i++) child.stdout.write(Buffer.alloc(1024 * 1024, 'x'));
    await vi.advanceTimersByTimeAsync(10);
    child.exitCode = 1; child.emit('close', 1);
    await vi.advanceTimersByTimeAsync(600);
    await rejected;
    expect(child.kill).toHaveBeenCalledTimes(1);
  });
  it('bounds each reply, not the session: two config reads of 1.5 MiB each both resolve', async () => {
    const child = processDouble(); launch.mockReturnValue(child);
    const big = { layers: [{ blob: 'x'.repeat(1.5 * 1024 * 1024) }] };
    child.stdin.on('data', (chunk) => {
      const message = JSON.parse(chunk.toString());
      if (message.method === 'initialize') child.stdout.write(`${JSON.stringify({ id: message.id, result: {} })}\n`);
      if (message.method === 'config/read') child.stdout.write(`${JSON.stringify({ id: message.id, result: big })}\n`);
    });
    child.stdin.on('end', () => { child.exitCode = 0; child.emit('close', 0); });
    const rpc = await openCodexRpc();
    expect(await rpc.request('config/read', {})).toEqual(big);
    expect(await rpc.request('config/read', {})).toEqual(big);
    expect(child.kill).not.toHaveBeenCalled();
    const closing = rpc.close(); await vi.advanceTimersByTimeAsync(0); await closing;
  });
  it('still refuses one reply over 2 MiB after a smaller one', async () => {
    const child = processDouble(); launch.mockReturnValue(child);
    child.stdin.on('data', (chunk) => {
      const message = JSON.parse(chunk.toString());
      if (message.method === 'initialize') child.stdout.write(`${JSON.stringify({ id: message.id, result: {} })}\n`);
      if (message.method === 'config/read') child.stdout.write(`${JSON.stringify({ id: message.id, result: 'x'.repeat(2 * 1024 * 1024) })}\n`);
    });
    const rpc = await openCodexRpc();
    const rejected = expect(rpc.request('config/read', {})).rejects.toThrow(/exceeded the setup limit/);
    await vi.advanceTimersByTimeAsync(10);
    await rejected;
  });
  it('returns the initialize result as info', async () => {
    const child = processDouble(); launch.mockReturnValue(child);
    const result = { userAgent: 'codex_cli_rs/0.174.0 (Mac OS 27.2.0; arm64)', codexHome: '/isolated/codex' };
    child.stdin.on('data', (chunk) => {
      const message = JSON.parse(chunk.toString());
      if (message.method === 'initialize') child.stdout.write(`${JSON.stringify({ id: message.id, result })}\n`);
    });
    child.stdin.on('end', () => { child.exitCode = 0; child.emit('close', 0); });
    const rpc = await openCodexRpc();
    expect(rpc.info).toEqual(result);
    const closing = rpc.close(); await vi.advanceTimersByTimeAsync(0); await closing;
  });
});
