/**
 * An installed Claudinho: the question `claudinho doctor` asks it, its version, and the name its package has. A real program is started each time,
 * as each installer leaves one, in folders of any name: what it says decides, and nothing it does keeps doctor waiting.
 */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('node:child_process', async (original) => {
  const real = await original<typeof import('node:child_process')>();
  return { ...real, spawn: vi.fn(real.spawn) };
});
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { askFooter, askSetup, askVersion, CLI_PACKAGE, installAgain, packageName } from '../src/installed';

const WIN = process.platform === 'win32';
const PATHS = [...(process.env.PATH ?? '').split(delimiter), dirname(process.execPath)];
let root: string;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'cinstalled-')));
});
afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

/** A `claudinho` in a folder, which runs this script with Node. */
function installed(script: string, folder = 'bin'): string {
  const dir = join(root, folder);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'main.cjs'), script);
  const path = join(dir, WIN ? 'claudinho.cmd' : 'claudinho');
  writeFileSync(path, WIN ? '@node "%~dp0\\main.cjs" %*\r\n' : `#!/bin/sh\nexec node '${join(dir, 'main.cjs').replaceAll("'", "'\\''")}' "$@"\n`);
  chmodSync(path, 0o755);
  return path;
}
const ask = (path: string, timeout?: number) => askVersion(path, [dirname(path), ...PATHS], { timeout });

describe('askFooter', () => {
  /** A footer's server, and the program beside it. */
  const footer = (script: string, program = "console.log('0.18.0')"): string => {
    const path = join(root, 'codex-footer.js');
    writeFileSync(join(root, 'package.json'), '{"name":"@claudinho/cli"}');
    writeFileSync(path, script);
    writeFileSync(join(root, 'index.js'), program);
    return path;
  };
  const says = (server: unknown) => `console.log(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { serverInfo: ${JSON.stringify(server)} } }));`;
  const GOOD = says({ name: 'claudinho-footer', version: '0.17.0' });
  const ALONE = "process.argv.length === 2 && !process.env.NODE_OPTIONS && process.env.PATH === '/only'";
  it('asks its server for its name, and the program beside it for its version, each as Codex starts it, and no more', async () => {
    vi.stubEnv('NODE_OPTIONS', '--no-warnings');
    const script = footer(`let said = ''; process.stdin.on('data', (d) => { said += d; }).on('end', () => {
      const { method, id, params } = JSON.parse(said);
      if (method === 'initialize' && id === 1 && typeof params.protocolVersion === 'string' && said.split('\\n').length === 2 && ${ALONE}) ${GOOD}
    });`, `if (process.argv.splice(2).join() === '--version' && ${ALONE}) console.log('0.18.0')`);
    expect(await askFooter(process.execPath, script, ['/only'])).toEqual({ version: '0.18.0' });
    vi.unstubAllEnvs();
  });
  it.each([
    ['an empty server', ''],
    ["another's", says({ name: 'other', version: '0.18.0' })],
    ['no version', says({ name: 'claudinho-footer', version: 'x y' })],
    ['no name', says(null)],
    ['no answer of a server', "console.log('0.18.0')"],
    ['one that fails after it', `${GOOD} process.exit(1)`],
    ['an empty program', GOOD, ''],
    ['a program that fails', GOOD, 'process.exit(1)'],
    ['a program without a part', GOOD, "require('./gone.js')"],
  ])('has failed: %s', async (_what, server, program?: string) => {
    expect(await askFooter(process.execPath, footer(server, program), PATHS)).toBe('failed');
  });
  it('has failed with no program beside its server, or no Node', async () => {
    const script = footer(GOOD);
    expect(await askFooter(join(root, 'gone'), script, PATHS)).toBe('failed');
    rmSync(join(root, 'index.js'));
    expect(await askFooter(process.execPath, script, PATHS)).toBe('failed');
  });
  it.runIf(!WIN)('the program is the one beside the file a link leads to, as Node finds it', async () => {
    const link = join(root, 'bin', 'dist', 'codex-footer.js');
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(footer(GOOD), link);
    expect(await askFooter(process.execPath, link, PATHS)).toEqual({ version: '0.18.0' });
  });
  it('one that ended before it read what it was told ends nothing else', async () => {
    const [server, program] = [0, 1].map(() => Object.assign(new EventEmitter(), { kill: vi.fn(), stdin: new PassThrough(), stdout: new PassThrough() }));
    vi.mocked(spawn).mockReturnValueOnce(server as never).mockReturnValueOnce(program as never);
    const answer = askFooter('/node', '/x/dist/codex-footer.js', []);
    server?.stdin.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }));
    for (const child of [server, program]) child?.emit('close', 1);
    expect(await answer).toBe('failed');
  });
  it('is unknown where one of the two says nothing in time, unless the other failed', async () => {
    const SILENT = 'setInterval(() => {}, 1000)';
    expect(await askFooter(process.execPath, footer(SILENT), PATHS, 1000)).toBe('unknown');
    expect(await askFooter(process.execPath, footer(GOOD, SILENT), PATHS, 1000)).toBe('unknown');
    expect(await askFooter(process.execPath, footer(SILENT, ''), PATHS, 4000)).toBe('failed');
  }, 20_000);
});

