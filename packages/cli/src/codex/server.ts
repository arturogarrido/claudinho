import type { Readable, Writable } from 'node:stream';
import { footerResource, RESOURCE_URI } from './footer';

/**
 * The footer's MCP server, by hand: one tool and one resource over newline-delimited JSON-RPC 2.0, with no SDK.
 * Its replies are the SDK server's it replaced (`test/fixtures/codex-footer-golden.json`). Separate from the nine
 * football tools: registering the footer is explicitly opt-in.
 */
export interface FooterRead { read(): string; close(): void }
export interface FooterRpcOptions { footer: FooterRead; demo: boolean; version: string }

/** Newest first: an initialize asking for any other version is answered with the newest. */
const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05', '2024-10-07'];
const TOOL_NAME = 'football_footer';
const SCHEMA = 'http://json-schema.org/draft-07/schema#';
/** A stdin line longer than this many bytes (its newline excluded) is dropped unread. */
const MAX_LINE_BYTES = 1024 * 1024;

type Id = string | number;
type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => x !== null && typeof x === 'object' && !Array.isArray(x);
const ok = (id: Id, result: unknown) => JSON.stringify({ jsonrpc: '2.0', id, result });
const error = (id: Id, code: number, message: string) => JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } });

export function createFooterRpc({ footer, demo, version }: FooterRpcOptions): { handle(line: string): string | undefined } {
  const tool = {
    name: TOOL_NAME,
    title: demo ? 'Claudinho (DEMO)' : 'Claudinho',
    description: 'Football countdown and live score from the local Claudinho ambient line.',
    inputSchema: { $schema: SCHEMA, type: 'object', properties: {} },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: !demo },
    execution: { taskSupport: 'forbidden' },
    _meta: { 'openai/ui': { entrypoints: [{ type: 'statusline', resourceUri: RESOURCE_URI }] } },
    outputSchema: { $schema: SCHEMA, type: 'object', properties: { line: { type: 'string' } }, required: ['line'], additionalProperties: false },
  };
  const capabilities = { tools: { listChanged: true }, resources: { listChanged: true } };
  const serverInfo = { name: 'claudinho-footer', version };

  const answer = (id: Id, method: string, params: unknown): string => {
    switch (method) {
      case 'initialize': {
        if (!isObj(params) || typeof params.protocolVersion !== 'string') return error(id, -32602, 'Invalid params: protocolVersion must be a string');
        const asked = params.protocolVersion;
        const protocolVersion = PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0];
        return ok(id, { protocolVersion, capabilities, serverInfo });
      }
      case 'ping':
        return ok(id, {});
      case 'tools/list':
        return ok(id, { tools: [tool] });
      case 'tools/call': {
        if (!isObj(params) || typeof params.name !== 'string') return error(id, -32602, 'Invalid params: name must be a string');
        if (params.name !== TOOL_NAME) return ok(id, { content: [{ type: 'text', text: `Tool ${params.name} not found` }], isError: true });
        const line = footer.read();
        return ok(id, { content: [{ type: 'text', text: line }], structuredContent: { line } });
      }
      case 'resources/list':
        return ok(id, { resources: [{ uri: RESOURCE_URI, name: 'footer', mimeType: 'application/json' }] });
      case 'resources/templates/list':
        return ok(id, { resourceTemplates: [] });
      case 'resources/read': {
        if (!isObj(params) || typeof params.uri !== 'string') return error(id, -32602, 'Invalid params: uri must be a string');
        if (params.uri !== RESOURCE_URI) return error(id, -32602, `Resource ${params.uri} not found`);
        return ok(id, footerResource(footer.read()));
      }
      default:
        return error(id, -32601, 'Method not found');
    }
  };

  return {
    /** One reply line (no newline) to a request; none to a notification, a client response or a malformed line. */
    handle(line: string): string | undefined {
      let id: Id | undefined;
      try {
        let message: unknown;
        try { message = JSON.parse(line); } catch { return undefined; }
        if (!isObj(message) || typeof message.method !== 'string') return undefined;
        const raw = message.id;
        if (!(typeof raw === 'string' || (typeof raw === 'number' && Number.isFinite(raw)))) return undefined;
        id = raw;
        return answer(id, message.method, message.params);
      } catch {
        return id === undefined ? undefined : error(id, -32603, 'Internal error');
      }
    },
  };
}

/**
 * Reads newline-delimited messages from `input` and writes each reply, followed by a newline, to `output`. A line
 * longer than 1 MiB is dropped up to its newline, never held whole. Settles when the input ends or closes, or when
 * the output fails (Codex gone); never rejects.
 */
export function serveLines(input: Readable, output: Writable, handle: (line: string) => string | undefined): Promise<void> {
  return new Promise<void>((resolve) => {
    let done = false;
    let parts: Buffer[] = [];
    let size = 0;
    let dropping = false;
    let draining = false;
    const finish = () => {
      if (done) return;
      done = true;
      input.off('data', onData);
      input.pause();
      resolve();
    };
    const reply = (bytes: Buffer) => {
      let answer: string | undefined;
      try { answer = handle(bytes.toString('utf8')); } catch { answer = undefined; }
      if (answer === undefined || done) return;
      // Codex reading slowly: stop reading until the replies drain (one listener, however many replies wait).
      if (!output.write(`${answer}\n`) && !draining && !done) {
        draining = true;
        input.pause();
        output.once('drain', () => { draining = false; if (!done) input.resume(); });
      }
    };
    function onData(data: Buffer | string) {
      const chunk = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
      let start = 0;
      while (start < chunk.length && !done) {
        const end = chunk.indexOf(0x0a, start);
        const stop = end < 0 ? chunk.length : end;
        if (!dropping) {
          const piece = chunk.subarray(start, stop);
          if (size + piece.length > MAX_LINE_BYTES) {
            parts = []; size = 0; dropping = true;
          } else if (end >= 0) {
            const bytes = parts.length ? Buffer.concat([...parts, piece]) : piece;
            parts = []; size = 0;
            reply(bytes);
          } else {
            // Copied: the stream may reuse its chunk.
            parts.push(Buffer.from(piece)); size += piece.length;
          }
        }
        if (end < 0) break;
        dropping = false;
        start = end + 1;
      }
    }
    // Kept after settling: a write that fails later must not become an uncaught error.
    output.on('error', finish);
    input.on('data', onData);
    input.once('end', finish);
    input.once('close', finish);
    input.on('error', finish);
  });
}
