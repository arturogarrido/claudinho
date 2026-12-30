/**
 * An installed Claudinho: its version, as it says it, and what its folder tells. It is run with one constant line, and
 * nothing else of it is read. What an installer leaves on the PATH (a link, a script that runs the program, Volta's one
 * program for every package) is its own to write and to change, so no text of it is read: the program answers for all
 * of them.
 */
import { type ChildProcessByStdio, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, join, sep } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { stopProgram } from './codex/rpc';
import { real } from './home';
import { lookAtSmallFile } from './paths';

/** The name of the package this program is. */
export const CLI_PACKAGE = '@claudinho/cli';
/** A manifest of ours is a few KiB. */
const MAX_MANIFEST_BYTES = 64 * 1024;

/**
 * The name of the package in a folder, by its manifest; undefined where there is none, or it says none; empty, which is
 * nobody's, for one that is there and cannot be read whole: what it says is not known, and a folder above does not say it.
 */
export function packageName(folder: string): string | undefined {
  const file = lookAtSmallFile(join(folder, 'package.json'), MAX_MANIFEST_BYTES);
  if (file.kind === 'absent') return undefined;
  if (file.kind !== 'read') return '';
  try {
    const manifest = JSON.parse(file.bytes.toString('utf8').replace(/^\uFEFF/, '')) as { name?: unknown } | null;
    return typeof manifest?.name === 'string' ? manifest.name : undefined;
  } catch {
    return '';
  }
}

/**
 * The name of the package a file is in, there or not: the nearest folder that says one, by where a link leads, up to
 * the folder of packages it is installed in, which is as far as Node looks.
 */
export function packageOf(file: string): string | undefined {
  let folder = dirname(real(file) ?? file);
  for (;;) {
    folder = real(folder) ?? folder;
    if (basename(folder) === 'node_modules') return undefined;
    const name = packageName(folder);
    const up = dirname(folder);
    if (name !== undefined || up === folder) return name;
    folder = up;
  }
}

/** What an installer names its own folders, below the home folder or anywhere: the one that left a program there. */
const INSTALLERS: ReadonlyArray<readonly [RegExp, string]> = [
  // Volta keeps a package it installed in npm's own form.
  [/[\\/]tools[\\/]image[\\/]packages[\\/]/i, 'volta install'],
  // Then npm: its own folder can be in another's (a Node that pnpm or Volta installed).
  [/[\\/]lib[\\/]node_modules[\\/]@claudinho[\\/]|[\\/]Roaming[\\/]npm[\\/]/i, 'npm i -g'],
  [/[\\/]\.?volta[\\/]/i, 'volta install'],
  [/[\\/]\.bun[\\/]/i, 'bun add -g'],
  [/[\\/]pnpm[\\/]/i, 'pnpm add -g'],
  [/[\\/]\.?yarn[\\/]/i, 'yarn global add'],
];

/**
 * The command that installs again what is at this path, by the installer whose folder it is linked into, or is in, since
 * another's copy would come after it on the PATH; undefined where the folder names none.
 */
