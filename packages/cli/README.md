<p align="center">
  <img src="https://raw.githubusercontent.com/arturogarrido/claudinho/main/.github/assets/logo.png" alt="The Claudinho logo: a yellow C around a football, above the word claudinho" width="120">
</p>

# @claudinho/cli ⚽

**Live football scores and fixtures in your terminal, for the competition you follow: the World Cup, the Premier League, LALIGA, the Champions League and 13 more.**
The `claudinho` command also puts the live score in your Claude Code or Cursor CLI statusline, or in Codex CLI’s footer. It
speaks English, Spanish, Portuguese and French, follows your timezone, and prints JSON for scripts.
No API key, no signup, no account.

## Install

It needs Node.js 22 or later. That is the oldest line it runs on, not a security level: run a patched release of
the Node 22 or 24 line.

```bash
npm i -g @claudinho/cli
claudinho follow champions-league    # choose your competition once (every alias is in the table below)
claudinho today
```

Or run it without installing:

```bash
npx @claudinho/cli follow champions-league
npx @claudinho/cli today --lang es --tz America/Mexico_City
```

<!-- DEMO: verbatim `claudinho --tz UTC today 2026-10-14` with the Champions League followed, captured
     Nov 10, 2026, colour off. Never hand-edit. -->
```text
Matches · Wed 2026-10-14
  Champions League

  Feyenoord Rotterdam    3–2  Como                  FT   the scoreboard has spoken!
  LASK Linz              3–6  Liverpool             FT   You'll never walk alone!
  AS Roma                3–4  Real Madrid           FT   Daje Roma!
  Aston Villa            6–0  Fenerbahce            FT   UTV!
  Bodo/Glimt             1–0  Borussia Dortmund     FT   Echte Liebe!
  Manchester City        2–4  Paris Saint-Germain   FT   Blue Moon!
  Real Betis             3–2  FC Porto              FT   ¡Viva er Betis manque pierda!
  Shakhtar Donetsk       3–1  AEK Athens            FT   off to the tunnel!
  Slovan Bratislava      0–3  VfB Stuttgart         FT   the referee calls time!

Live data: ESPN
Not affiliated with FIFA, any confederation, league or club, or Anthropic.
```

Oct 14, 2026's results, asked by their date. With no date `today` shows today's matches, and
`claudinho today tomorrow`, `today sat` or `today +3` show another day's.

## Competitions

The 17 competitions Claudinho follows, by the alias `follow` and `--competition` take:

<!-- competitions:start -->
| Alias | Competition | Teams | Scores | Next | Standings | Bracket | Markets |
|---|---|---|---|---|---|---|---|
| `world-cup` | World Cup | nations | yes | yes | yes | yes | yes |
| `euro` | EURO | nations | yes | yes | yes | not yet | not yet |
| `copa-america` | Copa América | nations | yes | yes | yes | not yet | not yet |
| `nations-league` | UEFA Nations League | nations | yes | yes | yes | not yet | not yet |
| `concacaf-nations-league` | Concacaf Nations League | nations | yes | yes | yes | not yet | not yet |
| `gold-cup` | Gold Cup | nations | yes | yes | yes | not yet | not yet |
| `premier-league` | Premier League | clubs | yes | yes | yes | n/a | not yet |
| `laliga` | LALIGA | clubs | yes | yes | yes | n/a | not yet |
| `serie-a` | Serie A | clubs | yes | yes | yes | not yet | not yet |
| `bundesliga` | Bundesliga | clubs | yes | yes | yes | not yet | not yet |
| `liga-mx` | Liga MX | clubs | yes | yes | yes | not yet | not yet |
| `liga-auf` | Liga AUF Uruguaya | clubs | yes | yes | yes | not yet | not yet |
| `mls` | MLS | clubs | yes | yes | yes | not yet | not yet |
| `champions-league` | Champions League | clubs | yes | yes | yes | not yet | not yet |
| `libertadores` | Libertadores | clubs | yes | yes | yes | not yet | not yet |
| `concacaf-champions-cup` | Concacaf Champions Cup | clubs | yes | yes | n/a | not yet | not yet |
| `club-world-cup` | Club World Cup | clubs | yes | yes | yes | not yet | not yet |

