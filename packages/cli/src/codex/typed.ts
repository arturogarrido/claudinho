/**
 * How setup's messages name the command a person runs next. It is the one they ran, whole, and never spelled: npx puts
 * its `claudinho` (its own copy, a project's, one off the PATH) in reach of that one command, and a CODEX_HOME given
 * to it alone is gone at the next, which would edit another config. Nor is a word to be added to it: npm keeps an
 * option such as `--print` for itself where no `--` comes before it, and setup would then write. So a refusal that has
 * steps to do by hand prints them (`ByHand`).
 */
export const AGAIN = 'run the same command again, as you ran it';

/** An end that leaves the change to do, or to check, by hand: `initCodex` prints the steps below it. */
export class ByHand extends Error {}

/** Beside a command that is another than theirs. The folder itself is never printed. */
export const sameHome = (): string => (process.env.CODEX_HOME ? ' (with the same CODEX_HOME)' : '');
/** Codex's own, that shows the entry. */
export const inspectCommand = (): string => `codex mcp get claudinho-footer${sameHome()}`;
