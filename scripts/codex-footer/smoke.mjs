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
  // A signal ends the provider: it closes the footer and its input, exits 0 and says nothing (POSIX signals only).
  if (process.platform !== 'win32') {
    for (const signal of ['SIGTERM', 'SIGINT']) {
      const provider = spawn(process.execPath, [PROVIDER, '--demo', '--', process.execPath, fileURLToPath(new URL('demo-cli.mjs', import.meta.url)), dir], { stdio: ['pipe', 'pipe', 'pipe'] });
      let stderr = '';
      provider.stderr.on('data', (chunk) => { stderr += chunk; });
      // The initialize reply, bounded: a provider that exits, fails to start or stays silent fails the smoke, never hangs it.
      const replied = new Promise((resolve) => {
        // The reply to request 1 with a result, read a line at a time: a notification or any other line is not it.
        let pending = '';
        provider.stdout.setEncoding('utf8');
        provider.stdout.on('data', (chunk) => {
          pending += chunk;
          for (let end = pending.indexOf('\n'); end >= 0; end = pending.indexOf('\n')) {
            const line = pending.slice(0, end);
            pending = pending.slice(end + 1);
            try { const message = JSON.parse(line); if (message?.id === 1 && message.result) resolve('replied'); } catch {}
          }
        });
        provider.once('exit', (code, sig) => resolve(`the provider exited (${code ?? sig}) before answering initialize`));
        provider.once('error', (error) => resolve(`the provider did not start: ${error.message}`));
      });
      provider.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'signal', version: '1' } } })}\n`);
      const answer = await Promise.race([replied, delay(5000, 'no initialize reply within 5 s', { ref: false })]);
      if (answer !== 'replied') provider.kill('SIGKILL');
      assert.equal(answer, 'replied', `${signal}: ${answer}`);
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
