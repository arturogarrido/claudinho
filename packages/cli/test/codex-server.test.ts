import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { createFooterRpc, serveLines } from '../src/codex/server';

// The footer's server answers Codex over stdio with no SDK. Its contract is the SDK server it replaced,
// captured as raw transcripts (`fixtures/codex-footer-golden.json`), held here by request id.
type Step = { label: string; request: unknown; responses: Record<string, unknown>[] };
const golden = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/codex-footer-golden.json', import.meta.url)), 'utf8')) as Record<'demo' | 'prod' | 'version' | 'preinit', Step[]>;
const VERSION = '0.15.0';
const URI = 'ui://claudinho/footer';

/** A footer double whose read is the line the golden run's footer gave at that step. */
function footerFor() {
  let current = '';
  const footer = { read: vi.fn(() => current), close: vi.fn() };
  const lineAt = (step: Step) => {
    const result = step.responses[0]?.result as { contents?: { text: string }[]; structuredContent?: { line: string } } | undefined;
    if (result?.contents?.[0]) return JSON.parse(result.contents[0].text) as string;
    return result?.structuredContent?.line;
  };
  return { footer, before: (step: Step) => { current = lineAt(step) ?? current; } };
}

function run(name: keyof typeof golden, demo: boolean) {
  const steps = golden[name];
  const { footer, before } = footerFor();
  const rpc = createFooterRpc({ footer, demo, version: VERSION });
  const ours: Record<string, unknown>[] = [];
  for (const step of steps) {
    before(step);
    const line = typeof step.request === 'string' ? step.request : JSON.stringify(step.request);
    const reply = rpc.handle(line);
    if (reply !== undefined) {
      expect(reply).not.toContain('\n');
      ours.push(JSON.parse(reply));
    }
  }
  return { ours, expected: steps.flatMap((s) => s.responses), steps, footer };
}

const byId = (list: Record<string, unknown>[]) => new Map(list.map((r) => [JSON.stringify(r.id), r]));

describe('the footer server answers as the SDK server did (golden transcripts, by id)', () => {
  it.each([
    ['demo', true],
    ['prod', false],
    ['version', true],
    ['preinit', true],
  ] as const)('%s: every success result equal, every error code equal, no reply to a notification or a malformed line', (name, demo) => {
    const { ours, expected, steps } = run(name, demo);
    const mine = byId(ours);
    const theirs = byId(expected);
    expect([...mine.keys()].sort()).toEqual([...theirs.keys()].sort());
    for (const [id, want] of theirs) {
      const got = mine.get(id) as Record<string, unknown>;
      const label = steps.find((s) => JSON.stringify((s.request as { id?: unknown })?.id) === id)?.label;
      expect(got.jsonrpc, label).toBe('2.0');
      if (label === 'resources/read missing params') {
        // Deliberate difference: params missing or not an object is invalid params (-32602), not the SDK's -32603.
        expect((got.error as { code: number }).code, label).toBe(-32602);
        expect(typeof (got.error as { message: unknown }).message, label).toBe('string');
      } else if (label === 'tools/call unknown') {
        const result = got.result as { isError?: boolean; content?: { type: string; text: string }[] };
        expect(result.isError, label).toBe(true);
        expect(result.content?.[0]?.type, label).toBe('text');
        expect(result.content?.[0]?.text, label).toMatch(/nope/);
      } else if ('error' in want) {
        expect('result' in got, label).toBe(false);
        expect((got.error as { code: number }).code, label).toBe((want.error as { code: number }).code);
        expect(typeof (got.error as { message: unknown }).message, label).toBe('string');
      } else {
        expect('error' in got, label).toBe(false);
        expect(got.result, label).toEqual(want.result);
      }
    }
  });

  it('the tool call carries the line alone, in its text and its structured content (no second block)', () => {
    const { ours } = run('demo', true);
    const call = ours.find((r) => r.id === 9)?.result as { content: unknown[]; structuredContent: { line: string } };
    expect(call.content).toEqual([{ type: 'text', text: call.structuredContent.line }]);
    expect(Object.keys(call.structuredContent)).toEqual(['line']);
  });
});

