/**
 * An installed Claudinho: its version, as it says it, and what its folder tells. It is run with one constant line, and
 * nothing else of it is read. What an installer leaves on the PATH (a link, a script that runs the program, Volta's one
 * program for every package) is its own to write and to change, so no text of it is read: the program answers for all
 * of them.
 */
import { type ChildProcessByStdio, spawn } from 'node:child_process';
import { delimiter, dirname, join } from 'node:path';
import type { Readable } from 'node:stream';
import { stopProgram } from './codex/rpc';
import { readSmallFile } from './paths';

/** The name of the package this program is. */
export const CLI_PACKAGE = '@claudinho/cli';
/** A manifest of ours is a few KiB. */
const MAX_MANIFEST_BYTES = 64 * 1024;

/** The name of the package in a folder, by its manifest; undefined where none says one. */
export function packageName(folder: string): string | undefined {
  try {
    const manifest = JSON.parse(readSmallFile(join(folder, 'package.json'), MAX_MANIFEST_BYTES)?.toString('utf8') ?? 'null') as { name?: unknown } | null;
    return typeof manifest?.name === 'string' ? manifest.name : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether a path is in the folder where npx, pnpm's `dlx` (one named by a hash), Yarn's (by a process, in one named by
 * a number) or bunx (by a user) puts a package to run it once: it may be gone afterwards.
 */
export const isTemporary = (path: string): boolean => /[\\/](_npx|dlx[\\/][0-9a-z]{20,}|xfs-[0-9a-f]+[\\/]dlx-\d+|\.bunx-\d+|bunx-\d+-[^\\/]+)[\\/]/.test(path);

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

/**
 * Its version: the same `claudinho --version` a person types, which reads no setting, asks no one and writes nothing,
 * with these folders as its PATH (its Node is found there).
 */
export function askVersion(path: string, folders: readonly string[], { node, env: given = process.env, timeout = TIMEOUT_MS }: How = {}): Promise<Answer> {
  // Windows runs a `.cmd` through its shell alone, where a path would be read again (`%`, `&`): the constant text
  // `claudinho --version` enters it, and the program's folder comes first, before the folder this runs in.
  const shell = process.platform === 'win32' && node === undefined;
  // Of two spellings of PATH there, Node hands on the first by its letters, which is this one. A shell's coverage
  // folder it hands on to every child, which would write in it, unless it is named here as none.
  const env: NodeJS.ProcessEnv = { ...given, PATH: (shell ? [dirname(path), ...folders] : folders).join(delimiter), NODE_V8_COVERAGE: undefined, ...(shell ? { NoDefaultCurrentDirectoryInExePath: '1' } : {}) };
  const [command, args] = node === undefined ? [shell ? 'claudinho' : path, ['--version']] : [node, [path, '--version']];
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
      const version = code === 0 ? Buffer.concat(said).toString('utf8').split(/\r?\n/).filter((line) => VERSION_LINE.test(line)).at(-1) : undefined;
      settle(version === undefined ? 'failed' : { version });
      child.stdout.destroy();
    };
    child.on('close', judge);
    child.on('exit', (code) => {
      if (!settled) lastWords = setTimeout(() => judge(code), LAST_WORDS_MS);
    });
  });
}