export function installAgain(path: string): string | undefined {
  const home = `${real(homedir()) ?? homedir()}${sep}`;
  // The person's own name is no installer's.
  const below = (at: string): string => (at.startsWith(home) ? at.slice(home.length - 1) : at);
  // npm on Windows leaves the package beside what it leaves on the PATH.
  const npm = existsSync(join(dirname(path), 'node_modules', '@claudinho', 'cli'));
  const byFolder = (at: string): string | undefined => INSTALLERS.find(([where]) => where.test(below(at)))?.[1];
  const by = npm ? 'npm i -g' : (byFolder(real(path) ?? path) ?? byFolder(path));
  return by && `${by} ${CLI_PACKAGE}@latest`;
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

/** What a Codex client says first; the footer's server answers with its name and version. */
const HELLO = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claudinho-setup', version: '1' } } });

/** The version in the lines one printed: the last that is one alone. */
const versionLine = (lines: string[]): string | undefined => lines.filter((line) => VERSION_LINE.test(line)).at(-1);

/** The version the footer's server gave, where it is the footer's. */
function footerVersion(lines: string[]): string | undefined {
  for (const line of lines) {
    try {
      const { name, version } = (JSON.parse(line) as { result: { serverInfo: { name?: unknown; version?: unknown } } }).result.serverInfo;
      if (name === 'claudinho-footer' && typeof version === 'string' && VERSION_LINE.test(version)) return version;
    } catch {
      // Not its answer.
    }
  }
  return undefined;
}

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
export const askVersion = (path: string, folders: readonly string[], how: How = {}): Promise<Answer> => askInstalled(path, ['--version'], versionLine, folders, how);

/**
 * Whether the `claudinho` of the terminal has a footer to register: it is asked for the entry it would write
 * (`claudinho init codex --print`), whatever its installer left on the PATH. It starts its own footer once to answer,
 * and neither Codex nor its config is touched. `failed` where it has none.
 */
export const askSetup = (path: string, folders: readonly string[]): Promise<Answer> =>
  askInstalled(path, ['init', 'codex', '--print'], (lines) => (lines.includes('[mcp_servers.claudinho-footer]') ? 'printed' : undefined), folders, { timeout: 2 * TIMEOUT_MS });

/** Ask a program with constant words, and read its answer. */
function askInstalled(path: string, words: readonly string[], version: Question['version'], folders: readonly string[], { node, env: given = process.env, timeout = TIMEOUT_MS }: How): Promise<Answer> {
  // Windows runs a `.cmd` through its shell alone, where a path would be read again (`%`, `&`): the constant text
  // `claudinho` and its words enter it, and the program's folder comes first, before the folder this runs in.
  const shell = process.platform === 'win32' && node === undefined;
  // Of two spellings of PATH there, Node hands on the first by its letters, which is this one. A shell's coverage
  // folder it hands on to every child, which would write in it, unless it is named here as none.
  const env: NodeJS.ProcessEnv = { ...given, PATH: (shell ? [dirname(path), ...folders] : folders).join(delimiter), NODE_V8_COVERAGE: undefined, ...(shell ? { NoDefaultCurrentDirectoryInExePath: '1' } : {}) };
  const [command, args] = node === undefined ? [shell ? 'claudinho' : path, words] : [node, [path, ...words]];
  return ask(command, args, { env, shell, timeout, version });
}

/**
 * The version of a footer: of the program its server runs, the one beside it. Both have to start, each asked as Codex
 * starts the server: with its Node, and none of this environment's settings for a Node. The server hears the first words
 * of a client, which read no setting and start nothing, and ends once its input does.
 */
export async function askFooter(node: string, script: string, folders: readonly string[], timeout = TIMEOUT_MS): Promise<Answer> {
  const env = nodeless();
  const [server, program] = await Promise.all([
    ask(node, [script], { env: { ...env, PATH: folders.join(delimiter), NODE_V8_COVERAGE: undefined }, shell: false, timeout, input: `${HELLO}\n`, version: footerVersion }),
    askVersion(join(dirname(real(script) ?? script), 'index.js'), folders, { node, env, timeout }),
  ]);
  return server === 'failed' || program === 'failed' ? 'failed' : server === 'unknown' ? server : program;
}

/** This environment with none of its settings for a Node: as Codex hands it to the footer. */
const nodeless = (): NodeJS.ProcessEnv => Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^NODE_/i.test(name)));

interface Question {
  readonly env: NodeJS.ProcessEnv;
  readonly shell: boolean;
  readonly timeout: number;
  /** What it is told, on its standard input. */
  readonly input?: string;
  /** The version in the lines it printed. */
  readonly version: (lines: string[]) => string | undefined;
}

function ask(command: string, args: readonly string[], { env, shell, timeout, input, version: read }: Question): Promise<Answer> {
  return new Promise((resolve) => {
    let child: ChildProcessByStdio<Writable | null, Readable, null>;
    try {
      child = spawn(command, args, { env, shell, windowsHide: true, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'ignore'] }) as typeof child;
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
    // One that ended before it read this has said what there is to know.
    child.stdin?.on('error', () => {});
    child.stdin?.end(input);
    child.stdout.on('data', (chunk: Buffer) => {
      said.push(chunk);
      bytes += chunk.length;
      if (bytes > MAX_BYTES) stop('failed');
    });
    const judge = (code: number | null): void => {
      const version = code === 0 ? read(Buffer.concat(said).toString('utf8').split(/\r?\n/)) : undefined;
      settle(version === undefined ? 'failed' : { version });
      child.stdout.destroy();
    };
    child.on('close', judge);
    child.on('exit', (code) => {
      if (!settled) lastWords = setTimeout(() => judge(code), LAST_WORDS_MS);
    });
  });
}