describe('the footer server, beyond the transcripts', () => {
  const rpc = () => {
    const footer = { read: vi.fn(() => '⚽ x'), close: vi.fn() };
    return { footer, rpc: createFooterRpc({ footer, demo: false, version: VERSION }) };
  };
  const ask = (handle: (line: string) => string | undefined, message: unknown) => {
    const reply = handle(typeof message === 'string' ? message : JSON.stringify(message));
    return reply === undefined ? undefined : (JSON.parse(reply) as { id: unknown; result?: Record<string, unknown>; error?: { code: number } });
  };

  it.each(['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05', '2024-10-07'])('echoes the supported protocol version %s', (version) => {
    const { rpc: r } = rpc();
    expect(ask(r.handle, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: version, capabilities: {}, clientInfo: { name: 'c', version: '1' } } })?.result?.protocolVersion).toBe(version);
  });

  it.each(['1999-01-01', '2026-01-01', ''])('answers the newest version to an unsupported one (%j)', (version) => {
    const { rpc: r } = rpc();
    expect(ask(r.handle, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: version, capabilities: {} } })?.result?.protocolVersion).toBe('2025-11-25');
  });

  it.each([
    ['initialize, no params', { method: 'initialize' }],
    ['initialize, params not an object', { method: 'initialize', params: 'x' }],
    ['initialize, protocolVersion not a string', { method: 'initialize', params: { protocolVersion: 5 } }],
    ['resources/read, params an array', { method: 'resources/read', params: [URI] }],
    ['resources/read, uri not a string', { method: 'resources/read', params: { uri: 5 } }],
    ['tools/call, no params', { method: 'tools/call' }],
    ['tools/call, name not a string', { method: 'tools/call', params: { name: 5 } }],
  ])('answers invalid params (-32602) to %s, and reads no footer', (_label, message) => {
    const { rpc: r, footer } = rpc();
    const reply = ask(r.handle, { jsonrpc: '2.0', id: 7, ...message });
    expect(reply?.id).toBe(7);
    expect(reply?.error?.code).toBe(-32602);
    expect(footer.read).not.toHaveBeenCalled();
  });

  it('lists its tool and resource with no params, as a client may send them', () => {
    const { rpc: r } = rpc();
    expect(ask(r.handle, { jsonrpc: '2.0', id: 1, method: 'tools/list' })?.result?.tools).toHaveLength(1);
    expect(ask(r.handle, { jsonrpc: '2.0', id: 2, method: 'resources/list' })?.result?.resources).toHaveLength(1);
  });

  it.each([
    ['an array', '[1]'],
    ['a number', '5'],
    ['a string', '"ping"'],
    ['null', 'null'],
    ['an empty line', ''],
    ['no method', JSON.stringify({ jsonrpc: '2.0', id: 1 })],
    ['a method that is not a string', JSON.stringify({ jsonrpc: '2.0', id: 1, method: 5 })],
    ['an id that is null', JSON.stringify({ jsonrpc: '2.0', id: null, method: 'ping' })],
    ['an id that is an object', JSON.stringify({ jsonrpc: '2.0', id: {}, method: 'ping' })],
    ['an id that is a boolean', JSON.stringify({ jsonrpc: '2.0', id: true, method: 'ping' })],
    ['a response from the client', JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} })],
    ['a known method sent as a notification', JSON.stringify({ jsonrpc: '2.0', method: 'ping' })],
    ['a read sent as a notification', JSON.stringify({ jsonrpc: '2.0', method: 'resources/read', params: { uri: URI } })],
  ])('gives no reply to %s', (_label, line) => {
    const { rpc: r, footer } = rpc();
    expect(r.handle(line)).toBeUndefined();
    expect(footer.read).not.toHaveBeenCalled();
  });

  it('reads the footer once per resource read and per tool call, never on a list', () => {
    const { rpc: r, footer } = rpc();
    ask(r.handle, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    ask(r.handle, { jsonrpc: '2.0', id: 2, method: 'resources/list' });
    expect(footer.read).not.toHaveBeenCalled();
    expect(ask(r.handle, { jsonrpc: '2.0', id: 3, method: 'resources/read', params: { uri: URI } })?.result).toEqual({ contents: [{ uri: URI, mimeType: 'application/json', text: '"⚽ x"' }] });
    expect(ask(r.handle, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'football_footer', arguments: {} } })?.result).toEqual({ content: [{ type: 'text', text: '⚽ x' }], structuredContent: { line: '⚽ x' } });
    expect(footer.read).toHaveBeenCalledTimes(2);
  });
});

