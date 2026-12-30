/**
 * How setup's messages name the command a person runs next. It is the one they ran, whole, and never spelled: npx puts
 * its `claudinho` (its own copy, a project's, one off the PATH) in reach of that one command, and a CODEX_HOME given
 * to it alone is gone at the next, which would edit another config. Nor is a word to be added to it: npm keeps an
 * option such as `--print` for itself where no `--` comes before it, and setup would then write. So a refusal
 * names no `--print`.
 */
export const AGAIN = 'run the same command again, as you ran it';
/** What mends a config over one of setup's limits. */
export const SMALLER = `Make the config smaller, then ${AGAIN}.`;

/**
 * An end where setup did not see the whole config. A removal's prints its steps by hand, which begin by comparing the
 * entry. An install's prints no entry to write: what is there already (another program's entry, settings to keep, an
 * inline table, an entry that works) is what setup judges by looking, and here it could not.
 */
export class ByHand extends Error {}

/** Beside a command that is another than theirs. The folder itself is never printed. */
export const sameHome = (): string => (process.env.CODEX_HOME ? ' (with the same CODEX_HOME)' : '');
/** Codex's own, that shows the entry. */
export const inspectCommand = (): string => `codex mcp get claudinho-footer${sameHome()}`;