`yes` offered · `not yet` not offered yet · `n/a` the competition has no such thing (a league season with no knockout tie has no bracket; a knockout-only cup has no table).
<!-- competitions:end -->

## Commands

```bash
claudinho follow [ALIAS]    # choose the competition you follow (saved); --team <name> pins your team; --list; off
claudinho follow --also <ALIAS> --team <name>  # a team in another competition too, up to two; --drop <ALIAS> removes one
claudinho today [DATE]      # a day's fixtures in your timezone (default: today), live scores inline; DATE is YYYY-MM-DD, tomorrow, yesterday, a weekday (sat) or +N
claudinho live              # matches in play right now
claudinho next [TEAM]       # a team's next match and a countdown; TEAM is a name or a code (Arsenal, ARS, Real Madrid, MEX), no quotes needed; default: CLAUDINHO_TEAM, else each team you pinned
claudinho table [KEY]       # standings (default: every table); KEY is a group letter, or A1, A-B, LEAGUE, EAST
claudinho match <id>        # one match, with its goals and cards
claudinho bracket [STAGE]   # the knockout bracket, World Cup only (R32, R16, QF, SF, 3P, F); --tree for an ASCII tree
claudinho markets [target]  # World Cup prediction-market odds: today | <DATE> | <id> | next [TEAM]
claudinho team <query>      # a World Cup nation's name or code to its FIFA code, flag and group (team DR Congo)
claudinho prompt            # one compact status line (for a statusline, tmux or Starship)
claudinho init claude       # Claude Code: statusline + score-aware hook, then the MCP line to run
claudinho init codex        # Codex CLI: opt-in football footer (--print to preview, --remove to unregister)
claudinho init cursor       # Cursor CLI: statusline, then the MCP config to paste (--print for the snippets)
claudinho init plugin       # remove the Claudinho statusline and hook from Claude Code (for the Claude Code plugin)
claudinho init-statusline   # just the Claude Code statusline
claudinho init-hook         # just the Claude Code score-aware hook
claudinho init-cursor-statusline  # just the Cursor CLI statusline
claudinho hook              # the live-score block for a Claude Code hook (silent off-match)
claudinho ambient --json    # the statusline and the hook as one JSON object, for a program
claudinho vibe              # a matchday-coder one-liner
claudinho doctor            # check the setup on this machine, and what to type to fix it (--json too)
claudinho star              # how to support the project
```

### Codex CLI footer

