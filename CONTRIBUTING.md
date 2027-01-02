# Contributing to Claudinho ⚽

Thanks for being here. Claudinho is an independent, open-source fan project that puts live
football in your dev environment for the competition you follow, through a Claude Code plugin,
an MCP server, a CLI, a statusline and a score-aware hook. Issues, fixes, and ideas are all welcome.

**The fastest way to help: [⭐ star the repo](https://github.com/arturogarrido/claudinho).**
It's a solo, $0 project, and stars are the signal that it's worth maintaining.

## Ways to contribute

- **Report a bug**: a wrong score, a rendering glitch, a timezone/locale issue. Include
  the command you ran, your `--tz`/`--lang`, and what you saw vs. expected.
- **Suggest an idea**: open an issue that says what you would like and why.
- **Propose a change**: a small fix (a typo, a wrong link) can go straight to a pull request; for
  anything larger, open an issue first so we agree on the scope before you write code.

## Dev loop

```bash
pnpm install
pnpm -r build        # build every package
pnpm -r test         # vitest across packages (pnpm -F @claudinho/core test for one)
pnpm -r typecheck
pnpm lint            # Biome (lint-only; a warning fails it; keep style consistent with surrounding code)
```

Try your change end-to-end before opening a PR:

```bash
node packages/cli/dist/index.js today --tz America/Mexico_City --lang es
```

## What to know before a PR

- **Read [`AGENTS.md`](AGENTS.md) first.** It's the engineering guide: the package
  layout, the provider/adapter model, the resultless-schedule and knockout
  live-resolve invariants, and the "apply the change to every surface" rule (CLI text
  **and** `--json`, MCP `data` **and** text, READMEs).
- **Start any task at the router skill,
  [`.claude/skills/claudinho-mode/SKILL.md`](.claude/skills/claudinho-mode/SKILL.md)**, which names
  the playbook for the task's kind; a failure class that shipped or repeated, and the enforcer that
  refuses it, are listed in [`AGENTS.md` → Rules and their enforcers](AGENTS.md#rules-and-their-enforcers).
- **Hard constraints (legal, don't violate):** facts and **emoji flags only**: never
  crests, kits, player photos, or FIFA/Anthropic logos. Keep the *"Not affiliated with
  FIFA, any confederation, league or club, or Anthropic."* disclaimer (core's `DISCLAIMER`,
  which every surface imports) on user-facing surfaces. Prediction-market data is
  **read-only and informational only**: never betting/trading framing.
- **Shared types live in `@claudinho/core`**: don't duplicate them; run
  `pnpm -r typecheck` after changing them.
- **Use [`AGENTS.md` → Validation scope](AGENTS.md#validation-scope).** Code, dependency,
  and executable configuration changes require the full gate (`build` → `typecheck` →
  `test` → `lint`) plus relevant smoke checks. `scripts/gate.sh` is the local form of that
  gate with CI's smokes and guards (one verdict per step, `--commit <message-file>` committing
  only when every step is ok, or, with `--allow-offline-audit`, when the audit alone was skipped
  offline (the commit line says so and the exit stays nonzero)); it does not run
  `pnpm release:qa`, does not fetch the live feed, and leaves CI's Node 22 floor, Windows and macOS
  jobs to the push. Read all three in `scripts/push-and-watch.sh`'s SHA report. After a push,
  `scripts/push-and-watch.sh <branch>` pushes, reads the SHA back, and prints the per-job
  result of the CI run on that SHA. User-facing behavior also requires
  `pnpm release:qa` and an output review. Prose-only changes use diff, link, contract,
  and private-document-boundary checks. While you work, the `verify-claudinho` skill's control
  CLI, `node scripts/verify.mjs` (`--help` lists its commands), drives one surface of the built
  binary offline in an environment of its own and keeps the evidence; it is the inner loop, and the
  control CLI replaces neither CI's jobs nor the live pass, `pnpm release:qa`.

## Adding a competition

The supported competitions are ONE table, `SUPPORTED` in
[`packages/core/src/supported.ts`](packages/core/src/supported.ts), and every written fact of a
competition derives from it. The steps, in their order, are in
[the feature playbook](.claude/skills/claudinho-mode/playbooks/feature.md) ("Adding a competition"); the rule
is the [`AGENTS.md`](AGENTS.md#conventions) "Conventions" bullet "The supported set is ONE table". In short:

1. **The row**: its ESPN slug, an alias (lower case, digits and hyphens, no dot), its name, the
   teams it fields (`nation` or `club`), its kind (`league` or `cup`), a league's season name where
   it has one, its standings shape (`league`, `groups`, `named` with the exact names of its tables and their
   keys, or `none`; a `league` that plays a stage in groups writes those groups' names and keys (`tables`) and
   the names of its one table without their year (`tournaments`) too: ask the feed for each stage of a past
   season, `standings?season=<year>&seasontype=<n>`), the season slugs of its own it files matches under, where
   the shared grammar does not read them (`phases`), what `bracket` and `markets` are
   for it (`offered`, `not-offered-yet`, `not-applicable`; a row may offer a bracket only for the
   bundled competition, whose knockout topology ships with the clients: the derivation refuses any
   other), how often it has an edition, and its `leagueNumber`: the number ESPN states for the
   league (`s:600~l:700` is 700), read from its scoreboard, also written in
   `packages/core/test/fixtures/leagues.json`.
2. **The facts the tests spell per row**: its slug, alias and name in `supported.test.ts`, with the derived expectations the row joins there
   (the standings shape when it is `league`, `named` or `none`, the season-slug map when the row has a season
   name, the no-bracket list when its bracket is `not-applicable`, the market list when its markets
   are `offered`); its accepted values, short forms and other names in `competition-names.test.ts` (a row with
   no short form or other name still gets its entry; omitting a row from the accepted values skips the cases
   for its spellings); its kind in `competition-kind.test.ts` (and its season slug there, when it has one); its standings shape in
   `standings-tables.test.ts` when it is `league`, `named` or `none`, and for every row a standings payload
   recorded from the real feed under `packages/core/test/fixtures/standings/<slug>.json`, with its entry
   in the list of the case that reads it there (the per-league list for a `league` shape, whatever the
   competition's kind; the lettered-groups list for lettered groups; for another shape, numbered groups
   or groups under a league, read that file for the case that fits, or write one; a `named` shape has its own
   file, `named-tables.test.ts`, which holds its tables' names and reads its payload, and a `league` that writes
   groups has one more, `uruguay-tables.test.ts`, which reads a payload of each form). `other-league.test.ts` opens
   every row's payload by itself (a row with no file fails there), but does not replace that entry: it asks only
   that the list of tables is whole for its own competition and for no other; its slug in `espn-canary.test.ts`'s
   watched list (and its league-shape list, when its standings shape is `league`); and, for a `nation`
   row, its slug in `flags-generated.test.ts`'s list of nation competitions (a row left out is never
   checked for flags, and no test fails). All six are under `packages/core/test/`. Other tests use a value because the table does not hold it (an unlisted slug, a refused name,
   an invented row added past the table's end) or pin an output a new row joins (a suggestion list,
   the list of competitions with no table): search
   the tests for the new slug, alias and names first, as the playbook says, and run the whole gate after.
3. **The counted copies**: the framing's "and N more" and the "N competitions" counts that
   `public-copy.test.ts` names, the root `package.json` (`root-package-copy.test.ts`), and the
   MCP Registry card in `packages/mcp/server.json` (`disclaimer.test.ts`).
4. **The keywords**: its alias in `packages/cli/package.json`, `packages/mcp/package.json`,
   `packages/core/package.json` and `.cursor-plugin/plugin.json`.
5. **The README matrix**: `pnpm -r build && pnpm gen:readme-matrix` rewrites the capability table
   in the root README and the CLI's README from the table; a test fails when a committed block
   differs.
6. **The plugin's colors**: its teams in `packages/plugin/hooks/team-colors.ts`, by the provider's id, with the
   plugin's version in its manifest. `plugin-team-colors.test.ts` names each team of the recorded tables that
   has none (it would get pitch green), unless the test's own list holds it.

## Comparing MCP tool contracts

For MCP contract or schema-dependency changes, compare the actual `tools/list` output from the PR
base and head. Use separate checkouts at the recorded base/head SHAs, the same Node version and
environment, and each checkout's own `pnpm install --frozen-lockfile` followed by `pnpm -r build`.

From the base checkout's repository root, run the following. Run it again from the head checkout,
changing the output path to `/tmp/claudinho-tools-head.json`. The request sequence matches the
stdio smoke test, and listing tools makes no provider calls.

```bash
node --input-type=module > /tmp/claudinho-tools-base.json <<'NODE'
import { execFileSync } from 'node:child_process';
const requests = [
  { jsonrpc: '2.0', id: 1, method: 'initialize', params: {
    protocolVersion: '2024-11-05', capabilities: {},
    clientInfo: { name: 'contract-comparison', version: '1' },
  } },
  { jsonrpc: '2.0', method: 'notifications/initialized' },
  { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
];
const output = execFileSync(process.execPath, ['packages/mcp/dist/index.js'], {
  input: requests.map((request) => JSON.stringify(request)).join('\n') + '\n',
  encoding: 'utf8', timeout: 30_000,
});
const replies = output.split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line));
const initialized = replies.find((reply) => reply.id === 1);
const listing = replies.find((reply) => reply.id === 2);
if (replies.some((reply) => reply.jsonrpc !== '2.0') || !initialized?.result ||
    !Array.isArray(listing?.result?.tools) || listing.result.nextCursor) {
  throw new Error('Incomplete or invalid MCP response; inspect before comparing');
}
process.stdout.write(JSON.stringify(listing.result.tools, null, 2) + '\n');
NODE
```

Both captures must exit successfully. Then run
`diff -u /tmp/claudinho-tools-base.json /tmp/claudinho-tools-head.json` and inspect every difference,
including descriptions, annotations, input/output schemas, `additionalProperties`, and ordering.
Record both SHAs and explain intentional changes in the PR; a dependency-only upgrade should not
silently change the contract. Also run `pnpm -F @claudinho/mcp smoke:stdio` on the built head:
it checks transport and an offline tool call, but does not compare the base and head listings.

## Commit attribution

Several AI coding agents work on this repo. If you used one, add a trailer in the last
paragraph of the commit (and credit it in the PR), using the model actually in use, in one
spelling: the key `Co-Authored-By`, the model's short name with no vendor prefix, one line per
agent, e.g. `Co-Authored-By: Claude Code (Opus 5.5) <noreply@anthropic.com>`. See `AGENTS.md` →
"Commit attribution" for the convention.

## Code of conduct

Be kind and constructive. This is a fan project built for fun around the games: keep it
that way. 💛

---

_Built while watching the games._ **#VibingLaVidaLoca** ⚽
