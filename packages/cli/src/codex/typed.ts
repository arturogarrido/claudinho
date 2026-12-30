/**
 * How setup's messages name the command a person runs next. It is the one they ran, with a word added or taken out,
 * and never spelled: npx puts its `claudinho` (its own copy, a project's, one off the PATH) in reach of that one
 * command, and a CODEX_HOME given to it alone is gone at the next, which would edit another config.
 */
export const AGAIN = 'run the same command again, as you ran it';
/** The steps to do by hand; a `--remove` stays, so those of a removal are a removal's. */
export const WITH_PRINT = 'The same command, as you ran it, with --print added';
export const WITHOUT_PRINT = 'run the same command, as you ran it, without --print';

/** Beside a command that is another than theirs. The folder itself is never printed. */
export const sameHome = (): string => (process.env.CODEX_HOME ? ' (with the same CODEX_HOME)' : '');
/** Codex's own, that shows the entry. */
export const inspectCommand = (): string => `codex mcp get claudinho-footer${sameHome()}`;