Run `claudinho init codex` with Codex on PATH, then restart Codex and select **Claudinho** under
`/statusline` → **Choose a status line provider**. Choose a competition with `claudinho follow` as usual.
The footer relays the `line` from this installation’s `claudinho --no-color ambient --json`, including its
team preference, your [extra teams](#teams-in-more-than-one-competition), language and cache behavior. No competition selected shows `⚽ claudinho follow`.
A cold start shows `⚽ —` until its first refresh, which the first read starts. A failed CLI refresh shows `⚽ —` too;
the next refresh starts a minute later and recovers without reselection.

Setup uses Codex’s native versioned config editor to add `mcp_servers.claudinho-footer` and enable
`features.tui_extensions_statusline`, then reads the config back. Other settings remain in place. When
another copy of Claudinho wrote the footer's entry (before an update moved it, or with another Node), setup makes it run
this copy and keeps what you set in it. Setup refuses an entry Claudinho did not write, and another copy's entry that was
changed to start another way: with a `cwd`, with an `env` variable other than those setup forwards, or with a `NODE_*` or
remote name in `env_vars`. Run through `npx` or the like, setup does not take over another copy's entry, because its own
files are temporary. A copy whose own footer is missing, does not start or is another version's registers nothing: it asks you to install it again. Where what you set in this copy's own entry makes it start another way, setup keeps it and says that it did not check it. It also refuses when another config Codex reads from the directory you run setup in (a trusted
project’s `.codex/config.toml`) defines the footer or turns the custom statusline off. Install also
refuses when the footer's own `disabled_tools` lists `football_footer` or its `enabled_tools` leaves it out (the
picker lists providers from the allowed tools); setup leaves that setting as you wrote it. Entries you added to its
`env_vars` are kept. When setup repairs its entry (a name appended, the entry re-enabled), Codex's editor rewrites the
whole entry in its own style (each list on one line, without the comments inside it), and `--remove` also drops a
comment written directly above the entry. An entry written inline (`claudinho-footer = { … }`, or its `env`) under a
comment or an empty line is written again as a table, without the comments in it or above it, and setup refuses when
`mcp_servers` or `features` itself is written so (inline at all, where you would first delete an entry of your own): Codex's editor would leave that file unreadable. It refuses a config
file over 2 MiB too, since it cannot look at the whole of it. When install has to write, it refuses, writing nothing, if the config Codex
returns leaves less than 256 KiB under setup's 2 MiB read limit, so that its read-back fits (a config already as setup
leaves it needs no write). Make the config smaller, then run it again.
Codex's own edit can still grow a config past that limit (for example when it rewrites stored hook approvals): setup
then says the config is too large to read back, and how to see the entry with Codex itself. A `--remove` that meets one
of these limits prints the steps to remove the entry by hand.
`--print` prints TOML without starting Codex or editing files. `--remove` removes only an entry
Claudinho wrote, this copy or another, leaving the shared feature setting as it was. First choose **Default status line** in Codex to restore the stock footer.
Setup respects `CODEX_HOME` for an isolated profile.

Codex reads the footer about once a second. During a match (live, finished in the last ten minutes, syncing, or
from two minutes before a kickoff) a read can start one `claudinho ambient --json` process; otherwise one starts a minute,
so a countdown can lag by up to a minute. After a refresh that fails, the next one starts a minute later, in a match
too.

This is separate from the nine football MCP tools in `@claudinho/mcp`. Codex’s custom statusline API is
experimental; setup needs Codex **0.171.0** or later and was verified on **0.174.0**. If Node or the CLI installation moves,
run `claudinho init codex` again.
[Repeatable offline demo and troubleshooting](https://github.com/arturogarrido/claudinho/tree/main/scripts/codex-footer)
use a temporary cache and disposable Codex profile.

### Examples

```bash
claudinho follow premier-league --team Arsenal   # follow a league and pin a team
claudinho next                                   # Arsenal's next match, with a countdown
claudinho follow --also champions-league --team Arsenal   # and Arsenal in the cup: `next` now answers for both
claudinho today sat                              # Saturday's matches (also tomorrow, yesterday, +3)
claudinho today --tz America/Mexico_City --lang es
claudinho --competition liga-mx table            # another competition, for one command
claudinho live --json | jq '.matches[].status'
```

### Off the World Cup

`next` finds a team, a club or a country, by its name or code among the competition's teams (its table, its fixtures
from yesterday to 14 days ahead and, when those do not settle it, its team list) and answers its
next match in those days. When several teams match a name it lists them and does not guess. `match <id>` looks in the same days. When the match is not there it names the days it
searched, or, when the provider's answer was not whole, says no match with that id was read; when
the provider cannot be reached, it says so. Between two seasons, `today`, `live`, `next` and
`match` say "Between editions". `bracket` says "This competition has no bracket." on the Premier
League and LALIGA, and "Not available for this competition yet." on every other competition but the
World Cup; `table` says "This competition has no table." on the Concacaf Champions Cup. A club shows by its name (by its code
on the statusline: `ARS 2–1 CHE 50'`), with no flag. `match` says the stage, such as "League",
"Play-offs" or "Quarter-final", a round of the MLS play-offs by its own name, such as "Conference semi-final", or the
provider's own words for a round Claudinho does not know; `next` says it too,
except for a group match.

In a break between match days, an empty `today` names the next day with a match, and an empty
`live` names the next kickoff and its countdown:

```text
  No matches scheduled for this date.
  Next match day: Sat 2026-11-21, 4 matches.
  See them: claudinho today 2026-11-21
```

