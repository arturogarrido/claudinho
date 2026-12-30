import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock('../src/codex/rpc', async (original) => ({ ...(await original<typeof import('../src/codex/rpc')>()), openCodexRpc: rpc.open }));
import { CODEX_ENV, planCodexSetup, configureCodex, codexSnippet, codexRegistration, initCodex, lookAtFooter, WRITE_HEADROOM } from '../src/codex/setup';
import { REPLY_BYTES, REPLY_LIMIT, ReplyTooLarge } from '../src/codex/rpc';
import { createFooterRpc } from '../src/codex/server';

const registration = { command: '/node', args: ['/installed/cli/dist/codex-footer.js'], env_vars: CODEX_ENV, enabled: true };
/** What setup says of an entry it does not touch. */
const NOT_OURS = /a claudinho-footer entry that claudinho init codex did not write/;
const read = (config: Record<string, unknown> = {}, others: unknown[] = []) => ({ layers: [
  { name: { type: 'user', file: '/isolated/config.toml', profile: null }, version: 'sha256:one', config }, ...others,
] });

describe('Codex setup ownership and atomic edit plan', () => {
  it('adds only its provider and feature, using the native read version', () => {
    const result = planCodexSetup(read({ model: 'keep', mcp_servers: { other: { command: 'keep' } } }), registration);
    expect(result).toMatchObject({ filePath: '/isolated/config.toml', expectedVersion: 'sha256:one' });
    expect(result.edits).toEqual([
      { keyPath: 'mcp_servers.claudinho-footer', value: registration, mergeStrategy: 'replace' },
      { keyPath: 'features.tui_extensions_statusline', value: true, mergeStrategy: 'replace' },
    ]);
  });
  it('is idempotent and preserves custom provider settings and environment additions', () => {
    expect(planCodexSetup(read({ mcp_servers: { 'claudinho-footer': registration }, features: { tui_extensions_statusline: true } }), registration).edits).toEqual([]);
    const reordered = Object.fromEntries(Object.entries(registration).reverse());
    expect(planCodexSetup(read({ mcp_servers: { 'claudinho-footer': reordered }, features: { tui_extensions_statusline: true } }), registration).edits).toEqual([]);
    const existing = { ...registration, enabled: false, env_vars: [...CODEX_ENV, 'EXTRA'], env: { CLAUDINHO_TEAM: 'ARS' }, startup_timeout_sec: 30 };
    const result = planCodexSetup(read({ mcp_servers: { 'claudinho-footer': existing } }), registration);
    expect(result.edits[0]?.value).toEqual({ ...existing, enabled: true });
  });
  it('refuses a name collision, including removal', () => {
    for (const remove of [false, true]) {
      expect(() => planCodexSetup(read({ mcp_servers: { 'claudinho-footer': { command: 'other', args: [] } } }), registration, remove)).toThrow(NOT_OURS);
    }
  });
  it('removes only its provider, not the shared feature or another selection', () => {
    const result = planCodexSetup(read({ mcp_servers: { 'claudinho-footer': registration }, features: { tui_extensions_statusline: true }, tui: { other: 'keep' } }), registration, true);
    expect(result.edits).toEqual([{ keyPath: 'mcp_servers.claudinho-footer', value: null, mergeStrategy: 'replace' }]);
    expect(planCodexSetup(read(), registration, true).edits).toEqual([]);
  });
  it('refuses unsupported/malformed layer replies and shadowing project/profile settings', () => {
    for (const value of [null, {}, { layers: [] }, { layers: [{ name: { type: 'user' }, config: {} }] }]) {
      expect(() => planCodexSetup(value, registration)).toThrow(/config/);
    }
    expect(() => planCodexSetup(read({}, [{ name: { type: 'project' }, config: { mcp_servers: { 'claudinho-footer': registration } } }]), registration)).toThrow(/another config layer/);
  });
  it('forwards ambient settings by name, never snapshots their values or secrets', () => {
    for (const key of ['XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'APPDATA', 'LOCALAPPDATA', 'CLAUDINHO_COMPETITION', 'CLAUDINHO_TEAM', 'CLAUDINHO_LANG', 'CLAUDINHO_TZ', 'CLAUDINHO_FLAGS', 'CLAUDINHO_COMPACT', 'CLAUDINHO_MAX', 'TERM_PROGRAM', 'LANG', 'TZ']) expect(CODEX_ENV).toContain(key);
    expect(CODEX_ENV).not.toContain('OPENAI_API_KEY');
    expect(CODEX_ENV).not.toContain('NODE_OPTIONS');
    expect(codexSnippet(registration)).toContain('env_vars');
  });
});

const installed = read({ mcp_servers: { 'claudinho-footer': registration }, features: { tui_extensions_statusline: true } });

describe('Codex setup RPC result handling', () => {
  it('prints without opening Codex and uses one versioned atomic write otherwise', async () => {
    const request = vi.fn().mockResolvedValueOnce(read()).mockResolvedValueOnce({ status: 'ok', overriddenMetadata: null }).mockResolvedValueOnce(installed);
    expect(await configureCodex({ print: true }, registration, request)).toMatchObject({ action: 'printed' });
    expect(request).not.toHaveBeenCalled();
    expect(await configureCodex({}, registration, request)).toMatchObject({ action: 'written' });
    expect(request.mock.calls[1]).toEqual(['config/batchWrite', expect.objectContaining({ expectedVersion: 'sha256:one', reloadUserConfig: false })]);
  });
  it('does not claim success for a failed or overridden write; no retry on version conflict', async () => {
    const rpcError = vi.fn().mockResolvedValueOnce(read()).mockRejectedValueOnce(new Error('version conflict'));
    await expect(configureCodex({}, registration, rpcError)).rejects.toThrow('version conflict');
    expect(rpcError).toHaveBeenCalledTimes(2);
    for (const reply of [null, { status: 'okOverridden' }, { status: 'ok', overriddenMetadata: { message: 'hidden' } }]) {
      const request = vi.fn().mockResolvedValueOnce(read()).mockResolvedValueOnce(reply);
      await expect(configureCodex({}, registration, request)).rejects.toThrow(/Codex/);
    }
  });
});

describe('env_vars: every entry the user wrote is kept', () => {
  const ours = (env_vars: unknown) => read({ mcp_servers: { 'claudinho-footer': { ...registration, env_vars } } });
  it('keeps a mixed list verbatim and appends only the names it lacks', () => {
    const mine = { name: 'USER_SETTING', source: 'local' };
    const value = planCodexSetup(ours(['OTHER_SETTING', mine]), registration).edits[0]?.value as { env_vars: unknown[] };
    expect(value.env_vars.slice(0, 2)).toEqual(['OTHER_SETTING', mine]);
    expect(value.env_vars.slice(2)).toEqual(CODEX_ENV);
  });
  it('does not add a name an object entry already holds', () => {
    const lang = { name: 'LANG', source: 'local' };
    const value = planCodexSetup(ours([lang]), registration).edits[0]?.value as { env_vars: unknown[] };
    expect(value.env_vars[0]).toEqual(lang);
    expect(value.env_vars.filter((e) => e === 'LANG' || (e as { name?: string })?.name === 'LANG')).toHaveLength(1);
    expect(value.env_vars).toHaveLength(CODEX_ENV.length);
  });
  it.each([
    ['a number entry', [5]],
    ['an object entry with no name', [{ source: 'local' }]],
    ['an object entry whose name is not a string', [{ name: 5 }]],
    ['a null entry', [null]],
    ['a string, not a list', 'LANG'],
    ['an object, not a list', { LANG: true }],
  ])('refuses %s, writing nothing', (_label, env_vars) => {
    expect(() => planCodexSetup(ours(env_vars), registration)).toThrow(/env_vars/);
  });
});

describe("our entry's tool filters: the picker lists Claudinho only when its tool is allowed", () => {
  const withFilters = (extra: Record<string, unknown>) => read({ mcp_servers: { 'claudinho-footer': { ...registration, ...extra } }, features: { tui_extensions_statusline: true } });
  it.each([
    ['disabled_tools naming football_footer', { disabled_tools: ['football_footer'] }, /disabled_tools/],
    ['enabled_tools without football_footer', { enabled_tools: ['other'] }, /enabled_tools/],
    ['an empty enabled_tools', { enabled_tools: [] }, /enabled_tools/],
    ['disabled_tools not a list', { disabled_tools: 'football_footer' }, /disabled_tools/],
    ['enabled_tools not a list', { enabled_tools: 'football_footer' }, /enabled_tools/],
  ])('install refuses %s, naming the key and writing nothing', (_label, extra, key) => {
    expect(() => planCodexSetup(withFilters(extra), registration)).toThrow(key);
  });
  it.each([
    ['disabled_tools naming another tool', { disabled_tools: ['other'] }],
    ['enabled_tools naming football_footer', { enabled_tools: ['football_footer', 'other'] }],
  ])('install accepts %s and keeps it', (_label, extra) => {
    expect(planCodexSetup(withFilters(extra), registration).edits).toEqual([]);
  });
  it("refuses by the tool the footer's server lists (one name, spelled in two modules)", () => {
    const rpc = createFooterRpc({ footer: { read: () => '', close: () => {} }, demo: false, version: '0' });
    const tools = JSON.parse(rpc.handle(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })) ?? '{}').result.tools as { name: string }[];
    expect(tools).toHaveLength(1);
    expect(() => planCodexSetup(withFilters({ disabled_tools: [tools[0]?.name] }), registration)).toThrow(/disabled_tools/);
    expect(planCodexSetup(withFilters({ enabled_tools: [tools[0]?.name] }), registration).edits).toEqual([]);
  });
  it('removal is not blocked by either filter', () => {
    const reply = withFilters({ disabled_tools: ['football_footer'], enabled_tools: [] });
    expect(planCodexSetup(reply, registration, true).edits).toEqual([{ keyPath: 'mcp_servers.claudinho-footer', value: null, mergeStrategy: 'replace' }]);
  });
});

