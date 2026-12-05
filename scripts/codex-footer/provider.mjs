/** Development-only Codex statusline. No imports from the football MCP server. */
import { spawn as spawnChild } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

export const NEUTRAL = '⚽ —';
export const RESOURCE_URI = 'ui://claudinho/footer';
const MAX_OUTPUT = 1024 * 1024;
const MAX_LINE = 16 * 1024 - 32; // leaves room for the explicit demo label
const MAX_AGE_MS = 2000;
const DEADLINE_MS = 700;

/** A bounded read of the CLI envelope, never a second football formatter. */
export function ambientLine(text) {
  const value = JSON.parse(text);
  const line = value?.line;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: reject terminal control sequences in the CLI boundary.
  if (typeof line !== 'string' || Buffer.byteLength(line) > MAX_LINE || /[\u0000-\u001f\u007f-\u009f]/u.test(line)) {
    throw new Error('Invalid ambient line');
  }
  return line;
}

export function footerResource(line) {
  return { contents: [{ uri: RESOURCE_URI, mimeType: 'application/json', text: JSON.stringify(line) }] };
}

/** Reads never await a subprocess. One refresh is scheduled after the read returns. */
export function createFooter({ command = 'claudinho', args = [], env = process.env, demo = false, spawn = spawnChild } = {}) {
  // Node consumes NODE_OPTIONS before the wrapper can clear it: isolate at spawn, not just in the child.
  const childEnv = demo
    ? Object.fromEntries(['PATH', 'SystemRoot', 'WINDIR', 'TMPDIR', 'TEMP', 'TMP']
      .filter((key) => env[key] !== undefined).map((key) => [key, env[key]]))
    : env;
  let line = NEUTRAL;
  let validUntil = 0;
  let pending;
  let active;
  let deadline;
  let closed = false;
  const neutral = () => { line = NEUTRAL; validUntil = 0; };
  const refresh = () => {
    pending = undefined;
    if (closed || active) return;
    let child;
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
    const chunks = [];
    const fail = () => { failed = true; neutral(); };
    const kill = () => { fail(); child.kill('SIGKILL'); };
    deadline = setTimeout(kill, DEADLINE_MS);
    child.stdout.on('data', (chunk) => {
      if (failed) return;
      bytes += chunk.length;
      if (bytes > MAX_OUTPUT) { kill(); return; }
      chunks.push(chunk);
    });
    child.on('error', fail);
    child.on('close', (code) => {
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

/** Use the workspace's already-installed SDK; this prototype is not an npm entrypoint. */
export function buildFooterServer(options = {}) {
  const require = createRequire(new URL('../../packages/mcp/package.json', import.meta.url));
  const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
  const { z } = require('zod');
  const footer = createFooter(options);
  const server = new McpServer({ name: 'claudinho-footer', version: '0.0.0' });
  server.registerTool('football_footer', {
    title: options.demo ? 'Claudinho (DEMO)' : 'Claudinho',
    description: 'Opt-in experimental football footer from the local Claudinho ambient line.',
    inputSchema: {},
    outputSchema: { line: z.string() },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: !options.demo },
    _meta: { 'openai/ui': { entrypoints: [{ type: 'statusline', resourceUri: RESOURCE_URI }] } },
  }, () => {
    const line = footer.read();
    return { content: [{ type: 'text', text: line }], structuredContent: { line } };
  });
  server.registerResource('footer', RESOURCE_URI, { mimeType: 'application/json' }, () => footerResource(footer.read()));
  server.server.onclose = () => footer.close();
  return { server, footer };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  const demo = argv[0] === '--demo';
  if (demo) argv.shift();
  if (argv[0] === '--') argv.shift();
  const [command = 'claudinho', ...args] = argv;
  const { server, footer } = buildFooterServer({ command, args, demo });
  const require = createRequire(new URL('../../packages/mcp/package.json', import.meta.url));
  const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
  const stop = () => { footer.close(); void server.close(); };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  await server.connect(new StdioServerTransport());
}
