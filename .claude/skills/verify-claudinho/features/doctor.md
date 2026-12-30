# doctor

## What it does

Checks the setup on this machine, a row each for what you follow, the saved scores, Claude Code, Cursor CLI and Codex
CLI, with what to type where a row is not right, then, once something is followed, the statusline as it reads now. It
writes nothing itself: no request to a score provider, no refresher. It runs the installed `claudinho --version`,
the footer's own and its server. With `codex` on PATH it starts `codex app-server`,
which may write in Codex's own folder.

## How a user reaches it

`claudinho doctor`; `--json` for the twin. (`node scripts/verify.mjs doctor` is this control CLI's own check, not it.)

## How to drive it

- offline: `run --offline --follow premier-league -- doctor --competition nope`
  proves: exit 1; stderr contains "nope"; stdout is empty; fetches = []
- by hand: `run --offline --follow premier-league --twin -- doctor` renders every row. The drive records a start and
  starts nothing, so with a `claudinho` on PATH its version is not known (`!` where an editor runs it), and with `codex`
  there the Codex row says it did not answer.

## What proves it

The `offline:` line above, run by `packages/core/test/verify-cli.test.ts`; every row and every state, and the built
binary's exits, by `packages/cli/test/doctor.test.ts`.

## The gotchas paid for

- Of its rows only a `✗` makes it exit 1: an editor that is not set up is no problem. A refused `--competition` exits 1
  with no row (offline: proven above).
- A statusline command or a hook the user wrote, or a hook entry of `init`'s with any field added, is never `✓`: doctor
  runs no shell. It is `-`, or `✗` when a file it
  plainly names is gone or cannot be run.
- An installed Claudinho is asked for its version by running it (`packages/cli/src/installed.ts`,
  `packages/cli/test/installed.test.ts`), never by reading the launcher an installer left: pnpm changes that text.
  It is asked as what runs it does: the plugin's folders, the Node of Cursor's full nvm command, the Codex footer's own Node and program.
- Which footer entry is Claudinho's is one rule, `runsOfOurs` in `packages/cli/src/codex/setup.ts`: `init codex` updates
  the entry of any copy, so doctor never has to know which `claudinho` the terminal would run. Nor does it foretell what that command will do
  beside an entry of the user's own or a setting in the way: it names the command, which refuses before it writes and says why.
- npx puts its own `claudinho` on the PATH for the one command it runs: a `node_modules/.bin` folder is not an install.
- It prints nothing of what an editor's settings run, a path included, and no home folder: the answer is meant to be pasted in an issue.
  A path typed to any command is repeated the same way (`packages/cli/src/home.ts`, `packages/cli/test/typed-home.test.ts`).
