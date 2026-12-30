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
const VERSION_LINE = /^\d{1,6}\.\d{1,6}\.\d{1,6}(?:-[\w.-]{1,32})?$/;

/**
 * Ask the program at this path for its version, with these folders as its PATH (its Node is found there). It is the
 * same `claudinho --version` a person types: it reads no setting, asks no one and writes nothing.
 */
export function askVersion(path: string, folders: readonly string[], timeout = TIMEOUT_MS): Promise<Answer> {
  const windows = process.platform === 'win32';
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env)) if (name.toUpperCase() !== 'PATH' || !windows) env[name] = value;
  // Windows runs a `.cmd` through its shell alone, where a path would be read again (`%`, `&`): the constant text
  // `claudinho --version` enters it, and the program's folder comes first, before the folder this runs in.
  env.PATH = (windows ? [dirname(path), ...folders] : folders).join(delimiter);
  if (windows) env.NoDefaultCurrentDirectoryInExePath = '1';
  return new Promise((resolve) => {
    let said = '';
    let settled = false;
    const settle = (answer: Answer): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(answer);
    };
    let child: ChildProcessByStdio<null, Readable, null>;
    try {
      child = spawn(windows ? 'claudinho' : path, ['--version'], { env, shell: windows, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      // The system would not start it now, or not in this form: that says nothing of the program.
      resolve('unknown');
      return;
    }
    const timer = setTimeout(() => {
      settle('unknown');
      stopProgram(child);
    }, timeout);
    child.on('error', ({ code }: NodeJS.ErrnoException) => settle(code === 'ENOENT' || code === 'EACCES' ? 'failed' : 'unknown'));
    // Node gives a child without pipes where the system had no file left to open.
    if (!child.stdout) {
      settle('unknown');
      return;
    }
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      said += chunk;
      if (said.length <= MAX_BYTES || settled) return;
      settle('failed');
      stopProgram(child);
    });
    const judge = (code: number | null): void => {
      const version = said.split(/\r?\n/).filter((line) => VERSION_LINE.test(line.trim())).at(-1)?.trim();
      settle(code === 0 && version !== undefined ? { version } : 'failed');
      child.stdout.destroy();
    };
    child.on('close', judge);
    child.on('exit', (code) => { setTimeout(() => judge(code), LAST_WORDS_MS); });
  });
}
