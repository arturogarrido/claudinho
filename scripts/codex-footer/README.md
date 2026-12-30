# Codex CLI footer

The opt-in footer ships in `@claudinho/cli` and relays `line` from that installation’s
`claudinho --no-color ambient --json`. It uses Codex’s experimental custom statusline API. Tested on
Codex CLI **0.174.0**; protocol based on the [0.173.0 guide](https://github.com/openai/codex/blob/rust-v0.173.0/codex-rs/skills/src/assets/samples/create-statusline/SKILL.md)
and [UI types](https://github.com/openai/codex/blob/rust-v0.173.0/codex-rs/skills/src/assets/samples/create-statusline/references/statusline.d.ts).
Setup needs Codex **0.171.0** or later, the first release with the custom statusline provider, and refuses an older
Codex or one whose version it cannot read.

## Setup

With Claudinho installed and `codex` on PATH:

```bash
claudinho follow premier-league --team Arsenal
claudinho init codex
```

Restart Codex, open `/statusline` → **Choose a status line provider**, and select **Claudinho**.
The footer follows the same saved competition and team, language, environment overrides and cache as the CLI,
and the extra teams saved with `claudinho follow --also`: while the last answer it read (its fields, not the line's
text) has one of your teams playing, just finished or kicking off at most 2 minutes later, it reads again the next time
Codex asks, not a minute later.
Environment settings are forwarded by name from the environment that starts Codex; setup does not save their
values. After changing an exported environment variable, restart Codex from that shell. With no competition,
the footer says `⚽ claudinho follow`. Before its first refresh and after a failed one the footer shows `⚽ —`;
the first read starts the first refresh, and after a failure the next starts a minute later.

Setup enables `features.tui_extensions_statusline` and registers the separate `claudinho-footer` MCP provider.
It uses Codex’s native `config/read` and atomic, version-checked `config/batchWrite` APIs, preserving unrelated
settings and comments, then reads the config back and calls the result uncertain unless a second setup would find
nothing to change (a setup that lands after that read is not seen: the footer runs the copy that wrote last). It
refuses an entry Claudinho did not write, a copy of Claudinho whose own provider is missing, does not start or is another version's, a `mcp_servers` or `features` key that is not a table, and another
config layer Codex reads from the directory you run setup in (a trusted project’s `.codex/config.toml`) that defines
the footer or, for install, turns the custom statusline off. Install also refuses when the footer's own
`disabled_tools` lists `football_footer` or its `enabled_tools` leaves it out (the picker lists providers from the
allowed tools), leaving that setting as written. Entries you added to its `env_vars` are kept; when setup repairs its
entry, Codex's editor rewrites it and drops comments inside its lists (`--remove` also drops a comment directly above
the entry). An inline table with a comment or an empty line above it is one Codex's editor would leave unreadable: the
footer's entry, or a table in it, is taken out and written again in one edit, and setup refuses when `mcp_servers` or
`features` itself is written so (where you would first delete an entry of your own, when either is inline at all). When install has to write, it refuses, writing nothing, if the config Codex returns leaves less than
256 KiB under setup's 2 MiB read limit, so that the read-back fits (a config already as setup leaves it needs no write).
Codex's own edit can still grow a config past it (for example when it rewrites
stored hook approvals): setup then says the config is too large to read back, and how to see the entry with
Codex itself. A `--remove` that meets one of these limits prints the steps by hand; an install prints none, since setup
could not see what is there. A `--profile` chosen when Codex starts is not a layer setup sees.
It does not alter the nine football MCP tools, register that server, or change the selected status line.
`claudinho init codex --print` prints TOML to review and merge manually, without starting Codex or writing files;
`--print --remove` first says to run the same command without `--print` (it checks ownership), then prints the owned command and its
args as a list, and the steps to remove it by hand: compare them with the `claudinho-footer` entry under `mcp_servers`
(another copy of Claudinho writes a Node and the `codex-footer.js` of its own `@claudinho/cli`, with no `cwd`, and in `env` and `env_vars` nothing that starts it another way) in `$CODEX_HOME/config.toml` (by default `~/.codex/config.toml`; Codex may write a string in single quotes), then
delete that entry alone, whichever TOML form it has. The steps run no Codex command: on Codex 0.171.0 to 0.173.x,
`codex mcp remove` rewrites every MCP server and drops an empty `enabled_tools` list (`codex mcp get` shows the merged
entry, which a trusted project can supply).

To switch back, select **Default status line** in `/statusline`. To unregister the footer too:

```bash
claudinho init codex --remove
```

Removal leaves the shared experimental feature setting as it was, for other providers. The registration uses absolute Node
and CLI paths: if an upgrade moves either installation, rerun setup: it updates an entry another copy of Claudinho wrote and keeps what
you set in it. An entry Claudinho did not write is refused; delete it by hand if you intend to replace it, then rerun
setup.
If setup reports a config/version error, fix the configuration in Codex and retry. A write timeout is uncertain:
inspect the registration and rerun setup to confirm. Setup never retries a conflicting write automatically.

## Repeatable offline demo (checkout, macOS/Linux shell)

Build once, then start the controller in terminal A:

```bash
pnpm install --frozen-lockfile
pnpm -r build
node scripts/codex-footer/demo.mjs control
```

The controller prints **one complete command with the real temporary paths**. Paste that command into terminal B.
It launches Codex using a disposable profile, separate temporary Claudinho config/cache and the installed provider
built by this checkout. Normal Codex configuration is neither edited nor copied. Complete Codex’s sign-in if needed
for this separate profile; no model prompt is needed. In Codex, select **Claudinho (DEMO)** from the provider picker.

