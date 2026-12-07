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
  // The reply to an initialize request, bounded: 'replied' only for an initialize RESULT (id 1, no error, the three
  // fields a server states), else why not. A child that exits, fails to start or stays silent fails it, never hangs it.
  const initializeReply = (child, ms) => {
    const replied = new Promise((resolve) => {
      // Read a line at a time: a notification, a ping's empty result or an error envelope is not the reply.
      let pending = '';
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        pending += chunk;
        for (let end = pending.indexOf('\n'); end >= 0; end = pending.indexOf('\n')) {
          const line = pending.slice(0, end);
          pending = pending.slice(end + 1);
          let message;
          try { message = JSON.parse(line); } catch { continue; }
          const result = message?.result;
          const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
          if (message?.id === 1 && !Object.hasOwn(message, 'error') && object(result) && typeof result.protocolVersion === 'string'
            && object(result.capabilities) && object(result.serverInfo)) resolve('replied');
        }
      });
      child.once('exit', (code, sig) => resolve(`it exited (${code ?? sig}) before answering initialize`));
      child.once('error', (error) => resolve(`it did not start: ${error.message}`));
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'signal', version: '1' } } })}\n`);
    return Promise.race([replied, delay(ms, `no initialize reply within ${ms / 1000} s`, { ref: false })]);
  };
  // Controls: a child that answers id 1 with something other than an initialize result, and stays alive, fails the wait.
  const result = { protocolVersion: '2025-11-25', capabilities: {}, serverInfo: { name: 'control', version: '1' } };
  for (const [label, reply] of [['an empty result (a ping reply)', { result: {} }], ['a result beside an error', { result, error: { code: -32603, message: 'control' } }]]) {
    const line = `${JSON.stringify({ jsonrpc: '2.0', id: 1, ...reply })}\n`;
    const control = spawn(process.execPath, ['-e', `process.stdin.once('data', () => process.stdout.write(${JSON.stringify(line)})); setInterval(() => {}, 1000);`], { stdio: ['pipe', 'pipe', 'ignore'] });
    const answer = await initializeReply(control, 1000);
    control.kill('SIGKILL');
    assert.equal(answer, 'no initialize reply within 1 s', `control, ${label}: ${answer}`);
    console.log(`ok control, ${label}: not taken as the initialize reply`);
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