When nothing is scheduled in the next 14 days, it says so. While a match may be in play, `live` adds
nothing. `--json` may carry `nextDay`, `nextKickoff` or `horizon`.

### One match

`match <id>` lists the goals and cards the provider sent for a match in play or finished, one row
each: the minute (`90+3'` with added time), the kind (goal, own goal, penalty, yellow or red card),
the side and the player when named, a marker before the kind (`⚽` for a goal, an own goal or a penalty, `🟨` for a
yellow card, `🟥` for a red card): `22'  ⚽ Goal  LIV  Ronald Araújo`. An own goal sits under the side it counted for.
The list is what could be read, not a promise that it holds every goal. The answer opens with the score in bold, your
pinned team's name in colour, and a status row (`FT · Kickoff Wed 16:45`). With `--json` it adds `lines` (the rows
the text prints), `rows` (the same rows as styled parts with their roles, for a program that draws them),
`attribution` and `disclaimer`.

### When the data is not whole

When the provider sends a record Claudinho cannot read, `today`, `live`, `next`, `match`, `bracket`
and `markets` say their data may be incomplete. `today` and `live` say it after
their list; the others before what they show. With
`--json` they carry `partial` (with `omitted`, the count of records left out, when it is known). An
empty answer then means nothing was read, not that nothing exists: no next match does not mean a
team is out.

## Choosing a competition

Nothing is followed until you choose. Three sources can choose, and the first one present wins:

1. `--competition <alias>` (or `-c`), for one command;
2. `CLAUDINHO_COMPETITION`, while it is set (the statusline, the hook and `ambient --json` follow it too);
3. the choice `claudinho follow <alias>` saved.

Each takes an alias from the table, its name or a short form (`claudinho follow epl`,
`-c "Premier League"`), or an ESPN slug such as `eng.1`. Any other lower-case dotted ESPN slug works
too, labelled experimental. An unknown value is refused with the nearest alias, when there is one,
and the list. With none of the three, a command that answers for a competition says so and exits 1
(`--json` prints `{ "competition": null, "noCompetition": true }`), the statusline reads
`⚽ claudinho follow`, and the hook stays silent.

`today`, `live`, `next`, `match`, `table`, `bracket` and `markets` name their competition near the
top (`Premier League · from the command line`), and in `--json` as `competition`. `team` reads the World Cup's nations
and carries no `competition`; it is refused when `--competition` or `CLAUDINHO_COMPETITION` chooses
another competition.

**Your team.** `claudinho follow <alias> --team <name>` pins a team in that competition. When you
name no team and `CLAUDINHO_TEAM` is not set, it is the team `next` and `markets next`
answer for, and its match comes first on the statusline and in the hook. A pin belongs to its
competition and never applies to another, whatever chose the competition. Between two seasons
("between editions") `follow --team` saves nothing: pin your team once the next season has started.
A team with no match in the next 14 days can still be pinned, also in a cup it enters later.

**`CLAUDINHO_TEAM`** replaces the pin while it is set. `next` and `markets next` take it
as a name or a code. The statusline and the hook take a code (`ARS`); on the World Cup a nation's
name works too (`mexico`). Off the World Cup a team's name there puts no team first, and the pin is
not used either.

### Teams in more than one competition

One competition is the main one. Beside it you can follow up to two more teams, each in another
competition:

```bash
claudinho follow premier-league --team Arsenal
claudinho follow --also champions-league --team Arsenal
claudinho follow --also laliga --team Barcelona
```

```text
  Following: Premier League
  Team: Arsenal (ARS)
  Also: Arsenal (ARS) in Champions League
  Also: Barcelona (BAR) in LALIGA
```

`claudinho follow --drop champions-league` removes one.

- **An extra one is a team, not a competition.** The statusline, the hook, `vibe` and the Codex footer
  show that team's matches and no other team's there. Your teams come first, the main one leading; the
  hook ends an extra team's line with its competition's name.
