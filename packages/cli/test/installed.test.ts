/**
 * The question `claudinho doctor` asks the installed Claudinho: its version. A real program is started each time,
 * as each installer leaves one, in folders of any name: what it says decides, and nothing it does keeps doctor waiting.
 */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, sep } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('node:child_process', async (original) => {
  const real = await original<typeof import('node:child_process')>();
  return { ...real, spawn: vi.fn(real.spawn) };
});
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { codexSnippet } from '../src/codex/setup';
import { askRegistration, askVersion } from '../src/installed';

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

describe('askRegistration', () => {
  const its = { command: join(sep, "a b'", 'node'), args: [join(sep, 'c "d"', 'codex-footer.js')] };
  const said = codexSnippet({ ...its, env_vars: ['TZ'], enabled: true });
  const prints = (text: string, more = '') => installed(`if (process.argv.slice(2).join(' ') === 'init codex --print') console.log(${JSON.stringify(text)});${more}`, 'a b');
  const askIt = (path: string) => askRegistration(path, [dirname(path), ...PATHS], process.env);

  it('is the Node and the file `init codex` would write there, as its preview prints them', async () => {
    expect(await askIt(prints(said))).toEqual(its);
    // Of a name JSON writes as it is, and a line on Windows.
    for (const [mark, end] of [['\u2028', '\n'], ['\u2029', '\r\n']] as const) {
      const odd = { command: join(sep, `a${mark}b`, 'node'), args: [join(sep, `c${mark}d`, 'codex-footer.js')] };
      expect(await askIt(prints(codexSnippet({ ...odd, env_vars: [], enabled: true }).replaceAll('\n', end)))).toEqual(odd);
    }
    expect(await askIt(prints(`a wrapper says command = "x"\n${said}`))).toEqual(its);
  });
  it('is asked with the variables given', async () => {
    const path = prints(said, "if (process.env.NODE_OPTIONS) process.exitCode = 1;");
    vi.stubEnv('NODE_OPTIONS', '--no-warnings');
    const { NODE_OPTIONS: _, ...env } = process.env;
    expect(await askRegistration(path, [dirname(path), ...PATHS], env)).toEqual(its);
    vi.unstubAllEnvs();
  });
  it('is not known of one that ends badly, or prints anything else', async () => {
    for (const path of [() => prints(said, 'process.exitCode = 1'), () => prints(''), () => prints(said.replace('args', 'argv')), () => prints(said.replace(/command = .*/, 'command = {')), () => prints(said.replace(/command = .*/, 'command = 7')), () => prints(said.replace(/args = .*/, 'args = "x"')), () => prints(said.replace(/args = .*/, 'args = [7]')), () => join(root, 'gone', 'claudinho')]) {
      expect(await askIt(path())).toBeUndefined();
    }
  });
});
