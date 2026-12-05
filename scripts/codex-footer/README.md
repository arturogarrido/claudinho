# Codex CLI footer prototype

An opt-in, development-only stdio provider for Codex's experimental custom footer. It relays `line` from
`claudinho --no-color ambient --json`. The existing nine football MCP tools and published packages are unchanged.
Requires the repository dependencies and a built CLI (`pnpm install --frozen-lockfile && pnpm -r build`).

## Repeatable offline demo

From the repository root, in terminal A:

```bash
pnpm -r build
FOOTER_DEMO=$(node scripts/codex-footer/demo.mjs create)
printf '%s\n' "$FOOTER_DEMO"
CODEX_HOME="$FOOTER_DEMO/codex" codex --no-alt-screen -C "$FOOTER_DEMO"
```

This creates a disposable Codex home with only the footer provider and custom-statusline feature enabled,
and separate temporary Claudinho config and cache directories. Normal Codex configuration is never edited or
copied. Complete Codex's sign-in if required for this separate profile. No prompt/model request is needed to test
the footer. The provider is labeled **Claudinho (DEMO)** and every resource string starts with `[DEMO]`.

In the Codex terminal UI, open `/statusline`, choose **Choose a status line provider**, and select **Claudinho (DEMO)**.
Wait two polls for the countdown. In terminal B, set `FOOTER_DEMO` to the exact directory printed in terminal A:

```bash
FOOTER_DEMO=/absolute/path/printed/above
node scripts/codex-footer/demo.mjs set "$FOOTER_DEMO" countdown
node scripts/codex-footer/demo.mjs set "$FOOTER_DEMO" live
node scripts/codex-footer/demo.mjs set "$FOOTER_DEMO" goal
```

Run each command separately and wait about two seconds between them. Expected text includes `ARS vs CHE in 2h59m`,
`ARS 2–1 CHE 50'`, then `ARS 3–1 CHE 51'`. The countdown is reset to three hours before each demo CLI invocation;
its minute rounding may show `3h0m`. These are synthetic fixtures, not a real fixture or live score.

Other states: `cold` (empty cache), `none` (no competition), `slow` (hung CLI), and `failed` (nonzero exit).
Return to `live` or `goal` to see recovery on the same selection. `none` relays `⚽ claudinho follow`; failures and
cold start show the neutral `⚽ —`. Use **Default status line** in `/statusline` to restore Codex's stock footer.
F2 can diagnose provider fallback; this provider contains CLI failures as successful neutral reads.

Exit the disposable Codex session, then remove only the printed demo directory when finished:

```bash
rm -rf -- "$FOOTER_DEMO"
```

The demo reuses `seedClub` and `seedState` from `scripts/statusline-seed.mjs`, then imports the real built CLI in the
same subprocess. Its environment is isolated; its fetch and detached-refresher transports are disabled only in that
demo child. Claude Code's `/demo` sets its own drawings directly and never calls the CLI: it does **not** drive Codex.

## Live mode, still isolated

To try your real Claudinho selection and cache in another disposable Codex profile:

```bash
FOOTER_PROFILE=$(mktemp -d)
CODEX_HOME="$FOOTER_PROFILE" codex mcp add claudinho-footer -- \
  node "$PWD/scripts/codex-footer/provider.mjs" -- node "$PWD/packages/cli/dist/index.js"
CODEX_HOME="$FOOTER_PROFILE" codex --enable tui_extensions_statusline --no-alt-screen
```

Select **Claudinho** in the picker. This invocation inherits Claudinho's normal environment and saved configuration:
competition, team preference, language, flags and cache/refresher decisions remain the CLI's. The provider's default
command is `claudinho` on PATH; `-- <executable> [arguments...]` selects a checkout CLI without shell evaluation.
The provider doesn't read the Codex thread snapshot or run commands supplied by it. Stop the session before deleting
`FOOTER_PROFILE`. No live-mode command above changes the normal Codex profile.

## Protocol and failure behavior

One tool, `football_footer`, advertises one `statusline` entrypoint at `ui://claudinho/footer` through
`_meta["openai/ui"].entrypoints`. Every read returns exactly one `application/json` text resource containing a
JSON-encoded UI string. A read schedules a refresh and immediately returns its last result or the neutral line;
it never waits for the CLI. Expect one-poll latency. A result expires after two seconds without a successful refresh.

There is at most one CLI child. It has ignored stdin/stderr, bounded stdout (1 MiB), and a 700 ms deadline followed
by SIGKILL. The next refresh waits for the child to close; late output cannot restore a failed result. Malformed,
non-string, control-containing or oversized lines, spawn failure, nonzero exit and timeout clear the previous text.
Codex continues polling because these conditions are successful neutral resource reads. Process termination or a
broken MCP transport is outside that recovery guarantee and may require reselection. The provider has no periodic
work when Codex is not reading. Demo cleanup and provider shutdown terminate the active child.

Protocol reference: [Codex 0.173.0 custom statusline guide](https://github.com/openai/codex/blob/rust-v0.173.0/codex-rs/skills/src/assets/samples/create-statusline/SKILL.md)
and [UI types](https://github.com/openai/codex/blob/rust-v0.173.0/codex-rs/skills/src/assets/samples/create-statusline/references/statusline.d.ts).

## Validation

```bash
pnpm -F @claudinho/mcp exec vitest run test/codex-footer.test.ts
node scripts/codex-footer/smoke.mjs
bash scripts/gate.sh
pnpm release:qa
```

The smoke drives the real built renderer and real stdio resource on one connection through countdown, live, goal,
cold, no competition, timeout, failure and recovery. It checks the one-second deadline and prints the maximum
observed read latency. It does not prove terminal rendering. The unit tests use a controlled scheduler for deadline,
expiry, non-overlap and shutdown. The CLI's club and knockout surface coverage tests check the resource relay.

Observed in the real Codex **0.172.0** terminal UI (PTY): provider discovery/selection, countdown, `2–1` at 50 minutes,
`3–1` at 51 minutes, and restoration of the stock model/path footer via **Default status line**. The protocol follows
the supplied 0.173.0 guide; that version itself was not installed or tested. F2 showed only the startup notice about
embedded mode when using command-line config overrides, not a footer failure. No model prompt was needed.

Not affiliated with FIFA, any confederation, league or club, or Anthropic.
