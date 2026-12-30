/**
 * What an installed Claudinho says its version is: it is run with `--version`, and nothing else of it is read. What an
 * installer leaves on the PATH (a link, a script that runs the program, Volta's one program for every package) is its
 * own to write and to change, so no text of it is read: the program answers for all of them.
 */
import { type ChildProcessByStdio, spawn } from 'node:child_process';
import { delimiter, dirname } from 'node:path';
import type { Readable } from 'node:stream';
import { stopProgram } from './codex/rpc';

/** The version it printed; `failed`: it does not start, or ends without one; `unknown`: nobody can tell (no answer in time). */
export type Answer = { readonly version: string } | 'failed' | 'unknown';

/** Every version has answered `--version` in a tenth of a second; a cold disk or a virus scanner takes longer. */
const TIMEOUT_MS = 5000;
/** A version is one line, a wrapper's own words before it a few more. */
const MAX_BYTES = 64 * 1024;
/** After it ended, for what it printed to arrive: something it left running can hold its output open. */
const LAST_WORDS_MS = 200;
/** Its file, its Node or the folder it starts in is gone, is none, or may not be used. */
const CANNOT_START = ['ENOENT', 'EACCES', 'ENOTDIR'];
/** Any other error is the system's, which would not start it now, or not in this form: it says nothing of the program. */
const refusal = (error: unknown): Answer => (CANNOT_START.includes(String((error as NodeJS.ErrnoException).code)) ? 'failed' : 'unknown');
const VERSION_LINE = /^\d{1,6}\.\d{1,6}\.\d{1,6}(?:-[\w.-]{1,32})?$/;

interface How {
  /** The Node to run it with, for a script that is not run by its own first line. */
  readonly node?: string;
  /** The folder it starts in and its variables, where they are not this program's own. */
  readonly cwd?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly timeout?: number;
}

/**
 * Ask the program at this path for its version, with these folders as its PATH (its Node is found there). It is the
 * same `claudinho --version` a person types: it reads no setting, asks no one and writes nothing.
 */
export function askVersion(path: string, folders: readonly string[], { node, cwd, env: given = process.env, timeout = TIMEOUT_MS }: How = {}): Promise<Answer> {
  // Windows runs a `.cmd` through its shell alone, where a path would be read again (`%`, `&`): the constant text
  // `claudinho --version` enters it, and the program's folder comes first, before the folder this runs in.
  const shell = process.platform === 'win32' && node === undefined;
  // Of two spellings of PATH there, Node hands on the first by its letters, which is this one.
  const env: NodeJS.ProcessEnv = { ...given, PATH: (shell ? [dirname(path), ...folders] : folders).join(delimiter), ...(shell ? { NoDefaultCurrentDirectoryInExePath: '1' } : {}) };
  const [command, args] = node === undefined ? [shell ? 'claudinho' : path, ['--version']] : [node, [path, '--version']];
  return new Promise((resolve) => {
    let child: ChildProcessByStdio<null, Readable, null>;
    try {
      child = spawn(command, args, { cwd, env, shell, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    } catch (error) {
      resolve(refusal(error));
      return;
    }
    const said: Buffer[] = [];
    let bytes = 0;
    let settled = false;
    let lastWords: ReturnType<typeof setTimeout> | undefined;
    const settle = (answer: Answer): void => {
      settled = true;
      clearTimeout(limit);
      clearTimeout(lastWords);
      resolve(answer);
    };
    const stop = (answer: Answer): void => {
      settle(answer);
      stopProgram(child);
    };
    const limit = setTimeout(() => stop('unknown'), timeout);
    child.on('error', (error) => settle(refusal(error)));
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
      const version = Buffer.concat(said).toString('utf8').split(/\r?\n/).filter((line) => VERSION_LINE.test(line)).at(-1);
      settle(code === 0 && version !== undefined ? { version } : 'failed');
      child.stdout.destroy();
    };
    child.on('close', judge);
    child.on('exit', (code) => {
      if (!settled) lastWords = setTimeout(() => judge(code), LAST_WORDS_MS);
    });
  });
}