describe('the footer server over a byte stream (serveLines)', () => {
  const MiB = 1024 * 1024;
  const ping = (id: unknown) => JSON.stringify({ jsonrpc: '2.0', id, method: 'ping' });
  function harness() {
    const input = new PassThrough();
    const output = new PassThrough();
    const written: string[] = [];
    output.on('data', (c: Buffer) => written.push(c.toString('utf8')));
    const handle = vi.fn((line: string) => {
      const m = JSON.parse(line) as { id?: unknown };
      return JSON.stringify({ jsonrpc: '2.0', id: m.id, result: {} });
    });
    const done = serveLines(input, output, handle);
    const replies = () => written.join('').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { id: unknown });
    return { input, output, handle, done, replies, written };
  }

  it('answers each line in order, each reply ending in one newline, and ends with its input', async () => {
    const h = harness();
    h.input.write(`${ping(1)}\n${ping(2)}\n`);
    h.input.end(`${ping(3)}\n`);
    await h.done;
    expect(h.replies().map((r) => r.id)).toEqual([1, 2, 3]);
    expect(h.written.join('').endsWith('}\n')).toBe(true);
  });

  it('decodes a line whose UTF-8 is split across chunks', async () => {
    const h = harness();
    const bytes = Buffer.from(`${ping('⚽')}\n`);
    const cut = bytes.indexOf(Buffer.from('⚽')) + 1;
    h.input.write(bytes.subarray(0, cut));
    h.input.end(bytes.subarray(cut));
    await h.done;
    expect(h.replies().map((r) => r.id)).toEqual(['⚽']);
  });

  it('drops a line longer than 1 MiB up to its newline, unread, and answers the next one', async () => {
    const h = harness();
    for (let i = 0; i < 4; i++) h.input.write(Buffer.alloc(MiB, 'x'));
    h.input.write(`\n${ping(2)}\n`);
    // A request padded past the bound is dropped too, though it would parse.
    h.input.write(`${ping(3)}${' '.repeat(MiB)}\n`);
    h.input.end(`${ping(4)}\n`);
    await h.done;
    expect(h.replies().map((r) => r.id)).toEqual([2, 4]);
    expect(h.handle.mock.calls.every(([line]) => Buffer.byteLength(line) <= MiB)).toBe(true);
  });

  it('answers a line of exactly 1 MiB', async () => {
    const h = harness();
    const line = ping(5);
    h.input.end(`${line}${' '.repeat(MiB - Buffer.byteLength(line))}\n`);
    await h.done;
    expect(h.replies().map((r) => r.id)).toEqual([5]);
  });

  it('settles, without throwing, when its output fails (Codex gone: EPIPE)', async () => {
    const input = new PassThrough();
    const output = new Writable({ write(_c, _e, cb) { cb(Object.assign(new Error('write EPIPE'), { code: 'EPIPE' })); } });
    const done = serveLines(input, output, () => JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} }));
    input.write(`${ping(1)}\n`);
    await expect(done).resolves.toBeUndefined();
  });

  it('writes nothing for a line the handler leaves unanswered', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const written: Buffer[] = [];
    output.on('data', (c: Buffer) => written.push(c));
    const done = serveLines(input, output, () => undefined);
    input.end(`${ping(1)}\n`);
    await done;
    expect(Buffer.concat(written).length).toBe(0);
  });
});

describe('the CLI ships no MCP SDK and no zod', () => {
  const src = fileURLToPath(new URL('../src', import.meta.url));
  const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : [];
  });

  it('no source file under packages/cli/src imports either', () => {
    const offenders = files(src).filter((f) => /['"](@modelcontextprotocol\/sdk[^'"]*|zod(\/[^'"]*)?)['"]/.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('packages/cli/package.json depends on neither', () => {
    const pkg = JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8')) as { dependencies?: Record<string, string> };
    expect(Object.keys(pkg.dependencies ?? {})).not.toContain('@modelcontextprotocol/sdk');
    expect(Object.keys(pkg.dependencies ?? {})).not.toContain('zod');
  });
});
