import { EventEmitter } from 'node:events';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ambientLine, createFooter, footerResource, NEUTRAL, RESOURCE_URI } from '../src/codex/footer';

function child() {
  return Object.assign(new EventEmitter(), {
    stdout: new PassThrough(), stderr: new PassThrough(),
    kill: vi.fn(() => true),
  });
}
afterEach(() => vi.useRealTimers());
/** An envelope that lists a live match: the next read may refresh (the pace's first case). */
const live = (line: string) => JSON.stringify({ api: 1, line, live: { items: [{ id: 'm1' }] } });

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
    expect(spawn).toHaveBeenCalledTimes(1); // a failure waits a minute
    vi.advanceTimersByTime(60_000);
    expect(footer.read()).toBe(NEUTRAL);
    vi.advanceTimersByTime(0);
    expect(spawn).toHaveBeenCalledTimes(2);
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
    procs[0]?.stdout.write(live('old score')); procs[0]?.emit('close', 0);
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
    expect(i).toBe(2); // a failure waits a minute
    vi.advanceTimersByTime(60_000);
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
    proc.stdout.write(live('old')); proc.emit('close', 0);
    vi.advanceTimersByTime(2001);
    expect(footer.read()).toBe(NEUTRAL);
    expect(() => vi.advanceTimersByTime(0)).not.toThrow();
    expect(footer.read()).toBe(NEUTRAL);
    vi.advanceTimersByTime(59_000); footer.read(); vi.advanceTimersByTime(0);
    expect(spawn).toHaveBeenCalledTimes(2); // the throw waits a minute like any failure
    vi.advanceTimersByTime(1000); footer.read(); vi.advanceTimersByTime(0);
    expect(spawn).toHaveBeenCalledTimes(3);
    footer.close();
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
    // The user's own environment, and the request for every team they follow (an older CLI ignores it).
    expect(spawn.mock.calls[1]?.[2].env).toEqual({ ...env, CLAUDINHO_AMBIENT_ALSO: '1' });
    expect(env).not.toHaveProperty('CLAUDINHO_AMBIENT_ALSO');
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

describe('the line the footer relays: one string, well formed, bounded', () => {
  const MAX_LINE = 16 * 1024 - 32;
  function relay(stdout: Buffer | string, code = 0) {
    vi.useFakeTimers();
    const proc = child();
    const footer = createFooter({ spawn: () => proc });
    footer.read(); vi.advanceTimersByTime(0);
    proc.stdout.write(stdout); proc.emit('close', code);
    const line = footer.read();
    footer.close();
    return { line, proc };
  }

  it('refuses a lone surrogate (JSON may carry one; Codex cannot show it)', () => {
    expect(relay(JSON.stringify({ line: '⚽ a\ud800b' })).line).toBe(NEUTRAL);
    expect(relay(JSON.stringify({ line: '⚽ a\udfffb' })).line).toBe(NEUTRAL);
  });
  it('refuses bytes that are not UTF-8, never decoding them to a replacement character', () => {
    expect(relay(Buffer.concat([Buffer.from('{"line":"⚽ a'), Buffer.from([0xff]), Buffer.from('b"}')])).line).toBe(NEUTRAL);
    expect(relay(Buffer.concat([Buffer.from('{"line":"⚽ a'), Buffer.from([0xe2, 0x9a]), Buffer.from('"}')])).line).toBe(NEUTRAL);
  });
  it('decodes a character split across two chunks', () => {
    vi.useFakeTimers();
    const proc = child();
    const footer = createFooter({ spawn: () => proc });
    footer.read(); vi.advanceTimersByTime(0);
    const bytes = Buffer.from(JSON.stringify({ line: "⚽ ARS 2–1 CHE 50'" }));
    proc.stdout.write(bytes.subarray(0, 10)); proc.stdout.write(bytes.subarray(10));
    proc.emit('close', 0);
    expect(footer.read()).toBe("⚽ ARS 2–1 CHE 50'");
    footer.close();
  });
  it("keeps a tag flag (England's), which is well formed", () => {
    const england = '🏴\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}';
    expect(relay(JSON.stringify({ line: `⚽ ${england} 1–0 SCO 12'` })).line).toBe(`⚽ ${england} 1–0 SCO 12'`);
  });
  it.each(['\u007f', '\u0085', '\u009b', '\u0000', '\n', '\u001b'])('refuses the control %j', (c) => {
    expect(() => ambientLine(JSON.stringify({ line: `⚽ a${c}b` }))).toThrow();
  });
  it('takes a line of MAX_LINE bytes and refuses one byte more', () => {
    expect(ambientLine(JSON.stringify({ line: 'a'.repeat(MAX_LINE) }))).toHaveLength(MAX_LINE);
    expect(() => ambientLine(JSON.stringify({ line: 'a'.repeat(MAX_LINE + 1) }))).toThrow();
    expect(() => ambientLine(JSON.stringify({ line: 'é'.repeat(MAX_LINE / 2 + 1) }))).toThrow(); // bytes, not code units
  });
  it('kills a child whose output passes 1 MiB, even as valid JSON, and shows neutral', () => {
    const padded = `${JSON.stringify({ line: 'big' })}${' '.repeat(1024 * 1024)}`;
    const { line, proc } = relay(padded);
    expect(proc.kill).toHaveBeenCalledWith('SIGKILL');
    expect(line).toBe(NEUTRAL);
  });
  it('takes output of exactly 1 MiB', () => {
    const head = JSON.stringify({ line: 'fits' });
    const { line, proc } = relay(`${head}${' '.repeat(1024 * 1024 - head.length)}`);
    expect(proc.kill).not.toHaveBeenCalled();
    expect(line).toBe('fits');
  });
});

