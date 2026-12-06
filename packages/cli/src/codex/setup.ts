import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import type { InitResult } from '../install';
import { openCodexRpc, type CodexRequest } from './rpc';

export const CODEX_ENV = [
  'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'APPDATA', 'LOCALAPPDATA', 'USERPROFILE',
  'CLAUDINHO_COMPETITION', 'CLAUDINHO_TEAM', 'CLAUDINHO_LANG', 'CLAUDINHO_TZ',
  'CLAUDINHO_SOURCE', 'CLAUDINHO_FLAGS', 'CLAUDINHO_COMPACT', 'CLAUDINHO_MAX',
  'CLAUDINHO_FLAVOR', 'CLAUDINHO_MARKETS',
  'LANG', 'LC_ALL', 'LC_MESSAGES', 'TZ', 'TERM_PROGRAM',
];
export interface Registration { command: string; args: string[]; env_vars: string[]; enabled: boolean }
interface Edit { keyPath: string; value: unknown; mergeStrategy: 'replace' }
interface SetupPlan { filePath: string; expectedVersion: string; edits: Edit[] }
export interface CodexSetupOptions { print?: boolean; remove?: boolean }
type Obj = Record<string, unknown>;
const obj = (x: unknown): Obj => x !== null && typeof x === 'object' && !Array.isArray(x) ? x as Obj : {};
const PROVIDER_KEY = 'mcp_servers.claudinho-footer';
const FEATURE_KEY = 'features.tui_extensions_statusline';
const steps = 'Restart Codex, then /statusline → Choose a status line provider → Claudinho. To switch back, choose Default status line.';

export function codexRegistration(): Registration {
  // tsup emits the setup code beside both entrypoints, including shared chunks.
  return { command: process.execPath, args: [fileURLToPath(new URL('./codex-footer.js', import.meta.url))], env_vars: [...CODEX_ENV], enabled: true };
}

/** Printed configuration is for review/manual merging; normal setup uses Codex's TOML editor. */
export function codexSnippet(registration: Registration): string {
  return ['[features]', 'tui_extensions_statusline = true', '', '[mcp_servers.claudinho-footer]',
    `command = ${JSON.stringify(registration.command)}`, `args = ${JSON.stringify(registration.args)}`,
    `env_vars = ${JSON.stringify(registration.env_vars)}`, 'enabled = true'].join('\n');
}

/** Only the versioned base-user layer is edited. Never take ownership by name alone. */
export function planCodexSetup(reply: unknown, registration: Registration, remove = false): SetupPlan {
  const layers = obj(reply).layers;
  if (!Array.isArray(layers)) throw new Error('Unsupported Codex config response. Update Codex and retry.');
  const users = layers.filter((x) => obj(obj(x).name).type === 'user' && obj(obj(x).name).profile == null);
  if (users.length !== 1) throw new Error('Could not identify the base user config. Update Codex and retry.');
  const user = obj(users[0]);
  const filePath = obj(user.name).file;
  if (typeof filePath !== 'string' || typeof user.version !== 'string' || !user.version || !user.config || typeof user.config !== 'object' || Array.isArray(user.config) || user.disabledReason) {
    throw new Error('Unreadable or disabled Codex user config. Fix it with Codex before retrying.');
  }
  for (const raw of layers) {
    const layer = obj(raw);
    if (raw === users[0] || layer.disabledReason) continue;
    const config = obj(layer.config);
    if (obj(config.mcp_servers)['claudinho-footer'] !== undefined || obj(config.features).tui_extensions_statusline === false) {
      throw new Error('Claudinho footer is controlled by another config layer. Review that layer in Codex before setup.');
    }
  }
  const config = obj(user.config);
  const raw = obj(config.mcp_servers)['claudinho-footer'];
  const existing = obj(raw);
  if (raw !== undefined && (existing.command !== registration.command || JSON.stringify(existing.args) !== JSON.stringify(registration.args))) {
    throw new Error('Codex already has a claudinho-footer with a different command. Inspect it with codex mcp get claudinho-footer; remove it with codex mcp remove claudinho-footer only if you intend to replace it, then retry.');
  }
  const edits: Edit[] = [];
  if (remove) {
    if (raw !== undefined) edits.push({ keyPath: PROVIDER_KEY, value: null, mergeStrategy: 'replace' });
  } else {
    const envVars = Array.isArray(existing.env_vars) && existing.env_vars.every((x) => typeof x === 'string') ? existing.env_vars as string[] : [];
    const next = { ...existing, ...registration, env_vars: [...new Set([...envVars, ...registration.env_vars])] };
    if (!isDeepStrictEqual(existing, next)) edits.push({ keyPath: PROVIDER_KEY, value: next, mergeStrategy: 'replace' });
    if (obj(config.features).tui_extensions_statusline !== true) edits.push({ keyPath: FEATURE_KEY, value: true, mergeStrategy: 'replace' });
  }
  return { filePath, expectedVersion: user.version, edits };
}

export async function configureCodex(opts: CodexSetupOptions, registration: Registration, request: CodexRequest): Promise<InitResult> {
  if (opts.print) return { action: 'printed', path: '', message: opts.remove ? 'codex mcp remove claudinho-footer' : codexSnippet(registration) };
  const plan = planCodexSetup(await request('config/read', { includeLayers: true }), registration, opts.remove);
  if (plan.edits.length) {
    const result = obj(await request('config/batchWrite', { ...plan, reloadUserConfig: false }));
    if (result.status !== 'ok' || result.overriddenMetadata != null) {
      throw new Error('Codex did not confirm an effective config update. Settings may have been saved but overridden; inspect Codex configuration before retrying.');
    }
  }
  return { action: plan.edits.length ? 'written' : 'already', path: plan.filePath,
    message: opts.remove
      ? 'Claudinho footer registration removed (or already absent). Choose Default status line in Codex and restart. The shared custom-statusline feature remains enabled.'
      : `Claudinho footer ${plan.edits.length ? 'configured' : 'already configured'}. ${steps}` };
}

export async function initCodex(opts: CodexSetupOptions) {
  const registration = codexRegistration();
  if (opts.print) return configureCodex(opts, registration, async () => { throw new Error('Print mode must not call Codex'); });
  const rpc = await openCodexRpc();
  try { return await configureCodex(opts, registration, rpc.request); }
  finally { await rpc.close(); }
}
