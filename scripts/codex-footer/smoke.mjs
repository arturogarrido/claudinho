/** Real stdio + real built ambient acceptance run. No network, no normal profile. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { createDemo, setScenario, PROVIDER } from './demo.mjs';
const NEUTRAL = '⚽ —';
const RESOURCE_URI = 'ui://claudinho/footer';

// An independent client of the CLI's hand-rolled server: the SDK's, from the MCP package (the CLI ships none).
const require = createRequire(new URL('../../packages/mcp/package.json', import.meta.url));
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
const dir = createDemo();
const client = new Client({ name: 'footer-acceptance', version: '1' });
const transport = new StdioClientTransport({ command: process.execPath, args: [
  PROVIDER, '--demo', '--', process.execPath,
  fileURLToPath(new URL('demo-cli.mjs', import.meta.url)), dir,
], stderr: 'pipe' });
let maximum = 0;
const read = async () => {
  const start = performance.now();
  const result = await client.readResource({ uri: RESOURCE_URI });
  const ms = performance.now() - start;
  maximum = Math.max(maximum, ms);
  assert.ok(ms < 1000, `resource read exceeded Codex deadline: ${ms}ms`);
  assert.equal(result.contents.length, 1);
  const item = result.contents[0];
  assert.equal(item.uri, RESOURCE_URI);
  assert.equal(item.mimeType, 'application/json');
  const line = JSON.parse(item.text);
  assert.equal(typeof line, 'string');
  return line;
};
try {
  await client.connect(transport);
  const listed = await client.listTools();
  assert.equal(listed.tools.length, 1);
  assert.ok(listed.tools[0].outputSchema);
  assert.deepEqual(listed.tools[0]._meta['openai/ui'].entrypoints, [{ type: 'statusline', resourceUri: RESOURCE_URI }]);
  const resources = await client.listResources();
  assert.equal(resources.resources.length, 1);
  assert.equal(await read(), `[DEMO] ${NEUTRAL}`);
  for (const [state, expected] of [
    ['countdown', /ARS vs CHE in 2h59m|ARS vs CHE in 3h0m/],
    ['live', /ARS 2–1 CHE 50'/],
    ['goal', /ARS 3–1 CHE 51'/],
    ['cold', /^\[DEMO\] ⚽ —$/],
    ['none', /^\[DEMO\] ⚽ claudinho follow$/],
    ['slow', /^\[DEMO\] ⚽ —$/],
    ['goal', /ARS 3–1 CHE 51'/],
    ['failed', /^\[DEMO\] ⚽ —$/],
    ['live', /ARS 2–1 CHE 50'/],
  ]) {
    setScenario(dir, state);
    let line;
    for (let i = 0; i < 6; i++) {
      await delay(1050);
      line = await read();
      if (expected.test(line)) break;
    }
    assert.match(line, expected, state);
    console.log(`ok ${state}: ${line}`);
  }
  console.log(`ok same connection, no reselection; maximum resources/read ${maximum.toFixed(2)} ms`);
  /** An initialize reply: JSON-RPC 2.0, id 1, no error, and a result with the fields a server states (MCP's `Implementation`). */
  const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
  const isInitializeReply = (message) => message?.jsonrpc === '2.0' && message.id === 1 && !Object.hasOwn(message, 'error')
    && object(message.result) && typeof message.result.protocolVersion === 'string' && object(message.result.capabilities)
    && object(message.result.serverInfo) && typeof message.result.serverInfo.name === 'string'
    && typeof message.result.serverInfo.version === 'string';
  // The reply to an initialize request, bounded: 'replied' for an initialize reply, else why not. A child that exits,
  // fails to start or stays silent fails it, never hangs it. With `first`, the first line read decides ('rejected').
  const initializeReply = (child, ms, { first = false } = {}) => {
    const replied = new Promise((resolve) => {
      let pending = '';
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        pending += chunk;
        for (let end = pending.indexOf('\n'); end >= 0; end = pending.indexOf('\n')) {
          const line = pending.slice(0, end);
          pending = pending.slice(end + 1);
          let message;
          try { message = JSON.parse(line); } catch { message = undefined; }
          if (isInitializeReply(message)) resolve('replied');
          else if (first) resolve('rejected');
        }
      });
      child.once('exit', (code, sig) => resolve(`it exited (${code ?? sig}) before answering initialize`));
      child.once('error', (error) => resolve(`it did not start: ${error.message}`));
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'signal', version: '1' } } })}\n`);
    return Promise.race([replied, delay(ms, `no initialize reply within ${ms / 1000} s`, { ref: false })]);
  };
  // Controls: a child that answers once and lives on its open input (it exits when the input ends, so it never outlives
  // this script). Each reply that is not an initialize reply must be READ and refused; the full reply must be taken.
  // The child's code is one constant; the reply it sends travels as data, its first argument after `--` (no code is
  // built; `--` keeps a reply that starts with `-` from being read as a Node option).
  const CONTROL = "let sent = false; process.stdin.on('data', () => { if (!sent) { sent = true; process.stdout.write(process.argv[1] + '\\n'); } }); process.stdin.on('end', () => process.exit(0));";
  const valid = { jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-11-25', capabilities: {}, serverInfo: { name: 'control', version: '1' } } };
  const result = valid.result;
  const controls = [
    ['the full reply', valid, 'replied'],
    ['the full reply under another id', { ...valid, id: 2 }, 'rejected'],
    ['a reply that is not JSON-RPC 2.0', { ...valid, jsonrpc: '1.0' }, 'rejected'],
    ['a result beside an error', { ...valid, error: { code: -32603, message: 'control' } }, 'rejected'],
    ['a result without protocolVersion', { ...valid, result: { capabilities: {}, serverInfo: result.serverInfo } }, 'rejected'],
    ['a result whose capabilities are null', { ...valid, result: { ...result, capabilities: null } }, 'rejected'],
    ['a result whose capabilities are a list', { ...valid, result: { ...result, capabilities: [] } }, 'rejected'],
    ['a result whose serverInfo is null', { ...valid, result: { ...result, serverInfo: null } }, 'rejected'],
    ['a serverInfo without a name', { ...valid, result: { ...result, serverInfo: { version: '1' } } }, 'rejected'],
    ['a serverInfo without a version', { ...valid, result: { ...result, serverInfo: { name: 'control' } } }, 'rejected'],
    ['an empty result (a ping reply)', { jsonrpc: '2.0', id: 1, result: {} }, 'rejected'],
    ['a null result', { ...valid, result: null }, 'rejected'],
    ['a reply that is a number', -1, 'rejected'],
  ];
  for (const [label, reply, expected] of controls) {
    const control = spawn(process.execPath, ['-e', CONTROL, '--', JSON.stringify(reply)], { stdio: ['pipe', 'pipe', 'ignore'] });
    const answer = await initializeReply(control, 5000, { first: true });
    const gone = new Promise((resolve) => { if (control.exitCode !== null || control.signalCode !== null) resolve(); else control.once('exit', resolve); });
    control.stdin.end();
    const ended = await Promise.race([gone.then(() => 'exited'), delay(2000, 'still running 2 s after its input ended')]);
    if (ended !== 'exited') control.kill('SIGKILL');
    assert.equal(answer, expected, `control, ${label}: ${answer}`);
    assert.equal(ended, 'exited', `control, ${label}: ${ended}`);
    console.log(`ok control, ${label}: ${answer}`);
  }
  // A signal ends the provider: it closes the footer and its input, exits 0 and says nothing (POSIX signals only).
  if (process.platform !== 'win32') {
    for (const signal of ['SIGTERM', 'SIGINT']) {
      const provider = spawn(process.execPath, [PROVIDER, '--demo', '--', process.execPath, fileURLToPath(new URL('demo-cli.mjs', import.meta.url)), dir], { stdio: ['pipe', 'pipe', 'pipe'] });
      let stderr = '';
      provider.stderr.on('data', (chunk) => { stderr += chunk; });
      const answer = await initializeReply(provider, 5000);
      if (answer !== 'replied') provider.kill('SIGKILL');
      assert.equal(answer, 'replied', `${signal}: the provider: ${answer}`);
      const exited = new Promise((resolve) => provider.once('exit', (code, sig) => resolve({ code, sig })));
      const start = performance.now();
      provider.kill(signal);
      const result = await Promise.race([exited, delay(2000).then(() => 'timeout')]);
      if (result === 'timeout') provider.kill('SIGKILL');
      assert.deepEqual(result, { code: 0, sig: null }, `${signal}: the provider did not exit 0 within 2 s`);
      assert.equal(stderr, '', `${signal}: stderr`);
      console.log(`ok ${signal}: exit 0 in ${(performance.now() - start).toFixed(0)} ms, empty stderr`);
    }
  }
} finally {
  await client.close();
  rmSync(dir, { recursive: true, force: true });
}
