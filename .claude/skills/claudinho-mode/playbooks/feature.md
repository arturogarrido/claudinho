# Playbook: feature

A new behavior, command, tool, verdict or surface, and the fallback for work no other kind matches. Everything in the
bug-fix playbook holds; a feature adds a plan gate, acceptance criteria and every surface.

## Steps

0. A branch and its own worktree, never the main checkout: `git worktree add -b <branch> <path> main`; every later
   step runs in `<path>`. Then `pnpm install --frozen-lockfile` in `<path>`, before anything is built, tested or
   gated there (a worktree git just made has no `node_modules`).
1. Restate the ask in one line, then write the Definition of Done before any code (AGENTS.md "Definition of Done"):
   three to five acceptance criteria from the user's point of view and what the change does NOT cover, in the PR
   body file (the pull request is opened at step 10).
2. A plan gate for a large or risky change, two rounds at most (the cap). The design packet, kept by role: the ask
   restated, the callers' examples, every state axis with its values, the owner of each decision, the next call and
   its concurrency, and two designs when a real choice exists. The readers read the packet before any code.
3. Enumerate every surface the change reaches (AGENTS.md "Pre-PR self-review", item 2): CLI text and `--json`, MCP
   `data` and text, the statusline and the hook, the READMEs; each surface's arguments (tz, locale, flags)
   threaded. A team-facing surface joins the coverage tests named in AGENTS.md "Rules and their enforcers".
4. The failing tests first, committed red with the count read from vitest's summary line; then the coder's one
   commit with its trailer (`.claude/agents/claudinho-coder.md`), which never edits a test.
5. The verify skill per surface (`.claude/skills/verify-claudinho/SKILL.md`): `node scripts/verify.mjs doctor`, then
   `run --twin`, `mcp`, `prompt` or `hook` for each surface the change touches, offline, the evidence kept. A new
   surface gets its file in `.claude/skills/verify-claudinho/features/`.
6. The mutation pass (revert each rule, run its test, read red, restore) and the real-feed parity against the base
   branch, key order included; both kept by role.
7. Run the gate below and read it step by step.
8. A user-facing change (AGENTS.md "Validation scope"): `pnpm release:qa` after a build, read whole; a SKIP is not a
   pass, and a skipped live-feed check is not verified behavior.
   A change to what the Claude Code plugin draws: `bash scripts/plugin-demo.sh`, the demo loaded in the desktop app,
   every touched state looked at, and the line "Seen in the app" in the PR's checks (or why not).
9. An MCP contract change (AGENTS.md "Validation scope"): `pnpm -F @claudinho/mcp smoke:stdio` and the base/head
   `tools/list` comparison of CONTRIBUTING.md "Comparing MCP tool contracts", compared by bytes.
10. The first push and the pull request, as the Push section says: `git push -u origin <branch>`, then
    `gh pr create --base main --head <branch> --title "<subject>" --body-file <file>` (the body as Evidence says),
    then the push line, which pushes nothing (the remote already has the head) and reads CI per job on it. Every
    later push is the push line.
11. The review its tier requires (AGENTS.md "Reviewing PRs"; a feature is T1, or T2 in a T2 area): the rounds
    (`.claude/skills/claudinho-mode/playbooks/review-round.md`, then
    `.claude/skills/claudinho-mode/playbooks/confirmation-round.md`) as the tier asks, at most 3; a confirmation
    leaves nothing pending, P3 included. HOLD the SHA they confirmed.
12. The merge, when authorized: read `gh pr view <n> --json headRefOid`; when it differs from the held SHA, REFUSE
    the merge (a push after the confirmation is an unreviewed head: it goes back to the confirmation round); else
    `gh pr merge <n> --squash --match-head-commit <held sha>`. Then CI per job on the merge commit, and the reply.

## Gate

```
bash scripts/gate.sh
```

Read every step's verdict line; a FAIL carries its log's tail, `audit SKIP (offline)` is not a pass. The gate runs
neither `pnpm release:qa` nor CI's Node 22 floor, Windows and macOS jobs: the first is step 8, the second the push watch.

## Push

```
bash scripts/push-and-watch.sh <branch>
```

Every push after the pull request exists is this line: it refuses while another SHA's run is pending, pushes, reads
the remote SHA back and prints every job's conclusion for the CI run on that SHA. Read the per-job table after every
push, before the next round. The FIRST push is a plain `git push -u origin <branch>` (CI runs on pull requests and
on main alone: before the pull request there is no run, and the watch would poll for one until its deadline), then
`gh pr create --base main --head <branch> --title "<subject>" --body-file <file>`, then this line.

## Adding a competition

The supported set is ONE table (AGENTS.md "Conventions", the bullet "The supported set is ONE table"). Adding a
competition is, in this order:

