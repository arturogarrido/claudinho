import { EventEmitter } from 'node:events';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFooter, footerResource, NEUTRAL, RESOURCE_URI } from '../src/codex/footer';

function child() {
  return Object.assign(new EventEmitter(), {
    stdout: new PassThrough(), stderr: new PassThrough(),
    kill: vi.fn(() => true),
  });
}
afterEach(() => vi.useRealTimers());

describe('Codex footer refresh boundary', () => {
  it.each([['--demo'], ['--demo', '--']])('rejects incomplete demo arguments %j before using a real profile', (...args) => {
    const result = spawnSync(process.execPath, [fileURLToPath(new URL('../dist/codex-footer.js', import.meta.url)), ...args], { encoding: 'utf8', timeout: 3000 });
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
  });
  it('returns a neutral JSON string immediately, coalesces reads and relays the CLI line verbatim', () => {
    vi.useFakeTimers();
    const proc = child();
    const spawn = vi.fn(() => proc);
    const footer = createFooter({ spawn });
    expect(footer.read()).toBe(NEUTRAL);
    expect(footer.read()).toBe(NEUTRAL);
    expect(spawn).not.toHaveBeenCalled(); // no process startup on the read stack
    vi.advanceTimersByTime(0);
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(spawn.mock.calls[0]?.slice(0, 2)).toEqual(['claudinho', ['--no-color', 'ambient', '--json']]);
    proc.stdout.write(JSON.stringify({ api: 1, line: "⚽ ARS 2–1 CHE 50'" }));
    proc.emit('close', 0);
    const result = footerResource(footer.read());
    expect(result.contents).toEqual([{ uri: RESOURCE_URI, mimeType: 'application/json', text: JSON.stringify("⚽ ARS 2–1 CHE 50'") }]);
    footer.close();
  });

  it('kills a hung child, returns neutral successfully and waits for reaping before retrying', () => {
    vi.useFakeTimers();
    const first = child();
    const second = child();
    const spawn = vi.fn().mockReturnValueOnce(first).mockReturnValue(second);
    const footer = createFooter({ spawn });
    footer.read();
    vi.advanceTimersByTime(0);
    vi.advanceTimersByTime(700);
    expect(first.kill).toHaveBeenCalledWith('SIGKILL');
    expect(footer.read()).toBe(NEUTRAL);
    vi.advanceTimersByTime(1000);
    expect(spawn).toHaveBeenCalledTimes(1);
    first.stdout.write(JSON.stringify({ line: 'late score' }));
    first.emit('close', 0);
    expect(footer.read()).toBe(NEUTRAL);
    vi.advanceTimersByTime(0);
    second.stdout.write(JSON.stringify({ api: 1, line: "⚽ ARS 3–1 CHE 51'" }));
    second.emit('close', 0);
    expect(footer.read()).toBe("⚽ ARS 3–1 CHE 51'");
    footer.close();
  });

  it.each(['nonzero', 'malformed', 'missing', 'oversized', 'controls', 'error'])('clears the previous score on %s and can recover', (failure) => {
    vi.useFakeTimers();
    const procs = [child(), child(), child()];
    let i = 0;
    const footer = createFooter({ spawn: () => procs[i++]! });
    footer.read(); vi.advanceTimersByTime(0);
    procs[0]?.stdout.write(JSON.stringify({ line: 'old score' })); procs[0]?.emit('close', 0);
    expect(footer.read()).toBe('old score'); vi.advanceTimersByTime(0);
    const bad = procs[1];
    if (failure === 'nonzero') bad?.stdout.write('{"line":"untrusted"}');
    if (failure === 'malformed') bad?.stdout.write('{');
    if (failure === 'missing') bad?.stdout.write('{}');
    if (failure === 'oversized') bad?.stdout.write('x'.repeat(1024 * 1024 + 1));
    if (failure === 'controls') bad?.stdout.write(JSON.stringify({ line: '\u001b[2J' }));
    if (failure === 'error') bad?.emit('error', new Error('ENOENT'));
    bad?.emit('close', failure === 'nonzero' ? 1 : 0);
    expect(footer.read()).toBe(NEUTRAL); vi.advanceTimersByTime(0);
    procs[2]?.stdout.write(JSON.stringify({ line: 'recovered' })); procs[2]?.emit('close', 0);
    expect(footer.read()).toBe('recovered'); footer.close();
  });

  it('expires a previous string and contains a synchronous launch failure', () => {
    vi.useFakeTimers();
    const proc = child();
    const spawn = vi.fn().mockReturnValueOnce(proc).mockImplementation(() => { throw new Error('spawn'); });
    const footer = createFooter({ spawn });
    footer.read(); vi.advanceTimersByTime(0);
    proc.stdout.write('{"line":"old"}'); proc.emit('close', 0);
    vi.advanceTimersByTime(2001);
    expect(footer.read()).toBe(NEUTRAL);
    expect(() => vi.advanceTimersByTime(0)).not.toThrow();
    expect(footer.read()).toBe(NEUTRAL); footer.close();
  });

  it('isolates demo Node startup before spawn while live mode inherits the original environment', () => {
    vi.useFakeTimers();
    const env = { PATH: '/bin', HOME: '/normal-profile', NODE_OPTIONS: '--require preload.cjs', CLAUDINHO_TEAM: 'CHE' };
    const spawn = vi.fn((_command: string, _args: string[], _opts: { env: NodeJS.ProcessEnv }) => child());
    const demo = createFooter({ spawn, env, demo: true });
    demo.read(); vi.advanceTimersByTime(0);
    expect(spawn.mock.calls[0]?.[2].env).toEqual({ PATH: '/bin' });
    demo.close();
    const live = createFooter({ spawn, env });
    live.read(); vi.advanceTimersByTime(0);
    expect(spawn.mock.calls[1]?.[2].env).toBe(env);
    live.close();
  });

  it('shutdown cancels scheduled refreshes and kills an active child', () => {
    vi.useFakeTimers();
    const proc = child(); const spawn = vi.fn(() => proc);
    const footer = createFooter({ spawn });
    footer.read(); footer.close(); vi.runAllTimers();
    expect(spawn).not.toHaveBeenCalled();
    const active = createFooter({ spawn });
    active.read(); vi.advanceTimersByTime(0); active.close();
    expect(proc.kill).toHaveBeenCalledWith('SIGKILL');
    expect(active.read()).toBe(NEUTRAL);
  });
});