describe('installAgain', () => {
  it.each([
    ['.volta/tools/image/packages/@claudinho/cli/lib/node_modules/@claudinho/cli/dist', 'volta install @claudinho/cli@latest'],
    ['.volta/tools/image/node/24.1.0/lib/node_modules/@claudinho/cli/dist', 'npm i -g @claudinho/cli@latest'],
    ['.nvm/versions/node/v24/lib/node_modules/@claudinho/cli/dist', 'npm i -g @claudinho/cli@latest'],
    ['code/claudinho/packages/cli/dist', undefined],
  ])('%s', (folder, command) => {
    expect(installAgain(join(root, folder))).toBe(command);
  });
});

describe('askSetup', () => {
  it('asks the installed one for the entry it would write, however it was installed; one that refuses has none', async () => {
    const setup = (script: string) => askSetup(installed(script), PATHS);
    const PRINTS = "console.log('[features]\\ntui_extensions_statusline = true\\n\\n[mcp_servers.claudinho-footer]\\ncommand = 1')";
    expect(await setup(`if (process.argv.slice(2).join(' ') === 'init codex --print') ${PRINTS}`)).toEqual({ version: 'printed' });
    for (const script of ['process.exit(1)', `${PRINTS}; process.exitCode = 1`, "console.log('no')", '']) expect(await setup(script), script).toBe('failed');
  });
});