the row (its `leagueNumber` read from the feed: the number in the scoreboard's `leagues[0].uid`, `s:600~l:<n>`, which its standings' root `uid` repeats; its `phases`, when the stage grammar reads the season slugs of its matches as `OTHER`: read a whole past season's matches, the play-offs included, and write each slug as measured, as MLS's row does, with recorded matches in a test of its own (`mls.test.ts`)); that number in `packages/core/test/fixtures/leagues.json`; the written facts beside it in the tests that spell a fact per row (`supported.test.ts`: its slug, alias and name tables and its derived expectations: the standings shape when it is `league`, `named` or `none`, the season-slug map when the row has a `seasonSlug`, the no-bracket list when its bracket is `not-applicable`, the market list when its markets are `offered`; `competition-names.test.ts`: its three per-slug tables, the accepted values (`ACCEPTED`: omitting a row from it skips the cases for its spellings), the short forms and the other names; `competition-kind.test.ts`: its kind lists and, when the row has a `seasonSlug`, its own season-slug expectation; `standings-tables.test.ts`: its entry in the shape object when its standings shape is `league`, `named` or `none` (a `groups` row has no entry there), and, for every row, its recorded standings payload under `packages/core/test/fixtures/standings/<slug>.json` (each of the seventeen rows has one today, recorded with its root `uid`) with its entry in the list of the case that reads it: `[slug, rows, label]` in the per-league case for a `league` SHAPE, whatever the competition's kind (the Champions League is a cup with one); `[slug, n]` in the lettered-groups case for lettered groups; for a `named` shape, `named-tables.test.ts`, which holds the tables' names, each the provider's exact name with its key, and reads the payload; for a `league` that writes the groups of a stage, a test of its own over a recorded payload of each form too, as `uruguay-tables.test.ts` is; for another shape, read `standings-tables.test.ts` for the case that fits. `other-league.test.ts` opens every row's payload by itself (a row with no file fails there), but does not replace that entry: it asks only that the list of tables is whole for its own competition and for no other; `espn-canary.test.ts`: its watched-slug and league-shape lists; for a `nation` row, `flags-generated.test.ts`: its list of the nation competitions whose recorded standings payload is read for the team names in its tables (`children[].standings.entries[]`; a payload with no such table gives no name and passes), each of which must have a flag or be on the written flagless list (`FLAGLESS_NATIONS`); nothing compares that list with the table, so a row left out is never checked and no test fails); the counted copies the public-copy guards name (`packages/core/test/public-copy.test.ts`: the framing's "and N more", the "N competitions" counts; `root-package-copy.test.ts`: the root `package.json`; `disclaimer.test.ts`: the Registry card's verbatim sentence in `packages/mcp/server.json`); its alias in the four keyword lists (`packages/{cli,mcp,core}/package.json`, `.cursor-plugin/plugin.json`); its teams' colors in the plugin (`packages/plugin/hooks/team-colors.ts`, with the plugin's version: `plugin-team-colors.test.ts` names each team of the recorded tables that has none, unless its own list holds it); then, after a build, `pnpm gen:readme-matrix`. `supported.test.ts` runs every derivation on a table with a row past its end.

That list is the files known to spell a fact PER ROW. It is not every test a new row changes: some tests use a value BECAUSE the table does not hold it, or pin an output a new row joins. So, before writing the row, search `packages/*/test` for its slug, its alias, its name, its other names and its short forms, and for the inputs that are a prefix of any of them; and after it, run the whole gate, which is what finds a test this paragraph does not name. The kinds found so far, each with one example of today:

- a slug used as an UNLISTED competition (`ned.1` and `fra.1` today, in several of core's test files; `grep -rn` each under `packages/*/test` for the list): such a test expects `experimental: true`, the kind of an unlisted competition or the stage of one, and needs another unlisted slug;
- a name used as a REFUSED value (`nwsl` in `competition-names.test.ts` of core, the CLI and the MCP server): it needs another refused name;
- a suggestion list pinned exactly (`premier` suggests `premier-league` alone, in the same three files): a new row can enter or reorder one. The steps, their length floors and their order are written in the header of `suggestCompetitions` (`packages/core/src/supported.ts`): read them there, because a prefix is one of three ways a row matches and a search for prefixes alone does not find every case;
- a row a test adds past the table's end to prove the derivations take one (`fra.1`, `ligue-1`, "Ligue 1" today, in several of core's test files; `grep -rn "fra\.1"` under `packages/core/test` for the list): a real row that shares its slug or one of its name keys (its alias, its name) breaks what those tests expect of the invented row, and they need another invented one;
- a list of the rows of one shape or kind pinned whole (`espn-canary.test.ts` expects the competitions with no table to be `concacaf.champions` alone): a new row of that shape joins it.

## Evidence

- The red tests' commit; the coder's commit with the trailer
  `Co-Authored-By: <Agent> (<Model>) <agent-no-reply-email>` (the model actually in use).
- The PR body file: the acceptance criteria and the exclusions, the checks run, and at its end the two trailers (the
  coordinator's, for the tests, and the coder's, for the change, each with the model actually in use) and the
  generated-with line the coding client asks for.
- The verify skill's evidence directory per surface, the gate's log directory, the push watch's table, the
  `tools/list` comparison when the contract moved, the `pnpm release:qa` output, the held SHA and the merge commit.
- Kept privately, by role: the design packet and its readers' reports, the mutation runner's rows, the parity corpus
  and its comparison, the review ledger, the triage, the private procedure's account.

## Reply

A status ends Running, Blocked on you (the question named) or Done (the outcome, the checks actually run, each
skipped check said as skipped, the limits). The run ends with a numbered "What I need from you": per item the
context, the options, the recommendation and the default taken without an answer.

## Ask

- The acceptance criteria, when the plan gate changed them.
- Merge the PR at the confirmed head.
- Batch it onto the next release (the default, AGENTS.md "Release cadence") or release now.