describe("the footer's pace: the next refresh follows the ambient object's own fields", () => {
  const T = new Date('2026-12-05T18:00:00.000Z');
  const at = (ms: number) => new Date(T.getTime() + ms).toISOString();
  /** One good envelope at T, then the spawns counted as the clock moves. */
  function paced(envelope: Record<string, unknown>, demo = false) {
    vi.useFakeTimers();
    vi.setSystemTime(T);
    const procs: ReturnType<typeof child>[] = [];
    const spawn = vi.fn(() => { const p = child(); procs.push(p); return p; });
    const footer = createFooter({ spawn, demo });
    footer.read(); vi.advanceTimersByTime(0);
    procs[0]?.stdout.write(JSON.stringify({ api: 1, ...envelope })); procs[0]?.emit('close', 0);
    const readAfter = (ms: number) => { vi.advanceTimersByTime(ms); const line = footer.read(); vi.advanceTimersByTime(0); return line; };
    return { footer, spawn, readAfter };
  }
  const soon = (envelope: Record<string, unknown>) => {
    const { footer, spawn, readAfter } = paced(envelope);
    expect(readAfter(500)).toBe(envelope.line);
    expect(spawn).toHaveBeenCalledTimes(2);
    footer.close();
  };
  const minute = (envelope: Record<string, unknown>) => {
    const { footer, spawn, readAfter } = paced(envelope);
    expect(readAfter(1000)).toBe(envelope.line);
    expect(readAfter(58_000)).toBe(envelope.line); // 59 s
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(readAfter(2000)).toBe(envelope.line); // 61 s: due, and still shown until 62 s
    expect(spawn).toHaveBeenCalledTimes(2);
    footer.close();
  };

  it('a listed live match: the next read refreshes', () => soon({ line: "⚽ ARS 2–1 CHE 50'", live: { items: [{ id: 'm1' }] }, finished: [], syncing: false, next: null }));
  it('a listed finished match: the next read refreshes', () => soon({ line: '⚽ ARS 2–1 CHE (FT)', live: { items: [] }, finished: [{ id: 'm1' }], syncing: false, next: null }));
  it('the syncing line: the next read refreshes', () => soon({ line: '⚽ live · syncing…', live: { items: [] }, finished: [], syncing: true, next: { kickoff: at(3 * 3_600_000) } }));
  it('a kickoff 90 s away: the next read refreshes', () => soon({ line: '⚽ ARS vs CHE in 1m', live: { items: [] }, finished: [], syncing: false, next: { kickoff: at(90_000) } }));
  it('a kickoff exactly 2 minutes away: the next read refreshes', () => soon({ line: '⚽ ARS vs CHE in 2m', live: { items: [] }, finished: [], syncing: false, next: { kickoff: at(120_000) } }));
  it('a kickoff 30 s ago, nothing live yet: the next read refreshes', () => soon({ line: '⚽ ARS vs CHE now', live: { items: [] }, finished: [], syncing: false, next: { kickoff: at(-30_000) } }));

  const quiet = { line: '⚽ ARS vs BOU in 3d', live: { items: [] }, finished: [], syncing: false, next: { kickoff: at(3 * 86_400_000) } };
  const idle = { live: { items: [] }, finished: [], syncing: false, next: null };
  it("an extra team's match live, finished, syncing or two minutes away: the next read refreshes", () => {
    for (const entry of [{ live: { items: [{ id: 'm1' }] } }, { finished: [{ id: 'm1' }] }, { syncing: true }, { next: { kickoff: at(120_000) } }]) {
      soon({ ...quiet, lead: null, also: [{ ...idle }, { ...idle, ...entry }] });
    }
  });
  it('nothing soon for any of the teams, or an `also` of another shape: paced at the minute', () => {
    for (const also of [[], [{ ...idle, next: { kickoff: at(120_001) } }], 'many', [null, 1, 'live', { live: 'x' }], { live: { items: [{ id: 'm1' }] } }]) minute({ ...quiet, also });
  });

  it('a countdown 3 minutes away: no refresh before the minute, one after it, the line shown meanwhile', () => minute({ line: '⚽ ARS vs CHE in 3m', live: { items: [] }, finished: [], syncing: false, next: { kickoff: at(180_000) } }));
  it('a countdown 2 minutes and 1 ms away: paced at the minute', () => minute({ line: '⚽ ARS vs CHE in 2m', live: { items: [] }, finished: [], syncing: false, next: { kickoff: at(120_001) } }));
  it('the first-run object (no competition): paced at the minute', () => minute({ competition: null, noCompetition: true, line: '⚽ claudinho follow' }));
  it('nothing known: paced at the minute', () => minute({ line: '⚽ —', empty: true, live: { items: [] }, finished: [], syncing: false, next: null }));
  it('fields of another shape are paced at the minute, never read as live', () => minute({ line: '⚽ ?', live: { items: 'many' }, finished: 'some', syncing: 'true', next: { kickoff: 'soon' } }));
  it('a live list that is an array, not an object with items: paced at the minute', () => minute({ line: '⚽ ?', live: [{ id: 'm1' }], next: { kickoff: T.getTime() + 60_000 } }));

  it('a paced line expires 2 s after its refresh was due when no read came', () => {
    const { footer, readAfter } = paced({ line: '⚽ ARS vs CHE in 3m', live: { items: [] }, next: { kickoff: at(180_000) } });
    expect(readAfter(62_001)).toBe(NEUTRAL);
    footer.close();
  });

  /**
   * A failed refresh waits a minute, whatever came before (the plugin's `delayAfter`: a minute after a run that gave
   * no answer); a good envelope resumes its own pace.
   */
  function failing(first: 'live' | 'minute' | 'none', how: 'exit' | 'hang' = 'exit') {
    vi.useFakeTimers();
    vi.setSystemTime(T);
    const procs: ReturnType<typeof child>[] = [];
    const spawn = vi.fn(() => { const p = child(); procs.push(p); return p; });
    const footer = createFooter({ spawn });
    const fail = (p: ReturnType<typeof child> | undefined) => {
      if (how === 'hang') { vi.advanceTimersByTime(700); expect(p?.kill).toHaveBeenCalledWith('SIGKILL'); }
      p?.emit('close', how === 'hang' ? null : 3);
    };
    footer.read(); vi.advanceTimersByTime(0);
    if (first === 'none') fail(procs[0]);
    else {
      const envelope = first === 'live'
        ? { api: 1, line: "⚽ ARS 2–1 CHE 50'", live: { items: [{ id: 'm1' }] } }
        : { api: 1, line: '⚽ ARS vs CHE in 3h', live: { items: [] }, next: { kickoff: new Date(T.getTime() + 3 * 3_600_000).toISOString() } };
      procs[0]?.stdout.write(JSON.stringify(envelope)); procs[0]?.emit('close', 0);
      if (first === 'minute') { vi.advanceTimersByTime(60_000); }
      footer.read(); vi.advanceTimersByTime(0);
      fail(procs[1]);
    }
    const before = spawn.mock.calls.length;
    const reads: string[] = [];
    for (let s = 1; s <= 59; s++) { vi.advanceTimersByTime(1000); reads.push(footer.read()); vi.advanceTimersByTime(0); }
    const within = spawn.mock.calls.length - before;
    vi.advanceTimersByTime(1000); footer.read(); vi.advanceTimersByTime(0);
    const after = spawn.mock.calls.length - before;
    return { footer, procs, spawn, reads, within, after };
  }
  it.each([['live', 'exit'], ['minute', 'exit'], ['none', 'exit'], ['live', 'hang'], ['none', 'hang']] as const)(
    'a failed refresh (after a %s envelope, the child failing by %s) waits a minute: no child in 59 reads, one at 60 s', (first, how) => {
      const { footer, reads, within, after } = failing(first, how);
      expect(within).toBe(0);
      expect(after).toBe(1);
      expect(new Set(reads)).toEqual(new Set([NEUTRAL]));
      footer.close();
    });
  it('a good refresh after a failure resumes its own pace (live: the next read)', () => {
    const { footer, procs, spawn } = failing('live');
    const n = spawn.mock.calls.length;
    procs[n - 1]?.stdout.write(live('⚽ back')); procs[n - 1]?.emit('close', 0);
    vi.advanceTimersByTime(500);
    expect(footer.read()).toBe('⚽ back');
    vi.advanceTimersByTime(0);
    expect(spawn).toHaveBeenCalledTimes(n + 1);
    footer.close();
  });
  it('the demo retries a failed refresh on the next read (no pace)', () => {
    vi.useFakeTimers();
    const procs: ReturnType<typeof child>[] = [];
    const spawn = vi.fn(() => { const p = child(); procs.push(p); return p; });
    const footer = createFooter({ spawn, demo: true });
    footer.read(); vi.advanceTimersByTime(0);
    procs[0]?.emit('close', 3);
    vi.advanceTimersByTime(1000);
    expect(footer.read()).toBe(`[DEMO] ${NEUTRAL}`);
    vi.advanceTimersByTime(0);
    expect(spawn).toHaveBeenCalledTimes(2);
    footer.close();
  });

  it('the demo refreshes on every read, so each scenario shows at Codex\'s own poll', () => {
    const { footer, spawn, readAfter } = paced({ line: '⚽ ARS vs CHE in 3h', live: { items: [] }, next: { kickoff: at(3 * 3_600_000) } }, true);
    expect(readAfter(500)).toBe('[DEMO] ⚽ ARS vs CHE in 3h');
    expect(spawn).toHaveBeenCalledTimes(2);
    footer.close();
  });
});
