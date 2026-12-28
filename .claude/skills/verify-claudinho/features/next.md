# next

## What it does

The next fixture of a team: a club by name or code in a club competition, a nation by name or code in a
national-team one (the World Cup included), the pinned team with no argument. With no argument, extra teams saved (`claudinho follow --also`) and
neither `--competition`, `CLAUDINHO_COMPETITION` nor `CLAUDINHO_TEAM` given, it answers for every saved team, each in
its own competition. Never infer from "next" that a match is in play: the fixture, its date and its state are
relayed as returned.

## How a user reaches it

`claudinho next [<team>]` after `claudinho follow <alias> [--team <name>]`; `--json` for the twin.

## How to drive it

- offline: `run --offline --follow premier-league --twin -- next Arsenal`
  proves: exit 0; stdout contains "Next up for Arsenal"; stdout contains "Live scores unavailable right now — couldn't reach the data provider."; twin.degraded = true
- replay: a resolved fixture with its date and state; a knockout slot that must show real nations, never a placeholder; the horizon ("no fixture within the next 14 days") after a whole read (the next PR).

## What proves it

The `offline:` line above, run by `packages/core/test/verify-cli.test.ts`.

## The gotchas paid for

- An empty answer keeps its header and says the outage; it never invents a fixture (offline: proven above).
- A knockout slot shows real nations from the live overlay, never the bundle's placeholder (replay; AGENTS.md
  "Knockout/team-facing surfaces MUST live-resolve").
- The horizon is the answer's own sentence, not a verdict (replay).
- The kickoff is said once, on the match line: its weekday and time within 6 calendar days (in the viewer's zone),
  its date too from 7 days on; the line below is the stage (none for a group match) and the countdown (pinned by
  `packages/cli/test/relative-day.test.ts` and `packages/core/test/day-arg.test.ts`, on pinned clocks). A match still
  scheduled past its live window (140 minutes, 200 for a knockout tie) says its date whatever the distance, with no
  countdown and no phrase (pinned by `packages/cli/test/kickoff-passed.test.ts`); more than 6 hours after its kickoff
  `next` passes it over off the World Cup, for the team's match after it (pinned by
  `packages/core/test/next-unmoved.test.ts`).
