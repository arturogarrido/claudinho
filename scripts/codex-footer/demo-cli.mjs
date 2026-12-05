/** Demo-only CLI wrapper: seed existing fixtures, then import the REAL built CLI in this process. */
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { seedClub, seedState } from '../statusline-seed.mjs';
import { ROOT, SCENARIOS } from './demo.mjs';

const dir = process.argv[2];
if (!dir || readFileSync(join(dir, 'footer-demo'), 'utf8') !== 'isolated-demo-v1') throw new Error('Not a demo directory');
const scenario = readFileSync(join(dir, 'scenario'), 'utf8');
if (!SCENARIOS.includes(scenario)) throw new Error('Unknown demo state');
// Explicit isolated environment: no inherited team, competition, source, language or preload overrides.
for (const key of Object.keys(process.env)) delete process.env[key];
Object.assign(process.env, {
  HOME: join(dir, 'home'), XDG_CONFIG_HOME: join(dir, 'config'), XDG_CACHE_HOME: join(dir, 'cache'),
  CLAUDINHO_LANG: 'en', CLAUDINHO_FLAGS: '0', CLAUDINHO_NO_STAR: '1', TZ: 'UTC', NO_COLOR: '1',
});
if (scenario === 'slow') {
  // The provider must kill this process and keep returning successful neutral reads.
  setInterval(() => {}, 60_000);
} else if (scenario === 'failed') {
  process.exitCode = 1;
} else {
  const cfgDir = join(dir, 'config', 'claudinho');
  mkdirSync(cfgDir, { recursive: true });
  if (scenario === 'none') rmSync(join(cfgDir, 'config.json'), { force: true });
  else writeFileSync(join(cfgDir, 'config.json'), JSON.stringify({ version: 1, competition: 'premier-league' }));
  const cache = join(dir, 'cache');
  if (scenario === 'cold') rmSync(join(cache, 'claudinho'), { recursive: true, force: true });
  else if (scenario !== 'none') {
    const now = new Date();
    const file = seedClub(cache, 'eng.1', now);
    const state = JSON.parse(readFileSync(file, 'utf8'));
    const match = state.live[0];
    if (scenario === 'countdown') {
      delete match.score;
      delete match.minute;
      match.status = 'SCHEDULED';
      match.kickoff = new Date(now.getTime() + 3 * 3600_000).toISOString();
      seedState(cache, { competition: 'eng.1', now: now.toISOString(), live: [], liveComplete: true,
        schedule: { ...state.schedule, fixtures: [match] } });
    } else if (scenario === 'goal') {
      match.score.home = 3;
      match.minute = 51;
      seedState(cache, { competition: 'eng.1', now: now.toISOString(), live: [match], liveComplete: true, schedule: state.schedule });
    }
  }
  // No real fetches or detached refresher in a synthetic demo, even in the cold-cache case.
  // The CLI still makes its own refresh decision. Only this process's transport is suppressed.
  childProcess.spawn = () => Object.assign(new EventEmitter(), { unref() {} });
  syncBuiltinESMExports();
  globalThis.fetch = async () => { throw new Error('Demo is offline'); };
  const cli = join(ROOT, 'packages', 'cli', 'dist', 'index.js');
  process.argv = [process.execPath, cli, ...process.argv.slice(3)];
  await import(cli);
}
