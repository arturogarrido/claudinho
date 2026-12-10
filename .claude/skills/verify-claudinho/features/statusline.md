# statusline (the hook, and the ambient view)

## What it does

The one-line ambient score for Claude Code's and Cursor's statusline (`claudinho prompt`), the hook that puts
the live context into a prompt (`claudinho hook`), and the structured twin of both for a program (`claudinho ambient
--json`: the line, the context, the sealed live list, the selection, the snapshot's deadline, the disclaimer). Both read the local micro-cache only, in under 150 ms, and never
the network; a refresher is spawned when the cache is stale, and that spawn is what the drive records.

With extra teams saved (`claudinho follow --also`) and neither `--competition`, `CLAUDINHO_COMPETITION` nor
`CLAUDINHO_TEAM` given, the line and the hook show each extra team's matches too (that team's alone), from its own competition's
snapshot: yours first, the hook naming the competition at the end of an extra team's line; `vibe` names the first match
of that order. `ambient
--json` does so only for a reader that sets `CLAUDINHO_AMBIENT_ALSO=1`, and then adds `lead` and `also`; for any other
reader the object is the main competition's alone. A run starts one refresher at most, for one of the
followed competitions with a read due, each in its turn, whatever it shows.

## How a user reaches it

`claudinho init claude` or `init cursor` install them; the statusline runs `claudinho prompt` on every tick, the
hook on every prompt submit, after `claudinho follow <alias>`.

## How to drive it

- offline: `prompt --seed club --slug eng.1 --follow premier-league`
  proves: exit 0; stdout contains "⚽ ARS 2–1 CHE 50'"; spawns = 0; fetches = []
- offline: `prompt --seed none --follow premier-league`
  proves: exit 0; stdout contains "⚽ —"; spawns = 1; fetches = []
- offline: `prompt`
  proves: exit 0; stdout contains "⚽ claudinho follow"; spawns = 0; fetches = []
- offline: `hook --seed club --slug eng.1 --follow premier-league`
  proves: exit 0; stdout contains "[Claudinho — live football scores right now]"; stdout contains "Arsenal 2–1 Chelsea (50')"; spawns = 0; fetches = []
- offline: `hook`
  proves: exit 0; stdout is empty; spawns = 0; fetches = []
- offline: `ambient --seed club --slug eng.1 --follow premier-league`
  proves: exit 0; stdout contains "⚽ ARS 2–1 CHE 50'"; stdout contains "Arsenal 2–1 Chelsea (50')"; stdout contains ""current":true"; stdout contains "Not affiliated with FIFA"; stdout contains "premier-league"; spawns = 0; fetches = []
- offline: `ambient`
  proves: exit 0; stdout contains "noCompetition"; stdout contains "⚽ claudinho follow"; spawns = 0; fetches = []
- offline: `ambient --seed none --follow premier-league`
  proves: exit 0; stdout contains "⚽ —"; stdout contains ""current":false"; spawns = 1; fetches = []

## What proves it

The `offline:` lines above, run by `packages/core/test/verify-cli.test.ts`. There is no replay line: the ambient
surfaces are cache-only. The `ambient` lines prove the structured twin prints the same line and context as the two
text surfaces, carries the disclaimer and the selection, and triggers the refresher as `prompt` does.

There is no `offline:` line for extra teams either: the drive follows one competition. They are pinned by
`packages/cli/test/ambient-across.test.ts` (what is shown) and `packages/cli/test/ambient-across-refresh.test.ts` (which
competition is refreshed), through the commands, on seeded snapshots.

## The gotchas paid for

- Never the network on the hot path: `fetches = []` on every drive above (offline: proven).
- A club by its code, no flag glyph: `ARS 2–1 CHE` (offline: proven).
- Nothing known is `⚽ —`; no choice is `⚽ claudinho follow` with no cache read; the hook prints nothing with no
  choice (offline: proven).
- A stale cache spawns exactly one refresher, recorded and never started here (offline: proven on the empty cache).
- A seeded line holds within the display window: the seed is stamped now.

## Experimental Codex footer

The installed provider in `packages/cli/src/codex/footer.ts` (opt-in via `claudinho init codex`) relays the built ambient line. Run
`node scripts/codex-footer/smoke.mjs` after a build for the real stdio countdown/live/goal/failure/recovery sequence;
`scripts/codex-footer/README.md` has the disposable profile and manual terminal UI steps. This is a separate provider,
with no changes to the nine football MCP tools. Protocol success is not evidence of on-screen rendering.
