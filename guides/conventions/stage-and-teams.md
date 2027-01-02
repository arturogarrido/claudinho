# Conventions: stages and teams

No sentence of the `AGENTS.md` "Conventions" bullets this guide serves ("The stage comes from a written grammar over the WHOLE season slug, with the competition's written kind" and "A team's identity is the provider's id; its code is a label") moved but one, the stage bullet's account of what its grammar was measured on (the last section here): every other one is a rule, a pointer, a list or a number, and stays in `AGENTS.md`. It also holds what `.cursor/rules/trust-boundary.mdc` and `.cursor/rules/surface-parity.mdc` stated that no bullet does, under a heading naming the rule. `AGENTS.md` stays canonical.

## From `.cursor/rules/trust-boundary.mdc`

### Rules

- **A `Team` has one constructor and one identity.** `sealTeam` builds every team — feed competitors, standings rows, cache records. `id` is the provider's stable id, namespaced (`espn:359`), kept only when it matches the grammar and dropped otherwise on every path alike.

## From `.cursor/rules/surface-parity.mdc`

### A club has no flag; the stage is written, not guessed

Every reader states the kind: the adapter passes its competition to both parsers, and the cache readers (`liveMatchesFromCache`, `sealFixtures`) take `teamKind(competition)` from their callers (`cmdPrompt`, `cmdHook`, `cmdVibe`, the refresher).

The stage comes from the written grammar over the whole season slug (`stageFromSlug`, with `COMPETITION_KIND` and `SEASON_SLUG`): a league's season is `REGULAR` ("League"), a cup's league phase `LEAGUE` ("League phase"), play-offs `PO` ("Play-offs"), and anything the grammar does not know `OTHER` with the provider's words (`stageLabel`), or nothing at all when the slug is absent or unreadable. CLI `next`/`match` and the MCP text print it localized (`stageLabelI18n(lang, match)`).

A round can have a name of its own, which its depth does not say: a conference's semi-final is a quarter-final of the competition. The stage stays the depth, which every rule asks (`isKnockoutStage`, the penalties, the live window), and `Match.round` says which name to print, from a closed list, each round at one stage (`MATCH_ROUNDS`). `sealMatch` keeps a round only beside its own stage and otherwise drops it, never the match; the seal and both printers (`stageLabel`, `stageLabelI18n`) ask one rule (`roundAt`), so a record nobody sealed prints its stage. It is a field and not words made at the feed's edge, so a match read back from the cache prints what the live one did, in the reader's language. MLS is the one competition that states one: its row writes the season slugs its play-offs are filed under (`phases`), each a round, and the stage is that round's. A slug is read whole and under that competition alone, so another league that served the same words would print the provider's words; a slug that neither MLS's row nor the shared grammar names prints them too, and the daily canary turns red, so that a person writes it down (`regular-season`, or a shared round's slug, reads as it does in any league, and is no finding).

### What the stage grammar was measured on

Moved from the AGENTS.md "Conventions" stage bullet, where "the season slugs above" were the ones that bullet spells (they are still there). Measured on the real feed (Oct 3, 2026): the season slugs the bullet names, `torneo-apertura` and `clausura---quarterfinals|semifinals|finals` (`mex.1`), `league-phase` (`uefa.champions`, `uefa.nations`), `knockout-round-playoffs` (`uefa.champions`), `relegation-playoffs` (`uefa.nations`), and the tournament rounds. Measured on Jan 1, 2027 (`usa.1`): `regular-season` and the nine play-off slugs, on the 2026 season's matches from October to December, and `sprint-season`, on all 210 matches of the 2027 season filed by then. The names its May 2027 play-offs will be filed under are not published.
