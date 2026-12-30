/** Real Codex config API acceptance. Every invocation targets a disposable profile. */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = process.argv[2] ? resolve(process.argv[2]) : fileURLToPath(new URL('../../packages/cli/dist/index.js', import.meta.url));
// The real path, as setup registers it (Node resolves the entry's links; /var is /private/var on macOS). Resolved
// before the profile exists, so a missing build leaves nothing behind.
const provider = realpathSync(join(dirname(cli), 'codex-footer.js'));
const dir = mkdtempSync(join(tmpdir(), 'claudinho-codex-setup-'));
for (const name of ['codex', 'config', 'cache']) mkdirSync(join(dir, name));
const env = { ...process.env, CODEX_HOME: join(dir, 'codex'), XDG_CONFIG_HOME: join(dir, 'config'), XDG_CACHE_HOME: join(dir, 'cache'), CLAUDINHO_NO_STAR: '1', NO_COLOR: '1' };
const path = join(dir, 'codex', 'config.toml');
const initial = '# keep this comment\nmodel = "keep-this-model"\n\n[mcp_servers.other]\ncommand = "keep-this-command"\nenabled = false\n';
const run = (...args) => spawnSync(process.execPath, [cli, 'init', 'codex', ...args], { cwd: dir, env, encoding: 'utf8', timeout: 20_000 });
const runIn = (cwd, ...args) => spawnSync(process.execPath, [cli, 'init', 'codex', ...args], { cwd, env, encoding: 'utf8', timeout: 20_000 });
const ok = (...args) => { const res = run(...args); assert.equal(res.status, 0, res.stderr); return res.stdout; };
try {
  console.log(execFileSync('codex', ['--version'], { env, encoding: 'utf8' }).trim());
  writeFileSync(path, initial);
  const printed = ok('--print'); assert.match(printed, /codex-footer\.js/); assert.equal(readFileSync(path, 'utf8'), initial);
  assert.match(ok(), /configured/);
  const saved = readFileSync(path, 'utf8');
  for (const text of ['# keep this comment', 'model = "keep-this-model"', '[mcp_servers.other]', 'command = "keep-this-command"', 'tui_extensions_statusline = true', 'CLAUDINHO_COMPETITION', 'CLAUDINHO_LANG', 'XDG_CACHE_HOME']) assert.ok(saved.includes(text), text);
  assert.match(ok(), /already configured/); assert.equal(readFileSync(path, 'utf8'), saved);
  // Started from Codex Desktop, Codex names itself with a space before its version (`Codex Desktop/0.174.0 …`).
  const desktop = spawnSync(process.execPath, [cli, 'init', 'codex'], { cwd: dir, env: { ...env, CODEX_INTERNAL_ORIGINATOR_OVERRIDE: 'Codex Desktop' }, encoding: 'utf8', timeout: 20_000 });
  assert.equal(desktop.status, 0, desktop.stderr); assert.match(desktop.stdout, /already configured/); assert.equal(readFileSync(path, 'utf8'), saved);
  assert.match(ok('--remove'), /registration removed/);
  const removed = readFileSync(path, 'utf8'); assert.ok(!removed.includes('[mcp_servers.claudinho-footer]')); assert.ok(removed.includes('tui_extensions_statusline = true')); assert.ok(removed.includes('[mcp_servers.other]'));
  ok('--remove'); assert.equal(readFileSync(path, 'utf8'), removed);
  const collision = `${initial}\n[mcp_servers.claudinho-footer]\ncommand = "somebody-else"\nargs = []\n`;
  writeFileSync(path, collision);
  for (const args of [[], ['--remove']]) { const res = run(...args); assert.equal(res.status, 1); assert.match(res.stderr, /did not write/); assert.equal(readFileSync(path, 'utf8'), collision); }
  writeFileSync(path, 'not valid = [');
  assert.equal(run().status, 1); assert.equal(readFileSync(path, 'utf8'), 'not valid = [');
  // A missing file is a normal first-time install, not an unsupported layer response.
  rmSync(path); assert.match(ok(), /configured/); ok('--remove');
  // Our own entry with an env_vars object the user added: setup keeps it, appends the names it lacks.
  writeFileSync(path, `${initial}\n[mcp_servers.claudinho-footer]\ncommand = ${JSON.stringify(process.execPath)}\nargs = ${JSON.stringify([provider])}\nenv_vars = ["OTHER_SETTING", { name = "USER_SETTING", source = "local" }]\n`);
  assert.match(ok(), /configured/);
  const kept = readFileSync(path, 'utf8');
  for (const text of ['OTHER_SETTING', 'USER_SETTING', 'local', 'CLAUDINHO_COMPETITION']) assert.ok(kept.includes(text), `env_vars lost ${text}`);
  ok('--remove');
  // An entry another copy of Claudinho wrote (pnpm removed its folder at an update; another Node): this one takes it over,
  // with what the user set in it, and removes it.
  const moved = `${initial}\n[mcp_servers.claudinho-footer]\ncommand = "/gone/v22/bin/node"\nargs = ["/gone/cli/dist/codex-footer.js"]\nstartup_timeout_sec = 30\nenv_vars = ["OTHER_SETTING"]\n\n[mcp_servers.claudinho-footer.env]\nCLAUDINHO_TEAM = "ARS"\n`;
  writeFileSync(path, moved);
  assert.match(ok(), /ran another copy of Claudinho/);
  const taken = JSON.parse(execFileSync('codex', ['mcp', 'get', 'claudinho-footer', '--json'], { cwd: dir, env, encoding: 'utf8' }));
  assert.equal(taken.transport.command, process.execPath); assert.deepEqual(taken.transport.args, [provider]);
  assert.deepEqual(taken.transport.env, { CLAUDINHO_TEAM: 'ARS' }); assert.equal(taken.startup_timeout_sec, 30);
  for (const text of ['OTHER_SETTING', 'CLAUDINHO_COMPETITION', '# keep this comment', 'keep-this-command']) assert.ok(readFileSync(path, 'utf8').includes(text), text);
  const settled = readFileSync(path, 'utf8'); assert.match(ok(), /already configured/); assert.equal(readFileSync(path, 'utf8'), settled);
  writeFileSync(path, moved); ok('--remove'); assert.ok(!readFileSync(path, 'utf8').includes('claudinho-footer'));
  // Codex's editor writes a table that was inline with a header, and what stood above it inside the header's brackets:
  // nobody can read that file. An entry so written, or its variables, is taken out and written again.
  const theirsInline = '{ command = "/gone/bin/node", args = ["/gone/cli/dist/codex-footer.js"], env = { TZ = "UTC" } }';
  for (const text of [
    `[mcp_servers]\nother = { command = "keep-this-command" }\n# the footer\nclaudinho-footer = ${theirsInline}\n`,
    `developer_instructions = """\n[IMPORTANT] keep-this-command\n"""\n\nmcp_servers.claudinho-footer = ${theirsInline}\n`,
    `[mcp_servers.other]\ncommand = "keep-this-command"\n\n[mcp_servers.claudinho-footer]\ncommand = "/gone/bin/node"\nargs = ["/gone/cli/dist/codex-footer.js"]\n# mine\nenv = { TZ = "UTC" }\n`,
  ]) {
    writeFileSync(path, text); assert.match(ok(), /ran another copy/);
    const inline = JSON.parse(execFileSync('codex', ['mcp', 'get', 'claudinho-footer', '--json'], { cwd: dir, env, encoding: 'utf8' }));
    assert.equal(inline.transport.command, process.execPath); assert.deepEqual(inline.transport.env, { TZ: 'UTC' });
    assert.ok(readFileSync(path, 'utf8').includes('keep-this-command')); assert.match(ok(), /already configured/);
    writeFileSync(path, text); ok('--remove'); execFileSync('codex', ['mcp', 'list'], { cwd: dir, env });
  }
  for (const [key, text] of [['mcp_servers', '# mine\nmcp_servers = { other = { command = "keep" } }\n'], ['features', 'model = "x"\n\nfeatures = { a = true }\n']]) {
    writeFileSync(path, text); const res = run(); assert.equal(res.status, 1); assert.ok(res.stderr.includes(`[${key}]`), res.stderr); assert.equal(readFileSync(path, 'utf8'), text);
  }
  const allInline = `# mine\nmcp_servers = { claudinho-footer = ${theirsInline}, other = { command = "keep" } }\n`;
  writeFileSync(path, allInline); assert.equal(run('--remove').status, 1); assert.equal(readFileSync(path, 'utf8'), allInline);
  // A trusted project that defines claudinho-footer: setup run from it refuses and writes nothing.
  const project = realpathSync(mkdtempSync(join(dir, 'project-')));
  mkdirSync(join(project, '.codex'));
  const theirs = '[mcp_servers.claudinho-footer]\ncommand = "somebody-else"\nargs = []\n';
  writeFileSync(join(project, '.codex', 'config.toml'), theirs);
  const trusted = `${initial}\n[projects.${JSON.stringify(project)}]\ntrust_level = "trusted"\n`;
  writeFileSync(path, trusted);
  for (const args of [[], ['--remove']]) {
    const res = runIn(project, ...args);
    assert.equal(res.status, 1, res.stdout); assert.match(res.stderr, /another config layer/);
    assert.equal(readFileSync(path, 'utf8'), trusted); assert.equal(readFileSync(join(project, '.codex', 'config.toml'), 'utf8'), theirs);
  }
  // print --remove names the check before the removal, and the command it owns. The check is the user config file and
  // the removal a hand edit of it: no Codex command (0.171 to 0.173 rewrite every server on `codex mcp remove`).
  const printedRemove = ok('--print', '--remove');
  // Every printed line is a comment, so nothing runs if the steps are pasted into a shell; no Codex command is named
  // outside the two value lines (a path may hold any text: Codex reads those two back below).
  // A shell skips a line only when it starts with `#` or holds nothing but ASCII spaces and tabs: a carriage return or a
  // no-break space alone is a command to /bin/sh. The rule is checked on the printed text with each fixture appended.
  const inert = (text) => text.split('\n').every((line) => line.startsWith('#') || /^[ \t]*$/.test(line));
  assert.ok(inert(printedRemove), printedRemove);
  for (const [fixture, want] of [[' \t', true], ['\r \t', false], ['\r', false], ['\u00a0', false], ['hello', false]]) {
    assert.equal(inert(`${printedRemove}\n${fixture}\n`), want, `the shell-inert rule on ${JSON.stringify(fixture)}`);
  }
  const prose = printedRemove.split('\n').filter((line) => !/^#\s*(command|args) = /.test(line)).join('\n');
  assert.ok(!prose.includes('codex mcp'), printedRemove);
  assert.ok(printedRemove.indexOf('[mcp_servers.claudinho-footer]') >= 0 && printedRemove.indexOf('[mcp_servers.claudinho-footer]') < printedRemove.indexOf('delete that entry'), printedRemove);
  // The printed values, judged by Codex's own TOML reader: the two lines in a fresh profile read back as this
  // installation's command and args.
  const lines = printedRemove.split('\n').map((line) => line.replace(/^#\s*/, '')).filter((line) => /^(command|args) = /.test(line));
  assert.equal(lines.length, 2, printedRemove);
  const probe = realpathSync(mkdtempSync(join(dir, 'probe-')));
  mkdirSync(join(probe, 'codex'));
  writeFileSync(join(probe, 'codex', 'config.toml'), `[mcp_servers.claudinho-footer]\n${lines.join('\n')}\n`);
  const got = JSON.parse(execFileSync('codex', ['mcp', 'get', 'claudinho-footer', '--json'], { cwd: probe, env: { ...env, CODEX_HOME: join(probe, 'codex') }, encoding: 'utf8' }));
  assert.equal(got.transport.command, process.execPath); assert.deepEqual(got.transport.args, [provider]);
  console.log('ok print, native atomic setup, Codex Desktop version, comments/unrelated settings, idempotence, removal, ownership refusal, malformed config, first-time install, env_vars objects kept, the entry of another copy taken over and removed, inline tables kept readable, trusted project layer refused, print --remove (no Codex command, values read back by Codex)');
} finally { rmSync(dir, { recursive: true, force: true }); }
