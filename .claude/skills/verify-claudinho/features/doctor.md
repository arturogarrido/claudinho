# doctor

## What it does

Checks the setup on this machine, a row each for what you follow, the saved scores, Claude Code, Cursor CLI and Codex
CLI, with what to type where a row is not right, then, once something is followed, the statusline as it reads now. It
writes nothing itself: no request to a score provider, no refresher. With `codex` on PATH it starts `codex app-server`,
which may write in Codex's own folder.

## How a user reaches it

`claudinho doctor`; `--json` for the twin. (`node scripts/verify.mjs doctor` is this control CLI's own check, not it.)

## How to drive it

- offline: `run --offline --follow premier-league -- doctor --competition nope`
  proves: exit 1; stderr contains "nope"; stdout is empty; fetches = []
- by hand: `run --offline --follow premier-league --twin -- doctor` renders every row. With `codex` on PATH each run waits
  15 seconds: the drive records Codex's start and never starts it, so the Codex row says it did not answer.

## What proves it

The `offline:` line above, run by `packages/core/test/verify-cli.test.ts`; every row and every state, and the built
binary's exits, by `packages/cli/test/doctor.test.ts`.

## The gotchas paid for

- Of its rows only a `✗` makes it exit 1: an editor that is not set up is no problem. A refused `--competition` exits 1
  with no row (offline: proven above).
- A statusline command or a hook the user wrote, or a hook entry of `init`'s with any field added, is never `✓`: doctor
  runs no shell. It is `-`, or `✗` when a file it
  plainly names is gone or cannot be run.
- npx puts its own `claudinho` on the PATH for the one command it runs: a `node_modules/.bin` folder is not an install.
- It prints nothing of what an editor's settings run, a path included, and no home folder: the answer is meant to be pasted in an issue.
  A path typed to any command is repeated the same way (`packages/cli/src/home.ts`, `packages/cli/test/typed-home.test.ts`).
