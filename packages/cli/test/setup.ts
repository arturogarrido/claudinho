// Keep unit tests hermetic. In production the Polymarket adapter derives an
// event slug per fixture and fetches the live API; in tests we route the
// *default* market provider to a network-free no-op so command tests never
// touch the network. Tests that exercise market behavior inject their own
// provider (which takes precedence over this env).
process.env.CLAUDINHO_MARKETS_SOURCE = 'none';

// Nor does the terminal that runs the tests decide what they print: Warp's
// default is no flags, and a developer may have CLAUDINHO_FLAGS set. Every test
// starts with neither (flags drawn); one about another terminal or setting sets it itself.
delete process.env.TERM_PROGRAM;
delete process.env.CLAUDINHO_FLAGS;
// Nor the Codex profile a developer works in.
delete process.env.CODEX_HOME;
// Nor how the tests were started (`npm exec`, npx).
delete process.env.npm_command;

// No test reads or writes the developer's real cache directory. Most CLI test
// files set their own; the ones that do not used to fall through to
// `~/.cache/claudinho`, and a command test there would read a real snapshot
// and, since the throttle note, a real `backoff.json`. A file that sets
// `XDG_CACHE_HOME` itself overrides this and restores it afterwards.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll } from 'vitest';

const testCache = mkdtempSync(join(tmpdir(), 'claudinho-test-cache-'));
process.env.XDG_CACHE_HOME = testCache;

// Nor the developer's real config file (a `claudinho follow` they ran would
// change every answer). Each file's tests start where a user who FOLLOWS THE
// WORLD CUP is: a saved choice (the mode line names no source), what the
// suites written before 0.11 2.5b assumed of a default that no longer exists.
// A test of the first run, or of another saved choice, sets XDG_CONFIG_HOME
// itself and restores it afterwards.
const testConfig = mkdtempSync(join(tmpdir(), 'claudinho-test-config-'));
mkdirSync(join(testConfig, 'claudinho'), { recursive: true });
writeFileSync(join(testConfig, 'claudinho', 'config.json'), JSON.stringify({ version: 1, competition: 'world-cup' }));
process.env.XDG_CONFIG_HOME = testConfig;

// Removed when the file's tests are done. (A `process.on('exit')` handler does
// not run in a test worker: it left one empty directory per test file, per run.)
afterAll(() => {
  rmSync(testCache, { recursive: true, force: true });
  rmSync(testConfig, { recursive: true, force: true });
});