describe('other layers and the tables setup reads', () => {
  const layer = (config: unknown, extra: Record<string, unknown> = {}) => ({ name: { type: 'project', dotCodexFolder: '/p/.codex' }, version: 'v', config, ...extra });
  it('a layer that turns the statusline feature off refuses install, never removal', () => {
    const reply = read({ mcp_servers: { 'claudinho-footer': registration } }, [layer({ features: { tui_extensions_statusline: false } })]);
    expect(() => planCodexSetup(reply, registration)).toThrow(/another config layer/);
    expect(planCodexSetup(reply, registration, true).edits).toEqual([{ keyPath: 'mcp_servers.claudinho-footer', value: null, mergeStrategy: 'replace' }]);
  });
  it('a layer that defines claudinho-footer refuses install and removal', () => {
    const reply = read({ mcp_servers: { 'claudinho-footer': registration } }, [layer({ mcp_servers: { 'claudinho-footer': { command: 'somebody-else' } } })]);
    for (const remove of [false, true]) expect(() => planCodexSetup(reply, registration, remove)).toThrow(/another config layer/);
  });
  it.each([
    ['mcp_servers an array', { mcp_servers: [] }],
    ['mcp_servers a string', { mcp_servers: 'x' }],
    ['features a number', { features: 5 }],
    ['features an array', { features: [true] }],
  ])('refuses %s in the user layer, for install and removal', (_label, config) => {
    for (const remove of [false, true]) expect(() => planCodexSetup(read(config), registration, remove)).toThrow(/not a table/);
  });
  it.each([
    ['mcp_servers an array', { mcp_servers: [] }],
    ['features a string', { features: 'off' }],
  ])('refuses %s in another enabled layer', (_label, config) => {
    for (const remove of [false, true]) expect(() => planCodexSetup(read({}, [layer(config)]), registration, remove)).toThrow(/not a table/);
  });
  it('ignores a disabled other layer, whatever it holds', () => {
    const reply = read({}, [layer({ mcp_servers: [], features: { tui_extensions_statusline: false } }, { disabledReason: 'untrusted' })]);
    expect(planCodexSetup(reply, registration).edits).toHaveLength(2);
  });
  it('refuses a disabled user layer', () => {
    const reply = { layers: [{ name: { type: 'user', file: '/isolated/config.toml', profile: null }, version: 'sha256:one', config: {}, disabledReason: 'x' }] };
    expect(() => planCodexSetup(reply, registration)).toThrow(/disabled/);
  });
});

