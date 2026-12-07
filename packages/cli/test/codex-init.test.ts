import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const setup = vi.hoisted(() => ({ initCodex: vi.fn() }));
vi.mock('../src/codex/setup', () => ({ initCodex: setup.initCodex }));
import { cmdInitCodex } from '../src/commands';
import type { CliConfig } from '../src/config';
import { described } from './config-of';
import { makeT } from '../src/i18n';

// `init codex` installs with no competition chosen, like `init claude` and `init cursor`, and then says how to choose.
function cfg(over: Partial<CliConfig> = {}): CliConfig {
  return described({ lang: 'en', tz: 'UTC', json: false, color: false, source: 'espn', competition: 'eng.1', flavor: 'off', ...over });
}
const none = () => ({ cfg: { ...cfg(), competition: '', selection: { kind: 'none' as const } }, t: makeT('en') });
const chosen = () => ({ cfg: cfg(), t: makeT('en') });

const outSpy = vi.spyOn(process.stdout, 'write');
let writes: string[] = [];
beforeEach(() => {
  writes = [];
  outSpy.mockImplementation((c: unknown) => { writes.push(String(c)); return true; });
  setup.initCodex.mockReset();
});
afterEach(() => outSpy.mockReset());
const text = () => writes.join('');

describe('cmdInitCodex and the choose lines', () => {
  it('after an install with no competition chosen, it says how to choose', async () => {
    setup.initCodex.mockResolvedValue({ action: 'written', path: '/isolated/config.toml', message: 'Claudinho footer configured.' });
    await cmdInitCodex({}, none());
    expect(text()).toContain('configured');
    expect(text()).toContain('claudinho follow');
    expect(text()).toContain('follow --list');
  });
  it('says nothing of choosing when a competition is chosen', async () => {
    setup.initCodex.mockResolvedValue({ action: 'already', path: '/isolated/config.toml', message: 'Claudinho footer already configured.' });
    await cmdInitCodex({}, chosen());
    expect(text()).not.toContain('follow --list');
  });
  it.each([
    ['--print', { print: true }, { action: 'printed', path: '', message: '[features]' }],
    ['--remove', { remove: true }, { action: 'written', path: '/isolated/config.toml', message: 'Claudinho footer registration removed.' }],
  ])('says nothing of choosing on %s', async (_label, opts, result) => {
    setup.initCodex.mockResolvedValue(result);
    await cmdInitCodex(opts, none());
    expect(text()).not.toContain('follow --list');
  });
});
