# Privacy Policy

**Effective date:** 2026-12-23

Claudinho is an independent, open-source project: a CLI, a Claude Code / Cursor
statusline, a Codex CLI footer, a score-aware hook, an MCP server, and a Claude Code plugin that show live
football scores in your terminal and coding agent. This policy explains what data Claudinho
does and does not handle. It applies to the `@claudinho/cli`, `@claudinho/mcp`, and
`@claudinho/core` packages, the Claude Code plugin (`packages/plugin` in the repository), and
copies of the retired Claude Desktop Extension (`.mcpb`) bundle that are still installed: that
bundle was published only to Smithery, last at 0.11.1, and is no longer built. A bundle installed
from Smithery stays at the version it was installed with and gets no newer one: switch to
`npx -y @claudinho/mcp` or the Claude Code plugin.

## Short version

Claudinho collects **no personal data**. No accounts, no sign-up, no telemetry, no
analytics, no tracking, no advertising identifiers. **There is no Claudinho server**:
nothing you do is sent to us, because there is nothing on our side to send it to.

## What Claudinho does not collect

- No personal information (name, email, location, device identifiers).
- No usage analytics or telemetry of any kind.
- No API keys, credentials, or account data (Claudinho requires none).
- No prompts, code, or conversation content from Claude Code, Cursor, or any MCP client.

## Data Claudinho does handle

To show live results, Claudinho makes outbound HTTPS requests to public, third-party
sports-data services:

- **ESPN** public scoreboard, standings and team-list endpoints: live scores, fixtures, standings, and
  the names of a competition's teams.
- **Polymarket** public Gamma API: read-only, informational-only prediction-market signals.
  Fetched when you or your agent asks for them (`claudinho markets`, `get_market_signal`) and, unless
  `CLAUDINHO_MARKETS` is `off`, for the short line `today` and `match` add, on the CLI and in the MCP
  server; never for the statusline or the hook. Versions 0.4.0 to 0.14.0, the retired bundle's
  included, also fetched them, under the same setting, for the share card they could make.

Claudinho itself adds **no accounts, authentication, profile, or prompt data** to these
requests: they are anonymous reads of public endpoints (a date and competition for scores, a competition and a season for a list of its teams;
a public event slug for market data). Each request carries two headers Claudinho sets, and
neither says anything about you: `Accept: application/json`, and a `User-Agent` naming the
product and its repository. To both providers that is `claudinho/<version>
(+https://github.com/arturogarrido/claudinho)`, where `<version>` is the version of the
Claudinho package making the request. Older versions, the retired bundle's included, sent a fixed
`claudinho/0.0` instead: to ESPN up to 0.8.19, to Polymarket up to 0.17.0. Claudinho sets only these two headers. The
Node.js runtime that sends the request adds its standard ones, such as `host`,
`connection`, `accept-language`, `sec-fetch-mode` and `accept-encoding`. As with any HTTP request, the service you connect to also sees
your **IP address**; Claudinho cannot avoid this. Your use
of those third-party services is governed by their own privacy policies:

- ESPN (a division of The Walt Disney Company): <https://privacy.thewaltdisneycompany.com/en/current-privacy-policy/>
- Polymarket: <https://polymarket.com/privacy>

## Local storage

The behavior differs by component:

- The **CLI and statusline** keep a small **cache on your own machine** so the statusline
  renders fast (well under 150 ms, never blocking on the network). It lives in your cache
  directory (`$XDG_CACHE_HOME/claudinho`, falling back to `%LOCALAPPDATA%\claudinho` on Windows
  and `~/.cache/claudinho` elsewhere) and holds only
  public match data and Claudinho's own local counters, for example `state.json` (cached
  live/upcoming scores and fixtures), `backoff.json` (a single timestamp: until when the data
  provider asked not to be contacted), `attempt.json` (a timestamp and a count that pace the
  background refresher while no readable cache exists), `turns.espn.json` (with an extra
  team followed, `claudinho follow --also`: when each followed competition's last background refresh began), `market-signals.json` (cached
  market reads), `runs.json` (a local counter for the star-reminder nudge), and `refresh.lock` (one file
  shared by every competition, present while a background refresh runs or while a command records
  that the data provider asked not to be contacted, and left behind if that process is stopped
  mid-run: the holder's process id, a timestamp and a random token). The first three are kept
  per competition: named bare for the World Cup, as here, and with the source and competition for
  another (`state.espn.eng.1.json`, `backoff.espn.eng.1.json`, `attempt.espn.eng.1.json`). These
  files contain no personal data, stay on your device, are never uploaded, and you can delete them
  at any time.
- Your **choice** is a small **config file on your own machine**: `config.json` in your config
  directory (`$XDG_CONFIG_HOME/claudinho`, falling back to `%APPDATA%\claudinho` on Windows and
  `~/.config/claudinho` elsewhere). It holds the competition you chose and, if you pinned one, a
  team (its provider id, code and name), and up to two more teams, each with its own competition,
  if you added them. It is written only by `claudinho follow` (readable by
  you alone), read locally by the CLI, the statusline, the hook and the MCP server, never sent
  anywhere, and `claudinho follow off` deletes it.
- The **MCP server** keeps its cache **in memory only**: a short-lived in-process cache for
  the life of the running server. It reads one file, the config file above, and writes none.
- The **Claude Code plugin** writes no file; see [The Claude Code plugin](#the-claude-code-plugin).

(Claude Code's own settings and hook configuration live separately under `~/.claude/`; that is
editor configuration, not a Claudinho data store; see below.)

## The Claude Code plugin

The Claude Code plugin shows the score above your prompt in Claude Code. It makes **no network
request** and **writes no file**:

- It runs the `claudinho` CLI installed on your machine (`claudinho ambient --json` for the
  band, the toasts and `/claudinho`; `claudinho match <id> --json` for the match pane) and reads
  the JSON the CLI prints. The CLI makes the requests described above (ESPN, and Polymarket for
  a World Cup match's market signal in the match pane) and keeps the cache described above: a
  run can start the CLI's background refresh, as the statusline does.
- To find the CLI, it reads the `OS` environment variable. On Windows it then runs the CLI from
  Claude Code's own `PATH`. Elsewhere it reads the `PATH` and `HOME` variables, lists the Node
  versions nvm installed (`~/.nvm/versions/node`), checks some of them for `bin/claudinho`, and
  runs the CLI with a `PATH` that adds the folders where the usual installers put global
  commands (listed under "Finding the CLI" in the
  [plugin README](packages/plugin/README.md#finding-the-cli)), and with `CLAUDINHO_AMBIENT_ALSO=1`,
  which asks the CLI for the matches of the extra teams you follow. When the CLI cannot be started, it
  checks each folder of that `PATH` for `claudinho`, to say whether the CLI is installed. With the `language` option on
  `auto`, it reads `CLAUDINHO_LANG` and `LANG` to choose its language. Apart from the CLI's
  answer, that is all it reads from your machine.
- With the `context` option on (the default), while a match is live, it adds a short note with
  the live scores beside each prompt you send to Claude, from its last reading of the CLI when
  that reading is current and less than 30 seconds old: public match data alone, though its order
  can put the team you picked first. Claude Code sends that note to the model with your prompt.
  With `context` off, or when its last reading showed no match live, nothing is added. The plugin
  neither reads nor keeps the prompts you send; of what you type, it reads only the text after
  `/claudinho`, for `match` and the team look's `theme` phrases (`theme`, `theme off`, `theme on`,
  and `theme` followed by any other word, which it answers with the phrases).
- With the `teamTheme` option on (it is off by default), it sets the session's theme to your
  team's colors (an extra team's while its match is live and is the one the band names first), drawn by the Claude desktop app, once per team (with the `teamScene` option on
  `pixel`, again when its stadium's state or scoreboard changes: your team's match starting or
  ending, a goal by either side of your team's match, another next fixture), and clears the
  theme it set when you type `/claudinho theme off`. The colors come from a table inside the
  plugin: apart from the session's list of attached apps, read to know whether the desktop app
  is attached (to set the look) and, with `teamScene` on `pixel`, whether the terminal or the
  desktop app is attached (the two that show the band; only then can the stadium go live), this
  reads nothing more and sends nothing anywhere. With `teamTheme` off it never sets or clears a theme.
- Between runs it keeps its last readings (public match data) in the state Claude Code holds for
  the session, and, with `teamTheme` on, whether you turned the team look off with
  `/claudinho theme off`; it writes no file of its own. Its options (`toasts`, `celebrate`, `context`,
  `language`, `teamTheme`, `teamScene`, `teamScenePlace`) are kept by Claude Code in its own settings (`~/.claude/settings.json` for a
  user-scope install), where `/config` changes them.

## Configuration changes (`init`)

The optional setup commands (`claudinho init claude` / `init cursor`, and the granular
`init-…` commands) modify your editor's own configuration on your machine so the statusline
and hook can run: they read your Claude Code (`~/.claude/settings.json`) or Cursor CLI
(`~/.cursor/cli-config.json`) settings file, add Claudinho's entries, and write it back.
Before the first change, Claudinho saves a one-time backup of the original alongside it (e.g.
`settings.json.claudinho.bak`) so you can restore it. This all stays on your machine:
Claudinho does not read these files for personal data, upload them, or transmit their
contents anywhere.

`claudinho init codex` writes no file itself: it starts Codex's own `codex app-server` on your
machine and asks it to add one entry, `mcp_servers.claudinho-footer`, to Codex's user config and
to turn on Codex's custom-statusline setting. Codex writes the file and keeps no Claudinho backup.
Setup reads Codex's configuration on your machine to plan that edit (the config layers for the
directory you run it in, the entry Claudinho wrote, this copy or another, and the custom-statusline setting), looks in
the config file (`doctor` too) for tables Codex's editor would leave unreadable, and reads the configuration again to confirm the edit; `--remove` removes the entry. No model is called, and Claudinho sends nothing about you anywhere;
`codex app-server` is Codex's own program, and may write in its own folder and contact its own servers when it starts.
Once you select the footer in Codex, it
runs `claudinho ambient --json` on your machine and hands Codex that command's one line; it writes
no file of its own.

`claudinho doctor` changes none of this: it reads the same Claude Code and Cursor CLI settings files, and asks
`codex app-server` for Codex's settings when `codex` is on your PATH (starting it as `init codex` does), to say what is
set up. It also runs the installed `claudinho --version` (and the footer's own, when one is registered, with its file started, as Codex does), and at times the installed
`claudinho init codex --print`; these write nothing and contact nobody. Of those settings it prints only where the files are, and nothing of what they run; your home folder
prints as `~`, and a path that names you in another way as its last part alone. Claudinho writes nothing and sends nothing.

## Data sharing and retention

Claudinho does not sell your data or share it with a third party, and sends a third party no
**user-supplied** data beyond the provider request parameters described above (the competition you
chose is one). Its only third-party disclosures are those parameters and the transport
metadata (such as IP address and HTTP headers) described above, inherent to any HTTP request.
Beside those, the hook and the plugin's `context` option add a short note of public live scores
beside your prompts, which Claude Code sends to the model with them; the note carries public
match data alone, though its order can put the team you picked first. The MCP server's replies go
to the coding client that asked, which may send them to its model: a reply names the competition it
answers for, the one you saved included, and one to a request for the next match with no team, or
for the list of competitions, can name the teams you saved. It retains nothing on any
server (there is no server). The only data it retains is local and on your own device: the cache
and the config file described above, the plugin's last readings in the state Claude Code holds
for the session and, if you ran a setup command, the one-time settings backup, all under your
control and deletable at any time.

## Children's privacy

Claudinho is a general-audience developer tool, not directed at children, and collects no
personal data from anyone.

## Changes to this policy

If this policy changes, the updated version is published in this file in the public
repository with a new effective date.

## Contact

Questions or concerns: open an issue at <https://github.com/arturogarrido/claudinho/issues>.

---

Claudinho is an independent, open-source fan project. **Not affiliated with FIFA, any
confederation, league or club, or Anthropic. Nor endorsed by or connected to any of them.**
Prediction-market data is read-only and informational only, not betting or trading advice.