describe("an entry another copy of Claudinho wrote (an update that moved it, another Node) is this one's to update and to remove", () => {
  let root: string;
  beforeEach(() => { root = realpathSync(mkdtempSync(join(tmpdir(), 'ctakeover-'))); });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const FEATURE = { tui_extensions_statusline: true };
  const holds = (entry: unknown) => read({ mcp_servers: { 'claudinho-footer': entry }, features: FEATURE });
  const old = { command: '/old/v22/bin/node', args: ['/old/cli/dist/codex-footer.js'], env_vars: CODEX_ENV, enabled: true };
  const REMOVAL = [{ keyPath: 'mcp_servers.claudinho-footer', value: null, mergeStrategy: 'replace' }];
  /** A provider's file on disk, in a package with this manifest (none: no manifest). */
  const provider = (name: string, manifest?: string, there = true): string => {
    const script = join(root, name, 'dist', 'codex-footer.js');
    mkdirSync(dirname(script), { recursive: true });
    if (there) writeFileSync(script, '');
    if (manifest !== undefined) writeFileSync(join(root, name, 'package.json'), manifest);
    return script;
  };
  const CLAUDINHO = '{"name":"@claudinho/cli"}';

  it('takes the two paths of this one and keeps everything the user set', () => {
    const own = { startup_timeout_sec: 30, enabled_tools: ['football_footer'], env: { CLAUDINHO_TEAM: 'ARS' }, enabled: false, env_vars: ['HTTPS_PROXY', { name: 'TZ', source: 'local' }] };
    const [edit, ...rest] = planCodexSetup(holds({ ...old, ...own }), registration).edits;
    expect(rest).toEqual([]);
    expect(edit).toEqual({
      keyPath: 'mcp_servers.claudinho-footer',
      value: { ...own, command: registration.command, args: registration.args, enabled: true, env_vars: [...own.env_vars, ...CODEX_ENV.filter((name) => name !== 'TZ')] },
      mergeStrategy: 'replace',
    });
    expect(planCodexSetup(holds(edit?.value), registration).edits, 'a second run changes nothing').toEqual([]);
    expect(planCodexSetup(holds({ ...old, ...own }), registration, true).edits).toEqual(REMOVAL);
  });
  it.each([
    ['another Node', { command: '/old/v22/bin/node' }],
    ['another folder', { args: ['/old/cli/dist/codex-footer.js'] }],
    ['a Node by a longer name', { command: '/usr/bin/nodejs18' }],
  ])('%s alone is such an entry', (_label, own) => {
    const entry = { ...registration, ...own };
    expect(planCodexSetup(holds(entry), registration).edits).toEqual([{ keyPath: 'mcp_servers.claudinho-footer', value: registration, mergeStrategy: 'replace' }]);
    expect(planCodexSetup(holds(entry), registration, true).edits).toEqual(REMOVAL);
  });
  it.runIf(process.platform === 'win32')('so are paths of Windows', () => {
    const entry = { ...old, command: 'C:\\Program Files\\nodejs\\node.exe', args: ['C:\\Users\\a\\AppData\\Roaming\\npm\\node_modules\\@claudinho\\cli\\dist\\codex-footer.js'] };
    expect(planCodexSetup(holds(entry), registration).edits[0]?.value).toEqual(registration);
  });
  const others: [string, Record<string, unknown>][] = [
    ['a folder to start in', { cwd: '/x' }],
    ['a variable that decides which program runs', { env: { PATH: '/x' } }],
    ['a setting for its Node', { env: { NODE_OPTIONS: '--import=/x.js' } }],
    ['a setting for its Node, forwarded', { env_vars: ['NODE_OPTIONS'] }],
    ['a name from elsewhere', { env_vars: [{ name: 'TZ', source: 'remote' }] }],
    ['a Node named from wherever Codex is', { command: 'node' }],
    ['a relative Node', { command: './node' }],
    ['another program', { command: '/usr/bin/env' }],
    ['no file', { args: [] }],
    ['more than the file', { args: ['--import=/x.js', '/old/cli/dist/codex-footer.js'] }],
    ['another file', { args: ['/old/cli/dist/wrapper.js'] }],
    ['a relative file', { args: ['dist/codex-footer.js'] }],
    ['arguments that are no list', { args: '/old/cli/dist/codex-footer.js' }],
  ];
  it.each(others)('with %s it is not, for install and removal', (_label, own) => {
    for (const remove of [false, true]) expect(() => planCodexSetup(holds({ ...old, ...own }), registration, remove)).toThrow(NOT_OURS);
  });
  it('nor is one whose package has another name, or none while its file is there', () => {
    const refused = [provider('fork', '{"name":"somebody-elses"}'), provider('gone-fork', '{"name":"somebody-elses"}', false), provider('wrapper'), provider('broken', '{'), provider('empty', 'null'), provider('unnamed', '{}')];
    for (const script of refused) for (const remove of [false, true]) expect(() => planCodexSetup(holds({ ...old, args: [script] }), registration, remove), script).toThrow(NOT_OURS);
    // Gone, it runs nothing: nobody loses a footer.
    for (const script of [provider('claudinho', CLAUDINHO), provider('pruned', undefined, false), provider('moved', CLAUDINHO, false)]) {
      expect(planCodexSetup(holds({ ...old, args: [script] }), registration).edits[0]?.value, script).toEqual(registration);
      expect(planCodexSetup(holds({ ...old, args: [script] }), registration, true).edits, script).toEqual(REMOVAL);
    }
  });
  it.skipIf(process.platform === 'win32')('through a link the package is the one it leads to, as Node reads it', () => {
    mkdirSync(join(root, 'links', 'dist'), { recursive: true });
    const link = join(root, 'links', 'dist', 'codex-footer.js');
    symlinkSync(provider('claudinho', CLAUDINHO), link);
    writeFileSync(join(root, 'links', 'package.json'), '{"name":"somebody-elses"}');
    expect(planCodexSetup(holds({ ...old, args: [link] }), registration).edits).toHaveLength(1);
    rmSync(link);
    symlinkSync(provider('fork', '{"name":"somebody-elses"}'), link);
    writeFileSync(join(root, 'links', 'package.json'), CLAUDINHO);
    expect(() => planCodexSetup(holds({ ...old, args: [link] }), registration)).toThrow(NOT_OURS);
  });
  it("this one's own is judged by its two paths alone: what the user added stays theirs", () => {
    for (const own of [{ cwd: '/x' }, { env: { PATH: '/x' } }]) {
      expect(planCodexSetup(holds({ ...registration, ...own }), registration).edits).toEqual([]);
      expect(planCodexSetup(holds({ ...registration, ...own }), registration, true).edits).toEqual(REMOVAL);
    }
  });
  it('its tool filters, another layer and a list setup cannot read still refuse the install', () => {
    expect(() => planCodexSetup(holds({ ...old, disabled_tools: ['football_footer'] }), registration)).toThrow(/disabled_tools/);
    expect(() => planCodexSetup(holds({ ...old, env_vars: 'LANG' }), registration)).toThrow(/env_vars/);
    const project = { name: { type: 'project' }, version: 'v', config: { mcp_servers: { 'claudinho-footer': old } } };
    for (const remove of [false, true]) expect(() => planCodexSetup(read({ mcp_servers: { 'claudinho-footer': old } }, [project]), registration, remove)).toThrow(/another config layer/);
  });
  it('doctor and setup agree on which entry that is', () => {
    const info = { userAgent: 'codex/0.174.0' };
    const scripts = [provider('claudinho', CLAUDINHO), provider('fork', '{"name":"x"}'), provider('wrapper')].map((script) => ({ args: [script] }));
    for (const own of [{}, { env: { TZ: 'UTC' } }, { enabled: false }, { startup_timeout_sec: 5 }, ...others.map(([, o]) => o), ...scripts]) {
      const entry = { ...old, ...own };
      let taken = true;
      try { planCodexSetup(holds(entry), registration); } catch { taken = false; }
      expect(lookAtFooter(holds(entry), info, registration).kind, JSON.stringify(own)).toBe(taken ? 'entry' : 'foreign');
    }
  });

  const ok = { status: 'ok', overriddenMetadata: null };
  it('written, it is read back, and setup says that it ran another copy; Codex is sent the edit and nothing else', async () => {
    const request = vi.fn().mockResolvedValueOnce(holds(old)).mockResolvedValueOnce(ok).mockResolvedValueOnce(installed);
    const result = await configureCodex({}, registration, request);
    expect(result).toMatchObject({ action: 'written' });
    expect(result.message).toMatch(/ran another copy of Claudinho; it now runs this one/);
    expect(request.mock.calls[1]).toEqual(['config/batchWrite', {
      filePath: '/isolated/config.toml', expectedVersion: 'sha256:one', reloadUserConfig: false,
      edits: [{ keyPath: 'mcp_servers.claudinho-footer', value: registration, mergeStrategy: 'replace' }],
    }]);
    // One of its own that is only completed ran no other.
    const mine = vi.fn().mockResolvedValueOnce(holds({ ...registration, enabled: false })).mockResolvedValueOnce(ok).mockResolvedValueOnce(installed);
    expect((await configureCodex({}, registration, mine)).message).not.toMatch(/another copy/);
  });
  it('one Codex did not change is the uncertain error', async () => {
    const request = vi.fn().mockResolvedValueOnce(holds(old)).mockResolvedValueOnce(ok).mockResolvedValueOnce(holds(old));
    await expect(configureCodex({}, registration, request)).rejects.toThrow(/another setup may have run at the same time/);
  });

  const HASH = 'k3v9q1zxw8m2n4b6c7d5f0g1hj';
  const passing = [
    `/home/a/.npm/_npx/0f2ab1/node_modules/@claudinho/cli/dist/codex-footer.js`,
    `/home/a/.cache/pnpm/dlx/${HASH}/19a-3/node_modules/.pnpm/@claudinho+cli@1.0.0/node_modules/@claudinho/cli/dist/codex-footer.js`,
    '/tmp/xfs-1/dlx-4123/node_modules/@claudinho/cli/dist/codex-footer.js',
    '/tmp/bunx-501-@claudinho/cli@latest/node_modules/@claudinho/cli/dist/codex-footer.js',
    'C:\\Users\\a\\AppData\\Local\\npm-cache\\_npx\\0f2ab1\\node_modules\\@claudinho\\cli\\dist\\codex-footer.js',
  ];
  it.each(passing)('a copy npx or the like runs once does not take it over, and says what to do: %s', async (script) => {
    const temporary = { ...registration, args: [script] };
    for (const entry of [old, registration]) {
      const request = vi.fn().mockResolvedValueOnce(holds(entry));
      await expect(configureCodex({}, temporary, request)).rejects.toThrow(/^Nothing was changed: .*temporary.*npm i -g @claudinho\/cli.*claudinho init codex/);
      expect(request).toHaveBeenCalledTimes(1);
    }
  });
  it('but registers a first one, leaves its own, and removes any', async () => {
    const temporary = { ...registration, args: [passing[0] as string] };
    const first = vi.fn().mockResolvedValueOnce(read()).mockResolvedValueOnce(ok).mockResolvedValueOnce(holds(temporary));
    expect(await configureCodex({}, temporary, first)).toMatchObject({ action: 'written' });
    expect(await configureCodex({}, temporary, vi.fn().mockResolvedValueOnce(holds(temporary)))).toMatchObject({ action: 'already' });
    const gone = vi.fn().mockResolvedValueOnce(holds(old)).mockResolvedValueOnce(ok).mockResolvedValueOnce(read());
    expect(await configureCodex({ remove: true }, temporary, gone)).toMatchObject({ action: 'written' });
  });
  it('what else refuses it is said first: doctor sends an npx there to hear it', async () => {
    const temporary = { ...registration, args: [passing[0] as string] };
    await expect(configureCodex({}, temporary, vi.fn().mockResolvedValueOnce(holds({ ...old, disabled_tools: ['football_footer'] })))).rejects.toThrow(/disabled_tools/);
    const large = Object.defineProperty(holds(old), REPLY_BYTES, { value: REPLY_LIMIT, enumerable: false });
    await expect(configureCodex({}, temporary, vi.fn().mockResolvedValueOnce(large))).rejects.toThrow(/2 MiB read limit/);
  });
  it.each(['/home/a/mydlx/node_modules/@claudinho/cli/dist/codex-footer.js', '/home/a/dlx/node_modules/@claudinho/cli/dist/codex-footer.js', '/home/a/dlx-tools/cli/dist/codex-footer.js', '/home/a/my_npx/cli/dist/codex-footer.js'])('a folder of the user\'s with such a name is an install as any other: %s', async (script) => {
    const mine = { ...registration, args: [script] };
    const request = vi.fn().mockResolvedValueOnce(holds(old)).mockResolvedValueOnce(ok).mockResolvedValueOnce(holds(mine));
    expect(await configureCodex({}, mine, request)).toMatchObject({ action: 'written' });
  });
  it('one started from such a folder is one too, wherever its package is kept (pnpm links it from its store)', async () => {
    const argv = process.argv[1];
    process.argv[1] = `/home/a/.cache/pnpm/dlx/${HASH}/19a-3/node_modules/@claudinho/cli/dist/index.js`;
    try {
      await expect(configureCodex({}, registration, vi.fn().mockResolvedValueOnce(holds(old)))).rejects.toThrow(/temporary/);
    } finally {
      process.argv[1] = argv as string;
    }
  });
  it('print --remove says which other entry is Claudinho\'s too', async () => {
    const { message } = await configureCodex({ print: true, remove: true }, registration, vi.fn());
    expect(message.replace(/\n#\s*/g, ' ')).toMatch(/another copy of Claudinho wrote it only where the command is a Node and its one argument the codex-footer\.js of a package named @claudinho\/cli; otherwise leave it/);
  });
});

describe('what setup asks Codex, and what it checks after writing', () => {
  const ok = { status: 'ok', overriddenMetadata: null };
  it('reads the layers for the directory it runs in (a trusted project layer is one of them)', async () => {
    const request = vi.fn().mockResolvedValueOnce(installed);
    await configureCodex({}, registration, request);
    expect(request.mock.calls[0]).toEqual(['config/read', { includeLayers: true, cwd: process.cwd() }]);
  });
  it('reads back after a write, with the same params, and reports success when the entry and the feature are ours', async () => {
    const request = vi.fn().mockResolvedValueOnce(read()).mockResolvedValueOnce(ok).mockResolvedValueOnce(installed);
    expect(await configureCodex({}, registration, request)).toMatchObject({ action: 'written' });
    expect(request).toHaveBeenCalledTimes(3);
    expect(request.mock.calls[2]).toEqual(['config/read', { includeLayers: true, cwd: process.cwd() }]);
  });
  it('asks nothing more when nothing was written', async () => {
    const request = vi.fn().mockResolvedValueOnce(installed);
    expect(await configureCodex({}, registration, request)).toMatchObject({ action: 'already' });
    expect(request).toHaveBeenCalledTimes(1);
  });
  it.each([
    ['another command', read({ mcp_servers: { 'claudinho-footer': { ...registration, command: '/other-node' } }, features: { tui_extensions_statusline: true } })],
    ['other args', read({ mcp_servers: { 'claudinho-footer': { ...registration, args: ['/other/codex-footer.js'] } }, features: { tui_extensions_statusline: true } })],
    ['no entry', read({ features: { tui_extensions_statusline: true } })],
    ['the feature not on', read({ mcp_servers: { 'claudinho-footer': registration } })],
    ['an unreadable reply', { layers: 'x' }],
  ])('install: a read-back showing %s is the uncertain error, never success', async (_label, back) => {
    const request = vi.fn().mockResolvedValueOnce(read()).mockResolvedValueOnce(ok).mockResolvedValueOnce(back);
    await expect(configureCodex({}, registration, request)).rejects.toThrow(/another setup may have run at the same time/);
  });
  it.each([
    ['our entry disabled', read({ mcp_servers: { 'claudinho-footer': { ...registration, enabled: false } }, features: { tui_extensions_statusline: true } })],
    ['env_vars missing a name', read({ mcp_servers: { 'claudinho-footer': { ...registration, env_vars: CODEX_ENV.slice(1) } }, features: { tui_extensions_statusline: true } })],
    ['a new layer that defines the provider', { layers: [...installed.layers, { name: { type: 'project', dotCodexFolder: '/p/.codex' }, version: 'v', config: { mcp_servers: { 'claudinho-footer': { command: 'x' } } } }] }],
    ['a new layer that turns the feature off', { layers: [...installed.layers, { name: { type: 'project', dotCodexFolder: '/p/.codex' }, version: 'v', config: { features: { tui_extensions_statusline: false } } }] }],
    ['our entry hiding its tool', read({ mcp_servers: { 'claudinho-footer': { ...registration, disabled_tools: ['football_footer'] } }, features: { tui_extensions_statusline: true } })],
  ])('install: a read-back the next run would repair or refuse (%s) is the uncertain error', async (_label, back) => {
    const request = vi.fn().mockResolvedValueOnce(read()).mockResolvedValueOnce(ok).mockResolvedValueOnce(back);
    await expect(configureCodex({}, registration, request)).rejects.toThrow(/another setup may have run at the same time/);
  });
  it('install: a read-back that fails is the uncertain error', async () => {
    const request = vi.fn().mockResolvedValueOnce(read()).mockResolvedValueOnce(ok).mockRejectedValueOnce(new Error('Codex exited'));
    await expect(configureCodex({}, registration, request)).rejects.toThrow(/another setup may have run at the same time/);
  });
  it('remove: the uncertain error when another copy of Claudinho wrote the entry again meanwhile', async () => {
    const theirs = read({ mcp_servers: { 'claudinho-footer': { ...registration, command: '/old/bin/node', args: ['/old/cli/dist/codex-footer.js'] } } });
    const request = vi.fn().mockResolvedValueOnce(installed).mockResolvedValueOnce(ok).mockResolvedValueOnce(theirs);
    await expect(configureCodex({ remove: true }, registration, request)).rejects.toThrow(/another setup may have run at the same time/);
  });
  it('remove: success when the read-back shows no entry, or one that is not ours', async () => {
    for (const back of [read(), read({ mcp_servers: { 'claudinho-footer': { command: 'somebody-else', args: [] } } })]) {
      const request = vi.fn().mockResolvedValueOnce(installed).mockResolvedValueOnce(ok).mockResolvedValueOnce(back);
      expect(await configureCodex({ remove: true }, registration, request)).toMatchObject({ action: 'written' });
    }
  });
  it('remove: the uncertain error when the read-back still shows ours', async () => {
    const request = vi.fn().mockResolvedValueOnce(installed).mockResolvedValueOnce(ok).mockResolvedValueOnce(installed);
    await expect(configureCodex({ remove: true }, registration, request)).rejects.toThrow(/another setup may have run at the same time/);
  });
  it('print --remove names the command it owns and the check before the removal', async () => {
    const request = vi.fn();
    const result = await configureCodex({ print: true, remove: true }, registration, request);
    expect(request).not.toHaveBeenCalled();
    expect(result.message).toContain(registration.command);
    expect(result.message).toContain(registration.args[0]);
    const check = result.message.indexOf('[mcp_servers.claudinho-footer]');
    expect(check).toBeGreaterThanOrEqual(0);
    expect(result.message.indexOf('delete that entry')).toBeGreaterThan(check);
  });
  it('print --remove shows the args as a list and names the ownership-checked removal first', async () => {
    const spaced = { ...registration, args: ['/opt/My Tools/codex-footer.js'] };
    const result = await configureCodex({ print: true, remove: true }, spaced, vi.fn());
    expect(result.message).toContain(JSON.stringify(spaced.args));
    const checked = result.message.indexOf('claudinho init codex --remove');
    expect(checked).toBeGreaterThanOrEqual(0);
    expect(checked).toBeLessThan(result.message.indexOf(`command = ${JSON.stringify(spaced.command)}`));
    expect(result.message.indexOf(`args = ${JSON.stringify(spaced.args)}`)).toBeLessThan(result.message.indexOf('delete that entry'));
  });
  it('print --remove checks the file removal edits, never the effective entry another layer can supply', async () => {
    const spaced = { ...registration, args: ['/opt/My Tools/codex-footer.js'] };
    const result = await configureCodex({ print: true, remove: true }, spaced, vi.fn());
    // `codex mcp remove` edits the user config ($CODEX_HOME/config.toml); `codex mcp get` shows the merged entry, which a
    // trusted project layer can supply, and its plain display joins args with spaces.
    expect(result.message).not.toMatch(/codex mcp get/);
    expect(result.message).toContain('$CODEX_HOME/config.toml');
    expect(result.message).toContain('~/.codex/config.toml');
    expect(result.message).toContain('[mcp_servers.claudinho-footer]');
    expect(result.message).toContain(`args = ${JSON.stringify(spaced.args)}`);
  });
  it('print --remove runs no Codex command: Codex 0.171 to 0.173 rewrite every server on `codex mcp remove`', async () => {
    // At rust-v0.171.0 to 0.173.0, `codex mcp remove` (and `add`) call replace_mcp_servers, whose serializer omits an
    // empty enabled_tools list: another server limited to no tools would get all of them. The step edits the file.
    const result = await configureCodex({ print: true, remove: true }, registration, vi.fn());
    expect(result.message).not.toMatch(/codex mcp/);
    expect(result.message).toContain('delete that entry');
    expect(result.message).toContain('[mcp_servers.claudinho-footer.');
    expect(result.message).toMatch(/save the file/);
  });
  it('print --remove says what to do when the table is absent or differs, and compares values, not quoting', async () => {
    const windows = { ...registration, command: 'C:\\Program Files\\nodejs\\node.exe', args: ['C:\\Users\\a\\codex-footer.js'] };
    const result = await configureCodex({ print: true, remove: true }, windows, vi.fn());
    // Codex writes a string holding a backslash as a TOML literal string: the same value, another spelling.
    expect(result.message).toMatch(/single quotes/);
    expect(result.message).toMatch(/nothing to remove/);
    expect(result.message).toMatch(/leave it/);
    expect(result.message).toContain(`command = ${JSON.stringify(windows.command)}`);
  });
  it('print --remove covers an entry in any TOML form, and never deletes up to the next table header', async () => {
    const result = await configureCodex({ print: true, remove: true }, registration, vi.fn());
    const said = String(result.message).replace(/\n#\s*/g, ' ');
    // The entry is a key: a user can have rewritten the table setup writes as an inline table or as dotted keys, and
    // "nothing to remove" is said of the key, in every form, never of the table alone.
    expect(said).toMatch(/key claudinho-footer under mcp_servers/);
    expect(said).toMatch(/inline table/);
    expect(said).toMatch(/dotted keys/);
    expect(said).toMatch(/no such entry in any form, there is nothing to remove/);
    // The entry whole, in each form: a header or an empty inline table left behind is still an entry, not ours.
    expect(said).toMatch(/the table with its header/);
    expect(said).toMatch(/the whole inline assignment/);
    expect(said).toMatch(/every claudinho-footer dotted key/);
    // A sub-table can sit beside any of the forms (dotted keys and an env table): its removal hangs on none of them.
    expect(said).toMatch(/In every form, delete any \[mcp_servers\.claudinho-footer\.…\] or \[\[mcp_servers\.claudinho-footer\.…\]\] table too/);
    // What follows the entry is not the entry: a comment that introduces the next table stays.
    expect(said).not.toMatch(/next table header/);
    expect(said).toMatch(/delete that entry alone, and whole: /);
    expect(said).toMatch(/Keep what follows it, a comment that introduces the next table included/);
  });
  it('the refusal of an entry setup did not write points at the file and runs no Codex command', () => {
    const entry = { ...registration, args: ['/old/install/wrapper.js'] };
    for (const remove of [false, true]) {
      let message = '';
      try { planCodexSetup(read({ mcp_servers: { 'claudinho-footer': entry } }), registration, remove); } catch (error) { message = String(error); }
      expect(message).toMatch(NOT_OURS);
      expect(message).not.toMatch(/codex mcp remove/);
      expect(message).toContain('$CODEX_HOME/config.toml');
      expect(message).toContain('[mcp_servers.claudinho-footer]');
      expect(message).toContain('the key claudinho-footer under mcp_servers');
    }
  });
  it('removal never says the feature remains enabled: it leaves the setting as it was', async () => {
    const off = read({ mcp_servers: { 'claudinho-footer': registration }, features: { tui_extensions_statusline: false } });
    const request = vi.fn().mockResolvedValueOnce(off).mockResolvedValueOnce(ok).mockResolvedValueOnce(read({ features: { tui_extensions_statusline: false } }));
    const result = await configureCodex({ remove: true }, registration, request);
    expect(result.message).not.toMatch(/remains enabled/);
    expect(result.message).toMatch(/feature setting/);
  });
});

/** The refusal states the rule it applied: the reply's size, the headroom setup keeps and the limit it keeps it under. */
const statesTheRule = (error: unknown, bytes: number) => {
  const message = error instanceof Error ? error.message : String(error);
  expect(message).toMatch(/^Nothing was changed: /);
  expect(message).toContain(`the config Codex returned is ${Math.ceil(bytes / 1024)} KiB`);
  expect(message).toContain(`setup keeps ${WRITE_HEADROOM / 1024} KiB free under its ${REPLY_LIMIT / 1024 / 1024} MiB read limit`);
  expect(message).toContain('claudinho init codex --print prints the entry to write by hand');
  expect(message).not.toMatch(/too large/);
};

describe('the reply bound holds after a write: install writes only with headroom under it', () => {
  const ok = { status: 'ok', overriddenMetadata: null };
  /** A read whose JSON text (UTF-8 bytes) is exactly `bytes`, padded with `unit` in an unrelated user key. */
  const sized = (bytes: number, unit = 'x', config: Record<string, unknown> = {}) => {
    const empty = Buffer.byteLength(JSON.stringify(read({ ...config, pad: '' })));
    const room = bytes - empty;
    const width = Buffer.byteLength(unit);
    const reply = read({ ...config, pad: 'x'.repeat(room % width) + unit.repeat(Math.floor(room / width)) });
    expect(Buffer.byteLength(JSON.stringify(reply))).toBe(bytes);
    return reply;
  };
  const threshold = () => REPLY_LIMIT - WRITE_HEADROOM;
  it('the bound it keeps is the transport\'s, and the headroom covers a long path (measured: an install grew a 0.174.0 read by 7,339 bytes with a 90-byte config path)', () => {
    expect(REPLY_LIMIT).toBe(2 * 1024 * 1024);
    expect(WRITE_HEADROOM).toBeGreaterThanOrEqual(128 * 1024);
    expect(WRITE_HEADROOM).toBeLessThan(REPLY_LIMIT / 4);
  });
  it('writes when the reply it planned from is exactly at the threshold', async () => {
    const request = vi.fn().mockResolvedValueOnce(sized(threshold())).mockResolvedValueOnce(ok).mockResolvedValueOnce(installed);
    expect(await configureCodex({}, registration, request)).toMatchObject({ action: 'written' });
    expect(request.mock.calls[1]?.[0]).toBe('config/batchWrite');
  });
  it.each([
    ['one byte over', 'x', 1],
    ['over in bytes though not in characters', '\u00e9', 2],
  ])('refuses before writing, naming the manual steps, when the reply is %s', async (_label, unit, step) => {
    const reply = sized(threshold() + step, unit);
    expect(JSON.stringify(reply).length).toBeLessThan(unit === 'x' ? Infinity : threshold());
    const request = vi.fn().mockResolvedValueOnce(reply);
    await expect(configureCodex({}, registration, request)).rejects.toThrow(/claudinho init codex --print/);
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('refuses with its own message: nothing was changed, never the uncertain or the transport error', async () => {
    const request = vi.fn().mockResolvedValueOnce(sized(threshold() + 1));
    const error = await configureCodex({}, registration, request).catch((e: Error) => e);
    expect(String(error)).toMatch(/[Nn]othing was changed|[Nn]o changes were (made|requested)/);
    expect(String(error)).not.toMatch(/another setup may have run|exceeded the setup limit/);
  });
  it('names the headroom rule it applied, with the reply\'s size (the README\'s rule, not "too large to read back")', async () => {
    const bytes = threshold() + 1;
    const request = vi.fn().mockResolvedValueOnce(sized(bytes));
    statesTheRule(await configureCodex({}, registration, request).catch((e: Error) => e), bytes);
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('refuses a repair over the threshold with the same rule, though re-enabling the entry would not grow the config', async () => {
    const bytes = threshold() + 1;
    const off = sized(bytes, 'x', { mcp_servers: { 'claudinho-footer': { ...registration, enabled: false } }, features: { tui_extensions_statusline: true } });
    const request = vi.fn().mockResolvedValueOnce(off);
    statesTheRule(await configureCodex({}, registration, request).catch((e: Error) => e), bytes);
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('asks nothing of a large config already installed: there is nothing to write', async () => {
    const big = sized(threshold() + 1, 'x', { mcp_servers: { 'claudinho-footer': registration }, features: { tui_extensions_statusline: true } });
    const request = vi.fn().mockResolvedValueOnce(big);
    expect(await configureCodex({}, registration, request)).toMatchObject({ action: 'already' });
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('removal is not held to the headroom: it only shrinks the config', async () => {
    const big = sized(threshold() + 1, 'x', { mcp_servers: { 'claudinho-footer': registration }, features: { tui_extensions_statusline: true } });
    const request = vi.fn().mockResolvedValueOnce(big).mockResolvedValueOnce(ok).mockResolvedValueOnce(read());
    expect(await configureCodex({ remove: true }, registration, request)).toMatchObject({ action: 'written' });
    expect(request.mock.calls[1]?.[0]).toBe('config/batchWrite');
  });
});

describe('the reply bound, measured as Codex sent it, and what a write that crosses it says', () => {
  const ok = { status: 'ok', overriddenMetadata: null };
  const threshold = () => REPLY_LIMIT - WRITE_HEADROOM;
  /** A reply as the transport hands it over: the result, with the bytes of its line beside it (not enumerable). */
  const wire = <T extends object>(result: T, bytes: number): T => Object.defineProperty(result, REPLY_BYTES, { value: bytes, enumerable: false });
  it('refuses before writing when the line Codex sent is over the threshold, however small its re-encoding (0.0 becomes 0)', async () => {
    const request = vi.fn().mockResolvedValueOnce(wire(read(), threshold() + 1));
    await expect(configureCodex({}, registration, request)).rejects.toThrow(/claudinho init codex --print/);
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('states the size of the line Codex sent, as the transport counted it, never a re-encoding of the result', async () => {
    // Another KiB than the threshold's first refused size, and a result whose re-encoding is under 1 KiB.
    const bytes = threshold() + 10_000;
    const reply = wire(read(), bytes);
    expect(Buffer.byteLength(JSON.stringify(reply))).toBeLessThan(1024);
    const request = vi.fn().mockResolvedValueOnce(reply);
    statesTheRule(await configureCodex({}, registration, request).catch((e: Error) => e), bytes);
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('writes when the line Codex sent is at the threshold, whatever its re-encoding measures', async () => {
    const big = read({ pad: 'x'.repeat(threshold()) });
    expect(Buffer.byteLength(JSON.stringify(big))).toBeGreaterThan(threshold());
    const request = vi.fn().mockResolvedValueOnce(wire(big, threshold())).mockResolvedValueOnce(ok).mockResolvedValueOnce(installed);
    expect(await configureCodex({}, registration, request)).toMatchObject({ action: 'written' });
    expect(request.mock.calls[1]?.[0]).toBe('config/batchWrite');
  });
  it.each([
    ['install', {}, () => read()],
    ['removal', { remove: true }, () => installed],
  ])('%s: a read-back over the limit says so and names the manual steps, never "another setup may have run"', async (_label, opts, first) => {
    const request = vi.fn().mockResolvedValueOnce(first()).mockResolvedValueOnce(ok).mockRejectedValueOnce(new ReplyTooLarge());
    const error = await configureCodex(opts, registration, request).catch((e: Error) => e);
    expect(String(error)).toMatch(/too large/);
    expect(String(error)).toMatch(/claudinho init codex --print\b/);
    expect(String(error)).toMatch(/--print --remove/);
    expect(String(error)).not.toMatch(/another setup may have run/);
  });
});

describe('initCodex: the Codex it talks to, and when it talks to none', () => {
  const session = (userAgent: unknown) => ({ info: { userAgent }, request: vi.fn().mockResolvedValue(installedHere()), close: vi.fn(async () => {}) });
  const installedHere = () => read({ mcp_servers: { 'claudinho-footer': codexRegistration() }, features: { tui_extensions_statusline: true } });
  beforeEach(() => { rpc.open.mockReset(); });

  it('print never opens Codex', async () => {
    rpc.open.mockImplementation(async () => { throw new Error('no codex on PATH'); });
    for (const remove of [false, true]) expect(await initCodex({ print: true, remove })).toMatchObject({ action: 'printed' });
    expect(rpc.open).not.toHaveBeenCalled();
  });
  it.each([
    'codex_cli_rs/0.171.0 (Mac OS 27.2.0; arm64) xterm (claudinho-setup; 0.15.0)',
    'codex_cli_rs/0.174.0 (Mac OS 27.2.0; arm64)',
    'codex_cli_rs/1.0.0',
    'codex_cli_rs/0.172.0-alpha.1 (Mac OS 27.2.0; arm64)',
    // Codex 0.174.0's real reply when started from Codex Desktop (its originator override, a name with a space).
    'Codex Desktop/0.174.0 (Mac OS 27.2.1; arm64) unknown (claudinho-setup; 0.0.0)',
    'codex_vscode/0.174.0 (Mac OS 27.2.1; arm64)',
  ])('installs with %j', async (userAgent) => {
    const s = session(userAgent); rpc.open.mockResolvedValue(s);
    expect(await initCodex({})).toMatchObject({ action: 'already' });
    expect(s.close).toHaveBeenCalledTimes(1);
  });
  it.each([
    'codex_cli_rs/0.170.9 (Mac OS 27.2.0; arm64)',
    'codex_cli_rs/0.99.0',
    'codex_cli_rs/0.171.0-alpha.2 (Mac OS 27.2.0; arm64)',
    'Codex Desktop/0.170.9 (Mac OS 27.2.1; arm64) unknown (claudinho-setup; 0.0.0)',
    'Codex Desktop/0.171.0-alpha.2 (Mac OS 27.2.1; arm64)',
    // Codex names the terminal after the platform, with its own slash (measured on 0.174.0 with TERM_PROGRAM set):
    // the version is the one after the FIRST slash, never the terminal's.
    'codex_cli_rs/0.170.9 (Mac OS 27.2.0; arm64) iTerm.app/3.5.11 (claudinho-setup; 0.0.0)',
    'Codex Desktop/0.170.9 (Mac OS 27.2.1; arm64) vscode/1.106.0 (claudinho-setup; 0.0.0)',
  ])('refuses an older Codex (%j), naming 0.171.0, and asks it nothing', async (userAgent) => {
    const s = session(userAgent); rpc.open.mockResolvedValue(s);
    // Read as older, never as unreadable (that message names 0.171.0 too).
    await expect(initCodex({})).rejects.toThrow(/has no custom status line.*0\.171\.0/);
    expect(s.request).not.toHaveBeenCalled();
    expect(s.close).toHaveBeenCalledTimes(1);
  });
  it.each([undefined, '', 'codex', 'codex_cli_rs/x.y.z', 5, 'Codex Desktop', 'Codex Desktop/x.y.z', '/0.174.0', 'Codex\nDesktop/0.174.0', 'Codex\rDesktop/0.174.0', 'codex_cli_rs/0.174.0x (Mac OS 27.2.0; arm64)'])('refuses a version it cannot read (%j)', async (userAgent) => {
    const s = session(userAgent); rpc.open.mockResolvedValue(s);
    await expect(initCodex({})).rejects.toThrow(/version/i);
    expect(s.request).not.toHaveBeenCalled();
  });
  it('removal asks no version', async () => {
    const s = session('codex_cli_rs/0.100.0');
    s.request.mockResolvedValueOnce(read());
    rpc.open.mockResolvedValue(s);
    expect(await initCodex({ remove: true })).toMatchObject({ action: 'already' });
  });
});
