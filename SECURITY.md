# Security Policy

## Reporting a vulnerability

Please report security issues **privately** through GitHub's
[Report a vulnerability](https://github.com/arturogarrido/claudinho/security/advisories/new)
form. That opens a private advisory only you and the maintainer can see, so a fix can ship
before the details are public.

Please do **not** open a public issue for a suspected vulnerability.

Claudinho is a solo, unpaid, open-source side project, so there is **no guaranteed response
time and no bug bounty**. Reports are read and taken seriously, but triage happens when the
maintainer has time.

## Supported versions

Only the **latest published version** of each package is supported. There are no maintenance
branches; fixes ship in a new release rather than as backports.

| Package | Supported |
|---|---|
| `@claudinho/cli`, `@claudinho/mcp`, `@claudinho/core` | latest release only |

They run on Node.js 22 or later (`engines.node` is `>=22`). That is a compatibility floor, not a security
level: run a patched release of the Node 22 or 24 line, because a Node security fix reaches Claudinho only
through the Node you run it on. Claudinho does not check the Node version at run time.

## What Claudinho actually does

Most of what people expect to be risky here isn't present, so this section is offered to save
a reporter time. Every statement below is checkable against the source in this repo.

**No server, no listener.** The MCP server speaks **stdio only**: it binds no port and starts
no HTTP server. The published bundle imports exactly `sdk/server/mcp.js`, `sdk/server/stdio.js`
and `zod`; the SDK's HTTP transports are never loaded. The CLI, the statusline and the Codex footer
(a stdio provider in the CLI, written without the MCP SDK) likewise listen on nothing.

**No credentials.** Claudinho requires no API key, token, or account, and handles none at
runtime. Beyond its own `CLAUDINHO_*` options it reads only environment used for display and
paths: `LANG`, `NO_COLOR`, `XDG_CACHE_HOME`, `XDG_CONFIG_HOME`, `APPDATA` and `LOCALAPPDATA`
(the config and cache directories on Windows), `TERM_PROGRAM` (terminal detection, for the
flag-emoji fallback), and the home directory via `os.homedir()` (`HOME` / `USERPROFILE`). The CLI's
dependencies read a few more, for colour, each depending on the terminal and on what else is set:
picocolors reads `NO_COLOR`, `FORCE_COLOR`, `TERM` and `CI` (and the `--color` and `--no-color`
arguments), and when `claudinho table` draws in colour, cli-table3 loads `@colors/colors`, which
reads `FORCE_COLOR`, `CI` (then `TRAVIS`, `CIRCLECI`, `APPVEYOR`, `GITLAB_CI` and `CI_NAME`),
`TEAMCITY_VERSION`, `TERM`, `TERM_PROGRAM` (then `TERM_PROGRAM_VERSION`) and `COLORTERM`. The MCP
SDK modules the server loads, and zod, read none of their own. It reads one file of its own as input: the config file, `config.json` in the config directory,
which holds the competition and team chosen with `claudinho follow`, and up to two more teams, each
with its own competition; it is read through the
same bounded, non-blocking reader as the cache, never through a symbolic link, and believed
only field by field (a value that fails its grammar is no saved choice, never a guess).

**Two outbound hosts, both public and read-only.**

| Host | Purpose | Notes |
|---|---|---|
| `site.api.espn.com` | live scores, fixtures, standings, a competition's team list | attributed as `Live data: ESPN`; some texts built from its data do not carry that line, for example the market answers, the reply of `claudinho follow`, and an MCP list of a day that is cut at its length after a read that was not whole |
| `gamma-api.polymarket.com` | read-only prediction-market signals | `CLAUDINHO_MARKETS=off` turns off the line in `today` and `match` (CLI and MCP); `claudinho markets` and `get_market_signal` still ask; host allow-listed in code |

Requests are anonymous GETs, with no account and no credentials. Claudinho sets two headers,
`Accept` and a product `User-Agent` (the Node.js runtime adds its standard ones, such as `host`,
`accept-language` and `accept-encoding`): `claudinho/<version> (+https://github.com/arturogarrido/claudinho)`,
the version being the requesting package's, to both hosts. The requests do carry the parameters a
lookup needs: the requested date, for a team list the season the provider just stated, and the competition slug (from `--competition`,
`CLAUDINHO_COMPETITION`, an MCP tool's `competition` argument, or the saved choice in
`config.json`, which selects the ESPN competition path; an alias resolves to its slug offline, and a value that is neither an alias
nor a lower-case dotted slug (letters, digits and underscores) is refused before any request). They use `redirect: 'error'` (no redirect following) and an
abort-signal timeout. A successful response's body is read by one bounded reader
(`readJsonBounded`, `packages/core/src/adapters/http.ts`), which refuses a declared length over
the 5 MiB cap without reading it, otherwise counts the bytes it receives and cancels the stream
at the cap, and parses only a body that stayed under it. A request that ends without its body
read (an error status, or a body refused or unreadable) is aborted. As with any HTTP
request the provider also receives normal transport metadata such as your IP address and
headers; see [PRIVACY.md](PRIVACY.md).

The World Cup's bundled 104-fixture schedule is an **offline fallback** for that competition,
not the default path: live-aware commands try the provider first and degrade to the bundle on any
network or provider error (another competition has no bundle: its schedule is read from the feed,
and an outage is said as one).
That includes `next`, which live-resolves knockout ties before falling back. `team` is the
genuinely offline lookup (it only consults the bundled roster).

**Local writes only.** A cache in `$XDG_CACHE_HOME/claudinho` (default `~/.cache/claudinho`;
`%LOCALAPPDATA%\claudinho` on Windows), written atomically via tmp+rename; beside the cached
snapshot (`state*.json`) it holds the throttle note (`backoff*.json`, a deadline) and the
refresher's attempt record (`attempt*.json`, a timestamp and a count), one of each per scope:
named bare for the World Cup (`state.json`), with the source and competition for another
(`state.espn.eng.1.json`); with extra teams followed, also the record of turns
(`turns.espn.json`, when each followed competition's last background refresh began). The config file
`config.json` in `$XDG_CONFIG_HOME/claudinho` (default `~/.config/claudinho`; `%APPDATA%\claudinho`
on Windows), written only by `claudinho follow`: atomically, with mode 0600 set on every write,
replacing (never writing through) a symbolic link at its path; the MCP server reads it and writes
nothing. The optional `init` commands modify your editor's own config
(`~/.claude/settings.json` or `~/.cursor/cli-config.json`) after saving a one-time `.claudinho.bak`
backup. `claudinho init codex` instead asks Codex to edit its own user config (`config.toml` in `CODEX_HOME`,
default `~/.codex`) through `codex app-server`'s versioned config API: one entry, `mcp_servers.claudinho-footer`,
and the `features.tui_extensions_statusline` flag; Codex writes the file, and `--remove` takes the entry out.
Nothing is uploaded. See [PRIVACY.md](PRIVACY.md) for the full data-handling picture.

**Untrusted input is treated as untrusted.** Feed responses and local cache files enter through
one trust boundary (`packages/core/src/trust/`) and leave as domain types or as a stated reason
they could not. Nothing else builds a `Match` or a `MarketSignal` from raw input. This matters
because there are two ways data reaches a renderer (live from the provider, and read back from
the cache the statusline renders on every prompt), and when those paths had separate rules, a fix
applied to one of them left the other open. Both now end at the same constructor.

Each property below names the test that proves it. If a claim here is not pinned by a test, it is
a claim we cannot make.

- **Allow-listed fields.** Only declared keys are rebuilt, so an injected key cannot ride into
  `--json` or MCP output. Test: `core/test/trust-properties.test.ts` *(property: allowlist)*
- **Validated by runtime type _and range_**, not by the declared type. A field declared `number`
  can hold a string in JSON; scores, minutes and probabilities are also bounded. A malformed
  required score, claimed shootout, or market leg rejects its containing record rather than
  rendering `1e+308` as fact or silently changing what the record means. Tests:
  `core/test/trust-properties.test.ts` *(property: runtime type and range)*,
  `core/test/trust-boundary.test.ts`
- **Control _and format_ characters removed**, filtered by Unicode category rather than by
  code-point range. That covers bidi overrides and isolates, not just ANSI escapes: a single
  U+202E in a team name transposes the *displayed* score under the Unicode Bidirectional
  Algorithm. Test: `core/test/trust-properties.test.ts` *(property: control/format characters)*
- **No emoji is accepted from input at all.** Product glyphs (every flag) are GENERATED from
  the nation, never read from a payload or a cache file. This replaced an emoji carve-out in the
  text filter, and the carve-out is worth describing because it was the single most productive
  bug source here: flags had to travel through the filter, so the filter needed an exemption, and
  an exemption without its own grammar is a channel. Tag characters, then variation selectors,
  then ZWJ each rode through it in turn. A `🏴` plus 42 tag characters is one grapheme cluster
  measuring two display columns that spells a full instruction sentence: invisible on a
  terminal, perfectly legible to a model reading `--json`. There is now nothing to exempt. Tests:
  `core/test/flags-generated.test.ts`, `core/test/trust-properties.test.ts` *(property: no emoji
  in a label)*
- **Bounded** per field (display columns, code points, and grapheme-cluster length), per nested
  collection, and per record count on the MCP and hook surfaces, which is where a model reads.
  Collections are bounded *before* the per-record work, not after, so a large payload cannot cost
  CPU on a 150 ms-budget surface before being discarded. What is bounded is the input EXAMINED,
  not the results kept, so records that cannot be read can never crowd out one that can. Truncation
  is stated, never silent, and exact `+N` counts are shown only after a complete scan; an incomplete
  hot-path scan uses a nonnumeric `+more` marker rather than guessing how many valid records remain.
  The MCP response cap is total, and a depth/width/entry/text preflight bounds the work before
  serialization or recursive shrinking. Schema-preserving reductions carry declared response
  metadata; if the payload cannot fit without violating its output schema, the tool returns a
  bounded explicit error and omits `structuredContent`. Tests:
  `mcp/test/bounded-payload.test.ts`, `mcp/test/response-size.test.ts`,
  `cli/test/hotpath-work.test.ts`, `cli/test/review-round15.test.ts`,
  `core/test/trust-espn.test.ts`
- **Identifiers and timestamps are grammar-checked, not merely stripped**, on both the live and
  cached paths. Both land in model context without being rendered as prose, so they never *look*
  wrong, and stripping control characters leaves printable prose untouched. Timestamps are
  re-emitted in one canonical form, and a date that does not exist is refused rather than rolled
  over into a different one. Tests: `core/test/trust-parity.test.ts`, `core/test/trust-espn.test.ts`
- **Fail closed, including on absence.** A missing field must be at least as rejecting as a wrong
  one; several gates once skipped themselves when their field was absent, which made a more
  malformed payload more likely to be accepted. The same rule governs whole records: an
  unrecognized match status drops the fixture rather than defaulting to `SCHEDULED`, which would
  have erased the score of a match being played. Tests:
  `core/test/trust-properties.test.ts` *(property: absent is at least as rejecting)*,
  `core/test/review-round15.test.ts`
- **Record refusal does not masquerade as a provider outage.** Provider adapters keep their plain
  array contract. A malformed, duplicate, or truncated ESPN record is omitted while readable
  siblings keep their provider attribution; one odd record must not blank a matchday or standings
  table. A transport/JSON failure, an unreadable envelope, or a non-empty provider list with no
  usable records still throws and reaches the domain's degraded fallback. An answer that names
  another league than the one asked, or none, is an unreadable envelope: a scoreboard and a team
  list state the league's slug, a standings document its number (for a slug whose number
  Claudinho has not written down, only that it is no other competition's written number can be checked); test:
  `core/test/other-league.test.ts`. (A team list, asked after
  the table and the fixtures, is the exception: a name that needs the list is then not settled, and the lookup says so.) One stated exception,
  in standings: a payload that holds tables the parser did not inspect (more than 64 children,
  or a child carrying a `children` value other than an empty list) is refused whole, because a table nobody inspected could
  claim a key that was accepted; and a key that two tables claim is shown for neither. Parser-local
  `BoundedList.complete` remains a test and diagnostics property, not a batch-wide kill switch.
  Standings expected scope never authorizes static teams: only the separate
  `standingsFallbackGroups` contract permits a bundled roster. A custom competition therefore
  returns empty + degraded on transport failure, missing capability, or an omitted expected table
  and never receives World Cup teams. An aggregate read uses one fallback verdict because its
  single attribution cannot describe mixed live and static provenance honestly. Tests:
  `core/test/adapter-hardening.test.ts`, `core/test/espn.test.ts`,
  `core/test/standings-live.test.ts`, `core/test/trust-espn.test.ts`,
  `core/test/standings-tables.test.ts`
- **Derived values are recomputed, never trusted**: the market favorite and staleness are
  derived from the sealed data, so a crafted file cannot make the headline contradict the
  numbers, or an old reading claim to be fresh. A team's flag is derived the same way, from its
  name. Test: `core/test/trust-parity.test.ts`
- **"We could not read this" is never recorded as "there is nothing here."** A rejection states
  which KIND it is, and the line for remembering it is whether we understood the bytes. A
  definitive "no market" and a structural ambiguity are both conclusions drawn from a payload we
  read, and both are stable across a refetch, so both may be cached for a TTL. A shape we could
  not read, or a deadline that expired, are facts about *us*: never remembered, always retried,
  the mirror image of never caching a transient error as a real negative. Test:
  `core/test/market-verdict.test.ts`
- **Enrichment completeness reaches every surface.** Default-on market annotations, dedicated
  market tools and their structured output retain the batch's completeness verdict.
  A complete empty read may say "no signal"; an incomplete one carries `marketComplete:false` or
  `complete:false` and an explicit warning, including when cached results are mixed with misses. Tests:
  `cli/test/markets.test.ts`, `cli/test/today.test.ts`,
  `mcp/test/market-completeness.test.ts`

Each property names the negative control that should make it fail. A property test that has not
been made to fail is pinning nothing, so every one of them was verified to go red with its rule
reverted.

**Subprocesses.** Five kinds, each started from an argument array; Claudinho writes no shell
command line but the constant ones in (4) and (5), on Windows. (1) The statusline spawns a detached background refresher via
`spawn(process.execPath, [entry, '_refresh', '--source', source])` (`packages/cli/src/refresh.ts`),
never with `shell: true`; with extra teams followed, `--beside` and the other followed competitions'
slugs come after it. (2) The Claude Code plugin (`packages/plugin/hooks/register.tsx`) runs the installed
CLI through Claude Code's process API (`$.process.run`) at three sites: `claudinho ambient --json`
for the band and for the `/claudinho` command, and `claudinho match <id> --json` for the match
pane. Each run is handed an argument array of fixed words and values taken from the CLI's own
`ambient --json` answer (a match id, a competition slug) or chosen by the plugin (a column count,
a language code), empty stdin, and a timeout (2 seconds for `ambient`, 5 for `match`). Unless
the host's `OS` variable is `Windows_NT`, the plugin hands each run a `PATH` it composes: the
host's `PATH`, then folders under `HOME` it may add (nvm's version folders, and the user-level
global-bin folders of Volta, pnpm, Bun, npm and `~/.local/bin`), then `/opt/homebrew/bin`,
`/usr/local/bin`, `/usr/bin` and `/bin`, and beside it `CLAUDINHO_AMBIENT_ALSO=1` (which asks the CLI
for the extra teams' matches); when it is, the plugin hands none, and the host's environment applies. `PATH`-resolved execution is worth knowing about: on a machine whose `PATH`, home folder or
one of the folders above an attacker already controls, `claudinho`
could resolve to their binary, though such an attacker can generally run code anyway.
(3) The Codex footer, once selected in Codex, runs `claudinho --no-color ambient --json` with its own Node executable
and the CLI's own entry file (`packages/cli/src/codex/footer.ts`): one at a time, killed after 700 ms, its output read
up to 1 MiB, with the environment Codex hands its MCP servers and `CLAUDINHO_AMBIENT_ALSO=1`. (4) `claudinho init codex` and `claudinho doctor` run `codex app-server`
(`packages/cli/src/codex/rpc.ts`) for at most 15 seconds, its replies read up to 2 MiB; on Windows they start it
through the shell, with the constant text `codex app-server` (npm installs Codex as `codex.cmd`). `doctor` starts
the session and asks `config/read`, never an edit. (5) `claudinho doctor` runs `claudinho --version`, the first `claudinho`
on the `PATH` or, for the plugin, in the folders of (2), to know that it starts and which one it is
(`packages/cli/src/installed.ts`): once, and once more for each editor that would run it another way (the plugin's folders,
a folder off the `PATH`, the Node its full command names, and Codex's footer: the Node it is registered with and the program
beside its provider, only where the entry starts them as `init codex` writes it and that package is `@claudinho/cli`). The provider itself
is started beside that program (`askFooter`), there and by `init codex` for its own before it registers it: with that
Node, no `NODE_*` variable, and one MCP `initialize` on its standard input, which reads no setting and starts no program.
Each is stopped after 5 seconds, its output read up to 64 KiB, and only a version taken from it. On Windows `claudinho` goes through the shell, with that
constant text and never a path.

### Things genuinely worth reporting

- A way to make feed or cache content escape sanitization and reach the terminal or the hook's
  context (ANSI/control-character injection, or prompt injection into
  an agent's context).
- A path-traversal or arbitrary-write via `CLAUDINHO_*` environment values, the cache path, or
  the `init` config writers.
- Any outbound request to a host not listed above, or any credential/PII leaving the machine.
- A dependency vulnerability that is actually **reachable** from the stdio server or the CLI:
  reachability is the interesting part, since most advisories against the MCP SDK's transitive
  HTTP stack concern code Claudinho never loads.

### Known, accepted limitations

- The response cap bounds bytes, not parsing time: a body under the 5 MiB cap
  (`MAX_RESPONSE_BYTES`) is parsed whole once received, and the request's timeout bounds the wait
  for the body, not the synchronous parse and market selection that follow. Market selection
  checks every provider string it reads against a bound before any split, case fold, trim,
  regular expression or number conversion runs over it: the event's id; a moneyline market's
  slug, title and id; a selected leg's description, which, when present and not `null`, must also
  be a string; each entry of a market's two outcome arrays, in either form, after the arrays are
  checked for two entries and an encoded one for its length; a liquidity string. A field over its
  bound, or a moneyline market's slug or id, or a selected leg's description, that is present, not
  `null` and not a string, refuses the event as malformed. Every timestamp goes through one
  constructor that refuses an instant over 64 characters before reading it. What is left grows
  with the body, up to the cap: the JSON parse itself, and one pass over the bounded market list.
- Claudinho trusts its data providers for factual accuracy. It fails closed rather than
  displaying invented data, but a compromised upstream feed could still show wrong scores.
- Sanitizing is defence in depth, not a proof. It constrains what reaches output; it cannot
  make a compromised provider's *numbers* correct.
- The bounds above are chosen well above any real football value rather than derived from the
  fixture list, so they stop absurdity, not merely-implausible values.
- The East Asian display-width table is a hand-maintained list of ranges, because JavaScript
  regular expressions expose no `East_Asian_Width` property. It covers the planes that matter here
  and is not claimed to be exhaustive; a miss costs column alignment, not safety.
- Sanitizing normalizes what a *string* can contain, not what it can *say*. A provider that
  serves a plausible-looking team name is echoed as-is; only its shape is constrained.
- Removing bidi CONTROLS does not stop bidi reordering. Strong right-to-left characters (the
  letters of Arabic and Hebrew themselves) reorder their neighbours under the Unicode
  Bidirectional Algorithm with no control character involved, so a name in those scripts can still
  change how an adjacent scoreline reads. Refusing them is not an option: they are legitimate text.
  Both current providers serve Latin-script names, so nothing is reachable today; the structural
  mitigation, if a provider ever serves them, is to isolate each interpolated field (U+2066/U+2069)
  at the formatting layer rather than to filter the input.
- Stripping format characters also removes ZERO WIDTH NON-JOINER (U+200C), which is
  orthographic in Persian and several Indic scripts. Both current providers serve Latin-script
  names, so nothing is lost today; a future adapter serving native-script names would need a
  structural grammar for it, not a blanket carve-out.
- A label carries no emoji at all, so a name that legitimately contained one would lose it. That
  is the trade for having no exemption: while flags travelled through the text filter it needed an
  emoji carve-out, and a carve-out without its own grammar is a covert channel: tag characters map
  one-to-one onto printable ASCII, so one cluster can spell a sentence inside a single two-column
  glyph. Product glyphs are generated from the nation instead, which is why the carve-out could be
  removed rather than fenced.

## Supply chain

All three packages publish from CI with **npm provenance** via OIDC trusted publishing; there
is no long-lived npm token. The release workflow only stages a version on npm: npm publishes it when
the maintainer approves it there with two-factor authentication. GitHub Actions are pinned to full
commit SHAs (not tags), including in the workflow that holds the publishing credential. Dependency
updates and security alerts run through Dependabot.

A new version of a dependency is adopted only once it has been published for seven days.
Dependabot waits that long before it proposes a version update (`cooldown` in
`.github/dependabot.yml`), and pnpm refuses to resolve, or to install from the lockfile, a version
younger than that (`minimumReleaseAge` in `pnpm-workspace.yaml`). Dependabot does not delay a
security update; one that needs a version younger than seven days is adopted by naming that exact
version in `minimumReleaseAgeExclude`, in the change that adopts it. The rule does not cover the
version of pnpm itself, which `packageManager` pins. CI audits the shipped dependencies
(`pnpm audit --prod`) on every push to `main`, and on a pull request that changes the lockfile,
the workspace file, a `package.json` or the CI workflow.

---

Claudinho is an independent, open-source fan project. **Not affiliated with FIFA, any
confederation, league or club, or Anthropic. Nor endorsed by or connected to any of them.**