- **`next` with no team** answers for each of your teams, the soonest match first, each under its
  competition. `--json` keeps the main team's answer at the top and lists the others in `also`.
- **`today`, `live`, `match`, `table`, `bracket` and `markets`** answer for one
  competition: the main one, or the one `--competition` or `CLAUDINHO_COMPETITION` names. With `--competition champions-league`,
  `next` answers for the team you follow there.
- **`--competition`, `CLAUDINHO_COMPETITION` or `CLAUDINHO_TEAM` set to a value:** one competition, as
  before; the extra teams wait until it is gone. An empty value counts as unset.
- **`follow <alias>`** changes the main competition and keeps the extra teams. Move to an extra team's
  competition, and that team becomes the main one. `follow off` forgets all of them. A `claudinho` older than 0.17.0 ignores
  the extra teams, and a `follow` of it that saves (a competition or `--team`) removes them from the file.
- **Requests.** One background refresh runs at a time, and each competition waits its turn. An extra
  team's competition is read about every 30 seconds while that team can be playing. Outside that, it is
  read far less often: its schedule about once an hour, sooner while reads fail or are throttled; a World
  Cup team in the tournament's match windows, and its knockout pairings in that phase.

### What `claudinho follow` shows

**`claudinho follow`** shows the choice and where it came from; `claudinho follow off` forgets it
(it deletes `config.json`). `follow --json` prints the same facts as its text:

- `competition`: with `follow` alone, what this command follows (`--competition`, else
  `CLAUDINHO_COMPETITION`, else the saved choice). After a write or `off`, what the next command
  follows: while `CLAUDINHO_COMPETITION` is set, that is the environment's choice, not the one just
  saved. With nothing chosen it is `null`, beside `noCompetition: true`; when the value that decides
  it is refused, it is `null`, beside `refused` (a refused value that does not decide it is only in
  `refused`).
- `override`: `flag` or `env` when that competition does not come from the saved choice.
- `sources`: the `--competition`, `CLAUDINHO_COMPETITION` and `CLAUDINHO_TEAM` values this command
  ran under, each competition as its resolved slug (`laliga` is `esp.1`).
- `refused`: each refused value under `flag`, `env` or `team` (a `CLAUDINHO_TEAM` with nothing
  readable is `"team": ""`).
- `saved`: the file as read, or as written, the extra teams in its `also`; `null` when there is none, with `reason` saying why.
- `path`: the file's path; after `off`, `removed` says whether there was a file.

### Where it is saved

