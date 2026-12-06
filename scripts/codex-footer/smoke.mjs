/** Real stdio + real built ambient acceptance run. No network, no normal profile. */
import assert from 'node:assert/strict';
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
} finally {
  await client.close();
  rmSync(dir, { recursive: true, force: true });
}
