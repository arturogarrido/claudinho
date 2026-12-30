/**
 * Setup's commands as a person can type them next. Two things of the command they ran are gone at the next: a
 * CODEX_HOME given to it alone (without it the next edits another config), and npx's `claudinho`, which is on the PATH
 * of that one command.
 */
import { CLI_PACKAGE, isTemporary } from '../installed';

const homed = (): boolean => Boolean(process.env.CODEX_HOME);
/** Beside a command: that it needs the same config folder. The folder itself is never printed. */
export const sameHome = (): string => (homed() ? ' (with the same CODEX_HOME)' : '');
/** Before `init codex`: the installed command, or npx where this copy is one it runs once. */
const program = (): string => (isTemporary(process.argv[1] ?? '') ? `npx -y ${CLI_PACKAGE}@latest` : 'claudinho');

/** `init codex` with these words, to type next. */
export const setupCommand = (words: string): string => `${program()} init codex ${words}${sameHome()}`;
/** The two that print the steps to do by hand. */
export const printCommands = (): string => `${program()} init codex --print (or --print --remove${homed() ? '; with the same CODEX_HOME' : ''})`;
/** Codex's own, that shows the entry. */
export const inspectCommand = (): string => `codex mcp get claudinho-footer${sameHome()}`;