Your choice is `config.json` in `$XDG_CONFIG_HOME/claudinho/` when `XDG_CONFIG_HOME` is an absolute
path, else in `%APPDATA%\claudinho\` on Windows, else in `~/.config/claudinho/`. The cache follows the
same rule: `$XDG_CACHE_HOME/claudinho/`, else `%LOCALAPPDATA%\claudinho\` on Windows, else
`~/.cache/claudinho/`. A relative `XDG_*` value is ignored. `claudinho follow off` deletes the
choice; delete the cache folder yourself after `npm rm -g @claudinho/cli`.

### Other settings

`CLAUDINHO_NO_STAR=1` turns off the occasional "star the repo" line under the interactive commands. `CLAUDINHO_DEBUG=1` prints the data provider's failures to stderr.

## Is it set up right? `claudinho doctor`

`claudinho doctor` checks what is set up on this machine and says what to type where something is not right: what
you follow, the saved scores, Claude Code, Cursor CLI and Codex CLI, then, once you follow something, the statusline as
it reads now.

| Mark | Meaning |
|---|---|
| `✓` | it is set up, and `doctor` sees nothing wrong with it |
| `!` | look at it: part of it does not work, or `doctor` cannot tell |
| `✗` | it was set up and is broken: the fix is under it |
| `-` | not set up, or not checked, which is not a problem |

It exits 1 when there is a `✗` (or, as every command, when an option is one it does not know). It writes nothing itself
and asks no score provider for anything. It runs `claudinho --version`, to see that the one an editor would find starts and
is not too old for the plugin, and the same of the Claudinho your Codex footer runs. For the Codex row, with `codex` on
your PATH, it starts Codex's own `codex app-server` and asks it for its settings; Codex may write in its own folder and contact its own servers, as it
does whenever it starts. It never runs a statusline command or a
hook of your own (one that `init` wrote and you added to is yours too), so it never says that one works: that is `-`, or `✗` when the statusline runs a file that is gone or
cannot be run. It prints nothing of what your settings run, and your home folder prints as `~` (a path that
names you in another way, as its last part alone: `…/config.json`), so the answer can go in a bug report. Every command
repeats a path you typed the same way (but in `--json`, and where `init` and `follow` name the file they write). `--json` gives `doctor`'s answer to a
program: `ok`, the versions, `checks` (each with `id`, `status`: `ok`, `warn`, `fail` or `off`, `message` and, when there
is one, `fix`, with a remark on it as `note`) and `line`, the statusline (null while nothing is followed), and `disclaimer`.

## Options

| Flag | Description |
|---|---|
| `--lang <code>` | `en`, `es`, `pt`, `fr` (also `CLAUDINHO_LANG`; falls back to `$LANG`) |
| `--tz <zone>` | an IANA timezone, such as `America/Mexico_City` (also `CLAUDINHO_TZ`; default: your system's). Kickoff times **and** the day a match falls on use this zone. |
| `--json` | machine-readable output for scripts |
| `--no-color` | no ANSI color (also `NO_COLOR`; off automatically when piped) |
| `-c, --competition <alias\|slug>` | the competition for this command (see [Choosing a competition](#choosing-a-competition)) |
| `--flavor <level>` | commentary: `full` (default), `subtle` or `off` (also `CLAUDINHO_FLAVOR`) |
| `--no-markets` | hide World Cup market odds in `today` and `match` (also `CLAUDINHO_MARKETS=off`) |
| `--source <name>` | the live data provider (advanced) |

Team codes: a nation's is FIFA's 3 letters (`MEX`, `BRA`, `ENG`); a club's is the provider's
abbreviation (`ARS`, `LEE`). A team is also found by its name (`next Arsenal`, `next Mexico`).

### Commentary

By default a match line ends with a short line of commentary in your language: `¡GOOOOL!` on a
goal, `¡a cancha llena!` before kickoff, something for the break and the last ten minutes. The bank
holds a few hundred lines in four languages, and a day's list does not repeat one while the bank has
another. When a side has a rally cry of its own, the cry takes the slot (Mexico's `¿Y si sí?`, Pumas'
`¡Goya!`, Arsenal's `COYG!`; your pinned team's when both sides have one). A postponed or cancelled
match gets neither, and one still listed as scheduled hours after its kickoff gets no commentary, only its cry.
The commentary reaches `--json` only in `match --json`'s `lines` and `rows`,
which are the text's own rows.

- `--flavor full` *(default)*: before kickoff, in play, goals, the break, the closing minutes and full time
- `--flavor subtle`: goals, full time, draws and the rally cries only
- `--flavor off`: just the facts

## Prediction-market odds (World Cup)

For World Cup matches, `claudinho markets` shows a "who's favored" line: the percentages Polymarket's
public market data implies, for a date, a match, or a team's current match (one whose kickoff time
passed less than about three and a half hours ago and that the feed has not marked finished) or,
with none, its next. A short version appears under `today`
and `match` when a reliable market
exists. **Informational only, not betting
advice:** no trading, no links. A match with no clean market, and a finished match, shows nothing.
With `--json`, `markets` carries `complete`, and `today` and `match` carry `marketComplete`. `false`
means the optional market read did not finish, and the text says so: it is not "no market".
Turn the short version off with `--no-markets` or `CLAUDINHO_MARKETS=off`; `claudinho markets`
still answers. The statusline and the hook never show market data.

## Statusline: Claude Code

```bash
claudinho init-statusline          # edits ~/.claude/settings.json (backed up first)
claudinho init-statusline --print  # just print the snippet
```

The statusline reads a local cache and never waits on the network. A background process refreshes
the cache. When several matches are live it shows up to eight side by side, and counts the rest
(`+N`): `⚽ ARS 2–1 CHE 67' · LIV 0–0 MNC 12'`. When your team is in play it shows that match,
with your extra teams' matches beside it, and counts the others.
With nothing in play it counts down to the next match: `⚽ ARS vs LEE in 2d4h`. From kickoff until the data provider
marks the match live, for up to 30 minutes, it reads `⚽ BET vs BAR now` instead of moving on to the next fixture.
The statusline is English in every language.

- `CLAUDINHO_TEAM=ARS`: that team's match first, the others counted (`+N`). Give a code; on the World Cup a nation's name works too. A pinned team does the same when this is not set. Your extra teams' matches come first too, after the pinned team's.
- `CLAUDINHO_MAX=2`: show at most this many live matches when your team is not in play (default and maximum: 8); the rest are counted.
- `CLAUDINHO_COMPACT=0`: show team codes beside the flags.
- `CLAUDINHO_FLAGS=off`: no flag emoji: team codes on the statusline, in `bracket` and `vibe` and in `match`'s timeline, plain names in `today`, `live`, `next`, `table`, `team`, `markets` and the hook (automatic in Warp, which cannot draw them). `CLAUDINHO_FLAGS=on` keeps the flags.

The same `claudinho prompt` works in tmux (`set -g status-right '#(claudinho prompt)'`) and as a
Starship custom command.

Running a local build (a checkout, no global `claudinho`)? `init-statusline`, `init-hook` and
`init-cursor-statusline` take `--command`. From the checkout's root, after a build:
`node packages/cli/dist/index.js init-cursor-statusline --command "node \"$PWD/packages/cli/dist/index.js\" prompt"`.

### Score-aware Claude: the hook

```bash
claudinho init-hook                # edits ~/.claude/settings.json (backed up first)
```

The hook runs on every prompt you send in Claude Code. During a match it adds the live score to
what Claude reads, so Claude can mention it. Off-match it adds nothing. Restart Claude Code to
activate it.

**Moving to the Claude Code plugin?** The plugin draws the score above the prompt and adds the
score to your prompts itself. Run `claudinho init plugin` first: it removes the statusline whose
command is `claudinho prompt` and the hook whose command is `claudinho hook` (the commands
`init claude`, `init-statusline` and `init-hook` write by default), and keeps every other setting.
Whatever you added to those two entries (a `timeout`, a `padding`) goes with them. Any other command stays (a wrapper, an
`npx` form, a `--command` one, a hook of another type or with `args`); `init plugin` names it when
it mentions `claudinho`. Then see the
[plugin's README](https://github.com/arturogarrido/claudinho/tree/main/packages/plugin#readme).

## Statusline: Cursor CLI

Cursor CLI is Cursor's agent in the terminal.

```bash
claudinho init-cursor-statusline          # edits ~/.cursor/cli-config.json (backed up first)
claudinho init-cursor-statusline --print  # just print the snippet
```

It runs the same `claudinho prompt`, so the settings above apply. `export CLAUDINHO_CURSOR_META=auto`
adds a second line with the model, the context in use, the worktree and the vim mode. Cursor's
prompt hook cannot pass the score to the model yet, so the score-aware hook is Claude Code only.

## For a program: `claudinho ambient --json`

`claudinho ambient --json [--columns N]` prints the statusline and the hook as one JSON object on
one line, for a program that draws them itself (the Claude Code plugin does). It reads the local
cache, never the network (it may start the background refresh, as the statusline does), and exits 0
whatever the cache holds.

| Field | What it holds |
|---|---|
| `api` | the number of this contract, `1`, first in every object the command prints (the view, the first-run object, the refused one). It is raised only when a change would make an older reader misread the object, never for a field added; it is not the CLI's version |
| `line` | the line `claudinho prompt` prints, but in the CLI's language (`--lang`; `prompt` itself stays English), fitted to `--columns N` with its `+N` count kept. Its `+more`, the World Cup's sign-off and `⚽ —` stay English, and the countdown's units (`2d4h`, `17m`) are the same in every language |
| `lineParts` | the same line in parts, each shown score marked `strong`; their texts joined equal `line` |
| `idle` | `true` on the end-of-edition line, however narrow the fit |
| `empty` | `true` when nothing is known |
| `syncing` | `true` on the `live · syncing…` line (a match in its window, no whole live read): poll at the live pace, whatever `next` names. An added field: `api` stays `1` |
| `context` | the hook's block, or `null` |
| `live` | the live matches, each with `picked`, `pinned`, `pinnedSide` (`home`, `away` or `null`: your saved team's side, never `CLAUDINHO_TEAM`'s), `names` (the two names the hook's line uses), `lastGoal` (the last goal, only when the provider's goals add up to the score, none listed twice, the credited side having scored; else `null`) and `line` (the hook's own line for it) |
| `finished` | the matches the refresher saw in play and then read at full time, each for 10 minutes from that read, while the snapshot's last live read was whole; each with `pinnedSide`, `names` and a `line` ending `(FT)` |
| `current` | whether `live` is a current, whole read: an empty list means nothing is on only when this is `true` |
| `next` | the fixture the countdown names (a kickoff that passed less than 30 minutes ago, still listed as scheduled, included), never a match in `live` |
| `pick`, `competition` | the team preferred and the competition followed |
| `lang`, `words` | the CLI's resolved language, and the words of the plugin's goal and full-time moments in it |
| `degraded`, `source`, `updatedAt`, `staleAfter` | where the data came from, when, and when its live scores stop being shown |
| `lead`, `also` | only for a program that asks (below), while extra teams are in effect: the match the line names first (before the line is cut to its width), as its competition's slug and its id, or `null`; and each extra team's own `live`, `finished`, `current`, `syncing`, `next` and the rest, its matches alone |
| `disclaimer`, `attribution` | the non-affiliation sentence, and the provider's (`Live data: ESPN`; `null` with no snapshot, on the end-of-edition line and when nothing is known) |

**Extra teams.** Without `CLAUDINHO_AMBIENT_ALSO=1` in the command's environment, the object is about one
competition, as before. With it, while the extra teams are in effect (`--competition`,
`CLAUDINHO_COMPETITION` and `CLAUDINHO_TEAM` unset or empty), `line`, `lineParts`, `idle`, `empty`,
`syncing`, `context` and `attribution` are across all your teams, `lead` and `also` are added, and every
other field stays the main competition's. A CLI older than 0.17.0 ignores the variable.

Read `idle`, `empty` and `syncing`, never the text of `line`, to decide what the line is. With nothing chosen
it prints `{ "api": 1, "competition": null, "noCompetition": true }` and the first-run line.

## How it works

The World Cup's schedule (104 matches, with venues and kickoffs) ships with the package, so it works
offline. Every other competition's schedule, and every live score, comes from ESPN's public
scoreboard (an answer from it says `Live data: ESPN`). World Cup market odds come from
Polymarket's public data. Rate limits are respected, and the CLI backs off when a provider asks it
to.

## Privacy

No accounts, no telemetry, no analytics, no tracking, and no Claudinho server. The CLI asks ESPN
(and Polymarket, for World Cup odds) for public data with nothing about you attached; those services
still see standard request metadata, such as your IP address, like any web request. It keeps your
choice and a cache of public match data on your machine (see [Where it is saved](#where-it-is-saved)).
`init claude` and `init cursor` edit only the settings file they name, after a
one-time `.claudinho.bak` backup; `init codex` asks Codex to make its own edit to Codex’s user config.
Nothing is uploaded. Full policy:
[PRIVACY.md](https://github.com/arturogarrido/claudinho/blob/main/PRIVACY.md).

## License

MIT © 2026 Arturo Garrido · [source and issues](https://github.com/arturogarrido/claudinho) ·
like it? [star it on GitHub](https://github.com/arturogarrido/claudinho) (`claudinho star` shows how).

Independent fan project. Not affiliated with FIFA, any confederation, league or club, or Anthropic.

_Built while watching the games._ **#VibingLaVidaLoca** ⚽