describe('askVersion', () => {
  it('asks for the version alone, and reads it', async () => {
    expect(await ask(installed("console.log(process.argv.slice(2).join(' ') === '--version' ? '0.11.2' : '9.9.9')"))).toEqual({ version: '0.11.2' });
    expect(await ask(installed("console.log('0.20.0-rc.1')"))).toEqual({ version: '0.20.0-rc.1' });
    expect(await ask(installed("process.stdout.write('0.19.0')"))).toEqual({ version: '0.19.0' });
    // Its environment is this one's: Volta finds what it runs by it.
    vi.stubEnv('VOLTA_HOME', root);
    expect(await ask(installed("console.log(process.env.VOLTA_HOME ? '0.19.0' : '')"))).toEqual({ version: '0.19.0' });
    vi.unstubAllEnvs();
    expect(await ask(installed("console.log('0.11.2'); console.log('0.19.0')"))).toEqual({ version: '0.19.0' });
    expect(await ask(installed("console.log('a wrapper says hello'); console.log('0.19.0')"))).toEqual({ version: '0.19.0' });
  });
  it.each(['a b', '100%Dev', '%PATH%', 'Apps$', "o'neil", 'a&b', 'a(x)', 'a^b!'])('in a folder named %s', async (folder) => {
    expect(await ask(installed("console.log('0.19.0')", folder))).toEqual({ version: '0.19.0' });
  });
  it('a script is run with the Node named, and the variables it is given', async () => {
    const folder = join(root, "a %b' &c");
    mkdirSync(folder);
    const script = join(folder, 'index.cjs');
    writeFileSync(script, "console.log(process.argv[2] === '--version' && process.env.CLAUDINHO_TEAM === 'own' && !process.env.NODE_OPTIONS ? '0.19.0' : '9.9.9')");
    vi.stubEnv('NODE_OPTIONS', '--no-warnings');
    const node = process.execPath;
    expect(await askVersion(script, PATHS, { node })).toEqual({ version: '9.9.9' });
    const { NODE_OPTIONS: _, ...env } = process.env;
    expect(await askVersion(script, PATHS, { node, env: { ...env, CLAUDINHO_TEAM: 'own' } })).toEqual({ version: '0.19.0' });
    vi.unstubAllEnvs();
    expect(await askVersion(join(folder, 'gone.js'), PATHS, { node })).toBe('failed');
  });
  it('measured by its shell, it writes no file: Node hands that variable on to what it starts, given or not', async () => {
    const script = join(root, 'index.cjs');
    writeFileSync(script, "console.log('0.19.0')");
    const folder = join(root, 'coverage');
    vi.stubEnv('NODE_V8_COVERAGE', folder);
    const { NODE_V8_COVERAGE: _, ...env } = process.env;
    for (const given of [undefined, env]) expect(await askVersion(script, PATHS, { node: process.execPath, env: given })).toEqual({ version: '0.19.0' });
    expect(await ask(installed("console.log('0.19.0')"))).toEqual({ version: '0.19.0' });
    vi.unstubAllEnvs();
    expect(existsSync(folder)).toBe(false);
  });
  it('one that ends without a version has failed: its package is gone, or it is another program', async () => {
    for (const script of ["require('./gone.cjs')", 'process.exit(1)', '', "console.log('hello')", "console.log('version 1')", "console.log('node 22.1.0')", "console.error('0.19.0')", "console.log('0.19.0'); process.exitCode = 3"]) expect(await ask(installed(script)), script).toBe('failed');
  });
  it.skipIf(WIN)('nor does one whose Node is not found, or that is nothing to run', async () => {
    const path = installed("console.log('0.19.0')");
    expect(await askVersion(path, [dirname(path)])).toBe('failed');
    writeFileSync(path, '#!/gone/node\n');
    expect(await ask(path)).toBe('failed');
    expect(await ask(join(root, 'gone'))).toBe('failed');
    chmodSync(path, 0o644);
    expect(await ask(path)).toBe('failed');
  });
  it.skipIf(WIN)('a script with no first line is run by a shell alone: it is not judged', async () => {
    const path = installed('');
    writeFileSync(path, 'echo 0.19.0\n');
    expect(['unknown', { version: '0.19.0' }]).toContainEqual(await ask(path));
  });
  it('one that does not answer in time is let go, and not judged', async () => {
    expect(await ask(installed('setInterval(() => {}, 1000)'), 300)).toBe('unknown');
  });
  it('what it writes is read up to a bound, and what it leaves running is not waited for', async () => {
    expect(await ask(installed("setInterval(() => process.stdout.write('x'.repeat(65536)), 1)"))).toBe('failed');
    // Bytes, not letters, as they came: 50,000 that are no UTF-8 are within it.
    expect(await ask(installed("process.stdout.write(Buffer.concat([Buffer.alloc(50000, 0xe9), Buffer.from('\\n0.19.0\\n')]))"))).toEqual({ version: '0.19.0' });
    expect(await ask(installed("process.stdout.write('\\u5b57'.repeat(30000) + '\\n0.19.0')"))).toBe('failed');
    expect(await ask(installed("require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], { stdio: 'inherit' }).unref(); console.log('0.19.0')"))).toEqual({ version: '0.19.0' });
  }, 15_000);
  it('what it printed can arrive after it ended; once its output is closed nothing more is waited for', async () => {
    vi.useFakeTimers();
    try {
      for (const ends of [['exit'], ['exit', 'close']]) {
        const child = Object.assign(new EventEmitter(), { kill: vi.fn(), stdout: new PassThrough() });
        vi.mocked(spawn).mockReturnValueOnce(child as never);
        const answer = askVersion('/x/claudinho', []);
        child.emit('exit', 0);
        child.stdout.write('0.19.0\n');
        await vi.advanceTimersByTimeAsync(0);
        if (ends.includes('close')) child.emit('close', 0);
        else await vi.advanceTimersByTimeAsync(1000);
        expect(await answer).toEqual({ version: '0.19.0' });
        expect(vi.getTimerCount(), 'nothing keeps doctor open').toBe(0);
      }
    } finally {
      vi.useRealTimers();
    }
  });
  it.skipIf(WIN)('one that hangs or never stops writing is stopped, its output let go of, and what it says of itself is not shown', async () => {
    vi.useFakeTimers();
    try {
      for (const ends of ['hangs', 'floods', 'exits']) {
        const child = Object.assign(new EventEmitter(), { kill: vi.fn(), stdout: new PassThrough() });
        vi.mocked(spawn).mockReturnValueOnce(child as never);
        const answer = askVersion('/x/claudinho', []);
        expect(vi.mocked(spawn).mock.lastCall?.[2]).toMatchObject({ stdio: ['ignore', 'pipe', 'ignore'] });
        if (ends === 'floods') for (const _ of [1, 2]) child.stdout.write('x'.repeat(65537));
        if (ends === 'exits') child.emit('exit', 0);
        await vi.advanceTimersByTimeAsync(ends === 'hangs' ? 5000 : 200);
        expect(await answer, ends).toBe(ends === 'hangs' ? 'unknown' : 'failed');
        expect(child.stdout.destroyed, ends).toBe(true);
        expect(child.kill, ends).toHaveBeenCalledTimes(ends === 'exits' ? 0 : 1);
        child.emit('exit', null);
        expect(vi.getTimerCount(), ends).toBe(0);
      }
    } finally {
      vi.useRealTimers();
    }
  });
  it('a system that starts no program now says nothing of this one', async () => {
    // With no file left to open, Node gives a child with no output at all; another refusal, it throws.
    const child = Object.assign(new EventEmitter(), { kill: vi.fn() });
    vi.mocked(spawn).mockReturnValueOnce(child as never);
    const answer = askVersion('/x/claudinho', []);
    child.emit('error', Object.assign(new Error('x'), { code: 'EMFILE' }));
    expect(await answer).toBe('unknown');
    const other = Object.assign(new EventEmitter(), { kill: vi.fn(), stdout: new PassThrough() });
    vi.mocked(spawn).mockReturnValueOnce(other as never);
    const refused = askVersion('/x/claudinho', []);
    other.emit('error', Object.assign(new Error('x'), { code: 'EAGAIN' }));
    expect(await refused).toBe('unknown');
    vi.mocked(spawn).mockImplementationOnce(() => {
      throw new Error('spawn UNKNOWN');
    });
    expect(await askVersion('/x/claudinho', [])).toBe('unknown');
  });
});

describe('where a package is', () => {
  it('its name is what its manifest says; a manifest that says none, or cannot be read, names nobody', () => {
    const name = (manifest?: string) => {
      const folder = mkdtempSync(join(root, 'p-'));
      if (manifest !== undefined) writeFileSync(join(folder, 'package.json'), manifest);
      return packageName(folder);
    };
    expect(name(`{"name":"${CLI_PACKAGE}"}`)).toBe(CLI_PACKAGE);
    expect(name('{"name":"another"}')).toBe('another');
    expect(name(`\uFEFF{"name":"another"}`)).toBe('another');
    for (const manifest of [undefined, 'null', '[]', '{}', '{"name":7}']) expect(name(manifest), manifest).toBeUndefined();
    // One that is there and cannot be read is nobody's, which is not the same: the folder above does not speak for it.
    for (const manifest of ['', '{', `{"name":"x","more":"${'x'.repeat(70_000)}"}`]) expect(name(manifest), manifest.slice(0, 20)).toBe('');
    mkdirSync(join(root, 'folder', 'package.json'), { recursive: true });
    expect(packageName(join(root, 'folder'))).toBe('');
    expect(CLI_PACKAGE).toBe((JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { name: string }).name);
  });
});
