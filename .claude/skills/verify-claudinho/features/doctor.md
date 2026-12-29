# doctor

## What it does

Checks the setup on this machine, a row each for what you follow, the saved scores, Claude Code, Cursor CLI and Codex
CLI, with what to type where a row is not right, then the statusline as it reads now. It only reads: no request to a
score provider, no refresher, no file changed.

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

- Only a `✗` makes it exit 1: an editor that is not set up is no problem.
- npx puts its own `claudinho` on the PATH for the one command it runs: a `node_modules/.bin` folder is not an install.
- It prints no command of the user's own and no home folder: the answer is meant to be pasted in an issue.