In terminal A, type each state on its own line, waiting two polls between them:

```text
countdown
live
goal
```

Expected text: `[DEMO] ⚽ ARS vs CHE in 2h59m` (rounding can show `3h0m`), then
`[DEMO] ⚽ ARS 2–1 CHE 50'`, then `[DEMO] ⚽ ARS 3–1 CHE 51'`. These are synthetic fixtures.
The countdown resets three hours ahead on each read; it demonstrates the countdown renderer, not elapsed time.

Other commands: `cold` (empty cache), `none` (no competition), `slow` (hung CLI), `failed` (nonzero exit).
Type `live` or `goal` afterward to check recovery without reselecting the provider. Choose **Default status line**
to restore the stock footer. F2 helps diagnose provider fallback. Type `quit` in the controller, exit the disposable
Codex session, then run the exact cleanup command the controller printed. It stops only the disposable profile’s daemon before deleting its files.

For scripted runs, `demo.mjs create` prints a temporary directory and `demo.mjs set "$FOOTER_DEMO" live` changes it
when `FOOTER_DEMO` holds that actual path. The interactive controller avoids cross-terminal variables and placeholders.

The wrapper reuses `seedClub`/`seedState` from `scripts/statusline-seed.mjs` and imports the **real built ambient
renderer**. Only the demo child disables fetch and detached refresh transports. Claude Code’s `/demo` drives its own
visuals and never calls the CLI; it does **not** drive Codex.

## Real selection, disposable Codex profile

From the built checkout, these commands use your normal Claudinho selection/cache but isolate Codex configuration:

```bash
FOOTER_PROFILE=$(mktemp -d)
CODEX_HOME="$FOOTER_PROFILE" node packages/cli/dist/index.js init codex
CODEX_HOME="$FOOTER_PROFILE" codex --no-alt-screen
```

Select **Claudinho**. After exiting Codex, stop its disposable daemon before removing the profile:

```bash
CODEX_HOME="$FOOTER_PROFILE" codex app-server daemon stop && rm -rf -- "$FOOTER_PROFILE"
```
The footer invokes the sibling CLI with the same Node executable, so another `claudinho` on PATH cannot change it.

## Protocol and failure behavior

The provider is a small JSON-RPC server over stdio, written without the MCP SDK (the CLI ships none); it answers as
the SDK server it replaced did (`packages/cli/test/fixtures/codex-footer-golden.json`) and drops an input line over
1 MiB. One tool, `football_footer`, advertises one `statusline` entrypoint at `ui://claudinho/footer` through
`_meta["openai/ui"].entrypoints`. Each read returns one `application/json` text resource with a JSON-encoded UI string,
never waiting for the CLI.

The pace follows the last good `ambient --json` object: while it lists a live match or one finished in the last ten
minutes, says it is syncing, or names a kickoff at most two minutes away (or past), each read schedules a refresh
(expect one-poll latency); otherwise the next refresh is due a minute later, so a countdown can lag by up to a minute.
The line is shown until two seconds after its refresh was due. A refresh that fails waits a minute, in a match
too, as the plugin waits after a run that gave no answer. These are the plugin’s `delayAfter` boundaries
(`packages/plugin/hooks/register.tsx`) without its 15-second and 5-minute tiers: Codex’s poll is the floor. The demo
refreshes on every read, so each scenario shows within a poll or two.

At most one CLI child runs. Its stdout is bounded to 1 MiB, and a 700 ms deadline kills it; another child cannot
start until it closes. Invalid output, bytes that are not UTF-8, a line that is not well formed, contains a control
character or is oversized, spawn failure, nonzero exit or timeout
clear the previous text. These remain successful neutral resource reads, keeping Codex polling so a later read can
recover. A terminated provider or broken MCP transport can require restarting Codex/reselection. Shutdown kills the
active child. No refresh work is scheduled while Codex is not reading. The provider ignores Codex thread snapshots.

## Validation

```bash
pnpm -r build
pnpm -F @claudinho/cli exec vitest run test/codex-footer.test.ts test/codex-server.test.ts test/codex-setup.test.ts test/codex-rpc.test.ts test/codex-init.test.ts
node scripts/codex-footer/smoke.mjs
node scripts/codex-footer/setup-smoke.mjs
node scripts/codex-footer/installed-smoke.mjs --codex
bash scripts/gate.sh
pnpm release:qa
```

The stdio smoke drives the built ambient renderer through countdown, live, goal, cold/no selection, slow/failed CLI
and recovery on one connection, measuring each read against Codex’s one-second deadline. Its client is the MCP SDK’s,
from `packages/mcp`. It also runs in CI and the local gate. Unit tests cover expiry, non-overlap, subprocess cleanup, config ownership and versioned writes.
The setup smoke requires Codex on PATH and touches only disposable profiles. The installed smoke packs the CLI and
installs it with npm in a temporary directory outside the checkout (registry access may be needed), checks that the
install pulled no MCP SDK and no zod, then exercises the production provider and its sibling CLI. `--codex` additionally checks the installed setup command.

Protocol tests do not prove terminal rendering. The manual acceptance is provider discovery/selection, changing
countdown/live/goal text, recovery after failures, and **Default status line** restoring Codex’s stock footer.
Observed in the real Codex **0.174.0** terminal UI: picker selection, countdown → `ARS 2–1 CHE 50'` →
`ARS 3–1 CHE 51'`, neutral state and recovery after hung/failed CLI children without reselection, and the stock
model/path footer after **Default status line**. The demo is synthetic; this does not verify real-match goal timing
or Windows/Linux terminal rendering.

Not affiliated with FIFA, any confederation, league or club, or Anthropic.
