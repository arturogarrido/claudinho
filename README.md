<h1 align="center">
  <img src=".github/assets/logo.png" alt="Claudinho" width="140">
</h1>

<p align="center">
  <a href="https://www.npmjs.com/package/@claudinho/cli"><img src="https://img.shields.io/npm/v/@claudinho/cli?label=%40claudinho%2Fcli&color=cb3837" alt="npm: @claudinho/cli"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="license: MIT"></a>
  <a href="https://github.com/arturogarrido/claudinho/actions/workflows/ci.yml"><img src="https://github.com/arturogarrido/claudinho/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
</p>

<p align="center">
  <img src=".github/assets/plugin.gif" alt="Claude Code with the plugin during Real Betis v Barcelona on Oct 17, 2026: beside a coding answer, a toast and the mascot say GOAL! Barcelona, Rodri 41', the band shows the score in bold, and the match pane lists the goals and cards" width="800">
</p>

<p align="center"><strong>Your Claude Code celebrates when your team scores.</strong></p>

Claudinho puts live football beside your coding agent. The Claude Code plugin (a Claude Code mod)
shows the score above your prompt, says your team's goals in a toast, celebrates them with the Claude mascot and opens a
match pane with the goals and cards. The MCP server lets any agent answer "how is my team doing?" mid-task, and
the CLI and statusline bring the same scores to your terminal. It follows the competition you
choose: the World Cup, the Premier League, LALIGA, the Champions League and 13 more (Liga MX, Serie A,
the Bundesliga, the Libertadores and the rest are in [the table below](#competitions)).
No API key, no signup, no account.

## New: your team's look, a Claude Code desktop theme

<p align="center">
  <img src=".github/assets/team-look.gif" alt="An illustration of a Claude Code session with the plugin's pixel-art stadium at the bottom right during Spain v Argentina: the ball flies into the net, the scoreboard flashes GOOOAL and Spain's red and yellow, fireworks go off, the fans jump, a toast says GOAL! Spain, Ferran Torres 106', and the score above the prompt changes to 1-0." width="800">
</p>

The plugin can now dress the Claude desktop app in your team's colors and draw a scene behind your session: a
band of color, a pitch with your team's scarf, or a pixel-art stadium. The stadium's fans show up when
your team's match is live. A goal sets off fireworks, and the scoreboard flashes the goal word in your language
(`GOOOAL`, `GOOOL` in Spanish and Portuguese, `BUUUT` in French) and the scoring team's colors (for your national
team, its flag's colors). It is off until you turn it on: set `teamTheme` to `on` and `teamScene` to `pixel` in the
plugin's options (`teamScenePlace: left` puts the stadium at the bottom left). In the desktop app the stadium also
sounds its state once you turn on the speaker in the session's title bar: a crowd's murmur, a roar at your team's goal. The look shows in the Claude desktop
app (in a test on Nov 22, 2026, the Claude mobile app showed neither its colors nor its scene). The details are in
[The team look](packages/plugin/README.md#the-team-look).

The clip is an illustration: the plugin's own drawing over a mock session, with the goal of the 2026 World Cup final.

## Set it up in one step

In Claude Code, paste this prompt. Claude asks which competition and team you follow, installs the
CLI, follows your choice, checks that it works, and hands you the one line you type yourself:

```text
Set up Claudinho, the live football plugin for Claude Code. If you cannot run commands on
my computer, say so and stop. Run only the commands named here, and nothing else. Before
you run anything, ask me which competition to follow (for example the Premier League,
LALIGA, Liga MX, the Champions League or the World Cup) and which team to pin, if any, and
wait for my answers. Then run `node --version`: if it is older than 22, stop and tell me
to install Node.js 22 or later. Install the CLI with `npm i -g @claudinho/cli`, then run
`claudinho follow --list` to find the alias of my competition. Run
`claudinho follow <alias>`, or `claudinho follow <alias> --team <my team>` if I named one;
if it cannot pin the team, show me what it printed and ask me again. Run
`claudinho init plugin`: it removes Claudinho's own statusline and prompt hook from Claude
Code's settings if an earlier setup wrote them, and changes nothing otherwise. Check the
setup with `claudinho next` if I pinned a team, else `claudinho today`, and show me what
it printed. You cannot install a plugin yourself, so as the last step tell me to type
`/plugin install claudinho --marketplace arturogarrido/claudinho` at the prompt of Claude
Code in a terminal (the desktop app cannot run it), answer `y` to add the marketplace, and
press Enter for the user scope. Then tell me how to undo all of it:
`claude plugin uninstall claudinho@claudinho`, `claudinho follow off`, then
`npm rm -g @claudinho/cli`, and tell me that the saved choice and the cache folders are
listed under "Where it is saved" in the CLI's README:
https://github.com/arturogarrido/claudinho/tree/main/packages/cli#where-it-is-saved
```

On default permission settings Claude asks you to approve each command. The plugin's install line
is a slash command, which only you can type, so that step stays yours. The same steps by hand:
[Claude Code plugin](#claude-code-plugin).

## Try it

```bash
npx @claudinho/cli follow champions-league   # choose your competition once
npx @claudinho/cli today                     # today's matches, in your timezone
npx @claudinho/cli live                      # the matches in play right now
```

Claudinho needs Node.js 22 or later. That is the oldest line it runs on, not a security level: run a patched
release of the Node 22 or 24 line.

Your league instead? `follow premier-league`, `follow liga-mx`, `follow laliga`: every alias is in
[Competitions](#competitions). Add `--lang es` (or `pt`, `fr`) for Spanish, and pin your team with
`follow champions-league --team Arsenal`.

## Pick your setup

Start with the first row and add what you want. Every row but the MCP server needs the `claudinho`
command from the first row. The plugin replaces the Claude Code statusline and the prompt hook: use
the plugin or those two rows, not both.

| You want | What it changes | Command |
|---|---|---|
| Scores in the terminal | installs the `claudinho` command; it keeps your choice and a cache on your machine ([where](https://github.com/arturogarrido/claudinho/tree/main/packages/cli#where-it-is-saved)) | `npm i -g @claudinho/cli` |
| The live score under your Claude Code prompt | Claude Code's statusline | `claudinho init-statusline` |
| The live score above your Claude Code prompt, a toast and a celebration on a goal, and a match pane | installs a Claude Code plugin | [Claude Code plugin](#claude-code-plugin) |
| Claude Code to know the live score when you ask it something | adds a prompt hook (the plugin does this too) | `claudinho init-hook` |
| The countdown and live score in Codex CLI | Codex CLI’s custom footer | `claudinho init codex` |
| The live score in Cursor's terminal agent (Cursor CLI) | Cursor CLI's statusline | `claudinho init cursor` |
| To ask your agent about football | adds an MCP server (a set of tools your agent can call) | [MCP server](#mcp-server-any-agent) |

The statusline and the plugin's band read a local cache and never wait on the network. The
plugin's match pane is different: it runs `claudinho match <id>`, which asks the data provider.
Off-match, the prompt hook adds nothing to what the model reads.

## Competitions

Nothing is followed until you choose one. `claudinho follow <alias>` saves your choice (a name or a
short form works too: `claudinho follow epl`), and the commands, the statusline, the plugin and the
MCP server follow it. Three things stay the World Cup's whatever you follow: `claudinho team` and
the MCP tool `get_team` read its nations, and the MCP resource `fixtures://{date}` is its bundled
schedule. `claudinho team` is refused when `--competition` or `CLAUDINHO_COMPETITION` chooses
another competition. `claudinho follow --list` lists every alias with what it offers,
`claudinho follow` shows your choice, and `claudinho follow off` forgets it.

**Your teams in more than one competition.** Follow one main competition, and up to two more teams,
each in a competition of its own:

```bash
claudinho follow premier-league --team Arsenal            # the main competition
claudinho follow --also champions-league --team Arsenal   # the same club in another competition
claudinho follow --also laliga --team Barcelona           # and another team
claudinho next                                            # the next match of each one
```

`claudinho next`, the statusline, the prompt hook, `claudinho vibe` and the Codex footer then cover all
of them, and `claudinho follow` lists them; from an extra competition they show your team's matches and no
other team's. An agent that asks the MCP server for your next match, naming no team and no competition, is
answered for each of them too, while the server sets neither `CLAUDINHO_TEAM` nor `CLAUDINHO_COMPETITION`. `today`, `live`, `match`, `table`, `bracket` and `markets` answer for one competition. The
[CLI README](packages/cli/README.md#teams-in-more-than-one-competition) has the rules, and what
`--competition`, `CLAUDINHO_COMPETITION` and `CLAUDINHO_TEAM` change. `claudinho follow --drop champions-league`
removes one. The Claude Code plugin shows them too, from plugin 0.14.0 with CLI 0.17.0 (off
Windows; there it shows the main competition alone).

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

**One competition at a time.** A pinned team belongs to its competition: pinning Arsenal in the
Premier League does not follow its Champions League matches. Ask another competition for one
command with `--competition` (`claudinho --competition champions-league next Arsenal`), or set
`CLAUDINHO_COMPETITION` for a shell. Details: the
[CLI README](https://github.com/arturogarrido/claudinho/tree/main/packages/cli#choosing-a-competition).

<!-- TABLE: a real capture, `claudinho table` with the Champions League followed, on Oct 14, 2026,
     the top of the 36-club league phase, rendered to a PNG. -->
<p align="center">
  <img src=".github/assets/table.png" alt="The top of the Champions League league-phase table from claudinho table, on Oct 14, 2026" width="640">
</p>

## Install

### The terminal

```bash
npm i -g @claudinho/cli
claudinho follow champions-league --team Arsenal
claudinho today
claudinho today sat            # Saturday's matches (also tomorrow, yesterday, +3)
claudinho next                 # your pinned team's next match, with a countdown
claudinho table
claudinho match <id>           # one match, with its goals and cards
```

<p align="center">
  <img src=".github/assets/hero.png" alt="claudinho live during the Champions League on Oct 14, 2026: seven matches in play around the 27th minute, each with its score, minute and a line of commentary or a rally cry" width="800">
</p>
<!-- LIVE: a real capture, `claudinho live` with the Champions League followed, during the
     Oct 14, 2026 19:00 UTC batch. Not a recording: the command's real output at that moment,
     rendered to a PNG. -->

<!-- DEMO: verbatim `claudinho --tz UTC match 401915415` (a finished Champions League match, Oct 14,
     2026), the Champions League followed with Liverpool pinned, colour off. Never hand-edit. -->
```text
LASK Linz 3–6 Liverpool
  Champions League
  League phase · Raiffeisen Arena (Linz), Linz, Austria
  FT · Kickoff Wed 16:45
  You'll never walk alone!

  22'  ⚽ Goal         LIV  Ronald Araújo
  24'  ⚽ Goal         LIV  Bradley Barcola
  37'  ⚽ Goal         LIV  Bradley Barcola
  51'  ⚽ Goal         LIV  Jeremie Frimpong
  63'  ⚽ Goal         LAS  Robert Ljubicic
  66'  ⚽ Goal         LIV  Bradley Barcola
  72'  ⚽ Goal         LIV  Lewis Koumas
  74'  ⚽ Goal         LAS  Florian Flecker
  77'  ⚽ Goal         LAS  Florian Flecker
  80'  🟨 Yellow card  LAS  Daniel Elfadli

Live data: ESPN
Not affiliated with FIFA, any confederation, league or club, or Anthropic.
```

This is a capture from Oct 14, 2026. Off the World Cup, `match <id>` finds a match from yesterday
to 14 days ahead, so run it with a current id (`claudinho today --json` lists each match's `id`).

The commands, their options and their `--json` output: the [CLI README](https://github.com/arturogarrido/claudinho/tree/main/packages/cli#readme).
To remove it: `claudinho follow off` (it deletes the saved choice), then `npm rm -g @claudinho/cli`,
then delete the cache folder (the CLI README says
[where it is](https://github.com/arturogarrido/claudinho/tree/main/packages/cli#where-it-is-saved)).

**Something not showing?** `claudinho doctor` checks the setup on your machine (your competition, the saved scores,
Claude Code, Cursor CLI and Codex CLI) and says what to type to fix it. It changes none of your settings.

### Claude Code plugin

The plugin shows the live score (or the countdown to the next match) above your prompt, with the score in bold. A
toast says what happened (`⚽ GOAL! Liverpool · Ronald Araújo 22' · LASK Linz 0–1 Liverpool`, or
`Full time · LASK Linz 3–6 Liverpool · Liverpool win`). When your team scores, and when it wins or draws, Anthropic's
Claude mascot celebrates in the band for a few seconds. With the `toasts` option set to `all`, it also celebrates any
goal in a match that is not your team's. `/claudinho match` opens a pane with the goals and cards.
The band, the toasts, the celebration and the pane speak English, Spanish, Portuguese or French (the plugin's
`language` option). A few fixed words stay English; the plugin README lists them. The capture at the top of this
page is the plugin in a real session.

<p align="center">
  <img src=".github/assets/pane.png" alt="The match pane in Claude Code: Brentford 1–2 Liverpool, its goals and cards with each player" width="640">
</p>

```bash
npm i -g @claudinho/cli
claudinho follow champions-league --team Arsenal   # the toasts and the mascot are for your pinned team by default
claudinho init plugin          # only if Claudinho's statusline or hook is in Claude Code's settings
```

`claudinho init plugin` removes, from Claude Code's settings, the statusline whose command is
`claudinho prompt` and the prompt hook whose command is `claudinho hook` (the commands `init claude`,
`init-statusline` and `init-hook` write by default), so the score does not show twice.

Then, in Claude Code in a terminal:

```
/plugin install claudinho --marketplace arturogarrido/claudinho
```

While a match is live, the plugin also puts the live score beside each prompt you send, so Claude
knows it (from its last reading, when that reading is current and recent). Off-match it adds
nothing, and the plugin's `context` option turns it off. The plugin reads everything from the
installed CLI and never fetches anything itself. Options, the desktop app and the details: the
[plugin README](https://github.com/arturogarrido/claudinho/tree/main/packages/plugin#readme).
To get new versions on their own, turn on auto-update for the `claudinho` marketplace once
(`/plugin`, the **Marketplaces** tab, **Enable auto-update**); Claude Code leaves it off by default
for this marketplace. A new version then installs after a session starts, and loads in the next
session you start or after `/reload-plugins`.
To remove it: `claude plugin uninstall claudinho@claudinho`.

The plugin needs `@claudinho/cli` 0.12.0 or later; with no CLI or an older one it says what to run, as the plugin
README [says](https://github.com/arturogarrido/claudinho/tree/main/packages/plugin#which-cli-it-needs).

### Claude Code without the plugin

```bash
npm i -g @claudinho/cli
claudinho init-statusline      # the live score under the prompt
claudinho init-hook            # optional: Claude knows the live score during a match
```

Or both at once, plus the MCP line to run: `claudinho init claude`. Each command backs up
`~/.claude/settings.json` first (to `settings.json.claudinho.bak`, once). Restart Claude Code to see
it. To remove both: `claudinho init plugin`. It removes them when their commands are still
`claudinho prompt` and `claudinho hook`, and keeps every other setting. Running a local build
instead of the global command? `init-statusline`, `init-hook` and `init-cursor-statusline` take
`--command`. From the checkout's root, after a build:
`node packages/cli/dist/index.js init-cursor-statusline --command "node \"$PWD/packages/cli/dist/index.js\" prompt"`.

### Cursor CLI

Cursor CLI is Cursor's agent in the terminal. One command puts the live score in its statusline and
prints the MCP config to paste:

```bash
npm i -g @claudinho/cli
claudinho init cursor
```

<p align="center">
  <img src=".github/assets/cursor-cli-statusline.png" alt="Live Champions League scores in the Cursor CLI statusline, under the prompt, on Oct 14, 2026" width="640">
</p>

Restart your agent session to see it. `export CLAUDINHO_CURSOR_META=auto` adds a second line with the
model and the context in use. Prefer to paste the config yourself? `claudinho init cursor --print`
prints it. To remove it: delete the `statusLine` block from `~/.cursor/cli-config.json` (the original
is kept as `cli-config.json.claudinho.bak`). Cursor's prompt hook cannot pass the score to the model
yet, so the score-aware hook is Claude Code only.

### Codex CLI footer

Claudinho includes an opt-in countdown and live-score footer for Codex CLI’s experimental custom statusline API
(Codex 0.171.0 or later; validated on 0.174.0). With Codex on PATH:

```bash
claudinho follow premier-league --team Arsenal
claudinho init codex
```

<p align="center">
  <img src=".github/assets/codex-footer.png" alt="Codex CLI with the Claudinho footer under its prompt: a countdown that reads GDL vs MTY in 3m" width="640">
</p>

Restart Codex, open `/statusline` → **Choose a status line provider**, and select **Claudinho**. The footer uses the
same competition, team, language and cache as `claudinho ambient --json`. Choose **Default status line** to restore
Codex’s stock footer; `claudinho init codex --remove` removes the registration. `--print` previews the config.

Setup asks Codex to edit its own user config (`config.toml` in `CODEX_HOME`, default `~/.codex`) through Codex’s
versioned config API, then reads it back. It refuses when another config Codex reads from the directory you run it
in (a trusted project’s `.codex/config.toml`, a system config) already defines the footer or turns the custom
statusline off, and when the footer's own `disabled_tools` or `enabled_tools` hides its tool from the picker; a
`--profile` chosen when Codex starts is not one setup sees. It never selects the footer for you.
The nine football MCP tools remain a separate, unchanged server.

While the footer is selected, Codex reads it about once a second. During a match (one listed live or finished in the
last ten minutes, the syncing line, or from two minutes before a kickoff) a read can start one `claudinho ambient --json`
process, about an eighth of one CPU core at that pace; otherwise one starts a minute, so a countdown can lag by up to
a minute. After a refresh that fails, the footer shows `⚽ —` and the next one starts a minute later, in a match too.
See the [setup details and repeatable offline demo](scripts/codex-footer/README.md) for a disposable Codex
profile, synthetic match states, failure recovery and troubleshooting.

### MCP server (any agent)

The MCP server gives your agent nine read-only tools, among them today's matches, live scores, a
team's next match, standings and one match with its goals and cards. It works in
Claude Code, Cursor, Codex, Claude Desktop, Windsurf, Zed, VS Code, and any MCP client that runs a
local (stdio) server.

```bash
claude mcp add claudinho -- npx -y @claudinho/mcp     # Claude Code
codex mcp add claudinho -- npx -y @claudinho/mcp      # Codex CLI
```

Most other clients, Cursor included (`~/.cursor/mcp.json`), take this config. Some (VS Code, Zed)
put the same `command` and `args` under a key of their own: see your client's MCP docs.

```json
{ "mcpServers": { "claudinho": { "command": "npx", "args": ["-y", "@claudinho/mcp"] } } }
```

Then ask mid-task. If you have not run `claudinho follow`, name the competition in your question.

<p align="center">
  <img src=".github/assets/mcp-aha.gif" alt="Cursor CLI asked mid-task how Manchester City are doing against Paris Saint-Germain; it calls the Claudinho MCP server and answers with the live score from the 24th minute" width="760">
</p>

The tools, the prompts and their fields: the [MCP README](https://github.com/arturogarrido/claudinho/tree/main/packages/mcp#readme).

## What it does

- **Scores, fixtures, standings**: `today`, `live`, `next`, `table`, `match <id>` with its goals and
  cards, and `bracket` for the World Cup. Kickoff times and days are in your timezone (`--tz`).
  In a league's break, an empty `today` names the next match day (`Next match day: Sat
  2026-11-21, 4 matches.`), and an empty `live` names the next kickoff.
- **Four languages**: English, Spanish, Portuguese and French (`--lang`), with a line of
  commentary on each match line (`¡GOOOOL!`) and a team's own rally cry when it has one (Mexico's
  "¿Y si sí?", Pumas' "¡Goya!", Arsenal's "COYG!"). A postponed or cancelled match gets neither, and
  one still listed as scheduled hours after its kickoff gets no commentary, only its cry.
  `--flavor off` turns it off.
- **Clubs and nations**: a nation shows with its flag and a club by its name; a nation whose flag no platform draws (Northern Ireland) shows by its name too. No crests, kits or photos.
- **Prediction-market odds**: for World Cup matches, a "who's favored" line from Polymarket's public
  data, shown under `today` and `match` only when a reliable market exists.
  **Informational only, not betting advice.** `--no-markets` hides it there; `claudinho markets`
  asks for the odds on purpose.
- **Honest about gaps**: when the data provider sends something Claudinho cannot read, the commands
  and MCP tools that read it say their data may be incomplete, instead of
  showing less as if it were all. The statusline and the hook do not.

## What stays on your machine

No accounts, no telemetry, no analytics, no Claudinho server. Claudinho asks two public services for
data, ESPN for scores and standings and Polymarket for World Cup market odds, with nothing about you
attached. The CLI keeps your choice and a small cache on your machine
([where](https://github.com/arturogarrido/claudinho/tree/main/packages/cli#where-it-is-saved)); the
MCP server writes nothing to disk. The `init` commands change only the settings file they name,
after a one-time backup. Full policy:
[PRIVACY.md](PRIVACY.md).

## FAQ

**Do I need an API key or an account?** No.

**Does it work offline?** The World Cup's schedule ships with the package, so its fixtures work
offline. Every other competition's schedule, and every live score, comes from the network.

**Where does the data come from?** Scores and standings from ESPN's public scoreboard (an answer
from it says `Live data: ESPN`), market odds from Polymarket's public data. Rate limits are respected.

**Why no crests, kits or player photos?** Claudinho shows facts and emoji flags only (and, in the
plugin's celebration, Anthropic's Claude mascot; in the plugin's opt-in team look, your team's colors, name and code,
a national team's flag colors as plain stripes on the fan's scarf, and scenes drawn from plain shapes, never a crest
or a logo). A flag is a nation's, so a club shows by its name.

**Flags show as boxed letters (`CH`, `BA`)?** Some terminals (Warp, some Windows terminals) cannot
draw flag emoji. Claudinho detects Warp and drops the flags: the statusline, `bracket`, `vibe` and the
timeline of `match` show team codes (`MEX`), and `today`, `live`, `next`, `table`, `team`, `markets`
and the hook show plain team names. Force it anywhere with `CLAUDINHO_FLAGS=off`, or keep the
flags with `CLAUDINHO_FLAGS=on`.

## Around the web

Coverage: [LinuxLinks](https://www.linuxlinks.com/claudinho-follow-world-cup-terminal/) and
[SuperIsland's Live Football extension](https://github.com/shobhit99/SuperIsland/tree/main/Extensions/live-football).
Listed in the
[Official MCP Registry](https://registry.modelcontextprotocol.io/v0.1/servers?search=io.github.arturogarrido/claudinho&version=latest),
[Glama](https://glama.ai/mcp/servers/arturogarrido/claudinho),
[MCP.so](https://mcp.so/servers/claudinho),
[cursor.directory](https://cursor.directory/plugins/claudinho) and
[awesome-mcp-servers](https://github.com/punkpeye/awesome-mcp-servers#-sports).
The full record: [PUBLIC_FOOTPRINT.md](PUBLIC_FOOTPRINT.md).

Claudinho stopped publishing a Claude Desktop bundle (`.mcpb`) to Smithery when Smithery stopped taking updates
in October 2026: a bundle installed from there stays at 0.11.1 or older, so switch to `npx -y @claudinho/mcp` or the
Claude Code plugin.

## Why star?

Claudinho is a one-person fan project with no budget. If it earns a place in your terminal, a
[star](https://github.com/arturogarrido/claudinho) helps other developers find it and puts new
releases in your feed. Want to help build it? [CONTRIBUTING.md](CONTRIBUTING.md) has the layout, the
dev loop and how to propose a change.

## Security

Found a vulnerability? Please report it privately through
[GitHub's form](https://github.com/arturogarrido/claudinho/security/advisories/new), not a public
issue. [SECURITY.md](SECURITY.md) has the process and the threat model.

## License

MIT © 2026 Arturo Garrido.

Independent fan project. Not affiliated with FIFA, any confederation, league or club, or Anthropic.

_Built while watching the games._ **#VibingLaVidaLoca** ⚽
