import { describe, expect, it, vi } from 'vitest';
import { CODEX_ENV, planCodexSetup, configureCodex, codexSnippet } from '../src/codex/setup';

const registration = { command: '/node', args: ['/installed/cli/dist/codex-footer.js'], env_vars: CODEX_ENV, enabled: true };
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
  it('refuses a name collision or changed executable, including removal', () => {
    for (const remove of [false, true]) {
      for (const entry of [{ command: 'other', args: [] }, { ...registration, args: ['/old/install/codex-footer.js'] }]) {
        expect(() => planCodexSetup(read({ mcp_servers: { 'claudinho-footer': entry } }), registration, remove)).toThrow(/different command/);
      }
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

describe('Codex setup RPC result handling', () => {
  it('prints without opening Codex and uses one versioned atomic write otherwise', async () => {
    const request = vi.fn().mockResolvedValueOnce(read()).mockResolvedValueOnce({ status: 'ok', overriddenMetadata: null });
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
