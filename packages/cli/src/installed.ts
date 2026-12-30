/**
 * What an installed Claudinho says of itself: its version and, where the Codex footer is to be repaired, the entry
 * `init codex` would write. It is run with one of two constant lines, and nothing else of it is read. What an installer leaves on the PATH (a link, a script that runs the program, Volta's one program for every package) is its
 * own to write and to change, so no text of it is read: the program answers for all of them.
 */
import { type ChildProcessByStdio, spawn } from 'node:child_process';
import { delimiter, dirname } from 'node:path';
import type { Readable } from 'node:stream';
import { stopProgram } from './codex/rpc';
import type { Registration } from './codex/setup';

/** The version it printed; `failed`: it does not start, or ends without one; `unknown`: nobody can tell (no answer in time). */
export type Answer = { readonly version: string } | 'failed' | 'unknown';

/** Every version has answered `--version` in a tenth of a second; a cold disk or a virus scanner takes longer. */
const TIMEOUT_MS = 5000;
/** An answer is a few lines, a wrapper's own words before it a few more. */
const MAX_BYTES = 64 * 1024;
/** After it ended, for what it printed to arrive: something it left running can hold its output open. */
const LAST_WORDS_MS = 200;
const VERSION_LINE = /^\d{1,6}\.\d{1,6}\.\d{1,6}(?:-[\w.-]{1,32})?$/;

interface How {
  /** The Node to run it with, for a script that is not run by its own first line. */
  readonly node?: string;
  /** Its variables, where they are not this program's own. */
  readonly env?: NodeJS.ProcessEnv;
  readonly timeout?: number;
}

/** What a program printed, or why nobody has it. */
type Said = { readonly text: string } | 'failed' | 'unknown';

/** Run the program at this path as a person types it, with these folders as its PATH (its Node is found there). `line` is constant text. */
function run(path: string, line: readonly string[], folders: readonly string[], { node, env: given = process.env, timeout = TIMEOUT_MS }: How = {}): Promise<Said> {
  // Windows runs a `.cmd` through its shell alone, where a path would be read again (`%`, `&`): the constant text
  // `claudinho` and its line enter it, and the program's folder comes first, before the folder this runs in.
  const shell = process.platform === 'win32' && node === undefined;
  // Of two spellings of PATH there, Node hands on the first by its letters, which is this one. A shell's coverage
  // folder it hands on to every child, which would write in it, unless it is named here as none.
  const env: NodeJS.ProcessEnv = { ...given, PATH: (shell ? [dirname(path), ...folders] : folders).join(delimiter), NODE_V8_COVERAGE: undefined, ...(shell ? { NoDefaultCurrentDirectoryInExePath: '1' } : {}) };
  const [command, args] = node === undefined ? [shell ? 'claudinho' : path, line] : [node, [path, ...line]];
  return new Promise((resolve) => {
    let child: ChildProcessByStdio<null, Readable, null>;
    try {
      child = spawn(command, args, { env, shell, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      // The system would not start it now, or not in this form: that says nothing of the program.
      resolve('unknown');
      return;
    }
    const said: Buffer[] = [];
    let bytes = 0;
    let settled = false;
    let lastWords: ReturnType<typeof setTimeout> | undefined;
    const settle = (answer: Said): void => {
      settled = true;
      clearTimeout(limit);
      clearTimeout(lastWords);
      resolve(answer);
    };
    const stop = (answer: Said): void => {
      settle(answer);
      stopProgram(child);
    };
    const limit = setTimeout(() => stop('unknown'), timeout);
    child.on('error', ({ code }: NodeJS.ErrnoException) => settle(code === 'ENOENT' || code === 'EACCES' ? 'failed' : 'unknown'));
    // Node gives a child without pipes where the system had no file left to open.
    if (!child.stdout) {
      settle('unknown');
      return;
    }
    child.stdout.on('data', (chunk: Buffer) => {
      said.push(chunk);
      bytes += chunk.length;
      if (bytes > MAX_BYTES) stop('failed');
    });
    const judge = (code: number | null): void => {
      settle(code === 0 ? { text: Buffer.concat(said).toString('utf8') } : 'failed');
      child.stdout.destroy();
    };
    child.on('close', judge);
    child.on('exit', (code) => {
      if (!settled) lastWords = setTimeout(() => judge(code), LAST_WORDS_MS);
    });
  });
}

/** Its version: the same `claudinho --version` a person types, which reads no setting, asks no one and writes nothing. */
export async function askVersion(path: string, folders: readonly string[], how?: How): Promise<Answer> {
  const said = await run(path, ['--version'], folders, how);
  if (typeof said === 'string') return said;
  const version = said.text.split(/\r?\n/).filter((line) => VERSION_LINE.test(line)).at(-1);
  return version === undefined ? 'failed' : { version };
}

/**
 * The Node and the file its `init codex` would register, by its preview, which starts no Codex and writes nothing
 * (`codexSnippet`). Only the program knows them: a launcher chooses its package, and the PATH its Node.
 */
export async function askRegistration(path: string, folders: readonly string[], env: NodeJS.ProcessEnv): Promise<Pick<Registration, 'command' | 'args'> | undefined> {
  const said = await run(path, ['init', 'codex', '--print'], folders, { env });
  if (typeof said === 'string') return undefined;
  const lines = said.text.split(/\r?\n/);
  const value = (key: string): unknown => JSON.parse(lines.find((line) => line.startsWith(`${key} = `))?.slice(key.length + 3) ?? 'null');
  try {
    const [command, args] = [value('command'), value('args')];
    return typeof command === 'string' && Array.isArray(args) && args.every((arg) => typeof arg === 'string') ? { command, args } : undefined;
  } catch {
    return undefined;
  }
}
