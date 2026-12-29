import { atom, read, update } from 'claude-code'
import type { EngineInterface, FsEntry, ProcessRunResult, Register, RenderChildren, ThemeSound, Timer } from 'claude-code'

import type {
  ClaudinhoBand,
  ClaudinhoBaseline,
  ClaudinhoCelebration,
  ClaudinhoContext,
  ClaudinhoGoal,
  ClaudinhoLookOff,
  ClaudinhoOutcome,
  ClaudinhoPace,
  ClaudinhoPane,
  ClaudinhoPanePart,
  ClaudinhoPaneRow,
  ClaudinhoPlay,
  ClaudinhoTallies,
  ClaudinhoTally,
} from '../types'
import { FRAME_MS, FULLTIME_MS, GOAL_FRAMES, celebrationBall, celebrationRow, goalRow, resultRow } from './celebration'
import { bandSvg, buildLook, colorsForPick, flagForPick } from './team-look'
import type { TeamColors } from './team-look'
import { boardCode, pitchSvg, pixelSound, pixelSvg } from './team-scenes'

/**
 * The claudinho plugin: the live score or the countdown above the prompt (the band), a toast when a score changes,
 * the live score beside the prompt for the model (none under `context: off`), `/claudinho`, the band's line on demand,
 * and the match pane (`/claudinho match`).
 *
 * The CLI owns the data (its cache, its refresher, the network, the backoff) and the words: the plugin itself makes no
 * network request.
 * This module runs the one binary, `claudinho ambient --json` (the band's runs add `--columns <the band's columns>`;
 * the pane runs `claudinho match <id> --json`, whose read of the provider is the CLI's; every ambient run ends with
 * `--lang <code>`, the `language` option's, `auto` resolved from the host's environment as the CLI resolves it, and the
 * match runs too once any view said the CLI localizes, `cliLocalizes`), with an argument array,
 * bounded, and reads the fields of the one JSON object it prints, never its text: what the line IS (`idle`, `empty`,
 * the first run's `noCompetition`), whether its list is `current`, and the hook's own line on each record, said
 * verbatim. No binary, a timeout, a cut or an answer that is not the object: the band shows nothing (the command says
 * so in one fixed sentence), never a blocked turn. Every run is also what triggers the CLI's refresher. Each band run
 * arms the next one, at a wait read from its answer's fields (`delayAfter`): 15 s while a match is live or just
 * finished (in the main view or any extra team's entry, plugin 0.14.0), from 2 minutes before the next kickoff (the
 * soonest of every entry's `next`) and on the syncing line (`syncing`, CLI 0.14.0; with an older CLI,
 * a countdown more than an hour out whose view is not current waits a minute at most); a minute inside the hour before it, after a
 * failed run and on nothing known; 5 minutes further out, on the sign-off and with nothing chosen. Nothing known
 * (`empty`) is read before any entry, so it waits a minute whatever an extra team's entry lists. One run is armed at a
 * time, and the next is armed however a run ends. Best effort throughout: a toast says a score change this
 * module observed between two current views, never every goal. The band draws the CLI's `lineParts` (CLI 0.12.0), each
 * `strong` part bold, only when their texts join to the line; else the plain line.
 *
 * The toasts (`momentsFor`), per match between two current views, under `toasts`: a record that carries `names` (CLI
 * 0.12.0) says what happened, from the CLI's fields alone, in the view's `words` (read whole, else today's English
 * words for every moment together; the English ones are written here): `⚽ GOAL! <team>` for one side up by exactly 1
 * (the scorer and the goal's minute only when `lastGoal` is a new identity on that side, a proven own goal
 * `⚽ Own goal · <team>`, else the record's clock minute), `Goal for <team>` for the side opposite `pinnedSide`, `Goals`
 * for more than one, `Score updated` for a tally that fell, `Penalties` for a shootout tally that rose (in that order
 * of precedence), each with the scoreline from `names`; and full time, a record of the last current view's live list
 * now in `finished` (the goal toast first when its tally rose in the same read, then `Full time ·` the scoreline and
 * the result). A record without `names` (CLI 0.11.2) toasts today's `⚽` and its own `line`, and no full time is said
 * for it.
 *
 * Your teams in more than one competition (plugin 0.14.0, on CLI 0.17.0's `claudinho follow --also`): off Windows every
 * run is handed `CLAUDINHO_AMBIENT_ALSO=1` beside its PATH. A view then says its LINE across every followed team (the
 * line, its parts, `idle`, `empty`, `syncing`, `context`, `attribution`), keeps its snapshot keys the main
 * competition's (`live`, `finished`, `current`, `next`, `pick`, `competition`), and ends with two keys: `lead` (the
 * match the line names first, `{ competition, id }`, or null) and `also` (one entry per extra team, with its own
 * snapshot). One reader turns a view into its entries (`entriesOf`): the main one (the view itself) first, then the
 * first two of `also` in order, each read only when it is an object whose `competition.slug` is a non-empty string and
 * whose `live.items` is a list, and skipped when its slug is the main view's or an earlier entry's. Each entry is read
 * as a view of its own competition (its slug, `live`, `finished`, `current`, `next`, `pick`, `staleAfter`), in the main
 * view's `words`. A view with no `also` (an older CLI, no extra team saved, or `CLAUDINHO_TEAM` set) is its main entry
 * alone, and everything below reads it as before. Per entry, only while it is current, its moments are compared with
 * its own competition's record in the baseline. They are toasted the main entry's first, then the entries' in order,
 * with no competition named. The no-pin taste stays the main view's. The baseline holds at most one record per
 * competition's slug (`nextBaseline`). A record is found by its competition, never by its slot (`talliesFor`): the
 * main record or an extra team's record whose slug is the entry's. So a team moved between the main competition and
 * an extra one keeps its record, and its goal is said once. A current entry writes its fresh record. An entry that is
 * not current keeps its record, wherever the baseline held it. The main slot holds the main entry's record. One
 * exception keeps a view of another competition that is not current a gap, as before: when the main entry is not
 * current and finds no record of its slug, and the previous main record's slug is no entry's slug in this view, that
 * previous main record stays in the main slot. Every other record whose competition the view lists no entry for is
 * dropped (a view with no `also` drops every extra team's), so its return is a first observation. Every reading that
 * is a view, current or not, goes through that rule; one that leaves the baseline as it was writes nothing. A failed
 * run, or an answer that is no view, keeps the baseline whole. The pixel corner's goal finds its record the same way.
 * A match listed twice, in one live list (`itemsOf`), one finished list (`finishedOf`) or a stored record
 * (`storedRows`, an older plugin's), is read once, its first row, when its rows are the same (`sameRow`: equal as JSON
 * values, key order aside), and is none of that list when two of its rows differ in anything (`onePerId`): nothing is
 * said of it, the record a reading writes holds none of it, and its next single row is a first observation. For the
 * main view and each entry alike: its moments (full time included), the record a reading writes, the celebration, the
 * pane's lead check and observation (not its binding with no lead, which reads the first row by position: below), and
 * the pixel corner's goal. The
 * pace counts every entry (below). The prompt context is kept while the main view or any entry is current. It is the
 * view's own block, across your teams. Its deadline is the earliest `staleAfter` of the current readings and of every
 * reading that lists a live match, current or not: the CLI's block shows the live rows of a snapshot that is not
 * current inside its display window. When one of those readings states no `staleAfter`, there is no deadline and no
 * context. With no reading current the context is cleared. The celebration, the pane and the team look read the
 * entries too (below).
 *
 * The band runs while a surface that draws it is attached: the terminal or the desktop app, the two that raise
 * `AbovePrompt`, asked of the session's roster at every run, first and again as the last step before the spawn (the
 * desktop app's session starts with no surface and attaches after; a plugin loaded into an open desktop session hears
 * a start with no surface while the roster holds the desktop). A run that finds none attached (`claude -p`, the SDK, a
 * phone or an editor alone), or cannot read the roster, starts no process and clears the band. A roster read refused at
 * the start is unknown, so the pace starts and each run asks again: a read denied for good costs one read per 15
 * seconds and no process (with no band surface the next run is 15 seconds on). Each run is handed a PATH: the host's
 * own, then the folders npm, Homebrew, nvm, Volta, pnpm and Bun put global commands in, so a session started with a
 * bare PATH still finds the CLI and its `node`; beside it, `CLAUDINHO_AMBIENT_ALSO=1` (plugin 0.14.0), one env for
 * every run, the band's, the command's and the pane's (on Windows nothing is handed: whether the engine merges a
 * handed env with Claude Code's own there is not measured, so the extra teams are not asked for there). nvm's part is
 * looked up once per load; while that lookup has not answered, each run waits at most a second for it and uses the
 * PATH without nvm's folders, and the first run that finds it answered keeps the PATH with them. A band drawn beneath
 * ours in the hook chain (a plugin registered after ours, or the engine's own) stays, under our line: we never drop it.
 * A run's answer is drawn only if no clear (a window leaving, or a run finding none) happened since the run began its spawn.
 *
 * The first run (plugin 0.7.0): once per session (reset by every `session.start`, a reload included), one 10-second
 * toast says what to run when the CLI is missing or too old, and `/claudinho` answers the same sentence each time.
 * Missing: the run was rejected, the PATH it was handed is the whole lookup (nvm's listing answered), and every folder
 * of it (absolute, at most 64) answers that it holds no `claudinho` (the band probes once per session, the command at
 * each rejected run; on Windows no PATH is handed and nothing is claimed). Too old (`tooOld`): an `api` below
 * `CLI_API_FLOOR`, a view stating no `lang`, or an object that is neither a view, the first-run object nor the fallback
 * object. A 0.11.2 keeps its band, and its toasts for a pinned team; with no pin it toasts nothing (its records name no
 * sides, so none is the no-pin taste).
 *
 * No team pinned (plugin 0.7.0): under `toasts: pinned`, a current view stating `pick: null` and no `pickUnreadable`
 * says the session's first live goal from a record that names its sides as `all` would (the first match in the
 * view's order whose moment has a `goal` play), then one 10-second toast says how to pin (`pinHint`); every other
 * moment, before it or after, is not said, until the view states a pick.
 *
 * `/claudinho` is registered at every start, headless included, and answers by itself: one `claudinho ambient --json`
 * run on the band's PATH, read by the band's own reading of the answer (`readAnswer`), replied as the view's line or
 * one fixed sentence chosen by what the answer says. With no `--columns` the CLI fits the line to its own ceiling,
 * 200 display columns, never to the window: past it the CLI keeps its `+N` count of the other matches, or ends an
 * over-wide segment with `…`; the transcript row wraps what it draws. A reply made from a view (its line, the idle
 * or empty sentence, or a team look phrase's sentence) ends with the view's own provider attribution and then its
 * disclaimer, each after a blank line, relayed from its `attribution` and `disclaimer` fields (each only when usable),
 * never spelled here; a reply made from no view is its sentence alone. Its run is its own: whatever the roster says,
 * it takes no part in the band's guard or pace, raises no toast and clears no band; of the band's values it shares only
 * the kept PATH and nvm's lookup. `/claudinho match` writes the pane's two values alone (below). Under `teamTheme: on`
 * it shares the module's memory of the team look with the band: its view may set the look, `theme off` and `theme on`
 * write the session's `lookOff`, and `theme off` may clear the session's theme (below).
 * The text typed after the command is only compared, surrounding spaces aside: `match` opens the match pane; `theme`,
 * `theme off` and `theme on` are the team look's (below); `theme` followed by a space and any other text is answered at
 * once, before any run and whatever the option, with the phrases and where the scene is chosen (no view, no footer);
 * any other text is ignored.
 *
 * The match pane: `/claudinho match` binds, from the command's own reading, the view's `lead` (plugin 0.14.0: the
 * match the line names first) when the lead's competition is the main view's slug or an entry's, and that view or entry
 * lists the lead's id (a record of its live list, or its `next`) or the line is the syncing line (the view's `syncing`:
 * a syncing line names a fixture of the window, which neither list holds). A lead in an extra team's competition is
 * pinned from the first run, which names `--competition <slug>`, and its observation is that entry's. Any other lead
 * is read as no lead. With no lead bound, it binds a view's competition (its slug) and the first
 * record of its live list by position (the CLI lists the pick first), else its `next`. That record is read by position
 * on purpose: it is the match the band's line names first, so the reply, the pane's first frame and the pane name one
 * match, even when that match is listed twice with rows that differ, and the pane shows the CLI's own record of that
 * id; the lead's check (`listsId`) and the observation (`observe`) read the list by the rule above. Nothing to bind: no
 * read and no pane.
 * It writes the pane's value under a new generation (`paneGen`), first a provisional one (the view's line and footer),
 * and opens the pane `match` at once inside the hook (an open is the person's only within about 15 s of the command,
 * measured); then it runs `claudinho match <id> --json` once (5 s, the whole stdout ONE JSON value), whose answer
 * replaces the provisional value; the reply is the view's line and ` · match pane open` when the pane opened with the
 * CLI's rows and both its attribution and its disclaimer on a surface that draws it (the pane carries them), else the
 * bare one
 * (headless, nothing to bind, a first read that failed). A match run of the main competition names no competition, so
 * the CLI resolves the person's own choice (its mode row says where it came from); an answer of another competition,
 * or the first-run object (nothing chosen now), is never used: the binding is pinned for good and the read is made
 * once more with `--competition <slug>`. The pane draws the CLI's `rows` by their parts' styles when they join to its `lines` (CLI
 * 0.12.0: strong bold, dim dimmed, accent and flair the theme's `success`, quote dimmed italic), laid out at the
 * pane's width (`bodyColumns`, a positive integer; plugin 0.5.1) by each row's role: when any named event row (role
 * `event`, its last part `strong`: the player) is wider than the pane, every named event row is drawn as two rows,
 * the event, then the player, bold, under the event label's column; any other row wider than the pane continues
 * under its own first non-space character (display widths by core's `displayWidth`, copied: an emoji cluster, a
 * keycap and an East Asian wide character 2, a combining mark, a format or a control character 0, else 1); with no
 * usable width, or a value written before the roles, the rows as before; else its `lines` verbatim (at most 150, each
 * cut at 600 characters, each wrapped), a blank row, then the `attribution` and the `disclaimer` dimmed (each at 1,000), or one fixed sentence: a
 * first read that failed, or an answer with no `lines` (a CLI before them). While open it re-reads the bound match: on
 * a band run's CURRENT reading of the bound competition (the main view, or an extra team's entry) that shows its score
 * or shootout tally changed from the band's
 * previous observation (seeded by the open's reading; consumed once), or lists it newly (kickoff) or no more (full
 * time); at its kickoff alone while the last answer is not in play and its kickoff is ahead (degraded or not); every 2
 * minutes otherwise: in play (`LIVE`, `HT`), failed, no match, a kickoff passed or unreadable. One read in flight at
 * most, the open's included (it waits for the read in flight, whose answer its new binding fences off; a trigger during
 * either is kept once); a read writes only under its generation; a failed re-read keeps the rows under a fixed row;
 * none after a final answer (`FT`, `POSTPONED`, `CANCELLED`) or once closed. The close (`ui.close` for `match`) moves
 * the generation on and drops the value, the binding and the timers. The binding and the timers are this module load's:
 * after a reload the pane stays drawn from its value and is re-read again from the next `/claudinho match`.
 *
 * The goal celebration (its mascot, ball, goal row and full time's row drawn by `./celebration`, a pure module the
 * plugin's demo plays too, and its lengths, the 3 and 5 seconds below, written there): when a run's toasts include a
 * goal, the band plays it above its line in at most
 * min(3, maxRows - 2) rows, then goes back to its one line. For a record without `names` (CLI 0.11.2), any goal (a
 * regulation or shootout tally that rose, none that fell): 6 frames over 3 seconds, a ball crossing a row, a "GOAL"
 * banner growing, then the toast's own line. For a record with `names`, a single-goal toast for the pinned side (with
 * no `pinnedSide`, any): 3 seconds of Anthropic's Claude mascot, its legs alternating (on the terminal three rows of text
 * art in the theme's `claude` colour; in the desktop app, whose proportional face pulls text art apart, the same three
 * rows as one `Svg` of rectangles in one fixed colour) beside the ball crossing the top row, `GOAL!` (the goal word the
 * toast was built with, whole on every frame; bold, the theme's `success`) and the team on the middle row, the scorer
 * and minute (or the minute) on the bottom row; two rows: the words alone; one: `GOAL! <team> <minute>`; none: it
 * waits. `Goal for`, `Goals`, `Penalties` and `Score updated` play nothing. Full time for the pinned side's win or draw: the mascot beside
 * `Full time · <result>` (in the words it was built with) for 5 seconds, queued behind the goal of the same read (the
 * record's `queue`, played as one stretch). Its record (`celebration`: the first play, its queue, when the run decided
 * it, its competition (the main view's slug, or since plugin 0.14.0 the slug of the extra team's entry whose match it
 * is), its match's id and that match's tallies it was decided on) is written by the run and the clear alone: in a run,
 * any answer naming another competition (neither the main view's nor an entry's), or none, current or not (a view, or
 * the first-run object), nulls it, then its match's score changing from the record's own in any later current reading
 * of its competition (the main view or the entry), live or finished (a correction, or a later goal the plugin did not
 * see as one; by the record's id, whatever the `toasts` filter) nulls it, both plays with it; a full-time play (its
 * own, or queued) is kept only while each later current reading of its competition lists its match in `finished` with
 * the same result, its evidence (`outcome`), never its words (listed live again, listed nowhere, or another result
 * drops that play: the record when it is its own, the queue when it follows a goal); then the run's last match with a
 * play (over every entry's moments, in their order) replaces it under the band's clear generation; the existing clear
 * nulls it. Every null also stops the redraws. A record another module load wrote is never played (its `at` is not this load's), so a
 * reload drops a waiting or playing celebration (the toast already said it); it stays in state until a goal or a clear
 * replaces it. A played or expired record stays until the next goal replaces it: the draw ignores it. The draw only
 * reads it, and computes the play and its frame from module values (how much of its plays has been on screen), redrawn
 * by a 500 ms ticker that runs only while there is something to play and no hold: a main-loop turn (`turn.start` to a
 * `turn.complete` with no `agentId`) or the drawn `isWorking` holds it, and it plays when the hold ends within 60
 * seconds of the goal. A paused celebration never resumes after 60 seconds; a stretch on screen finishes its plays.
 * `celebrate: off` plays nothing.
 *
 * The team look (plugin 0.8.0), opt-in (`teamTheme: on`; anything else is off, and then the module never calls
 * `$.theme.set` or `$.theme.clear`): a session holds one theme, and a set replaces the one the person had. After a run
 * (the band's or the command's) whose answer is a view, while the person has not turned it off this session and the
 * roster holds the desktop app (the one that draws a look: in a test on Nov 22, 2026, the Claude mobile app showed
 * neither its colors nor its scene, so a session with only the phone sets no look, and `/claudinho theme` and
 * `theme on` there say where it shows), the look of the view's `pick` in its competition (`team-look.ts`: the team's
 * colors for both modes and a scene named for its two colors, pitch green for no pin or no colors known) is set once per look
 * (its key: the team's name and colors, or pitch green for any team with none, so two clubs of one color are two looks
 * and two teams with no colors one): a look already tried is never set again, whatever the set answered (a refusal,
 * `isDrawn: false`, or a build with no theme API: nothing toasts, nothing retries per tick, and the band, the toasts,
 * the pane and the command go on as before). `/claudinho theme` says what is set (the roster read again at the reply),
 * or pitch green and why; `/claudinho theme off` turns the look off for the session (the session's `lookOff`, which
 * holds across a reload: no later view sets one) and clears the session's theme only when a look this plugin set
 * stands (a set the engine did not refuse, drawn or not; else the theme may be the person's own); `/claudinho theme
 * on` lifts the off and sets the look of the command's own view. Every `session.start` forgets the module's memory of
 * the look (a reload's engine dropped the look the old module set), so the next reading sets it again, unless it is off.
 * The view the look reads (decision C, plugin 0.14.0; `lookEntryOf`) is the main view, unless its `lead` names an extra
 * team's competition and that entry's live list holds the lead's id: then that entry, read as a view (its competition,
 * its pick, its live, next and finished, the main view's words), and the pixel corner below reads it too (its scope,
 * its board, and its goal against that entry's own record in the baseline). `/claudinho theme` names the team of the
 * view the look read.
 * The look's scene is drawn by the `Backdrop` hook: under `teamTheme: on`, on the desktop app (the hook answers the
 * mobile surface too, should the phone ever ask for a scene a desktop app's session set), for a scene of
 * this plugin's whose name is a band's (`bandSvg`), one `Svg` of the band across the top (the main color's half on the
 * left, the second's on the right), made from the two colors in the name alone; anything else is left to what is
 * beneath (`next`). A new pair of colors is a new scene name, so the app draws the band again.
 *
 * The scenes (plugin 0.9.0): `teamScene` chooses what the look draws, `band` (the default, and anything that is not
 * exactly `pitch` or `pixel`: everything above, unchanged), `pitch` or `pixel` (`team-scenes.ts`). For those two the set
 * carries the look's colors and a scene named `<kind>-<the clock's milliseconds in base 36>-<a serial that only grows>`,
 * so no two sets share a name (an old name can keep an old drawing in the app); the module keeps the last three names
 * with their drawings, keeps each before its set (the app may ask for it during the set) and drops it when the set is
 * refused, and the `Backdrop` hook draws a kept name's drawing (a name it no longer keeps is left beneath); a clear of
 * ours (`/claudinho theme off`) drops them all, unless the engine refuses it. The look's key adds the scene's kind, so
 * a look is still set once:
 * - `pitch`: faded pitch lines and a small scarf with the team's name (the look's name; none for pitch green). It has
 *   no states.
 * - `pixel`: a stadium corner whose scoreboard shows two codes, and at a goal a word and the scoring team's colors;
 *   never a score. Its state is decided at every reading (the band's or the command's) by the clock (plugin 0.11.0
 *   changed the drawing alone: a green field for every team, the word and the colors at a goal). It stands at the
 *   bottom right, or with `teamScenePlace: left` (plugin 0.12.0; exactly that value, anything else is the right) at the
 *   bottom left, mirrored, for a reader whose side panel covers the right; every pixel drawing is handed the place. The
 *   goal's word (plugin 0.12.0) is the goal word of the view's words as the toasts read them (`wordsOf`: read whole,
 *   else English), drawn by `boardWord` (GOOOAL, GOOOL, BUUUT), kept with the goal in the memory from the reading that
 *   saw it. Its team is the view's `pick` (`CLAUDINHO_TEAM`'s over the
 *   saved pin), never the saved pin as such: `live` when a CURRENT view lists a live record marked `picked` (the first
 *   such; the board its two codes; no pick, no record); a view that is not current never starts live, but keeps the
 *   last live board for 5 minutes after the last current view that showed it (the match's id is not asked); a current
 *   view with no such record is idle at once. `idle` otherwise, the board the view's `next` fixture's codes only when
 *   the pick is one of its two sides (core's pin rule, `pickedSide`; plugin 0.10.0), else an empty board (no `next`,
 *   no pick, or another pair's fixture: the competition's next match is not the team's). `goal` for 6 seconds, in
 *   place of `live`, after a band run whose CURRENT view shows a side of that record scoring against the toasts'
 *   baseline (read before the run replaces it; neither side down; `celebrate: off` never), whatever `toasts` says,
 *   and only while the record live is that goal's match: the pick's goal when the pick's side (`pickedSide`, the same
 *   rule; none found: no goal of either kind) rose, also when both did; the other side's when only the other side
 *   rose (plugin 0.10.0: drawn with its two fireworks in that team's colors, `colorsForPick` of the side, the fans
 *   standing still); each goal its own stamp in the drawing, so the app draws it.
 *   The standing fan's scarf is the pick's flag (plugin 0.10.0: `flagForPick`, carried with the look's colors) when
 *   the pick is a national team with one, else the team's two colors. Live and goal start only
 *   with a surface that draws the band in the roster (there the band's pace runs, and its readings end them): a band
 *   run's reading has one, and a command's asks the roster once; with none (a session with no band surface) a
 *   reading is idle, its board by the same rule, and starts and refreshes nothing. What the corner remembers (the hold,
 *   the goal, the look its scope last asked a scene in) is ONE record of one scope, the competition and the pick's
 *   identity, and is forgotten one way (`forgetPixel`): by any reading whose view is of another scope (current or not,
 *   the band's or the command's), by `/claudinho theme off` and by every `session.start`; while the look is off nothing
 *   is written to it, and after `/claudinho theme on` the first current view starts it again. The look is noted
 *   whatever the set then does (the scene already the look last tried, no app attached to draw it now, or the set
 *   made). A reading that is no view, and a band run with no band surface, count as a view that is not current of the
 *   record's scope, with no next fixture, in the record's look, while the scene last tried (of any scope: an app still
 *   shows it after a pick's change) is the corner live or in a goal: so the hold runs out with no view, and nothing is
 *   set where nothing was. A goal's end has one timer (plugin 0.13.0, `goalEnd`): armed when a goal board's key is
 *   taken, for six seconds from the first time the goal's stamp is shown (from the set, not from the run's start: a
 *   slow read or an app attaching late takes nothing from what the app shows), it sets the corner as a reading that is
 *   no view would (live, inside the hold), so the goal and its sound end with its six seconds; the next reading then
 *   finds that look and sets nothing. That first set writes the memory's goal end as six seconds from the set, so the
 *   readings and the timer end a goal by one clock: a reading inside those six seconds keeps the goal. A goal
 *   is set once (plugin 0.14.1): a reading inside them that corrects a code or the pick's name sets nothing, and the
 *   live board that follows shows it. A later set of the same goal (after another look, another match of the pick read
 *   between) arms the end for what is left of them, never again from the start (`goalShown`). A goal no
 *   app has shown yet ends six seconds from the run that saw it; the desktop app attaching before that keeps it on
 *   for six seconds from then, once, so the app's first reading finds it (plugin 0.14.1,
 *   `keepGoalForApp`). Before 0.13.0 the first reading after the 6 seconds (counted from the run's start) set `live`.
 *   The key adds the state, the two codes, the flag and the place, and a
 *   goal's key is its stamp alone: each state is set once, and a refused set is not retried per tick.
 *
 * The pixel corner's sound (plugin 0.13.0): each set of the pixel corner carries the desktop app's theme sound for its
 * board (`pixelSound`, `team-scenes.ts`: numbers the app makes the sound from, no recording; wind while idle, the
 * crowd's murmur while live, the roar at the pick's goal, a groan at the other side's, a whistle on a click of the
 * backdrop), which the app plays only once the person presses the speaker in the session's title bar (Claude Code
 * 2.1.330 and later). The band and the pitch carry none, and `celebrate: off` has no goal board, so no roar or groan;
 * the roar or the groan ends with the goal's six seconds (`goalEnd`). A set the engine refuses while it carries a sound
 * (a sound its host check refuses, or a build that refuses the key) is sent once more without it, inside the same try
 * (still one look per key), unless a newer set, an off, a clear or a start began meanwhile; when that send lands, no
 * later set of the module's life asks for sound. When it is refused too, it said nothing of sound. An older build that
 * does not know the key takes the set and drops the sound without a word (measured on Claude Code 2.1.325 and 2.1.328):
 * the look lands silent, with no second send.
 */

const band = atom({ plugin: 'claudinho', key: 'band' } as const, null as ClaudinhoBand)
const pace = atom({ plugin: 'claudinho', key: 'pace' } as const, { ranAt: 0, idle: false } as ClaudinhoPace)
const baseline = atom({ plugin: 'claudinho', key: 'baseline' } as const, null as ClaudinhoBaseline)
const lastContext = atom({ plugin: 'claudinho', key: 'context' } as const, null as ClaudinhoContext)
const celebration = atom({ plugin: 'claudinho', key: 'celebration' } as const, null as ClaudinhoCelebration)
const paneGen = atom({ plugin: 'claudinho', key: 'paneGen' } as const, 0 as number)
const pane = atom({ plugin: 'claudinho', key: 'pane' } as const, null as ClaudinhoPane)
const lookOff = atom({ plugin: 'claudinho', key: 'lookOff' } as const, false as ClaudinhoLookOff)

/**
 * The band's pace (`delayAfter`): 15 s from 2 minutes before a kickoff, while a match is listed live or finished, and
 * on the syncing line; a minute inside the hour before a kickoff, after a run that gave no answer, on nothing known and
 * on an answer that is no view; 5 minutes further out (a minute when the view states no `syncing` and is not current),
 * on the sign-off and with nothing chosen.
 */
const LIVE_MS = 15_000
const MINUTE_MS = 60_000
const IDLE_MS = 300_000
/** The two boundaries a countdown's pace changes at: 2 minutes and 1 hour before the kickoff. */
const SOON_MS = 120_000
const HOUR_MS = 3_600_000
const RUN_TIMEOUT_MS = 2_000
/** The command's one line in the typeahead and `/help`: facts only. */
const COMMAND_DESCRIPTION = 'The live score or the next fixture of the competition you follow, now'
/** The command's replies where the band would show nothing, by what the CLI's answer says (never by a cause). */
const REPLY_FAILED = 'The CLI gave no answer.'
const REPLY_FIRST_RUN = 'No competition followed yet.'
const REPLY_NO_VIEW = "Nothing to show: the CLI's answer is not one this plugin reads."
const REPLY_EMPTY = 'Nothing to show right now: no live match and no next fixture known.'
const REPLY_IDLE = 'The edition you follow is over.'
/**
 * The two first-run sentences (plugin 0.7.0): no CLI on the PATH a run is handed, or a CLI older than this plugin reads.
 * Raised once per session as a toast by the band, and the `/claudinho` reply every time.
 */
const REPLY_NO_CLI = 'To see scores, install the CLI: npm i -g @claudinho/cli'
const REPLY_TOO_OLD = 'This plugin needs a newer CLI: npm i -g @claudinho/cli@latest'
/**
 * The lowest `api` (the contract number `claudinho ambient --json` prints first, core's `AMBIENT_API`) this plugin
 * reads. It is not a version: it is raised only when the CLI changes its objects so an older plugin would misread them.
 * A view with no `api` (CLI 0.12.0 to 0.13.1) is read as before.
 */
const CLI_API_FLOOR = 1
/** The folders of a handed PATH probed for the CLI, at most; more, and no "no CLI" claim is made. */
const PATH_FOLDERS_MAX = 64
/** How long the first-run toast and the pin hint stay. */
const HINT_TOAST_MS = 10_000
/** A competition's alias or slug as the pin hint names it (the CLI's grammar for both, bounded). */
const COMPETITION_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/
/** The prompt context is attached only from a run younger than two periods. */
const CONTEXT_MAX_AGE_MS = 2 * LIVE_MS
/** The band's width before any draw. */
const DEFAULT_COLUMNS = 80
/**
 * A goal's play: `GOAL_FRAMES` frames of `FRAME_MS`, then it is spent; full time's play is `FULLTIME_MS` on screen.
 * The three lengths are `./celebration`'s, the ones the plugin's demo plays too, and its ball crosses its row in a
 * goal's frames.
 */
const PLAY_MS = GOAL_FRAMES * FRAME_MS
/** A celebration not on screen this long after its goal is dropped (the toast already said it). */
const CELEBRATION_MAX_AGE_MS = 60_000
/** The legacy banner (CLI 0.11.2), English: `G`, `GO`, `GOA`, `GOAL`, `GOAL!`, `GOAL!` frame by frame. */
const BANNER = 'GOAL!'
/**
 * The goal word's theme key, which the pane's accent and flair are drawn in too. The celebration itself (Anthropic's
 * Claude mascot, the ball, the goal's row and full time's) and its lengths are `./celebration`'s, a module the plugin's
 * demo shares, as it shares the team colors, the look and the scenes.
 */
const GOAL_COLOR = 'success'
/** The band's `lineParts` read, at most. */
const LINE_PARTS_MAX = 64
/** A pane row's parts kept, at most. */
const PANE_ROW_PARTS_MAX = 64
/** The kinds of goal a `lastGoal` names, and the minutes it is believed for. */
const GOAL_TYPES: readonly string[] = ['GOAL', 'OWN_GOAL', 'PEN']
const MINUTE_MAX = 200
/** The reply's note when `/claudinho match` opened the pane on a surface that draws it. */
const PANE_OPEN_NOTE = ' · match pane open'
/** The pane's part styles the plugin draws; another is a plain part. */
const PANE_STYLES: readonly string[] = ['strong', 'dim', 'accent', 'quote', 'flair']
/** The match pane: its one id, its title, the word typed after the command that opens it. */
const PANE_ID = 'match'
const PANE_TITLE = 'claudinho'
const PANE_WORD = 'match'
/** A `match` run's bound: one match read is several provider requests, measured at about half a second. */
const MATCH_TIMEOUT_MS = 5_000
/** The pane's bounds: rows of `lines`, each row's characters, and the attribution's and the disclaimer's. */
const PANE_LINES_MAX = 150
const PANE_LINE_CHARS = 600
const PANE_FOOTER_CHARS = 1_000
/** The re-read while the last answer is in play, failed, or had no match. */
const PANE_EVERY_MS = 120_000
/** The longest delay a timer is armed for (a platform timer's limit); a kickoff further out re-reads then. */
const TIMER_MAX_MS = 2_147_483_647
/** The pane's fixed rows: a re-read that failed (above the last rows), a first read that failed, an answer it does not read. */
const PANE_REFRESH_FAILED = 'Could not refresh: showing the last reading.'
const PANE_FAILED = REPLY_FAILED
const PANE_NO_VIEW = REPLY_NO_VIEW
/** The team look's three phrases, typed after the command: what is set, clear it, set it again. */
const THEME_WORD = 'theme'
const THEME_OFF_WORDS = 'theme off'
const THEME_ON_WORDS = 'theme on'
/** The team look's replies. */
const REPLY_LOOK_OFF = 'The team look is off. Turn it on in /config (Team look).'
const REPLY_LOOK_NOT_DRAWN = 'The team look shows in the Claude desktop app; nothing draws it in this session.'
/**
 * Any other word after `theme` (a scene's name, a misspelt phrase): the phrases and where the scene is chosen, said at
 * once, before any run, whatever the option (no view was read, so no footer).
 */
const REPLY_LOOK_PHRASES =
  'The theme phrases are /claudinho theme, theme on and theme off. The scene is the Team look scene option in /config.'
/** `theme` followed by whitespace and anything else (the typed text already trimmed): the phrases' reply, unless a phrase. */
const THEME_OTHER = /^theme\s/
const REPLY_LOOK_CLEARED = 'Team look off for this session. /claudinho theme on sets it again.'
const REPLY_LOOK_UNREADABLE = 'Team look: pitch green (the team in CLAUDINHO_TEAM could not be read).'
const REPLY_LOOK_NO_PIN = 'Team look: pitch green (no team pinned: claudinho follow <competition> --team <name> pins one).'
const replyLookTeam = (name: string): string => `Team look: ${name}.`
const replyLookCode = (code: string): string =>
  `Team look: pitch green (CLAUDINHO_TEAM gives a code, ${code}, and a code alone does not say which team: unset it to use your pinned team (claudinho follow <competition> --team <name> pins one)).`
const replyLookPitch = (name: string): string => `Team look: pitch green (no colors known for ${name}).`
/** The plugin whose scenes the `Backdrop` hook draws (the manifest's name), and the band's description. */
const PLUGIN_NAME = 'claudinho'
const BAND_ALT = "A band in your team's colors"
/**
 * The team look's two scenes besides the band (plugin 0.9.0, the `teamScene` option): their descriptions, the glass
 * the app lays over them, how many set scenes the `Backdrop` hook keeps, how long a goal shows in the pixel corner, and
 * how long the corner stays live through readings that are not current.
 */
type SceneKind = 'pitch' | 'pixel'
/** Where the pixel corner stands (plugin 0.12.0, the `teamScenePlace` option): the bottom right or the bottom left. */
type ScenePlace = 'right' | 'left'
const PITCH_ALT = "Faded pitch lines and a scarf in your team's colors"
const PIXEL_ALT = 'A pixel-art stadium corner'
const SCENE_GLASS = { blur: 20, opacity: 0.5 } as const
const SCENES_KEPT = 3
const GOAL_SCENE_MS = 6_000
const LIVE_HOLD_MS = 300_000
/** The statuses `match --json` states; a final one ends the re-reads. */
const STATUSES = ['SCHEDULED', 'LIVE', 'HT', 'FT', 'POSTPONED', 'CANCELLED'] as const
const FINAL_STATUSES: readonly string[] = ['FT', 'POSTPONED', 'CANCELLED']

type ToastsOption = 'pinned' | 'all' | 'off'
const TOASTS_OPTIONS: readonly ToastsOption[] = ['pinned', 'all', 'off']

/** The four languages the CLI speaks; the option's `auto` (or any other value) resolves to one of them. */
type Lang = 'en' | 'es' | 'pt' | 'fr'
const LANGS: readonly Lang[] = ['en', 'es', 'pt', 'fr']

/**
 * The moment words (CLI 0.12.0: the view's `words`), in this order; `goalFor` and `win` hold `{team}` once, the
 * others none. `ENGLISH_WORDS` are today's words, used for every moment together when a view's cannot be read whole.
 */
type Words = {
  goal: string
  ownGoal: string
  ownGoalDetail: string
  goalFor: string
  goals: string
  scoreUpdated: string
  penalties: string
  fullTime: string
  win: string
  draw: string
}
const WORD_KEYS = ['goal', 'ownGoal', 'ownGoalDetail', 'goalFor', 'goals', 'scoreUpdated', 'penalties', 'fullTime', 'win', 'draw'] as const
const TEAM_WORDS: readonly string[] = ['goalFor', 'win']
const TEAM_SLOT = '{team}'
/** A word's length, at most (UTF-16 units). */
const WORD_MAX = 40
/**
 * What no word may hold: a control (newline, carriage return, escape), a format character (zero-width, joiners,
 * direction marks), a line or paragraph separator, a private-use or an unassigned code point.
 */
const REFUSED_IN_WORD = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cn}]/u
const ENGLISH_WORDS: Words = {
  goal: 'GOAL!',
  ownGoal: 'Own goal',
  ownGoalDetail: 'own goal',
  goalFor: 'Goal for {team}',
  goals: 'Goals',
  scoreUpdated: 'Score updated',
  penalties: 'Penalties',
  fullTime: 'Full time',
  win: '{team} win',
  draw: 'Draw',
}

/**
 * The band's width as last drawn (`bodyColumns`), which the next run asks the CLI to fit the line to. Kept in the
 * module, not `$.state`: the draw that learns it may not write state. A reload starts again from the default.
 */
let columns = DEFAULT_COLUMNS
let clears = 0
/** At most one run in flight: the guard is taken before the first await. */
let busy = false
/** The band's one armed run: every run ends by arming the next (`arm`), cancelling the one armed before. */
let nextRun: Timer | null = null
/**
 * Once per session (reset by every `session.start`: a new session, or a reload): the first-run toast was raised (no
 * CLI, or one too old: one toast whichever comes first), the band's rejected run probed the PATH, and the no-pin taste
 * (the first goal and the pin hint) was said.
 */
let firstRunSaid = false
let bandProbed = false
let tasteSaid = false
/** A forced run asked while a run was in flight: made as soon as that run ends (cleared when it starts). */
let forcedPending = false
/**
 * The pace (the forced first run, then each run arming the next) is started once per module load, by whichever comes first of
 * a start or an attach of a band surface. A reload makes a fresh module and drops the previous one's timers.
 */
let paced = false
/**
 * The `env` a run is handed off Windows (`runEnv`): the PATH, and the request for the extra teams (plugin 0.14.0), one
 * value for every run, the band's, the command's and the match pane's.
 */
type RunEnv = { PATH: string; CLAUDINHO_AMBIENT_ALSO: '1' }
/**
 * The `env` every run is handed, kept for the rest of the module load once it is whole (nvm's lookup answered, or not
 * needed); `env` undefined: none, on Windows.
 */
let runEnvKept: { env: RunEnv | undefined } | null = null
/** nvm's lookup, started once per module load by the first run that needs it. */
let nvmOnce: Promise<string[]> | null = null
/** nvm's lookup's answer once it has settled. */
let nvmAnswer: string[] | null = null
/** The `language` option as set (`auto` for anything but the four codes), at load. */
let languageOption: Lang | 'auto' = 'auto'
/** The language a run is handed, kept for the rest of the module load once both reads answered (or not needed). */
let langKept: Lang | null = null
/**
 * Whether the CLI localizes (0.12.0): set for the rest of the module load by any view that states a `lang` among the
 * four codes, current or not, read by the band's run or by `/claudinho`'s own run (`markLocalizes`); a view stating no
 * such value marks nothing. Only once it is set do the match runs carry `--lang`, so a CLI that does not localize
 * (0.11.2) keeps its pane English like its toasts. Every ambient run (the band's and `/claudinho`'s) carries `--lang`
 * always.
 */
let cliLocalizes = false
/** Whether the goal celebration plays (`celebrate` is anything but `off`), set at load. */
let celebrateOn = true
/** Whether a prompt carries the live score (`context` is anything but `off`), set at load. */
let contextOn = true
/** Whether the team look is on (`teamTheme` is exactly `on`), set at load. */
let teamThemeOn = false
/**
 * The module's memory of the session's team look (each `session.start` forgets it: a reload's engine drops the look
 * the old module set): the key of the last look tried (`lookWanted`; null: none since the start or the last
 * `/claudinho theme off`), whether that look is the pixel corner live or in a goal (`lookLive`: what an app may still
 * show, whatever the set answered, until a set of another scene is tried; it outlives the pixel corner's memory, which
 * a pick's change forgets while the app still shows the stadium), whether the last set answered `isDrawn: true`,
 * whether a look this plugin set stands (a set the engine did not refuse, drawn or not, since the start or the last
 * clear), the sets and offs made (`lookSets`: a set's `isDrawn` is kept only when none began after it), and the clears
 * and starts made (`lookGen`: a set's answer marks a look standing only when neither began after it). Whether the
 * person turned the look off is the session's, in `$.state` (`lookOff`): it holds across a reload.
 */
let lookKey: string | null = null
let lookLive = false
let lookDrawn = false
let lookStands = false
let lookSets = 0
let lookGen = 0
/**
 * Whether this module stopped asking for sound (plugin 0.13.0): set when a set the engine refused while it carried the
 * pixel corner's sound (a sound its host check refuses, or a build that refuses the key) was sent again without it and
 * that send landed; from then no set of the module's life carries one. A refusal of both sends says nothing of sound,
 * and leaves it unset. An older build that drops the key (measured: Claude Code 2.1.325 and 2.1.328 take the set and
 * drop the sound without a word) lands the look silent, with no second send, and leaves it unset. A reload starts the
 * module over, so `session.start` does not reset it.
 */
let soundDropped = false
/**
 * The pixel goal's end (plugin 0.13.0): one timer, armed when `setLook` takes the key of a pixel goal board (before
 * its set, so a refused goal ends too) for the goal's six seconds (`GOAL_SCENE_MS`) counted from the first time its
 * stamp is shown (`goalShown`), and the memory's goal end (`until`) written then to the same six seconds from that set
 * (the clock `setLook` was given, read before the arm); a later set of the same goal (after another look: another
 * match of the pick read between) arms it for what is left of them, never again from the start. The goal's
 * animation runs from its drawing, so a slow read of the score, or an app that attaches inside the goal, takes nothing
 * from what the app shows, and a reading inside them keeps the goal. Its callback sets the corner as a reading that is
 * no view would (`lookWithoutView`): the memory's goal is past by then, so the live board is set with its murmur, and
 * the roar or the groan ends with the six seconds, not at the next reading. Cancelled when a later look's key is
 * taken, by `/claudinho theme off`, by a clear of ours and by `session.start`: never two armed.
 */
let goalEnd: Timer | null = null
/**
 * The stamp of the last goal whose six seconds were started (plugin 0.13.0; 0: none yet, stamps are positive and only
 * grow, `goalStamp`): `setLook` writes a goal's end into the memory only the first time its stamp is shown, and a later
 * set of the same goal arms `goalEnd` for what is left of them. Never reset (not by `stopGoalEnd`): a goal shown again
 * after another look keeps its first end, the memory's `until`.
 */
let goalShown = 0
/** The `teamScene` option: `pitch` or `pixel`; null for the band (anything else), set at load. */
let teamScene: SceneKind | null = null
/**
 * The `teamScenePlace` option (plugin 0.12.0): where the pixel corner stands, `left` (exactly that value) or `right`
 * (the default, and anything else), set at load. The pitch has no place.
 */
let scenePlace: ScenePlace = 'right'
/**
 * The scenes this module set, newest last, at most `SCENES_KEPT`: each scene's name and the drawing the `Backdrop`
 * hook answers for it. An entry is kept before its set (the engine may ask for the drawing during it) and dropped when
 * the set is refused; a clear of ours empties the list, unless the engine refuses it. `sceneSerial` only grows: with
 * the clock's milliseconds it makes every scene's name one no earlier set had.
 */
type SceneEntry = { name: string; source: string; alt: string }
let scenes: SceneEntry[] = []
let sceneSerial = 0
/**
 * The pixel corner's memory, ONE record (`pixel`), forgotten one way (`forgetPixel`, which replaces it): by a reading
 * whose view is of another scope (`pixelFor`), by `/claudinho theme off` and by every `session.start`; nothing else
 * resets a part of it. Its scope is the competition (`slugOf`) and the pick's identity (`teamOf`; null: no pick) it
 * belongs to; none before any reading. What it holds: the hold, the last CURRENT reading that showed the picked team's
 * match live (when, by the clock; the match's id and the board's two codes; null once a current reading shows it no
 * more); the goal being shown (until when, its stamp, its match, whose goal it is, `by`, the word its board says, the
 * goal word of the reading that saw it (plugin 0.12.0: so a later reading in another language inside its six seconds
 * asks for the same scene), and for the other side's, that team's colors when known); and the look its scope last asked
 * a scene in (`look`: noted by every set asked for,
 * whether the engine is then called, the look already being that scene, or no app being attached to draw it), the
 * colors and the flag a reading that is no view draws its scene in (`lookWithoutView`). Two writers fill
 * it, and the desktop app attaching moves, once, the end of a goal no app has shown (`keepGoalForApp`, `kept`), all
 * into the record taken before their first await, so a write after a forget lands in a record nobody
 * reads: a reading's board (`pixelBoard`: the hold and the goal) and a set asked for (`setLook`: the look, and since
 * plugin 0.13.0 the end of the goal its scene shows, by its stamp: six seconds from the first set that shows it, when
 * its key is taken, never after a forget). No timer is armed on it but the goal's end (`goalEnd`, which reads it as a
 * reading that is no view does, at the end `setLook` wrote): each reading asks it. The last stamp given
 * (`max(previous + 1, the clock's milliseconds)`, so a reload's stamps are new too) is the module's, outside the
 * record: a stamp is never given twice.
 */
type PixelScope = { slug: string; team: string | null }
type PixelMemory = {
  scope: PixelScope | null
  hold: { at: number; id: string; home: string; away: string } | null
  goal: { until: number; stamp: number; id: string; by: GoalBy; word: string; other?: TeamColors; kept?: true } | null
  look: LookWant | null
}
let pixel: PixelMemory = { scope: null, hold: null, goal: null, look: null }
let goalStamp = 0

/** The pixel corner's memory forgotten: an empty record, of `scope` (none: no scope). Returns it. */
function forgetPixel(scope: PixelScope | null = null): PixelMemory {
  pixel = { scope, hold: null, goal: null, look: null }
  return pixel
}

/**
 * The pixel corner's memory for a reading's view: the record when it is of the view's scope (its competition and its
 * pick's identity); else the record forgotten, and an empty one of the view's scope begun.
 */
function pixelFor(view: View): PixelMemory {
  const slug = slugOf(view)
  const team = teamOf(view.pick)
  const s = pixel.scope
  return s !== null && s.slug === slug && s.team === team ? pixel : forgetPixel({ slug, team })
}
/** A main-loop turn is running: set by `turn.start`, cleared by a `turn.complete` with no `agentId`. */
let holdTurn = false
/**
 * The celebration's playback, kept in the module (a draw may not write state): the record's `at` these values belong
 * to, how much of its 3 s was on screen before the current stretch, when the current stretch began (null while
 * paused), and the last draw that played it. A new record resets them; a pause folds the stretch into `playedMs`.
 */
let playingAt: number | null = null
let playedMs = 0
let playFrom: number | null = null
let lastPlayedAt = 0
/** The redraw ticker, running only while a celebration is playable and not held. */
let ticker: Timer | null = null
/**
 * The match pane's binding in this module load: the generation it was opened under (the `paneGen` the open wrote),
 * its competition and match id, whether its last answer was final, and whether its reads name the competition
 * (`pinned`: set at the open when it binds a `lead` of another competition than the main view's, else set for good by
 * the first answer of another competition, or of none). Replaced by every open, nulled by the close: a read whose
 * binding is no longer this object writes nothing.
 */
type Binding = { gen: number; slug: string; id: string; final: boolean; pinned: boolean }
let bound: Binding | null = null
/** The band's previous observation of the bound id, under its generation: whether it was listed, and its tallies. */
type Observation = { gen: number; listed: boolean; score?: Tally; shootout?: Tally }
let observed: Observation | null = null
/**
 * The pane's `match` reads in flight or waiting their turn (the open counts from before it waits), and a re-read asked
 * during one (kept once). `readTail` settles when the last read queued has settled: the open waits for it, so no two
 * `match` runs are ever in flight at once.
 */
let paneReads = 0
let rereadPending = false
let readTail: Promise<void> = Promise.resolve()
/** The 2-minute re-read and the kickoff re-read. */
let everyTimer: Timer | null = null
let kickoffTimer: Timer | null = null

/** The two surfaces that raise `AbovePrompt`. */
const drawsBand = (surface: unknown): boolean => surface === 'terminal' || surface === 'desktop'

/** Whether a surface that draws the band is attached to the session now (a read that rejects is the caller's to read). */
async function drawable($: EngineInterface): Promise<boolean> {
  const surfaces = await $.session.surfaces()
  return surfaces.some(drawsBand)
}

/**
 * The band cleared and the pace back to its initial value (no clock read), so the next run the roster allows is never
 * held by an idle gap.
 */
async function clear($: EngineInterface): Promise<void> {
  clears += 1
  stopTicker()
  await update($, band, () => null)
  await update($, pace, () => ({ ranAt: 0, idle: false }))
  await update($, celebration, () => null)
}

/** How much of the record's 3 s has been on screen at `now` (the stretch in progress included). */
const playedAt = (now: number): number => playedMs + (playFrom === null ? 0 : Math.max(0, now - playFrom))

/** A play's length on screen: full time's 5 s, a goal's 3 s. */
const playLength = (p: ClaudinhoPlay): number => (p.kind === 'fulltime' ? FULLTIME_MS : PLAY_MS)

/** A record's plays in order: its own, then its queue (at most one more). */
const playsOf = (rec: NonNullable<ClaudinhoCelebration>): ClaudinhoPlay[] => [
  rec,
  ...(Array.isArray(rec.queue) ? rec.queue.slice(0, 1) : []),
]

/** A record's whole length on screen: its plays one after the other. */
const recordLength = (rec: NonNullable<ClaudinhoCelebration>): number =>
  playsOf(rec).reduce((sum, p) => sum + playLength(p), 0)

/**
 * Whether a record has anything left to play at `now`: set, its plays not all on screen, and either within 60 s of its
 * goal or in a stretch on screen (which finishes its plays). A paused one never resumes after 60 s.
 */
const playable = (rec: ClaudinhoCelebration, now: number): boolean =>
  rec !== null &&
  rec.at === playingAt &&
  playedAt(now) < recordLength(rec) &&
  (now - rec.at <= CELEBRATION_MAX_AGE_MS || playFrom !== null)

/** The playback paused at `at`: the stretch on screen folded into `playedMs`. */
function pausePlayback(at: number): void {
  if (playFrom === null) return
  playedMs += Math.max(0, at - playFrom)
  playFrom = null
}

function stopTicker(): void {
  ticker?.cancel()
  ticker = null
}

/**
 * The redraw ticker: every 500 ms a redraw, then stopped once the record has nothing left to play (spent, expired or
 * gone). No state write per frame.
 */
function startTicker($: EngineInterface): void {
  if (ticker) return
  ticker = $.clock.every(FRAME_MS, () => {
    $.ui.invalidate('ui.render')
    void frameCheck($)
  })
}

/** A frame's check: the ticker stopped once the record has nothing left to play. Never rejects. */
async function frameCheck($: EngineInterface): Promise<void> {
  try {
    const rec = await read($, celebration)
    const now = await $.clock.now()
    if (!playable(rec, now)) stopTicker()
  } catch {
    // The engine's calls failed: the ticker runs on to its next period.
  }
}

/** After a hold ends: the ticker again when the record is still playable. Never rejects. */
async function resumeTicker($: EngineInterface): Promise<void> {
  if (holdTurn) return
  try {
    const rec = await read($, celebration)
    if (holdTurn) return
    const now = await $.clock.now()
    if (playable(rec, now)) startTicker($)
  } catch {
    // The engine's calls failed: no redraws are asked until the next goal or the next turn's end.
  }
}

/**
 * The legacy banner's rows for a frame in `rows` rows (1 to 3): the frame table. Its ball row is the celebration's,
 * across all `cols` columns (no mascot beside it).
 */
function celebrationRows(frame: number, rows: number, text: string, cols: number): string[] {
  const last = frame === GOAL_FRAMES - 1
  const banner = BANNER.slice(0, Math.min(frame + 1, BANNER.length))
  if (rows >= 3) return last ? [celebrationBall(frame, cols, 0), banner, text] : [celebrationBall(frame, cols, 0), banner]
  if (rows === 2) return [celebrationBall(frame, cols, 0), last ? text : banner]
  return [last ? text : banner]
}

/** Whether a run may go on: a band surface is attached; a roster read that rejects is no. */
async function mayRun($: EngineInterface): Promise<boolean> {
  try {
    return await drawable($)
  } catch {
    return false
  }
}

/** An environment variable's value, or undefined when it is unset or its read rejected (an empty PATH or HOME adds nothing where it is used). */
async function orUnset(get: () => Promise<string | undefined>): Promise<string | undefined> {
  try {
    const value = await get()
    return typeof value === 'string' ? value : undefined
  } catch {
    return undefined
  }
}

const NVM_VERSION = /^v(\d+)\.(\d+)\.(\d+)$/
/** How long a run waits for nvm's lookup (the listing, the sort and the probes) before it goes on without it. */
const NVM_WAIT_MS = 1_000
/** The listing's entries read, before any per-entry work. */
const NVM_ENTRIES_MAX = 256
/** The version folders kept, the newest by number. */
const NVM_VERSIONS_MAX = 8

/**
 * nvm's version folders' `bin`, of the first 256 entries the listing gives, at most the 8 newest by number: those whose
 * `bin/claudinho` exists first, then the rest, each newest first; none when the folder cannot be listed (an error or a
 * refusal is an answer). Never rejects.
 */
async function nvmLookup($: EngineInterface, home: string): Promise<string[]> {
  const root = `${home}/.nvm/versions/node`
  let entries: FsEntry[]
  try {
    entries = await $.fs.list(root)
  } catch {
    return []
  }
  const versions: Array<{ name: string; parts: [number, number, number] }> = []
  for (const entry of entries.slice(0, NVM_ENTRIES_MAX)) {
    const m = entry.kind === 'dir' ? entry.name.match(NVM_VERSION) : null
    if (m) versions.push({ name: entry.name, parts: [Number(m[1]), Number(m[2]), Number(m[3])] })
  }
  versions.sort((a, b) => b.parts[0] - a.parts[0] || b.parts[1] - a.parts[1] || b.parts[2] - a.parts[2])
  const bins = versions.slice(0, NVM_VERSIONS_MAX).map((v) => `${root}/${v.name}/bin`)
  // Of nvm's folders, those that hold the CLI come first, so the node beside the CLI leads nvm's part of the PATH (a
  // node in an earlier folder of the host's PATH still comes before it). A probe that rejects is "not there"; the
  // probes run together.
  const holds = await Promise.all(bins.map((bin) => holdsCli($, bin)))
  return [...bins.filter((_, i) => holds[i]), ...bins.filter((_, i) => !holds[i])]
}

/** Whether `<bin>/claudinho` exists: true or false as the probe answered, null when it rejected. Never rejects. */
async function probeCli($: EngineInterface, bin: string): Promise<boolean | null> {
  try {
    const found = await $.fs.exists(`${bin}/claudinho`)
    return found === true
  } catch {
    return null
  }
}

/** Whether `<bin>/claudinho` exists; a probe that rejects is "not there". Never rejects. */
async function holdsCli($: EngineInterface, bin: string): Promise<boolean> {
  return (await probeCli($, bin)) === true
}

/**
 * Whether the PATH a run was handed shows there is no CLI: a PATH handed (none on Windows), of at most 64 folders, every
 * one absolute, each probed for `claudinho` (the probe nvm's lookup makes) and every probe answering no. A probe that
 * rejects, a relative folder, too many folders or no PATH: no claim. The handed PATH is the whole lookup (the host's
 * folders, nvm's, the global-bin ones), so no folder a run searches goes unprobed. Never rejects.
 */
async function noCliOnPath($: EngineInterface, env: RunEnv | undefined): Promise<boolean> {
  if (env === undefined) return false
  const folders = env.PATH.split(':')
  if (folders.length === 0 || folders.length > PATH_FOLDERS_MAX || folders.some((f) => !f.startsWith('/'))) return false
  const found = await Promise.all(folders.map((f) => probeCli($, f)))
  return found.every((x) => x === false)
}

/** nvm's lookup, its answer kept for the module load once it has settled. Never rejects. */
async function nvmLookupKept($: EngineInterface, home: string): Promise<string[]> {
  const bins = await nvmLookup($, home)
  nvmAnswer = bins
  return bins
}

/** Null once the wait for nvm's lookup is over, or at once when the wait cannot be kept. Never rejects. */
async function nvmWait($: EngineInterface, signal: AbortSignal): Promise<null> {
  try {
    await $.clock.sleep(NVM_WAIT_MS, { signal })
  } catch {
    // The wait was cut or refused: no wait.
  }
  return null
}

/**
 * nvm's part of the PATH: the lookup's answer once it has settled, else null after this run has waited a second for it
 * (or at once when the wait cannot be kept). The lookup is started once per module load and never again.
 */
async function nvmBins($: EngineInterface, home: string): Promise<string[] | null> {
  if (nvmAnswer) return nvmAnswer
  nvmOnce ??= nvmLookupKept($, home)
  const stop = new AbortController()
  const waited = nvmWait($, stop.signal)
  const bins = await Promise.race([nvmOnce, waited])
  if (bins) stop.abort()
  return bins
}

/**
 * The `env` a run is handed: none on Windows (whether the engine merges a handed `env` with Claude Code's own there is
 * not measured, so the extra teams are not asked for there); else `PATH` = the host's PATH, then (under a HOME) nvm's
 * version folders and the user-level global-bin folders, then the system ones; each folder once, its first place
 * kept, so the host's order wins; and beside it `CLAUDINHO_AMBIENT_ALSO=1` (plugin 0.14.0: CLI 0.17.0 then lists the
 * extra teams, `lead` and `also`; an older CLI ignores it). `whole` is false while nvm's lookup has not answered (the
 * PATH then has none of its folders). Never rejects.
 */
async function computeRunEnv($: EngineInterface): Promise<{ env: RunEnv | undefined; whole: boolean }> {
  if ((await orUnset(() => $.env.get('OS'))) === 'Windows_NT') return { env: undefined, whole: true }
  let whole = true
  const folders: string[] = []
  const host = await orUnset(() => $.env.get('PATH'))
  if (host) folders.push(...host.split(':').filter((s) => s !== ''))
  // A folder under HOME only when HOME is an absolute path that holds no PATH separator.
  const home = await orUnset(() => $.env.get('HOME'))
  if (home?.startsWith('/') && !home.includes(':')) {
    const nvm = await nvmBins($, home)
    if (nvm) folders.push(...nvm)
    else whole = false
    folders.push(
      `${home}/.volta/bin`,
      `${home}/.local/share/pnpm`,
      `${home}/Library/pnpm`,
      `${home}/.bun/bin`,
      `${home}/.npm-global/bin`,
      `${home}/.local/bin`,
    )
  }
  folders.push('/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin')
  return { env: { PATH: [...new Set(folders)].join(':'), CLAUDINHO_AMBIENT_ALSO: '1' }, whole }
}

/** The `env` for this run: the kept one, else computed now and kept when it is whole. */
async function runEnv($: EngineInterface): Promise<RunEnv | undefined> {
  if (runEnvKept) return runEnvKept.env
  const { env, whole } = await computeRunEnv($)
  if (whole) runEnvKept = { env }
  return env
}

const isLang = (v: unknown): v is Lang => typeof v === 'string' && LANGS.includes(v as Lang)

/**
 * The language a CLI run is handed (`--lang <code>`; see `cliLocalizes` for which runs): the option when it is one
 * of the four codes; under `auto`, the CLI's own rule (`pickLang`) on the host's environment: `CLAUDINHO_LANG`, then `LANG`'s language part
 * (`es_MX.UTF-8` gives `es`), each only when it is one of the four (case-sensitive; an empty value skipped), else
 * `en`. The host's environment is read here so every run names its language (`--lang`). Kept for the module load once both
 * reads answered; a read that rejected is unset for this run and asked again on the next. Never rejects.
 */
async function runLang($: EngineInterface): Promise<Lang> {
  if (languageOption !== 'auto') return languageOption
  if (langKept) return langKept
  let whole = true
  // Each name spelled at its call (the engine lists the variables a module reads).
  const got = async (read: () => Promise<string | undefined>): Promise<string | undefined> => {
    try {
      const value = await read()
      return typeof value === 'string' ? value : undefined
    } catch {
      whole = false
      return undefined
    }
  }
  const own = await got(() => $.env.get('CLAUDINHO_LANG'))
  const locale = await got(() => $.env.get('LANG'))
  const lang = [own, locale?.split('.')[0]?.split('_')[0]].find(isLang) ?? 'en'
  if (whole) langKept = lang
  return lang
}

/** The argument a CLI run ends with: the language, one of the four codes. */
const langArgs = (lang: Lang): string[] => ['--lang', lang]

/** The argument the match runs end with: the language once a view said the CLI localizes, else none. */
async function matchLangArgs($: EngineInterface): Promise<string[]> {
  if (!cliLocalizes) return []
  const lang = await runLang($)
  return langArgs(lang)
}

/** A reading that is a view stating a `lang` among the four codes marks the CLI as localizing; anything else marks nothing. */
function markLocalizes(reading: Reading): void {
  if (reading.answered && reading.isView && isLang(reading.view.lang)) cliLocalizes = true
}

/**
 * What `claudinho ambient --json` prints, as far as this module reads it: a selected competition's VIEW (an object
 * with a `live` object holding an `items` array that says what its line is, `idle` and `empty` as two booleans), or
 * a shape that is no view: the first-run object (no competition chosen: `noCompetition`, the one line), the fallback
 * object (a refused value or a failure: the line and `empty: true`; an older CLI's `{ line }` lacks `empty`, which
 * `tooOld` reads as a CLI too old), and a
 * view from a CLI older than `idle` and `empty` (a live list and neither).
 */
type View = {
  line: string
  noCompetition?: unknown
  idle?: unknown
  empty?: unknown
  context?: unknown
  live?: { items?: unknown }
  next?: unknown
  current?: unknown
  competition?: { slug?: unknown; alias?: unknown } | null
  /** The contract's number (CLI 0.14.0 on: core's `AMBIENT_API`); an older CLI states none. */
  api?: unknown
  /** CLI 0.14.0: whether the line is the syncing line, said by the CLI's own rule (an older CLI states none). */
  syncing?: unknown
  /** The ambient preference (`CLAUDINHO_TEAM`'s code, else the saved pin), `null` for none. */
  pick?: unknown
  /** Present when `CLAUDINHO_TEAM` is set to a value the CLI cannot read (`pick` is then null). */
  pickUnreadable?: unknown
  staleAfter?: unknown
  disclaimer?: unknown
  attribution?: unknown
  /** CLI 0.12.0: the line's parts, the score tokens `strong`. */
  lineParts?: unknown
  /** CLI 0.12.0: the records that finished in the last ten minutes. */
  finished?: unknown
  /** CLI 0.12.0: the moment words in the view's language (read whole, else the English ones). */
  words?: unknown
  /** CLI 0.12.0: the CLI's resolved language; a view stating one of the four codes says the CLI localizes. */
  lang?: unknown
  /**
   * CLI 0.17.0, asked for the extra teams: the match the line names first, `{ competition, id }`, or null (`leadOf`).
   * Absent from an older CLI's view and with no extra team saved.
   */
  lead?: unknown
  /** CLI 0.17.0, asked for the extra teams: one entry per extra team, each its own competition's (`entriesOf`). */
  also?: unknown
}

type Item = {
  id: string
  line?: unknown
  score?: unknown
  shootout?: unknown
  pinned?: unknown
  /** The view's `pick`'s record (`CLAUDINHO_TEAM`'s over the saved pin): the pixel corner's. */
  picked?: unknown
  minute?: unknown
  home?: unknown
  away?: unknown
  winnerCode?: unknown
  /** CLI 0.12.0: the names the hook's line uses, the saved pin's side, the last goal it proved. */
  names?: unknown
  pinnedSide?: unknown
  lastGoal?: unknown
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** The first line of the CLI's stdout as the view (or the first-run object), or null for anything else (a run that failed). */
function parseView(stdout: string): View | null {
  const first = (stdout.split('\n')[0] ?? '').trim()
  if (!first) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(first)
  } catch {
    return null
  }
  if (!isObject(parsed) || typeof parsed.line !== 'string') return null
  return parsed as View
}

type RunResult = ProcessRunResult

/**
 * What one run of the CLI said, read once for the band and the command alike: no answer (a run that rejected, a
 * non-zero exit, a cut stdout, a first line that is not the object), or the object and what its line IS. That comes
 * from the fields, never the text (which `--columns` may have cut): the first-run object (nothing chosen) is hidden and
 * idle; an object that is no view the plugin reads is hidden and not idle; a view that says `empty`, or whose line is
 * blank, is hidden; one that says `idle` is idle. A view the plugin reads has its `live` list AND says what its line
 * is, `idle` and `empty` as two booleans: the fallback object, an older CLI's `{ line }`, and a view from a CLI older
 * than those two fields (a live list and neither) are no view.
 */
type Reading =
  | { answered: false }
  | { answered: true; view: View; firstRun: boolean; isView: boolean; idle: boolean; hidden: boolean; tooOld: boolean }

/** The one reading of a run's result (undefined: the run rejected). */
function readAnswer(r: RunResult | undefined): Reading {
  // A cut stdout is no answer: its first line may be part of an object.
  const view = r && r.exitCode === 0 && r.isStdoutTruncated !== true ? parseView(r.stdout) : null
  if (!view) return { answered: false }
  const firstRun = view.noCompetition === true
  const isView =
    !firstRun &&
    isObject(view.live) &&
    Array.isArray(view.live.items) &&
    typeof view.idle === 'boolean' &&
    typeof view.empty === 'boolean'
  const idle = firstRun || (isView && view.idle === true)
  const hidden = !isView || view.empty === true || view.line.trim() === ''
  return { answered: true, view, firstRun, isView, idle, hidden, tooOld: tooOld(view, firstRun, isView) }
}

/**
 * Whether an answer says the CLI is older than this plugin reads: an `api` that is an integer below the floor; or,
 * apart from the first-run object, a view that states no `lang` among the four codes (older than 0.12.0), or an object
 * that is no view and not the fallback object (`empty: true`: a refused value or a failure): an older CLI's `{ line }`,
 * or a view from before `idle` and `empty`. An `api` that is missing, or no integer, says nothing.
 */
function tooOld(view: View, firstRun: boolean, isView: boolean): boolean {
  if (typeof view.api === 'number' && Number.isInteger(view.api) && view.api < CLI_API_FLOOR) return true
  if (firstRun) return false
  return isView ? !isLang(view.lang) : view.empty !== true
}

/** The reply's body for a view: nothing known, the edition over, else its line. */
const viewReply = (view: View, r: { hidden: boolean; idle: boolean }): string =>
  r.hidden ? REPLY_EMPTY : r.idle ? REPLY_IDLE : view.line

/** A sentence the CLI states for the plugin to relay, when it is usable: a string with something besides spaces. */
const relayed = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null)

/**
 * The command's reply to a reading: the first that holds of a failed run, a CLI too old, the first run, no view (each
 * its sentence alone), nothing known, the edition over; else the line. (A failed run whose PATH holds no CLI is the
 * command's to say, after its probes.) A reply made from a view ends with the view's attribution,
 * then its disclaimer (the CLI's own footer order), each after a blank line and each only when usable.
 */
function replyTo(reading: Reading): string {
  if (!reading.answered) return REPLY_FAILED
  // A CLI too old: the sentence, and when its answer is a view the plugin reads (0.11.2), that view's footer.
  if (reading.tooOld) return reading.isView ? withFooter(REPLY_TOO_OLD, reading.view) : REPLY_TOO_OLD
  if (reading.firstRun) return REPLY_FIRST_RUN
  if (!reading.isView) return REPLY_NO_VIEW
  return withFooter(viewReply(reading.view, reading), reading.view)
}

/**
 * A reply made from a view: its text, then the view's attribution, then its disclaimer, each after a blank line and
 * each only when usable. The CLI's own sentences, relayed (core's copy and core's one constant), never spelled here.
 */
function withFooter(text: string, view: View): string {
  const footer = [relayed(view.attribution), relayed(view.disclaimer)].filter((s) => s !== null)
  return [text, ...footer].join('\n\n')
}

/** A tally `{ home, away }` of two numbers, or undefined. */
function tally(v: unknown): { home: number; away: number } | undefined {
  if (!isObject(v) || typeof v.home !== 'number' || typeof v.away !== 'number') return undefined
  return { home: v.home, away: v.away }
}

/**
 * The view's live matches that carry an id, each id once (`onePerId`): a match whose rows are all the same (`sameRow`)
 * is its first row; a match two of whose rows differ in anything is none of the reading, left out as if the list did
 * not hold it, wherever its rows stand and however many there are (CLI 0.17.0's cache reader can list two rows of one
 * match from a hand-written cache; the provider path drops duplicates). The one reader of a live list by match id, for
 * the main view and each entry alike: the moments, the record a reading writes, the celebration, the pane's lead
 * (`listsId`) and observation (`observe`), the team look's entry and the pixel corner's record and goal read it. The
 * pane's binding with no lead does not: it reads the list's first row by position, on purpose (`bindingOf`: the match
 * the band names).
 */
function itemsOf(view: View): Item[] {
  const items = isObject(view.live) && Array.isArray(view.live.items) ? view.live.items : []
  return onePerId(items.filter((m): m is Item => isObject(m) && typeof m.id === 'string'))
}

/**
 * Rows by match id, each id once, in the order of its first row: an id whose rows are all the same (`sameRow`) is its
 * first row; an id two of whose rows differ is none of the list, wherever its rows stand and however many there are (a
 * later row the same as the first does not bring it back). The trust module's rule for a key claimed twice: it belongs
 * to neither. The one rule for a list that names a match twice, asked by the three readers of a list by match id: a
 * reading's live list (`itemsOf`), its finished list (`finishedOf`) and a stored record's rows (`storedRows`).
 */
function onePerId<T extends { id: string }>(rows: readonly T[]): T[] {
  const first = new Map<string, T>()
  const split = new Set<string>()
  for (const row of rows) {
    const was = first.get(row.id)
    if (was === undefined) first.set(row.id, row)
    else if (!split.has(row.id) && !sameRow(was, row)) split.add(row.id)
  }
  return [...first.values()].filter((row) => !split.has(row.id))
}

/**
 * Whether two rows of one match id are the same: equal as JSON values, the keys of every object compared in sorted
 * order (key order never matters; arrays keep their order; a key present on one row and absent on the other differs).
 * The one comparison of two rows of an id (`onePerId`), for a live list, a finished list and a stored record alike. A
 * row it cannot write as JSON (none a parsed answer holds; one nested past the runtime's depth) is not the same: the
 * match is none.
 */
function sameRow(a: unknown, b: unknown): boolean {
  try {
    return JSON.stringify(a, sortedKeys) === JSON.stringify(b, sortedKeys)
  } catch {
    return false
  }
}

/** `sameRow`'s replacer: an object with its keys in sorted order; any other value as it is. */
const sortedKeys = (_key: string, v: unknown): unknown =>
  isObject(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v

/** The view's competition, by its slug ('' when it states none). */
const slugOf = (view: View): string =>
  isObject(view.competition) && typeof view.competition.slug === 'string' ? view.competition.slug : ''

/** The entries of a view's `also` read, at most: the first two (CLI 0.17.0 lists two at most). */
const ALSO_MAX = 2

/**
 * One competition a view speaks for (plugin 0.14.0): the main view itself (`main`), or an extra team's entry of its
 * `also`, read as a view of its own competition.
 */
type Entry = { slug: string; view: View; main: boolean }

/**
 * A view's entries, the one reader of `also`: the main one (the view itself) first, then the first two entries of
 * `also` in order (an `also` that is no list is none), each read only when it is an object whose `competition.slug` is
 * a non-empty string and whose `live.items` is a list, and skipped when its slug is the main view's or an earlier
 * entry's. An entry is read as a view of its own competition: its `competition`, `live`, `finished`, `current`,
 * `next`, `pick` and `staleAfter`, with the main view's `words` and `lang` (and its line, which nothing reads of an
 * entry). A view with no `also` (an older CLI, no extra team saved, or `CLAUDINHO_TEAM` set) is its main entry alone.
 */
function entriesOf(view: View): [Entry, ...Entry[]] {
  const out: [Entry, ...Entry[]] = [{ slug: slugOf(view), view, main: true }]
  const also: unknown[] = Array.isArray(view.also) ? view.also.slice(0, ALSO_MAX) : []
  for (const raw of also) {
    if (!isObject(raw) || !isObject(raw.competition) || !isObject(raw.live) || !Array.isArray(raw.live.items)) continue
    const slug = raw.competition.slug
    if (typeof slug !== 'string' || slug === '' || out.some((e) => e.slug === slug)) continue
    const { finished, current, next, pick, staleAfter } = raw
    out.push({
      slug,
      main: false,
      view: { line: view.line, competition: raw.competition, live: raw.live, finished, current, next, pick, staleAfter, words: view.words, lang: view.lang },
    })
  }
  return out
}

/** A view's `lead` (CLI 0.17.0): the competition's slug and the match's id, each a non-empty string; else null. */
function leadOf(view: View): { competition: string; id: string } | null {
  const lead = view.lead
  if (!isObject(lead) || typeof lead.competition !== 'string' || lead.competition === '') return null
  return typeof lead.id === 'string' && lead.id !== '' ? { competition: lead.competition, id: lead.id } : null
}

/**
 * The entry the team look and the pixel corner read (decision C, plugin 0.14.0): the main view, unless its `lead`
 * names an extra team's competition and that entry's live list holds the lead's id; then that entry (its competition,
 * its pick, its live, next and finished, the main view's words).
 */
function lookEntryOf(view: View): Entry {
  const entries = entriesOf(view)
  const lead = leadOf(view)
  if (lead === null) return entries[0]
  const { competition, id } = lead
  const entry = entries.find((e) => !e.main && e.slug === competition)
  return entry !== undefined && itemsOf(entry.view).some((m) => m.id === id) ? entry : entries[0]
}

/** Whether a view (or an entry) lists a match live. */
function listsLive(view: View): boolean {
  return isObject(view.live) && Array.isArray(view.live.items) && view.live.items.length > 0
}

/** Whether a view (or an entry) lists a match live or finished (its full-time window). */
function listsPlay(view: View): boolean {
  return listsLive(view) || (Array.isArray(view.finished) && view.finished.length > 0)
}

type Tally = { home: number; away: number }

/**
 * How a match's tallies moved against its baseline entry: whether a side of a compared tally rose or fell (a tally
 * compared only when both carry one).
 */
function movement(m: Item, was: ClaudinhoTally): { rose: boolean; fell: boolean } {
  const pairs: Array<[Tally, Tally]> = []
  const score = tally(m.score)
  const shootout = tally(m.shootout)
  if (score && was.score) pairs.push([score, was.score])
  if (shootout && was.shootout) pairs.push([shootout, was.shootout])
  return {
    rose: pairs.some(([a, b]) => a.home > b.home || a.away > b.away),
    fell: pairs.some(([a, b]) => a.home < b.home || a.away < b.away),
  }
}

type Side = 'home' | 'away'
type Names = { home: string; away: string }

/**
 * A record's `names` (CLI 0.12.0: the names the hook's line uses), or null: a record without them is an older CLI's,
 * whose toast is its own `line` and for which neither `names` nor `lastGoal` is read.
 */
function namesOf(m: Item): Names | null {
  const n = m.names
  if (!isObject(n) || typeof n.home !== 'string' || typeof n.away !== 'string') return null
  if (n.home.trim() === '' || n.away.trim() === '') return null
  return { home: n.home, away: n.away }
}

/** The side the CLI says the saved pin is on, or null (no pin, or not a side). */
const pinnedSideOf = (m: Item): Side | null => (m.pinnedSide === 'home' || m.pinnedSide === 'away' ? m.pinnedSide : null)

const isMinute = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= MINUTE_MAX

/** A record's `lastGoal` as the CLI proved it, or null for anything else (a player that is no name is left out). */
function lastGoalOf(v: unknown): ClaudinhoGoal | null {
  if (!isObject(v) || typeof v.type !== 'string' || !GOAL_TYPES.includes(v.type)) return null
  if ((v.side !== 'home' && v.side !== 'away') || !isMinute(v.minute)) return null
  if (v.added !== undefined && !(isMinute(v.added) && v.added > 0)) return null
  const player = typeof v.player === 'string' && v.player.trim() !== '' ? v.player : undefined
  return {
    type: v.type as ClaudinhoGoal['type'],
    minute: v.minute,
    ...(v.added !== undefined ? { added: v.added as number } : {}),
    side: v.side,
    ...(player !== undefined ? { player } : {}),
  }
}

/** Whether two `lastGoal` identities are the same goal: every field equal. */
const sameGoal = (a: ClaudinhoGoal, b: ClaudinhoGoal): boolean =>
  a.type === b.type && a.minute === b.minute && a.added === b.added && a.side === b.side && a.player === b.player

/** A goal's minute as a toast writes it: `22'`, `90+3'`. */
const goalMinute = (g: ClaudinhoGoal): string => (g.added ? `${g.minute}+${g.added}'` : `${g.minute}'`)

/** The record's clock minute, `60'`, or '' when it states none. */
const clockMinute = (m: Item): string => (isMinute(m.minute) ? `${m.minute}'` : '')

/** Words joined by one space, the empty ones left out. */
const words = (...ws: string[]): string => ws.filter((w) => w !== '').join(' ')

/** The scoreline a moment's toast writes: the names, the tally (a shootout tally after each side), or `vs`. */
function scoreline(names: Names, score: Tally | undefined, shootout: Tally | undefined): string {
  if (!score) return `${names.home} vs ${names.away}`
  const homeTally = shootout ? `${score.home}(${shootout.home})` : `${score.home}`
  const awayTally = shootout ? `${score.away}(${shootout.away})` : `${score.away}`
  return `${names.home} ${homeTally}–${awayTally} ${names.away}`
}

/** One moment of one record: its toast text, and the celebration's play when it has one. */
type Moment = { text: string; play: ClaudinhoPlay | null }

/** How many times `{team}` is in a word. */
const teamSlots = (w: string): number => w.split(TEAM_SLOT).length - 1

/**
 * The view's moment words (CLI 0.12.0), read whole: an object holding the ten, each a string of at most 40 characters
 * with something besides spaces and none of the refused classes (`REFUSED_IN_WORD`), `goalFor` and `win` holding
 * `{team}` exactly once and the others none. Anything else (no `words`, an older CLI's view, one field missing, of
 * another type, empty or spaces alone, too long, holding a control, a format character, a separator, a private-use or
 * an unassigned code point, or a `{team}` out of place): today's English words, for every moment together.
 */
function wordsOf(view: View): Words {
  const raw = view.words
  if (!isObject(raw)) return ENGLISH_WORDS
  const out: Partial<Words> = {}
  for (const key of WORD_KEYS) {
    const w = raw[key]
    if (typeof w !== 'string' || w.trim() === '' || w.length > WORD_MAX || REFUSED_IN_WORD.test(w)) return ENGLISH_WORDS
    if (teamSlots(w) !== (TEAM_WORDS.includes(key) ? 1 : 0)) return ENGLISH_WORDS
    out[key] = w
  }
  return out as Words
}

/**
 * A word's `{team}` replaced by the name, literally: no replacement pattern is read in the name (`$&` stays `$&`). The
 * words read (`wordsOf`) hold it exactly once, so it is replaced once.
 */
const fillTeam = (template: string, team: string): string => template.split(TEAM_SLOT).join(team)

/**
 * The moment of a record that carries `names`, against its baseline entry, in the view's words (`w`; English: the
 * words below), the first that holds: a compared tally that fell (`Score updated`), a shootout tally that rose
 * (`Penalties`; one that appears where the baseline had none counts from 0), one regulation side up by exactly 1 (the
 * goal), any other rise (`Goals`); none: null. A regulation tally is compared only when both carry one. The goal names
 * the side that rose; its scorer, the goal's minute and the own-goal detail only when `goal` (the record's `lastGoal`)
 * is a new identity against the baseline's and on that side; otherwise the record's clock minute. Against the pinned
 * side it reads `Goal for <team>` and plays nothing; else `⚽ GOAL!` (`⚽ Own goal ·` for a proven own goal) and its
 * play, which keeps the goal word and the detail it was built with.
 */
function scoreMoment(m: Item, names: Names, was: ClaudinhoTally, goal: ClaudinhoGoal | null, w: Words): Moment | null {
  const score = tally(m.score)
  const shootout = tally(m.shootout)
  const line = scoreline(names, score, shootout)
  const regulation: [Tally, Tally] | null = score && was.score ? [score, was.score] : null
  const shootWas = was.shootout ?? (shootout ? { home: 0, away: 0 } : undefined)
  const shoot: [Tally, Tally] | null = shootout && shootWas ? [shootout, shootWas] : null
  const pairs = [regulation, shoot].filter((p): p is [Tally, Tally] => p !== null)
  if (pairs.some(([a, b]) => a.home < b.home || a.away < b.away)) return { text: `${w.scoreUpdated} · ${line}`, play: null }
  if (shoot && (shoot[0].home > shoot[1].home || shoot[0].away > shoot[1].away)) {
    return { text: `${w.penalties} · ${line}`, play: null }
  }
  if (!regulation) return null
  const dh = regulation[0].home - regulation[1].home
  const da = regulation[0].away - regulation[1].away
  if (dh + da === 0) return null
  if (dh + da > 1) return { text: `${w.goals} · ${line}`, play: null }
  const side: Side = dh === 1 ? 'home' : 'away'
  const team = names[side]
  const proven = goal !== null && goal.side === side && !(was.lastGoal && sameGoal(goal, was.lastGoal))
  const own = proven && goal.type === 'OWN_GOAL'
  const player = proven && !own ? (goal.player ?? '') : ''
  const minute = proven ? goalMinute(goal) : clockMinute(m)
  const pinned = pinnedSideOf(m)
  if (pinned !== null && pinned !== side) {
    const tail = own ? ` · ${words(w.ownGoalDetail, minute)}` : player ? ` · ${words(player, minute)}` : minute ? ` ${minute}` : ''
    return { text: `${fillTeam(w.goalFor, team)}${tail} · ${line}`, play: null }
  }
  const head = own
    ? `⚽ ${w.ownGoal} · ${words(team, minute)}`
    : player
      ? `⚽ ${w.goal} ${team} · ${words(player, minute)}`
      : `⚽ ${w.goal} ${words(team, minute)}`
  const detail = own ? words(w.ownGoalDetail, minute) : player ? words(player, minute) : minute
  return { text: `${head} · ${line}`, play: { kind: 'goal', word: w.goal, team, minute, detail } }
}

/** A side's code, when the record states one. */
const codeOf = (t: unknown): string | null => (isObject(t) && typeof t.code === 'string' && t.code !== '' ? t.code : null)

/**
 * The result of a finished record: a `winnerCode` first (the side whose code it is; a code that names neither side, or
 * both, establishes nothing), else the shootout (level: nothing), else the score (level: a draw); no score: nothing.
 * `winner` null is a draw.
 */
function resultOf(f: Item): { winner: Side | null } | null {
  if (typeof f.winnerCode === 'string' && f.winnerCode !== '') {
    const home = codeOf(f.home) === f.winnerCode
    const away = codeOf(f.away) === f.winnerCode
    return home !== away ? { winner: home ? 'home' : 'away' } : null
  }
  const shootout = tally(f.shootout)
  if (shootout) return shootout.home === shootout.away ? null : { winner: shootout.home > shootout.away ? 'home' : 'away' }
  const score = tally(f.score)
  if (!score) return null
  return { winner: score.home === score.away ? null : score.home > score.away ? 'home' : 'away' }
}


/**
 * Whether a finished record is the pin's: the CLI names its side (`pinnedSide`, the shape it prints on a finished
 * record, which carries no `pinned` key), or marks it `pinned`.
 */
const finishedPinned = (f: Item): boolean => f.pinned === true || pinnedSideOf(f) !== null

/** The full-time evidence's team identity: a side's `id` when it carries one, else its code and name. */
type TeamIdentity = ClaudinhoOutcome['team']

/**
 * The identity of a record's side as the record states it: its `id` when it carries one, else its code and name (each
 * `null` when the record states none; a side with no team object states neither).
 */
function identityOf(t: unknown): NonNullable<TeamIdentity> {
  if (isObject(t) && typeof t.id === 'string' && t.id !== '') return { id: t.id }
  return { code: codeOf(t), name: isObject(t) && typeof t.name === 'string' && t.name !== '' ? t.name : null }
}

/** Whether an identity states nothing: no id, and neither a code nor a name (a side with no team object). */
const missingIdentity = (t: Record<string, unknown>): boolean =>
  t.id === undefined && (t.code === null || t.code === undefined) && (t.name === null || t.name === undefined)

/**
 * Whether two identities are one team: both a draw's none, the same id when both carry one, or (neither with an id)
 * the same code AND the same name. A missing identity (`missingIdentity`) on either side is no evidence: never the
 * same team, so a held full-time play whose winning side states none is dropped (fail closed), even against another
 * missing one.
 */
function sameIdentity(a: unknown, b: TeamIdentity): boolean {
  if (a === null || b === null) return a === b
  if (!isObject(a) || missingIdentity(a) || missingIdentity(b)) return false
  if ('id' in b) return a.id === b.id
  return a.id === undefined && a.code === b.code && a.name === b.name
}

/**
 * The full-time moment of a finished record that carries `names`, in the view's words (`w`): `Full time ·` the
 * scoreline, then the result (`<team> win`, `Draw`) when it can be established (`resultOf`); the play for the pinned
 * side's win or draw, which keeps the result as evidence (`outcome`: the winning side, and the winning team's identity
 * as the record states it, none for a draw) apart from the words it draws (`heading`, `result`).
 */
function fullTimeMoment(f: Item, names: Names, w: Words): Moment {
  const line = scoreline(names, tally(f.score), tally(f.shootout))
  const outcome = resultOf(f)
  if (outcome === null) return { text: `${w.fullTime} · ${line}`, play: null }
  const said = outcome.winner === null ? w.draw : fillTeam(w.win, names[outcome.winner])
  const pinned = pinnedSideOf(f)
  const plays = pinned !== null && (outcome.winner === null || outcome.winner === pinned)
  return {
    text: `${w.fullTime} · ${line} · ${said}`,
    play: plays
      ? {
          kind: 'fulltime',
          outcome: { winner: outcome.winner, team: outcome.winner === null ? null : identityOf(f[outcome.winner]) },
          heading: w.fullTime,
          result: said,
        }
      : null,
  }
}

/**
 * One match's moments in a run: its id, its toasts in order, the plays its celebration would hold in order, and its
 * tallies in this view (each when present), the evidence a celebration keeps.
 */
type MatchMoments = { id: string; texts: string[]; plays: ClaudinhoPlay[]; score?: Tally; shootout?: Tally }

/**
 * The view's finished records (CLI 0.12.0) that carry an id, each id once by the live list's rule (`onePerId`): a match
 * whose rows are all the same is its first row, one two of whose rows differ is none of the list; none from an older
 * CLI. The one reader of a finished list by match id: the moments' full time (`momentsFor`), the celebration's
 * (`differsFromRecord`, `fullTimeStands`) read it.
 */
function finishedOf(view: View): Item[] {
  const items = Array.isArray(view.finished) ? view.finished : []
  return onePerId(items.filter((m): m is Item => isObject(m) && typeof m.id === 'string'))
}

const evidence = (m: Item): { score?: Tally; shootout?: Tally } => {
  const score = tally(m.score)
  const shootout = tally(m.shootout)
  return { ...(score ? { score } : {}), ...(shootout ? { shootout } : {}) }
}

/**
 * A stored record's rows (a baseline record's `items`) by match id, the one reader of a stored record by id (the
 * moments, `momentsFor`; the pixel corner's goal, `pickedGoal`), by the live list's rule (`onePerId`): the row of an
 * id, its first, when every row of that id is the same, the whole row compared (`sameRow`: its tallies, its
 * `lastGoal` and anything else it holds, key order aside); none when two rows of that id differ in anything, so the
 * record holds no row of it, as for an id it does not hold. Plugin 0.13.1 stored every row of a live list; a record
 * this plugin writes holds one row of an id (`baselineOf` reads `itemsOf`), so the rule only reads a record an older
 * plugin wrote, or one carried forward from it.
 */
function storedRows(rec: ClaudinhoTallies): Map<string, ClaudinhoTally> {
  return new Map(onePerId(rec.items).map((t) => [t.id, t]))
}

/**
 * The moments of a CURRENT view (the main view, or an extra team's entry read as a view) against its own competition's
 * record in the baseline (`talliesFor`), under the option (off: none; pinned: a record
 * with `pinned: true`; all: every match), one entry per match whose id the baseline holds, live records first, in the
 * view's order; a new id is the first observation (silent); a competition change rebases with nothing to compare.
 * - A live record without `names` (CLI 0.11.2): today's toast, `⚽` and its own `line`, when a compared tally changed
 *   (both carrying it); the banner play when one rose and none fell.
 * - A live record with `names`: its one moment (`scoreMoment`).
 * - A finished record with `names` whose id the baseline holds as live (it left `live` for `finished` between the two
 *   views): the goal moment when its tally rose in the same read (no `lastGoal` read: the clock minute), then full
 *   time. A finished record without `names`, or one also listed live, says nothing.
 * The record is read by match id through `storedRows`, for the live records and the finished ones alike: the row of an
 * id when every row of it is the same (`sameRow`), none when two differ in anything (an id the record does not hold: a
 * first observation, silent). The live list is read through `itemsOf`: a match two of whose live rows differ is none
 * of this view, so nothing is said of it and the record this view writes holds none of it. The finished list is read
 * through `finishedOf`, by the same rule: a match listed twice there says full time once, or nothing when its rows
 * differ.
 */
function momentsFor(view: View, prev: ClaudinhoTallies | null, option: ToastsOption): MatchMoments[] {
  if (option === 'off' || !prev || prev.slug !== slugOf(view)) return []
  const w = wordsOf(view)
  const before = storedRows(prev)
  const out: MatchMoments[] = []
  const live = itemsOf(view)
  for (const m of live) {
    if (option === 'pinned' && m.pinned !== true) continue
    const was = before.get(m.id)
    if (!was) continue
    const names = namesOf(m)
    if (names === null) {
      if (typeof m.line !== 'string' || m.line === '') continue
      const { rose, fell } = movement(m, was)
      if (!rose && !fell) continue
      const text = `⚽ ${m.line}`
      out.push({ id: m.id, texts: [text], plays: rose && !fell ? [{ kind: 'banner', text }] : [], ...evidence(m) })
      continue
    }
    const moment = scoreMoment(m, names, was, lastGoalOf(m.lastGoal), w)
    if (moment === null) continue
    out.push({ id: m.id, texts: [moment.text], plays: moment.play ? [moment.play] : [], ...evidence(m) })
  }
  const liveIds = new Set(live.map((m) => m.id))
  for (const f of finishedOf(view)) {
    if (option === 'pinned' && !finishedPinned(f)) continue
    const was = before.get(f.id)
    if (!was || liveIds.has(f.id)) continue
    const names = namesOf(f)
    if (names === null) continue
    const goal = scoreMoment(f, names, was, null, w)
    const ft = fullTimeMoment(f, names, w)
    const moments = [goal, ft].filter((x): x is Moment => x !== null)
    out.push({
      id: f.id,
      texts: moments.map((x) => x.text),
      plays: moments.map((x) => x.play).filter((p): p is ClaudinhoPlay => p !== null),
      ...evidence(f),
    })
  }
  return out
}

/**
 * Whether this view says the celebrated goal's score is no longer the one it was decided on: the record's match
 * present (by its id, in the live list or else the finished list, before any `toasts` filter: a pin change never
 * hides it) with a tally DIFFERENT from the record's own (lower: a correction; higher: a later goal), a tally compared
 * only when both carry it. The baseline is not read, so a view in between without the match, or without its tally,
 * hides nothing. Absent or equal: no news.
 */
function differsFromRecord(view: View, rec: NonNullable<ClaudinhoCelebration>): boolean {
  const live = itemsOf(view).find((x) => x.id === rec.id)
  const finished = live ? undefined : finishedOf(view).find((x) => x.id === rec.id)
  const m = live ?? finished
  if (!m) return false
  const score = tally(m.score)
  const shootout = tally(m.shootout)
  const differs = (a: Tally | undefined, b: Tally | undefined) => !!(a && b && (a.home !== b.home || a.away !== b.away))
  return differs(score, rec.score) || differs(shootout, rec.shootout)
}

/**
 * Whether a record's full-time play (its own, or queued) still stands in this CURRENT view: the view lists the match
 * in `finished` with names, with the same result the play was decided on (its evidence, `outcome`: the winning side and
 * the winning team's identity, or a draw, compared alone, never the words: a later view in another language, or with
 * the English fallback, says the same result). A view that lists it live again (the CLI then lists no finished record
 * for it), or nowhere, or finished with another result or none (a `winnerCode` changed, a shootout appearing), or with
 * another team on the winning side at the same score (another id; with no id, another code or name), or with a
 * winning side that states no identity in either reading (no id, code or name: no evidence), does not. A record with
 * no full-time play: true.
 */
function fullTimeStands(view: View, rec: NonNullable<ClaudinhoCelebration>): boolean {
  const fulltime = playsOf(rec).find((p): p is Extract<ClaudinhoPlay, { kind: 'fulltime' }> => p.kind === 'fulltime')
  if (fulltime === undefined) return true
  const finished = finishedOf(view).find((x) => x.id === rec.id)
  if (finished === undefined || namesOf(finished) === null) return false
  const outcome = resultOf(finished)
  // A record another module load wrote (plugin 0.5.0's carried no `outcome`) is never played; it stands for nothing.
  if (outcome === null || !isObject(fulltime.outcome) || outcome.winner !== fulltime.outcome.winner) return false
  const team = outcome.winner === null ? null : identityOf(finished[outcome.winner])
  return sameIdentity(fulltime.outcome.team, team)
}

/**
 * The record a CURRENT view (or entry) leaves for the next one: its competition and each live match's tallies, with
 * its `lastGoal` identity when the record carries `names` and a `lastGoal`.
 */
function baselineOf(view: View): ClaudinhoTallies {
  const items: ClaudinhoTally[] = itemsOf(view).map((m) => {
    const goal = namesOf(m) === null ? null : lastGoalOf(m.lastGoal)
    return { id: m.id, ...evidence(m), ...(goal ? { lastGoal: goal } : {}) }
  })
  return { slug: slugOf(view), items }
}

/** The record in the baseline's main slot (the shape a load before plugin 0.14.0 wrote), or null: none yet. */
function mainTallies(b: ClaudinhoBaseline): ClaudinhoTallies | null {
  if (b === null || !('slug' in b) || typeof b.slug !== 'string' || !Array.isArray(b.items)) return null
  return { slug: b.slug, items: b.items }
}

/**
 * The extra teams' records in the toasts' baseline (plugin 0.14.0), each with a slug and a list, read as those two
 * keys alone; none from an older load.
 */
function alsoTallies(b: ClaudinhoBaseline): ClaudinhoTallies[] {
  const also: unknown[] = b !== null && Array.isArray(b.also) ? b.also : []
  return also
    .filter((t): t is ClaudinhoTallies => isObject(t) && typeof t.slug === 'string' && Array.isArray(t.items))
    .map((t) => ({ slug: t.slug, items: t.items }))
}

/**
 * An entry's record in the toasts' baseline, found by its competition, never by its slot: the record among the main
 * record and the extra teams' records whose slug is the entry's (the main record first). None: null.
 */
function talliesFor(b: ClaudinhoBaseline, e: Entry): ClaudinhoTallies | null {
  const main = mainTallies(b)
  if (main !== null && main.slug === e.slug) return main
  return alsoTallies(b).find((t) => t.slug === e.slug) ?? null
}

/**
 * The baseline a reading that is a view leaves (its `entriesOf`), at most one record per competition's slug. A current
 * entry writes its fresh record (`baselineOf`). An entry that is not current keeps the record of its slug
 * (`talliesFor`), wherever the previous baseline held it. The main slot holds the main entry's record, and the extra
 * teams' records follow in the entries' order. One exception keeps a view of another competition that is not current
 * a gap: when the main entry is not current and finds no record of its slug, and the previous main record's slug is no
 * entry's slug in this view, that previous main record stays in the main slot. Every other record (a competition the
 * view lists no entry for) is dropped, so its return is a first observation. The main record keeps the shape a load
 * before plugin 0.14.0 wrote. Null when nothing is left. Asked of every reading that is a view, current or not
 * (`bandRun`). For a view with no `also` that is not current, over a baseline that holds no extra team's record, it
 * gives the previous main record back as it was (its slug's, or the exception's): the baseline stays, as before.
 */
function nextBaseline(prev: ClaudinhoBaseline, entries: Entry[]): ClaudinhoBaseline {
  let main: ClaudinhoTallies | null = null
  const also: ClaudinhoTallies[] = []
  for (const e of entries) {
    const rec = e.view.current === true ? baselineOf(e.view) : talliesFor(prev, e)
    if (e.main) main = rec
    else if (rec !== null) also.push(rec)
  }
  // The exception: a main entry that is not current and found no record of its slug leaves the previous main record
  // in the main slot when no entry of this view is of that record's competition.
  const head = entries.find((e) => e.main)
  const was = mainTallies(prev)
  const gap = head !== undefined && head.view.current !== true && main === null
  if (gap && was !== null && !entries.some((e) => e.slug === was.slug)) main = was
  if (main === null) return also.length > 0 ? { also } : null
  return also.length > 0 ? { ...main, also } : main
}

/**
 * Whether two baselines hold the same records in the same slots, compared as JSON text: `nextBaseline` builds its
 * records from the previous one's slugs and item lists in the order they were written, so a reading that changes
 * nothing gives back the same text.
 */
const sameBaseline = (a: ClaudinhoBaseline, b: ClaudinhoBaseline): boolean => JSON.stringify(a) === JSON.stringify(b)

/**
 * The prompt context's deadline from a view's readings (its `entriesOf`): the earliest `staleAfter` of the current
 * readings and of every reading that lists a live match, current or not (the CLI's block shows the live rows of a
 * snapshot that is not current inside its display window), kept as written. Null when one of them states none. One
 * that is no date counts as the earliest, so the context is not attached (as with the main view alone).
 */
function earliestStale(entries: Entry[]): string | null {
  let earliest: { at: number; text: string } | null = null
  for (const e of entries) {
    if (e.view.current !== true && !listsLive(e.view)) continue
    const text = e.view.staleAfter
    if (typeof text !== 'string') return null
    const parsed = Date.parse(text)
    const at = Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY
    if (earliest === null || at < earliest.at) earliest = { at, text }
  }
  return earliest === null ? null : earliest.text
}

/**
 * The band's `lineParts` (CLI 0.12.0) when their texts join to the line exactly: each a text and, kept, the style
 * `strong` (another style is a plain part); at most 64. Anything else: none, and the band draws the plain line.
 */
function linePartsOf(view: View): Array<{ text: string; style?: 'strong' }> | null {
  const raw = view.lineParts
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > LINE_PARTS_MAX) return null
  const parts: Array<{ text: string; style?: 'strong' }> = []
  for (const p of raw) {
    if (!isObject(p) || typeof p.text !== 'string') return null
    parts.push(p.style === 'strong' ? { text: p.text, style: 'strong' } : { text: p.text })
  }
  return parts.map((p) => p.text).join('') === view.line ? parts : null
}

/**
 * Whether a view (the main view, or an entry read as one) lists a match id: a record of its live list (`itemsOf`) has
 * it, or its `next` does.
 */
function listsId(view: View, id: string): boolean {
  return itemsOf(view).some((m) => m.id === id) || (isObject(view.next) && view.next.id === id)
}

/**
 * The match a `/claudinho match` binds, from the command's own reading: the view's `lead` (CLI 0.17.0: the match the
 * line names first; `leadOf`) when its competition is the main view's slug or an entry's (`entriesOf`) and that view or
 * entry lists the lead's id (`listsId`: its live list or its `next`), or the line is the syncing line (the main view's
 * `syncing`: a syncing line names a fixture of the window, which neither list holds); pinned from the start
 * (`pinned`: its first run names `--competition`) when it is not the main view's. Any other lead is read as no lead.
 * Else a view whose competition names a slug, its live list's first row by position (an object with a non-empty string
 * id; the CLI lists the pick first), else its `next`. The first row by position is read on purpose: it is the match the
 * band's line names first, so the reply, the pane's first frame and the pane name one match, even when that match is
 * listed twice with rows that differ, and the pane shows the CLI's own record of that id; the lead's check (`listsId`)
 * and the observation (`observe`) read the list by the rule (`itemsOf`). With the band's observation of that id in this
 * reading (whether it is listed, and its tallies), from the entry of the bound competition. Nothing to bind: null.
 */
function bindingOf(
  reading: Reading,
): { slug: string; id: string; pinned: boolean; listed: boolean; score?: Tally; shootout?: Tally } | null {
  if (!reading.answered || !reading.isView) return null
  const { view } = reading
  const slug = slugOf(view)
  const lead = leadOf(view)
  const entry = lead === null ? undefined : entriesOf(view).find((e) => e.slug === lead.competition)
  if (lead !== null && entry !== undefined && (view.syncing === true || listsId(entry.view, lead.id))) {
    return { slug: lead.competition, id: lead.id, pinned: lead.competition !== slug, ...observe(entry.view, lead.id) }
  }
  if (slug === '') return null
  const items = isObject(view.live) && Array.isArray(view.live.items) ? view.live.items : []
  const first: unknown = items[0]
  let id: string | null = null
  if (isObject(first) && typeof first.id === 'string' && first.id !== '') id = first.id
  else if (isObject(view.next) && typeof view.next.id === 'string' && view.next.id !== '') id = view.next.id
  if (id === null) return null
  return { slug, id, pinned: false, ...observe(view, id) }
}

/** What a view says of a match id: whether its live list holds it, and its tallies there (each when present). */
function observe(view: View, id: string): { listed: boolean; score?: Tally; shootout?: Tally } {
  const m = itemsOf(view).find((x) => x.id === id)
  if (!m) return { listed: false }
  const score = tally(m.score)
  const shootout = tally(m.shootout)
  return { listed: true, ...(score ? { score } : {}), ...(shootout ? { shootout } : {}) }
}

/**
 * Whether a CURRENT view of the bound competition (the main view, or since plugin 0.14.0 an extra team's entry read as
 * one) is news about the bound match against the band's previous observation
 * of it: listed now and not before (kickoff), listed before and not now (full time), or a tally different (one that
 * appears is news; one that disappears is not). The observation is replaced either way: a change is consumed once.
 */
function paneNews(view: View): boolean {
  const b = bound
  if (b === null || b.final || observed === null || observed.gen !== b.gen || slugOf(view) !== b.slug) return false
  const was = observed
  const now = observe(view, b.id)
  observed = { gen: b.gen, ...now }
  if (now.listed !== was.listed) return true
  const differs = (a: Tally | undefined, prev: Tally | undefined) =>
    a !== undefined && (prev === undefined || a.home !== prev.home || a.away !== prev.away)
  return now.listed && (differs(now.score, was.score) || differs(now.shootout, was.shootout))
}

/** A string cut at `max` UTF-16 units, never ending in half a surrogate pair. */
function cut(s: string, max: number): string {
  if (s.length <= max) return s
  const c = s.slice(0, max)
  const last = c.charCodeAt(c.length - 1)
  return last >= 0xd800 && last <= 0xdbff ? c.slice(0, -1) : c
}

/** The Text props a pane part's style draws: strong bold, dim dimmed, accent and flair the goal colour, quote dimmed italic. */
function partStyle(style: ClaudinhoPanePart['style']): { bold?: true; dimColor?: true; italic?: true; color?: string } {
  if (style === 'strong') return { bold: true }
  if (style === 'dim') return { dimColor: true }
  if (style === 'accent' || style === 'flair') return { color: GOAL_COLOR }
  if (style === 'quote') return { dimColor: true, italic: true }
  return {}
}

/** A named event row's first part through its marker emoji and the one space after it. */
const THROUGH_MARKER = /^[\s\S]*?\p{Extended_Pictographic}[\p{M}\u200D]* /u

/*
 * The pane's display width is core's `displayWidth` (packages/core/src/text.ts, with its `clusterWidth`,
 * `WIDE_CLUSTER`, `WIDE_BASE`, `KEYCAP` and `ZERO_WIDTH_BASE`), copied verbatim: the CLI aligns its rows by that rule,
 * so the pane must measure them the same, and the plugin cannot import core (it is not a workspace package and ships
 * through no registry). The shared width corpus (packages/plugin-tests/hooks/width-corpus.ts), read by core's vitest
 * test and by the kit, keeps the two copies equal: a change to one rule fails one of the two suites until the other
 * follows.
 */
const segmenter = new Intl.Segmenter()

/** Pictographic (emoji) clusters, both flag encodings included, render 2 columns wide. */
const WIDE_CLUSTER = /^(?:\p{Regional_Indicator}|\p{Extended_Pictographic})/u

/**
 * East Asian Wide/Fullwidth bases, which occupy 2 terminal columns. JS regexes expose no `East_Asian_Width` property
 * (only General_Category, Script and the binary properties), so the ranges are spelled out.
 */
const WIDE_BASE =
  /[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿ꀀ-꓏ꥠ-꥿가-힣豈-﫿︐-︙︰-﹯＀-｠￠-￦\u{20000}-\u{2FFFD}\u{30000}-\u{3FFFD}]/u

/**
 * A keycap sequence (`1⃣` = digit + VS16 + U+20E3) renders 2 columns, but its cluster BEGINS with an ASCII digit, so
 * neither the emoji test nor the East Asian ranges catch it.
 */
const KEYCAP = /\u{20E3}/u

/**
 * Bases that occupy NO column: combining marks (a cluster's accent rides on its base) and format/control characters.
 */
const ZERO_WIDTH_BASE = /[\p{Mn}\p{Me}\p{Cf}\p{Cc}]/u

/** Terminal columns occupied by ONE grapheme cluster. */
function clusterWidth(segment: string): number {
  // An emoji cluster is 2 columns whatever it contains: the ZWJ, variation selectors and tag characters inside it are
  // structural, not separate glyphs.
  if (WIDE_CLUSTER.test(segment) || KEYCAP.test(segment)) return 2
  const first = segment.codePointAt(0)
  if (first === undefined) return 0
  const base = String.fromCodePoint(first)
  if (ZERO_WIDTH_BASE.test(base)) return 0
  return WIDE_BASE.test(base) ? 2 : 1
}

/**
 * Terminal display width of a string, core's rule: grapheme clusters; an emoji cluster (both flag encodings, a ZWJ
 * sequence, a pictograph with or without U+FE0F: `©`, `™` and `☺` too) and a keycap 2; an East Asian wide or
 * fullwidth base 2; a combining mark, format or control base 0; else 1.
 */
function displayWidth(s: string): number {
  let w = 0
  for (const { segment } of segmenter.segment(s)) {
    w += clusterWidth(segment)
  }
  return w
}

/** The spaces (U+0020) a text starts with. */
function leadingSpaces(s: string): number {
  let n = 0
  while (n < s.length && s[n] === ' ') n += 1
  return n
}

/** A row's parts without its first `n` columns of leading spaces (a part left empty dropped). */
function withoutLeading(parts: ClaudinhoPaneRow, n: number): ClaudinhoPaneRow {
  const out: ClaudinhoPaneRow = []
  let left = n
  for (const p of parts) {
    const drop = Math.min(left, leadingSpaces(p.text))
    left -= drop
    const text = p.text.slice(drop)
    if (text !== '') out.push({ ...p, text })
  }
  return out
}

/** A row's parts with its trailing spaces trimmed (a part left empty dropped), styles kept. */
function withoutTrailing(parts: ClaudinhoPaneRow): ClaudinhoPaneRow {
  const out = [...parts]
  while (out.length > 0) {
    const last = out[out.length - 1] as ClaudinhoPanePart
    const text = last.text.trimEnd()
    if (text !== '') {
      out[out.length - 1] = { ...last, text }
      break
    }
    out.pop()
  }
  return out
}

/** A row the pane draws: a fixed sentence (`text`, dimmed for the footer) or the CLI's parts, at an indent. */
type PaneDrawnRow = { text: string; dim?: boolean; parts?: ClaudinhoPaneRow; indent?: number }

/**
 * The CLI's rows laid out at the pane's width `w` (its `bodyColumns`, a positive integer). A named event row (role
 * `event`, more than one part, the last `strong`: the player) is split in two when ANY named event row of the answer
 * is wider than `w`, and only then: the row without its player, trailing spaces trimmed, then the player on a row of
 * its own, indented to the event label's column (the display width of the first part through its marker emoji and
 * the one space after it; with no marker followed by a space, the row's leading spaces). Every other row (an event row
 * with no player included), and the first half of a split row, is drawn as before when it fits; wider than `w`, its
 * text after its N leading spaces wraps at an N-column indent, so its continuation lines start under its own first
 * non-space character. An indent of `w` columns or more is no indent. A row with no parts is a blank row.
 */
function paneLayout(rows: ClaudinhoPaneRow[], roles: Array<'event' | null>, w: number): PaneDrawnRow[] {
  const textOf = (parts: ClaudinhoPaneRow) => parts.map((p) => p.text).join('')
  const named = rows.map((parts, i) => roles[i] === 'event' && parts.length > 1 && parts[parts.length - 1]?.style === 'strong')
  const split = rows.some((parts, i) => named[i] && displayWidth(textOf(parts)) > w)
  const fitted = (parts: ClaudinhoPaneRow): PaneDrawnRow => {
    if (parts.length === 0) return { text: ' ' }
    const text = textOf(parts)
    const n = leadingSpaces(text)
    if (displayWidth(text) <= w || n === 0 || n >= w) return { text: '', parts }
    return { text: '', parts: withoutLeading(parts, n), indent: n }
  }
  const out: PaneDrawnRow[] = []
  for (const [i, parts] of rows.entries()) {
    if (!(split && named[i])) {
      out.push(fitted(parts))
      continue
    }
    const first = parts[0] as ClaudinhoPanePart
    const player = parts[parts.length - 1] as ClaudinhoPanePart
    out.push(fitted(withoutTrailing(parts.slice(0, -1))))
    const marked = first.text.match(THROUGH_MARKER)
    const column = marked ? displayWidth(marked[0]) : leadingSpaces(first.text)
    out.push(column > 0 && column < w ? { text: '', parts: [player], indent: column } : { text: '', parts: [player] })
  }
  return out
}

/** One `match` read as the pane keeps it: the kind, the rows and footer, and the fields the re-reads decide by. */
type MatchRead = Omit<NonNullable<ClaudinhoPane>, 'gen' | 'slug' | 'id' | 'refreshFailed'>

/**
 * What one `claudinho match <id> --json` run said: `rows` (exit 0, not cut, the whole stdout ONE JSON value with
 * `lines` an array of strings), `noView` (one JSON value without such `lines`: a CLI before them), or `failed` (a run
 * that rejected, a non-zero exit, a cut stdout, not one JSON value). The fields a re-read decides by (`match.status`,
 * `match.kickoff`, whether `match` is null) are read from the value whatever its kind; never the text.
 */
function readMatch(r: RunResult | undefined): MatchRead {
  const failed: MatchRead = { kind: 'failed', lines: [], status: null, kickoff: null, final: false }
  if (r?.exitCode !== 0 || r.isStdoutTruncated === true) return failed
  let value: unknown
  try {
    value = JSON.parse(r.stdout.trim())
  } catch {
    return failed
  }
  const match = isObject(value) && isObject(value.match) ? value.match : null
  const status = match && STATUSES.includes(match.status as (typeof STATUSES)[number]) ? (match.status as string) : null
  const kickoff = match && typeof match.kickoff === 'string' && match.kickoff.length <= 64 ? match.kickoff : null
  const final = status !== null && FINAL_STATUSES.includes(status)
  const lines = isObject(value) ? value.lines : undefined
  if (!Array.isArray(lines) || !lines.every((l) => typeof l === 'string')) {
    return { kind: 'noView', lines: [], status, kickoff, final }
  }
  const attribution = relayed(isObject(value) ? value.attribution : undefined)
  const disclaimer = relayed(isObject(value) ? value.disclaimer : undefined)
  const styled = paneRowsOf(isObject(value) ? value.rows : undefined, lines as string[])
  return {
    kind: 'rows',
    lines: (lines as string[]).slice(0, PANE_LINES_MAX).map((l) => cut(l, PANE_LINE_CHARS)),
    ...(styled !== null ? styled : {}),
    ...(attribution !== null ? { attribution: cut(attribution, PANE_FOOTER_CHARS) } : {}),
    ...(disclaimer !== null ? { disclaimer: cut(disclaimer, PANE_FOOTER_CHARS) } : {}),
    status,
    kickoff,
    final,
  }
}

/**
 * The CLI's styled `rows` (CLI 0.12.0) when every row is `{ parts: [{ text, style? }] }` and the rows' parts join to
 * `lines`, index by index: at most 150 rows, each row's parts cut at 600 characters together and at 64 parts, a style
 * the plugin does not draw a plain part; and beside them each row's role as the one fact the drawing uses (index by
 * index: `'event'` when the CLI's `role` is exactly `'event'`, else null; a row with none is still read). Anything
 * else: none, and the pane draws `lines` as before.
 */
function paneRowsOf(raw: unknown, lines: string[]): { rows: ClaudinhoPaneRow[]; roles: Array<'event' | null> } | null {
  if (!Array.isArray(raw) || raw.length !== lines.length) return null
  const rows: ClaudinhoPaneRow[] = []
  const roles: Array<'event' | null> = []
  for (const [i, r] of raw.entries()) {
    if (!isObject(r) || !Array.isArray(r.parts)) return null
    const parts: ClaudinhoPanePart[] = []
    for (const p of r.parts) {
      if (!isObject(p) || typeof p.text !== 'string') return null
      parts.push(
        typeof p.style === 'string' && PANE_STYLES.includes(p.style)
          ? { text: p.text, style: p.style as ClaudinhoPanePart['style'] }
          : { text: p.text },
      )
    }
    if (parts.map((p) => p.text).join('') !== lines[i]) return null
    rows.push(parts)
    roles.push(r.role === 'event' ? 'event' : null)
  }
  const bounded = rows.slice(0, PANE_LINES_MAX).map((parts) => {
    const kept: ClaudinhoPanePart[] = []
    let room = PANE_LINE_CHARS
    for (const p of parts) {
      if (room <= 0 || kept.length >= PANE_ROW_PARTS_MAX) break
      if (p.text === '') continue
      const text = cut(p.text, room)
      room -= text.length
      if (text !== '') kept.push({ ...p, text })
      if (text.length < p.text.length) break
    }
    return kept
  })
  return { rows: bounded, roles: roles.slice(0, PANE_LINES_MAX) }
}

/** One `match` run on the band's PATH, bounded, naming the competition once pinned, its language last; a rejection is undefined. */
async function spawnMatch(
  $: EngineInterface,
  b: Binding,
  env: RunEnv | undefined,
): Promise<RunResult | undefined> {
  const lang = await matchLangArgs($)
  try {
    const competition = b.pinned ? ['--competition', b.slug] : []
    return await $.process.run(['claudinho', 'match', b.id, '--json', ...competition, ...lang], {
      timeoutMs: MATCH_TIMEOUT_MS,
      stdin: '',
      ...(env ? { env } : {}),
    })
  } catch {
    // No binary, a timeout, a refused spawn: a failed run.
    return undefined
  }
}

/**
 * Whether a run's answer is of another competition than the binding's: its stdout (not cut) one JSON value naming a
 * competition whose `slug` is another string (exit 0), or the CLI's first-run object (`competition: null`,
 * `noCompetition: true`: nothing chosen now, whatever the exit status). An answer with no `competition` key, or one
 * that is no JSON value, is no mismatch.
 */
function otherCompetition(r: RunResult | undefined, slug: string): boolean {
  if (!r || r.isStdoutTruncated === true) return false
  let value: unknown
  try {
    value = JSON.parse(r.stdout.trim())
  } catch {
    return false
  }
  if (!isObject(value)) return false
  if (value.competition === null && value.noCompetition === true) return true
  return (
    r.exitCode === 0 &&
    isObject(value.competition) &&
    typeof value.competition.slug === 'string' &&
    value.competition.slug !== slug
  )
}

/**
 * One read of the bound match. Unpinned, the run names no competition, so the CLI resolves the person's own choice and
 * its rows say where that choice came from; an answer of another competition (the person followed another since), or
 * of none, is never used: the binding is pinned for good and the read is made once more naming the bound competition,
 * whose answer is the read's.
 */
async function runMatch($: EngineInterface, b: Binding, env: RunEnv | undefined): Promise<MatchRead> {
  let result = await spawnMatch($, b, env)
  // Only for a binding still current: a pane closed or reopened while this read ran makes no second run.
  if (!b.pinned && bound === b && otherCompetition(result, b.slug)) {
    b.pinned = true
    result = await spawnMatch($, b, env)
  }
  return readMatch(result)
}

/** `fn` run after every read queued before it has settled; the queue's tail moves to it. */
function inTurn<T>(fn: () => Promise<T>): Promise<T> {
  const queued = readTail.then(fn)
  readTail = queued.then(
    () => undefined,
    () => undefined,
  )
  return queued
}

function stopPaneTimers(): void {
  everyTimer?.cancel()
  everyTimer = null
  kickoffTimer?.cancel()
  kickoffTimer = null
}

/**
 * The re-read timers for the pane's value, for its binding: none once final; the kickoff timer alone while the last
 * answer is not in play (`LIVE`, `HT`) and its match's kickoff is ahead, degraded or not (no read before kickoff);
 * otherwise every 2 minutes: in play, failed, no match, a kickoff passed (a `SCHEDULED` that never turns polls until
 * the pane closes, as a stuck `LIVE` does), or a kickoff not readable.
 */
async function armPane($: EngineInterface, b: Binding, v: NonNullable<ClaudinhoPane>): Promise<void> {
  if (bound !== b) return
  const failed = v.kind === 'failed' || v.refreshFailed
  if (v.final && !failed) {
    stopPaneTimers()
    return
  }
  const inPlay = v.status === 'LIVE' || v.status === 'HT'
  const at = v.kickoff === null ? Number.NaN : Date.parse(v.kickoff)
  const now = await $.clock.now()
  if (bound !== b) return
  // A failed read carries no kickoff of its own (its kickoff is the last answer's), so a kickoff ahead decides alone.
  if (!inPlay && Number.isFinite(at) && at > now) {
    stopPaneTimers()
    kickoffTimer = $.clock.after(Math.min(at - now, TIMER_MAX_MS), () => {
      kickoffTimer = null
      reread($)
    })
    return
  }
  kickoffTimer?.cancel()
  kickoffTimer = null
  everyTimer ??= $.clock.every(PANE_EVERY_MS, () => {
    reread($)
  })
}

/** A pane read ended: a re-read asked during it is made now, when no other read is in flight. */
function paneReadEnded($: EngineInterface): void {
  paneReads -= 1
  if (paneReads === 0 && rereadPending) {
    rereadPending = false
    reread($)
  }
}

/**
 * A re-read of the bound match: none unbound or after a final answer; at most one read in flight (a trigger during one
 * is kept once). Its answer writes only while its binding is still the module's and the pane holds its generation: a
 * failed one keeps the last rows and says so above them; a good one replaces them. Never rejects.
 */
function reread($: EngineInterface): void {
  const b = bound
  if (b === null || b.final) return
  if (paneReads > 0) {
    rereadPending = true
    return
  }
  paneReads += 1
  void rereadInTurn($, b)
}

/** The re-read in its turn, then the read ended. Never rejects. */
async function rereadInTurn($: EngineInterface, b: Binding): Promise<void> {
  try {
    await inTurn(async () => {
      await rereadOnce($, b)
    })
  } catch {
    // The engine's calls failed: the next trigger reads again.
  } finally {
    paneReadEnded($)
  }
}

/** One re-read of `b`'s match and its write. */
async function rereadOnce($: EngineInterface, b: Binding): Promise<void> {
  const env = await runEnv($)
  const answer = await runMatch($, b, env)
  // The one check is inside the write, the latest point: a close or a reopen since this read began (the binding
  // replaced, the generation moved on) writes nothing.
  let written: NonNullable<ClaudinhoPane> | null = null
  await update($, pane, (cur) => {
    if (bound !== b || cur === null || cur.gen !== b.gen) return cur
    written =
      answer.kind === 'failed'
        ? { ...cur, refreshFailed: cur.kind !== 'failed' }
        : { gen: b.gen, slug: b.slug, id: b.id, refreshFailed: false, ...answer }
    return written
  })
  const wrote = written as NonNullable<ClaudinhoPane> | null
  if (wrote !== null) {
    b.final = wrote.final && !wrote.refreshFailed && wrote.kind !== 'failed'
    await armPane($, b, wrote)
  }
}

/**
 * `/claudinho match`: binds the match of the command's reading under a new generation, writes the provisional value
 * (the view's line and footer) and opens the pane at once (inside the command's hook: an asked open, placed at any
 * width), then waits its turn, reads the match once, replaces the value with the answer and arms the re-reads.
 * Nothing to bind: no read, no pane. Resolves whether the pane opened and its first read's answer (CLI rows, with
 * both an attribution and a disclaimer) was written to it; never rejects.
 */
async function openPane($: EngineInterface, reading: Reading, env: RunEnv | undefined): Promise<boolean> {
  const target = bindingOf(reading)
  if (target === null) return false
  let gen = 0
  await update($, paneGen, (g) => {
    gen = (typeof g === 'number' && Number.isFinite(g) ? g : 0) + 1
    return gen
  })
  const b: Binding = { gen, slug: target.slug, id: target.id, final: false, pinned: target.pinned }
  stopPaneTimers()
  rereadPending = false
  bound = b
  observed = {
    gen,
    listed: target.listed,
    ...(target.score ? { score: target.score } : {}),
    ...(target.shootout ? { shootout: target.shootout } : {}),
  }
  // The open counts as a read in flight from now until its own re-reads are armed: the read already in flight (whose
  // answer, its binding replaced, writes nothing) ending meanwhile fires no kept re-read beside the open's own.
  paneReads += 1
  try {
    // The pane opens at once, inside the command's hook (an open is the person's only within about 15 s of the
    // command, measured), showing the band's line and the view's footer until the CLI's rows land.
    const view = reading.answered ? reading.view : null
    const attribution = view === null ? null : relayed(view.attribution)
    const disclaimer = view === null ? null : relayed(view.disclaimer)
    const provisional: NonNullable<ClaudinhoPane> = {
      gen,
      slug: b.slug,
      id: b.id,
      kind: 'rows',
      lines: view === null ? [] : [cut(view.line, PANE_LINE_CHARS)],
      ...(attribution !== null ? { attribution: cut(attribution, PANE_FOOTER_CHARS) } : {}),
      ...(disclaimer !== null ? { disclaimer: cut(disclaimer, PANE_FOOTER_CHARS) } : {}),
      refreshFailed: false,
      status: null,
      kickoff: null,
      final: false,
    }
    let shown = false
    await update($, pane, (cur) => {
      shown = bound === b
      return shown ? provisional : cur
    })
    if (!shown || bound !== b) return false
    try {
      await $.ui.open({ id: PANE_ID, title: PANE_TITLE })
    } catch {
      // The open was refused: nothing shows it, so nothing reads it.
      if (bound === b) {
        bound = null
        stopPaneTimers()
      }
      return false
    }
    // Then its turn and its read; an open a later open superseded while it waited makes no run.
    const answer = await inTurn(async () => {
      if (bound !== b) return null
      return await runMatch($, b, env)
    })
    if (answer === null || bound !== b) return false
    const v: NonNullable<ClaudinhoPane> = { gen, slug: b.slug, id: b.id, refreshFailed: false, ...answer }
    let wrote = false
    await update($, pane, (cur) => {
      wrote = bound === b
      return wrote ? v : cur
    })
    if (!wrote || bound !== b) return false
    b.final = v.final
    await armPane($, b, v)
    // The short reply leaves the footer to the pane: only when the pane holds both sentences.
    return v.kind === 'rows' && typeof v.attribution === 'string' && typeof v.disclaimer === 'string'
  } finally {
    paneReadEnded($)
  }
}

/** The pane closed (by the person, or any close): a new generation, no value, no binding, no timers. */
async function closePane($: EngineInterface): Promise<void> {
  bound = null
  observed = null
  rereadPending = false
  stopPaneTimers()
  await update($, paneGen, (g) => (typeof g === 'number' && Number.isFinite(g) ? g : 0) + 1)
  await update($, pane, () => null)
}

/** A wait cut at a phase's boundary: at most the phase's pace, never below 15 s. */
const waitUntil = (boundary: number, pace: number): number => Math.max(LIVE_MS, Math.min(pace, boundary))

/**
 * The wait before the band's next run, from this run's reading (its fields, never the line's text) and the clock when
 * it began: no answer, a minute; the first-run object or the sign-off, 5 minutes; an object that is no view, or a view
 * that says nothing is known (whatever an entry lists), a minute; a match listed live or finished (its full-time
 * window) by the view or by any extra team's entry (`entriesOf`, plugin 0.14.0), 15 s; the syncing line
 * (`syncing: true`, whatever `next` names; the view's, across your teams), 15 s; no next fixture in any entry, 15 s;
 * else by the soonest kickoff among every entry's `next`: 15 s from 2 minutes before it (a due kickoff included), a
 * minute inside the hour, 5 minutes further out (a minute when the view states no `syncing` and is not current), each
 * cut at the next boundary and never below 15 s; a kickoff that cannot be read is a minute (with no readable one, a
 * minute; beside one, a minute at most). A view with no extra team is its own entry alone, read as before.
 */
function delayAfter(reading: Reading, now: number): number {
  if (!reading.answered) return MINUTE_MS
  if (reading.idle) return IDLE_MS
  if (!reading.isView) return MINUTE_MS
  const { view } = reading
  if (view.empty === true) return MINUTE_MS
  const entries = entriesOf(view)
  if (entries.some((e) => listsPlay(e.view))) return LIVE_MS
  // The syncing line, said by the view (CLI 0.14.0 on); its `next` may be a later fixture, never its pace.
  if (view.syncing === true) return LIVE_MS
  const nexts = entries.map((e) => e.view.next).filter((n) => n !== null && n !== undefined)
  if (nexts.length === 0) return LIVE_MS
  const kickoffs = nexts.map((n) => (isObject(n) && typeof n.kickoff === 'string' ? Date.parse(n.kickoff) : Number.NaN))
  const readable = kickoffs.filter((k) => Number.isFinite(k))
  if (readable.length === 0) return MINUTE_MS
  const wait = kickoffWait(Math.min(...readable) - now, view)
  return readable.length < kickoffs.length ? Math.min(wait, MINUTE_MS) : wait
}

/** The wait before a kickoff `d` ms away (`delayAfter`), the view's `syncing` and `current` deciding the far pace. */
function kickoffWait(d: number, view: View): number {
  if (d <= SOON_MS) return LIVE_MS
  if (d <= HOUR_MS) return waitUntil(d - SOON_MS, MINUTE_MS)
  // A CLI that states no `syncing` (0.12.0 to 0.13.1) may be syncing behind a countdown: a view that is not current
  // waits a minute at most.
  const unsure = typeof view.syncing !== 'boolean' && view.current !== true
  return waitUntil(d - HOUR_MS, unsure ? MINUTE_MS : IDLE_MS)
}

/** The band's next run armed `ms` from now, the one armed before cancelled: one armed run at a time. */
function arm($: EngineInterface, option: ToastsOption, ms: number): void {
  nextRun?.cancel()
  nextRun = $.clock.after(ms, () => {
    nextRun = null
    void tick($, option, false)
  })
}

/**
 * The pin hint (no team pinned): the view's competition by its alias, else its slug (an experimental one has no
 * alias), each only when it reads as one; else the placeholder.
 */
function pinHint(view: View): string {
  const c = isObject(view.competition) ? view.competition : {}
  const name = [c.alias, c.slug].find((v): v is string => typeof v === 'string' && COMPETITION_NAME.test(v)) ?? '<alias>'
  return `Pin your team to get only its goals: claudinho follow ${name} --team <name>`
}

/**
 * The surface that draws a team look: the desktop app. The phone draws none (in a test on Nov 22, 2026, the Claude
 * mobile app showed neither the look's colors nor its scene), so a session with only the phone sets no look.
 */
const drawsLook = (surface: unknown): boolean => surface === 'desktop'

/** Whether the app that draws a team look (the desktop app) is attached now; a roster read that rejects is no. Never rejects. */
async function lookDrawable($: EngineInterface): Promise<boolean> {
  try {
    const surfaces = await $.session.surfaces()
    return surfaces.some(drawsLook)
  } catch {
    return false
  }
}

/**
 * The pick as a team the look names: its `name` when that is a string with something besides spaces, else its `code`
 * likewise; none for no pick (`null`) or a pick that names nothing.
 */
function pickName(pick: unknown): string | undefined {
  if (!isObject(pick)) return undefined
  if (typeof pick.name === 'string' && pick.name.trim() !== '') return pick.name
  if (typeof pick.code === 'string' && pick.code.trim() !== '') return pick.code
  return undefined
}

type LookWant = {
  key: string
  name: string | undefined
  colors: ReturnType<typeof colorsForPick>
  /** Plugin 0.10.0: the pick's flag (`flagForPick`), the pixel corner's scarf; none for a club or a team with no colors. */
  flag: ReturnType<typeof flagForPick>
}

/**
 * The team look a view asks for: the pick's name and colors in the view's competition (`colorsForPick`; a pick that
 * names nothing has none), and its key, the two the look is made of (the name only with colors: with none the look is
 * pitch green, whoever the pick is). With the colors, the pick's flag (`flagForPick`, by the same rule), which only
 * the pixel corner draws (its scarf) and so only the pixel corner's live and idle keys add (`pixelScene`): the band's
 * and the pitch's looks are what they were.
 */
function lookWanted(view: View): LookWant {
  const name = pickName(view.pick)
  const colors = name === undefined ? undefined : colorsForPick(view.pick, slugOf(view))
  return {
    key: JSON.stringify(colors === undefined ? null : [name, colors]),
    name: colors === undefined ? undefined : name,
    colors,
    flag: colors === undefined ? undefined : flagForPick(view.pick, slugOf(view)),
  }
}

/** A string with something in it, or null. */
const filled = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)

/**
 * The pick's identity, the pixel corner's team: `id:` and its id when it has one, else `code:` and its code; null for no
 * pick (`null`) or one that names neither.
 */
function teamOf(pick: unknown): string | null {
  if (!isObject(pick)) return null
  const id = filled(pick.id)
  if (id !== null) return `id:${id}`
  const code = filled(pick.code)
  return code === null ? null : `code:${code}`
}

/** The pixel corner's record: the view's first live record marked `picked` (the pick's), none when there is no team. */
function pickedRecord(view: View): Item | undefined {
  if (teamOf(view.pick) === null) return undefined
  return itemsOf(view).find((m) => m.picked === true)
}

/**
 * The pick's side of a record or a fixture, by core's pin rule (`isPinnedSide`, the rule the CLI chose the view's
 * `next` and marked the record `picked` by): the pick's id, code and name read with `filled`. A pick with no id: the
 * side whose `code` is the pick's code; neither or both: no side. A pick with an id: a side matches BY ID when it
 * carries an `id` (its value is not `undefined`) equal to the pick's (a value that is present and is no id, `''`,
 * `null` or a number, is another team, never a match by code and name), and BY LABELS when it carries none and the
 * pick's code AND name, both filled, equal the side's. Exactly one side by id: that side, whatever the other side's
 * labels say (the provider's id is the team's identity); both by id: no side (core refuses such a fixture); none by
 * id: the one side by labels, none or both: no side. Null too when the pick is no object. One stated difference from
 * the CLI's `pinnedSideOf`, which asks home first: when the side matching by labels is at home and the side matching
 * by id away, this answers the id side, so the stadium follows the id side.
 */
function pickedSide(m: { home?: unknown; away?: unknown }, pick: unknown): Side | null {
  if (!isObject(pick)) return null
  const id = filled(pick.id)
  const code = filled(pick.code)
  const name = filled(pick.name)
  const one = (home: boolean, away: boolean): Side | null => (home === away ? null : home ? 'home' : 'away')
  if (id === null) {
    const byCode = (t: unknown): boolean => isObject(t) && code !== null && t.code === code
    return one(byCode(m.home), byCode(m.away))
  }
  const byId = (t: unknown): boolean => isObject(t) && t.id === id
  const byLabels = (t: unknown): boolean =>
    isObject(t) && t.id === undefined && code !== null && name !== null && t.code === code && t.name === name
  const homeById = byId(m.home)
  const awayById = byId(m.away)
  if (homeById || awayById) return one(homeById, awayById)
  return one(byLabels(m.home), byLabels(m.away))
}

/** Whose goal the pixel corner shows: the pick's, or the other side's of the pick's match (plugin 0.10.0). */
type GoalBy = 'pick' | 'other'

/** A goal in the pick's match: its match, whose it is, and for the other side's, that team's colors when known. */
type PickedGoal = { id: string; by: GoalBy; other?: TeamColors }

/**
 * The goal a CURRENT view (the look's: `lookEntryOf`) shows in the picked team's match, against that view's own
 * competition's record in the toasts' baseline (`prev`, `talliesFor`, read before the run replaces it), or null: the
 * picked record (`pickedRecord`, through `itemsOf`: none for a match two of whose live rows differ), the pick's side
 * found in it (`pickedSide`), its match held (`storedRows`: not held when two of its stored rows differ in anything)
 * by the baseline under the same competition, and neither side's score lower than the baseline's (a correction is no
 * goal). Then the pick's goal when the pick's side is higher (also when both sides are); else the other side's when
 * that side is higher (the pick's unchanged), with that team's colors (`colorsForPick` of the record's other side, in
 * the view's competition; none known: none); else none. No side, no baseline entry for the match, or no score on
 * either side of the comparison: no goal of either kind. The shootout tally is not read: a penalty in a shootout is not
 * this moment.
 */
function pickedGoal(view: View, prev: ClaudinhoTallies | null): PickedGoal | null {
  if (!prev || prev.slug !== slugOf(view)) return null
  const m = pickedRecord(view)
  if (m === undefined) return null
  const side = pickedSide(m, view.pick)
  const score = tally(m.score)
  const was = storedRows(prev).get(m.id)?.score
  if (side === null || !score || !was) return null
  if (score.home < was.home || score.away < was.away) return null
  if (score[side] > was[side]) return { id: m.id, by: 'pick' }
  const them: Side = side === 'home' ? 'away' : 'home'
  if (score[them] <= was[them]) return null
  const other = colorsForPick(m[them], slugOf(view))
  return { id: m.id, by: 'other', ...(other !== undefined ? { other } : {}) }
}

/**
 * The pixel corner's board: its state, two codes, a goal's stamp (else 0), and a goal's kind, its word (plugin 0.12.0)
 * and the other team's colors.
 */
type Board = { state: 'live' | 'idle' | 'goal'; home: string; away: string; stamp: number; by?: GoalBy; word?: string; other?: TeamColors }

/**
 * A goal a band run saw in the pick's match (`pickedGoal`): its match, whose, the other team's colors, the clock when
 * that run began, and (plugin 0.12.0) the goal word of that run's view as the toasts read it (`wordsOf`: the view's
 * words read whole, else the English words), which the board says.
 */
type Scored = PickedGoal & { at: number; word: string }

/** What a reading with a view brings the pixel corner: the memory of its scope, a band surface or none, a goal seen. */
type PixelReading = { mem: PixelMemory; banded: boolean; scored: Scored | null }

/**
 * The pixel corner's state for a reading at `now`, and its board's two codes (`boardCode`: three dashes for a side
 * with none); one of the memory's two writers, writing into `mem`, the record of the view's scope (`pixelFor`). Live
 * and goal need a surface that draws the band (`banded`: there the band's pace runs, and its readings end them); with
 * none the board is idle (`idleBoard`: the pick's next fixture, else blank), and nothing is started or refreshed. A
 * CURRENT view decides the hold: the picked record (`pickedRecord`) is live (its sides' codes, remembered with `now`
 * and the match), written only with a band surface; none is idle at once (the hold and its goal dropped), with a band
 * surface or not. A goal the band run saw (`scored`, either side's) is written with the hold of its match, under a
 * stamp no goal had, with whose it is, its word (the run's view's) and the other team's colors. A view that is not
 * current writes nothing; it is answered by `boardFor`.
 */
function pixelBoard(px: PixelReading, view: View, now: number): Board {
  const { mem, banded, scored } = px
  if (view.current === true) {
    const m = pickedRecord(view)
    if (m === undefined) {
      mem.hold = null
      mem.goal = null
    } else if (banded) {
      mem.hold = { at: now, id: m.id, home: boardCode(codeOf(m.home)), away: boardCode(codeOf(m.away)) }
      if (scored !== null && scored.id === m.id) {
        goalStamp = Math.max(goalStamp + 1, clockMs(scored.at))
        mem.goal = {
          until: scored.at + GOAL_SCENE_MS,
          stamp: goalStamp,
          id: m.id,
          by: scored.by,
          word: scored.word,
          ...(scored.other !== undefined ? { other: scored.other } : {}),
        }
      }
    }
  }
  return banded ? boardFor(mem, now, view) : idleBoard(view)
}

/**
 * The board of a memory at `now`: the hold's live board while its last current reading is less than `LIVE_HOLD_MS`
 * old (the match id is not asked: a view that is not current often lists nothing; the memory is of one competition and
 * one pick); `goal` in place of live, with its stamp, whose goal it is, its word and the other team's colors, all from
 * the memory, while the goal shown is the held match's and before its end (so a reading inside its six seconds, a
 * command or a run that is no view, in any language, asks for the same scene). Else idle (`idleBoard`, of the
 * reading's view; none: blank).
 */
function boardFor(mem: PixelMemory, now: number, view: View | null): Board {
  const held = mem.hold
  if (held !== null && now - held.at < LIVE_HOLD_MS) {
    const g = mem.goal
    if (g !== null && g.id === held.id && now < g.until) {
      return {
        state: 'goal',
        home: held.home,
        away: held.away,
        stamp: g.stamp,
        by: g.by,
        word: g.word,
        ...(g.other !== undefined ? { other: g.other } : {}),
      }
    }
    return { state: 'live', home: held.home, away: held.away, stamp: 0 }
  }
  return idleBoard(view)
}

/**
 * The idle board, the one rule for it: the view's `next` fixture's codes (`boardCode`: three dashes for a side with
 * none) when `next` is an object and the view's pick is one of its two sides (`pickedSide`, core's pin rule: a side
 * with an id by the pick's id, one with none by the pick's code and name, every side by its code for a pick with no
 * id); else a blank board: no view (a reading that is no view), a `next` that is no object, no pick, a fixture the
 * pick is not in, or one `pickedSide` names no side of: for a pick with no id, both sides carry its code; for a pick
 * with an id, both sides match by id, or neither does and both match by their labels (one side matching by id is the
 * pick's, whatever the other's labels).
 */
function idleBoard(view: View | null): Board {
  const next = view?.next
  const n: Record<string, unknown> = isObject(next) && pickedSide(next, view?.pick) !== null ? next : {}
  return { state: 'idle', home: boardCode(codeOf(n.home)), away: boardCode(codeOf(n.away)), stamp: 0 }
}

type SceneWant = {
  kind: SceneKind
  key: string
  alt: string
  draw: () => string
  /**
   * The pixel corner's: the memory it was made from, whether it is live (or goal), and for a goal board the goal's
   * stamp (`goal`, which arms `goalEnd`; the first time a stamp is shown it sets that goal's end, six seconds from
   * then, and a later set of the same goal, after another look, arms the end for what is left of them, never again from
   * the start).
   */
  pixel?: { mem: PixelMemory; live: boolean; goal?: number }
  /** The pixel corner's sound for its board (plugin 0.13.0, `pixelSound`); the band and the pitch have none. */
  sound?: ThemeSound
}

/** The colors a scene is drawn in: the look's two (none: pitch green). */
function sceneColors(want: LookWant): { main: string; second?: string } {
  const second = want.colors?.[1]
  return { main: want.colors?.[0] ?? '', ...(second !== undefined ? { second } : {}) }
}

/**
 * The pixel corner's scene for a board: its key, its drawing (the look's colors, the board, the flag as the scarf, at a
 * goal its word, at the other side's goal its kind and that team's colors, and the place, `teamScenePlace`) and
 * (plugin 0.13.0) its sound, from the board's state and whose goal it is (`pixelSound`). Live and idle, the key is the
 * look's key, the state, the two codes, the look's flag and the place. A goal's key (plugin 0.14.1) is its stamp
 * alone: a goal is one scene, drawn as it was first set, so a reading inside its six seconds that corrects a
 * side's code or the pick's name sets nothing (a goal set again plays its kick from the start, cut by its end) and the
 * live board that follows shows the correction. The stamp stands for the rest: whose goal it is, its word and the other
 * team's colors are the memory's, written with the stamp, and the place is the module's, set at load.
 */
function pixelScene(want: LookWant, board: Board, mem: PixelMemory): SceneWant {
  const colors = sceneColors(want)
  const by = board.by ?? null
  const other = board.other ?? null
  const flag = want.flag ?? null
  const word = board.word ?? null
  const place = scenePlace
  return {
    kind: 'pixel',
    key:
      board.state === 'goal'
        ? JSON.stringify(['pixel', 'goal', board.stamp])
        : JSON.stringify(['pixel', want.key, board.state, board.home, board.away, flag, place]),
    alt: PIXEL_ALT,
    draw: () =>
      pixelSvg({
        ...colors,
        state: board.state,
        home: board.home,
        away: board.away,
        stamp: board.stamp,
        ...(flag !== null ? { scarf: flag } : {}),
        ...(by !== null ? { by } : {}),
        ...(other !== null ? { otherMain: other[0], otherSecond: other[1] } : {}),
        ...(word !== null ? { word } : {}),
        place,
      }),
    pixel: {
      mem,
      live: board.state !== 'idle',
      ...(board.state === 'goal' ? { goal: board.stamp } : {}),
    },
    sound: pixelSound(board.state, by),
  }
}

/**
 * The scene a reading asks for under `teamScene` (none for the band): its kind, its key (the look's key, `lookWanted`,
 * and the scene's kind; the pixel corner's also its state, its two codes, the look's flag and the corner's place, and at
 * a goal the goal's stamp alone, `pixelScene`: each state is set once)
 * and its drawing, from the look's colors (none: pitch green) and, for the pitch's scarf, the look's name. The pixel
 * corner's is made from what the reading brings it (`px`; none: no pixel scene), its scarf the look's flag.
 */
function sceneWanted(view: View, want: LookWant, now: number, px: PixelReading | null): SceneWant | null {
  if (teamScene === null) return null
  if (teamScene === 'pitch') {
    const colors = sceneColors(want)
    return { kind: 'pitch', key: JSON.stringify(['pitch', want.key]), alt: PITCH_ALT, draw: () => pitchSvg({ ...colors, name: want.name }) }
  }
  return px === null ? null : pixelScene(want, pixelBoard(px, view, now), px.mem)
}

/** The clock's milliseconds as a positive safe integer, or 0. */
const clockMs = (now: number): number => (Number.isFinite(now) && now > 0 && now <= Number.MAX_SAFE_INTEGER ? Math.floor(now) : 0)

/** A scene's name: its kind, the clock's milliseconds in base 36 and the module's serial (`<kind>-<ms>-<n>`). */
function sceneName(kind: SceneKind, now: number): string {
  sceneSerial += 1
  return `${kind}-${clockMs(now).toString(36)}-${sceneSerial}`
}

/** A scene kept for the `Backdrop` hook, newest last, the oldest dropped past `SCENES_KEPT`. */
function keepScene(entry: SceneEntry): void {
  scenes = [...scenes.filter((s) => s.name !== entry.name), entry].slice(-SCENES_KEPT)
}

/** The pixel goal's end cancelled (`goalEnd`). */
function stopGoalEnd(): void {
  goalEnd?.cancel()
  goalEnd = null
}

/** The pixel goal's end armed `ms` from now (`goalEnd`), the one armed before cancelled. */
function armGoalEnd($: EngineInterface, ms: number): void {
  stopGoalEnd()
  goalEnd = $.clock.after(Math.min(Math.max(0, ms), TIMER_MAX_MS), () => {
    goalEnd = null
    void lookWithoutView($)
  })
}

/** A scene whose set the engine refused, no longer drawn. */
function dropScene(name: string): void {
  scenes = scenes.filter((s) => s.name !== name)
}

/**
 * Whether the person turned the look off this session (`lookOff`, `$.state`); a read that fails is yes, so no look is
 * set that the person may have turned off. Never rejects.
 */
async function lookIsOff($: EngineInterface): Promise<boolean> {
  try {
    return (await read($, lookOff)) === true
  } catch {
    return true
  }
}

/** The person's off, or its lifting, written to `$.state` for the session; a write that fails changes nothing. Never rejects. */
async function writeLookOff($: EngineInterface, off: boolean): Promise<void> {
  try {
    await update($, lookOff, () => off)
  } catch {
    // The state could not be written: nothing more to do.
  }
}

/**
 * The look this plugin set, cleared (`$.theme.clear`): from here no look of ours stands, unless the engine refuses the
 * clear (then ours may still stand, and a later off asks again). The scenes kept for the `Backdrop` hook are dropped
 * when the clear is not refused; a refused one keeps them (ours may still be drawn), unless a clear or start began
 * after it. Never rejects.
 */
async function clearOurLook($: EngineInterface): Promise<void> {
  const kept = scenes
  scenes = []
  lookStands = false
  stopGoalEnd()
  lookGen += 1
  const gen = lookGen
  try {
    await $.theme.clear()
  } catch {
    // Refused, or no theme API: the look of ours may still stand, and its scenes with it (a scene kept meanwhile,
    // newer, stays last).
    if (gen === lookGen) {
      lookStands = true
      scenes = [...kept.filter((k) => !scenes.some((s) => s.name === k.name)), ...scenes].slice(-SCENES_KEPT)
    }
  }
}

/**
 * The team look set from a run's reading, once per look: under `teamTheme: on`, a view, the look not turned off this
 * session, a look not tried since the start or the last off, and the desktop app in the roster (`setLook`). A
 * reading that is no view (a failed run, the first-run object, an answer the plugin does not read) sets nothing, but
 * for the pixel corner's hold (`lookWithoutView`); the first-run object, which says that no competition is followed any
 * more, first drops a goal no app has shown (plugin 0.14.1). Never rejects, never toasts.
 *
 * Under `teamScene: pitch` or `pixel` (`sceneWanted`), the look's key is the scene's, the set carries the look's colors
 * and the scene under a name no earlier set had; the clock is read once, first, for the pixel corner's state and the
 * name.
 *
 * Under `teamScene: pixel`, the reading first takes the memory of its view's scope (`pixelFor`: another scope's is
 * forgotten, whether the view is current or not), then writes nothing while the look is off this session, and nothing
 * when the memory was forgotten during its awaits (an off, a start, a reading of another scope: it sets nothing). A
 * band run (`band`, with the goal it saw) had a surface that draws the band (its roster was asked before its spawn);
 * any other reading (the command's) asks the roster once, here (`mayRun`).
 *
 * The view the look and the corner read is the reading's look entry (`lookEntryOf`, decision C, plugin 0.14.0): the
 * main view, or while the line names an extra team's live match first, that entry read as a view.
 */
async function applyLook($: EngineInterface, reading: Reading, band?: { scored: Scored | null }): Promise<void> {
  try {
    if (!teamThemeOn) return
    if (!reading.answered || !reading.isView) {
      if (reading.answered && reading.firstRun && pixel.goal !== null && pixel.goal.stamp !== goalShown) pixel.goal = null
      await lookWithoutView($)
      return
    }
    const view = lookEntryOf(reading.view).view
    const mem = teamScene === 'pixel' ? pixelFor(view) : null
    if (mem !== null && (await lookIsOff($))) return
    const now = teamScene === null ? 0 : await $.clock.now()
    const banded = mem === null ? false : band !== undefined ? true : await mayRun($)
    if (mem !== null && mem !== pixel) return
    const want = lookWanted(view)
    const px = mem === null ? null : { mem, banded, scored: band?.scored ?? null }
    await setLook($, want, sceneWanted(view, want, now, px), now)
  } catch {
    // The engine's calls failed: no look this run.
  }
}

/**
 * A goal seen while no app was there to show it, kept for the app attaching now (plugin 0.14.1). Its provisional end
 * (six seconds from the run that saw it) can come before the app's first reading ends, which would find it past. So, as
 * the desktop app attaches, a goal still on that no app has shown is on for six seconds from now, once per goal: longer
 * than a reading already running and the app's own behind it (each run of the CLI stopped at `RUN_TIMEOUT_MS`). The
 * first view to end inside them sets the goal, or a reading that is no view where a live board or a goal is still the
 * look last tried (`lookWithoutView`), for its own six seconds (`setLook`), which can so start later than six seconds
 * after it was seen. A goal already shown keeps its end, and one past stays past. The write lands before any reading
 * that ends meanwhile asks the board, which it does after awaits of its own. Never rejects.
 */
async function keepGoalForApp($: EngineInterface): Promise<void> {
  const g = pixel.goal
  if (g === null) return
  try {
    const now = await $.clock.now()
    if (g.stamp === goalShown || g.kept === true || now >= g.until) return
    g.until = now + GOAL_SCENE_MS
    g.kept = true
  } catch {
    // The clock could not be read: the goal keeps its end.
  }
}

/**
 * The pixel corner without a view: a reading that is no view (a failed run, the first-run object, an answer the plugin
 * does not read; the band's or the command's), and a band run with no band surface to run for (the band surface
 * detached while the band's pace runs), count as a view that is not current of the memory's scope, with no next
 * fixture: inside the hold nothing changes but a goal past its end, which is live again; after it, the stadium idle
 * with an empty board, in the look the memory's scope last asked for (`look`). It starts nothing and writes nothing to
 * the memory but that look (`setLook`). Only while the look last tried is our corner live or in a goal (`lookLive`, of
 * any scope: so after a start, an off, or in a session where nothing was set, nothing is set; and a stadium an app
 * still shows is ended after a pick's change too), keyed and checked as any look (`setLook`), and only over that look
 * (a set made since wins). Never rejects.
 */
async function lookWithoutView($: EngineInterface): Promise<void> {
  try {
    const mem = pixel
    const look = mem.look
    const over = lookKey
    if (!teamThemeOn || teamScene !== 'pixel' || !lookLive || over === null || look === null) return
    const now = await $.clock.now()
    const board = boardFor(mem, now, null)
    await setLook($, look, pixelScene(look, board, mem), now, over)
  } catch {
    // The engine's calls failed: no look this run.
  }
}

/**
 * A look set once: its key (the scene's, else the look's) is taken before the set, so whatever the set answers (a
 * refusal, `isDrawn: false`, no theme API on an older build) the same look is never tried again; not when it is the
 * look last tried, when the person turned the look off this session, with no desktop app in the roster (the phone
 * alone sets nothing, a stadium's end included: the look is noted, and set when the desktop app is back), or (`over`)
 * when the look last tried is no longer that one. Its `isDrawn` is kept only when no set or off began after it.
 * A set the engine did not refuse stands (drawn or not) when no clear or start began after it; one the person turned
 * off while it was in flight, with no look of ours then standing to clear, is cleared now. A scene is kept for the
 * `Backdrop` hook before the set and dropped when it is refused. A pixel scene is set only while the memory it was
 * made from is the pixel corner's (none forgot it since). Whatever is decided about the engine's call, a pixel scene
 * notes its look in that memory (the memory's second writer), unless the look is off, a set made since won (`over`)
 * or the memory was forgotten: when the scene is already the look last tried, when no app is attached to draw it, and
 * before a set. Whether the look last tried is our corner live or in a goal (`lookLive`) is written with its key.
 * A pixel goal board's key arms the goal's end (`goalEnd`) before the set, so a refused goal ends too: six seconds from
 * the first time its stamp is shown, and for a later set of the same goal (after another look) what is left of them,
 * never again from the start; any other key cancels it. A pixel scene's set carries its sound (plugin 0.13.0) until the module drops sound (`soundDropped`).
 * When the engine refuses that set (it throws), the same look (the same scene's name, under the same key: still one
 * look) is sent once more without the sound, only while the look is not off and no set, off, clear or start began and
 * no forget came meanwhile; else the look is a refusal, its scene dropped. Sound is dropped for the module's life only
 * when that second send lands; when it throws too, nothing is set (its scene dropped) and the next look asks for sound
 * again. A build that drops the key without a word lands the look silent, with no second send.
 * May reject (its callers catch).
 */
async function setLook($: EngineInterface, want: LookWant, scene: SceneWant | null, now: number, over?: string): Promise<void> {
  const key = scene === null ? want.key : scene.key
  const forgotten = (): boolean => scene?.pixel !== undefined && scene.pixel.mem !== pixel
  const overtaken = (): boolean => over !== undefined && lookKey !== over
  // The look the pixel memory's scope asked for, noted before any return but the off's, an overtaking set's or a forget's.
  const note = (): void => {
    if (scene?.pixel !== undefined && !forgotten() && !overtaken()) scene.pixel.mem.look = want
  }
  if (overtaken()) return
  if (key === lookKey) {
    note()
    return
  }
  if (await lookIsOff($)) return
  if (!(await lookDrawable($))) {
    note()
    return
  }
  // The latest point before the set: an off, another run's set, or the pixel memory forgotten, since the roster was asked.
  if ((await lookIsOff($)) || overtaken() || forgotten()) return
  note()
  if (key === lookKey) return
  lookKey = key
  lookLive = scene?.pixel?.live === true
  // A goal's end is armed with its key, before its set (a refused goal ends too). The memory's goal (the one this scene
  // shows, by its stamp) ends six seconds after the first time its stamp is shown (`goalShown`), so a reading inside
  // them keeps it; a later set of the same goal (after another look: another match of the pick read between)
  // arms the end for what is left of them, never again from the start. Any other look cancels it.
  const shown = scene?.pixel?.goal
  if (shown !== undefined) {
    const g = scene?.pixel?.mem.goal
    let ms = GOAL_SCENE_MS
    if (g != null && g.stamp === shown) {
      if (shown !== goalShown) {
        goalShown = shown
        g.until = now + GOAL_SCENE_MS
      }
      ms = g.until - now
    }
    armGoalEnd($, ms)
  } else stopGoalEnd()
  lookSets += 1
  const mine = lookSets
  const gen = lookGen
  let set = false
  let drawn = false
  let entry: SceneEntry | null = null
  try {
    const look = buildLook(want.name, want.colors).look
    if (scene !== null) {
      entry = { name: sceneName(scene.kind, now), source: scene.draw(), alt: scene.alt }
      keepScene(entry)
    }
    const args = entry === null ? look : { colors: look.colors, backdrop: { scene: entry.name, glass: { ...SCENE_GLASS } } }
    const sound = soundDropped ? undefined : scene?.sound
    let answer: unknown
    if (sound === undefined) answer = await $.theme.set(args)
    else {
      try {
        answer = await $.theme.set({ ...args, sound })
      } catch (refused) {
        // Refused while it carried a sound (a sound the host check refuses, or a build that refuses the key): the same
        // look once more without it, unless a set, an off, a clear or a start began meanwhile, or the pixel memory was
        // forgotten (then this look is a refusal). Sound is dropped only when that send lands.
        if ((await lookIsOff($)) || mine !== lookSets || gen !== lookGen || forgotten()) throw refused
        answer = await $.theme.set(args)
        soundDropped = true
      }
    }
    set = true
    drawn = isObject(answer) && answer.isDrawn === true
  } catch {
    // Refused, or a build whose engine has no theme API (before Claude Code 2.1.319): nothing set, nothing drawn.
    if (entry !== null) dropScene(entry.name)
  }
  if (mine === lookSets) lookDrawn = drawn
  if (set && gen === lookGen) {
    lookStands = true
    if (await lookIsOff($)) await clearOurLook($)
  }
}

/**
 * `/claudinho theme off`: the off recorded for the session (`lookOff`, kept across a reload), so no later view sets a
 * look until `/claudinho theme on`; the session's theme is cleared only when a look this plugin set stands (the theme
 * may otherwise be the person's own). A clear refused, or no theme API, keeps the off. The pixel corner's memory is
 * forgotten after the off is written, so a reading that began before it writes into a record nobody reads. Never rejects.
 */
async function turnLookOff($: EngineInterface): Promise<void> {
  await writeLookOff($, true)
  lookKey = null
  lookLive = false
  stopGoalEnd()
  forgetPixel()
  lookDrawn = false
  lookSets += 1
  if (lookStands) await clearOurLook($)
}

/** What the team look's three phrases ask. */
type LookAsk = 'show' | 'off' | 'on'

/**
 * Why the look a view asks for is what it is: the team's name with its colors; else pitch green, and why, in this
 * order: no pick because `CLAUDINHO_TEAM` could not be read; no pick (or one that names nothing); a code with no id
 * and no name (`CLAUDINHO_TEAM`'s: a code alone does not say which team, in any competition but the World Cup, whose
 * nations it does name); no colors known for the team.
 */
function lookReason(view: View): string {
  const pick = view.pick
  if (pick === null && view.pickUnreadable === true) return REPLY_LOOK_UNREADABLE
  const name = pickName(pick)
  if (pick === null || name === undefined) return REPLY_LOOK_NO_PIN
  if (lookWanted(view).colors !== undefined) return replyLookTeam(name)
  if (isObject(pick) && !Object.hasOwn(pick, 'id') && typeof pick.name !== 'string' && typeof pick.code === 'string' && pick.code.trim() !== '') {
    return replyLookCode(pick.code)
  }
  return replyLookPitch(name)
}

/**
 * The command's reply to one of the team look's phrases, after its own run: the option off, the one sentence (no
 * theme call); `off`, the off and its sentence; `on`, the off lifted; then, for `on` and `show`, the look of the
 * command's own view set as the band sets it, and the report: off this session; a reading that is no view, null (the
 * command's existing reply); nothing draws it here (no desktop app in the roster read now, or the last set
 * did not answer drawn); else the team, or pitch green and why, of the view the look read (`lookEntryOf`). The caller
 * adds a view's footer. Never rejects.
 */
async function lookCommand($: EngineInterface, ask: LookAsk, reading: Reading): Promise<string | null> {
  if (!teamThemeOn) return REPLY_LOOK_OFF
  if (ask === 'off') {
    await turnLookOff($)
    return REPLY_LOOK_CLEARED
  }
  if (ask === 'on') await writeLookOff($, false)
  await applyLook($, reading)
  if (await lookIsOff($)) return REPLY_LOOK_CLEARED
  if (!reading.answered || !reading.isView) return null
  if (!lookDrawn || !(await lookDrawable($))) return REPLY_LOOK_NOT_DRAWN
  return lookReason(lookEntryOf(reading.view).view)
}

/** The command's reply when nothing else answered: what to install (a rejected run, no CLI on its whole PATH), else the reading's. */
async function plainReply(
  $: EngineInterface,
  reading: Reading,
  rejected: boolean,
  env: RunEnv | undefined,
  wholeEnv: boolean,
): Promise<string> {
  if (rejected && wholeEnv && (await noCliOnPath($, env))) return REPLY_NO_CLI
  return replyTo(reading)
}

/**
 * One run of the CLI, bounded; at most one in flight; paced by the last line unless `force`. A forced run asked while
 * one is in flight is kept (once) and made as soon as that run ends. No rejection escapes: a timer's callback calls it.
 */
async function tick($: EngineInterface, option: ToastsOption, force: boolean): Promise<void> {
  if (busy) {
    if (force) forcedPending = true
    return
  }
  busy = true
  // A run that failed in the engine's calls is paced as a run that gave no answer.
  let wait = MINUTE_MS
  let started: number | null = null
  try {
    started = await $.clock.now()
    wait = await bandRun($, option, force, started)
  } catch {
    // Nothing more to do until the next run, armed below whatever happened.
  } finally {
    busy = false
    // The next run is always armed (a forced run asked meanwhile arms it when it ends), so the pace cannot stop.
    if (forcedPending) {
      forcedPending = false
      void tick($, option, true)
    } else {
      void armAfter($, option, started, wait)
    }
  }
}

/**
 * The next run armed `wait` after this run began (`started`; unknown: after it ended), so a run's own length (its
 * spawn's bound, nvm's wait) does not stretch the pace. Never rejects.
 */
async function armAfter($: EngineInterface, option: ToastsOption, started: number | null, wait: number): Promise<void> {
  let elapsed = 0
  try {
    if (started !== null) elapsed = Math.max(0, (await $.clock.now()) - started)
  } catch {
    // The clock could not be read: the full wait from now.
  }
  arm($, option, Math.max(0, wait - elapsed))
}

/**
 * One band run of the CLI and what follows from its answer: the band, the toasts, the celebration, the context.
 * Resolves the wait before the next run (`delayAfter`; 15 s with no band surface: the roster is asked, no process).
 */
async function bandRun($: EngineInterface, option: ToastsOption, force: boolean, now: number): Promise<number> {
  // (1) No surface that draws the band (none yet, the last one detached, or the roster cannot be read): no process,
  // the band cleared, so a band surface attaching again never shows an old line, and the pace reset, so the next run
  // the roster allows is not held by an idle gap; the baseline and the context are left. The pixel corner's hold still
  // runs out (`lookWithoutView`): with no band surface no band runs, and with the phone alone no look is set (the
  // stadium's end is noted, and set when the desktop app is back).
  if (!(await mayRun($))) {
    await clear($)
    await lookWithoutView($)
    return LIVE_MS
  }
  // (2) The timer is the pace; the age check is the idle gap's alone, a guard: a run the timer starts is never
  // inside it (an idle run arms its next 5 minutes on).
  const last = await read($, pace)
  if (!force && last.idle && now - last.ranAt < IDLE_MS) return IDLE_MS - (now - last.ranAt)
  // (3) The PATH, bounded, and the language the band's run is always handed.
  const env = await runEnv($)
  // The PATH is the whole lookup only once nvm's listing answered (`runEnv` keeps it then): a claim of "no CLI" needs it.
  const wholeEnv = runEnvKept !== null
  const lang = await runLang($)
  // (4) The roster again, the last await before the spawn: the surface may have left while the PATH was looked up.
  if (!(await mayRun($))) {
    await clear($)
    await lookWithoutView($)
    return LIVE_MS
  }
  // (5) The spawn.
  const c = clears
  let result: RunResult | undefined
  try {
    result = await $.process.run(['claudinho', 'ambient', '--json', '--columns', String(columns), ...langArgs(lang)], {
      timeoutMs: RUN_TIMEOUT_MS,
      stdin: '',
      ...(env ? { env } : {}),
    })
  } catch {
    // No binary, a timeout, a refused spawn: a failed run.
  }
  const reading = readAnswer(result)
  markLocalizes(reading)
  if (!reading.answered) {
    // A failed run: nothing shown, the baseline and the context left, the next run in a minute.
    if (clears === c) await update($, pace, () => ({ ranAt: now, idle: false }))
    await update($, band, (cur) => (clears === c ? null : cur))
    // A rejected run (not one that exited) handed the whole lookup's PATH: that PATH probed once per session; a CLI on
    // none of its folders is said once, as a toast. A PATH without nvm's folders yet (its listing slower than its
    // wait) claims nothing and spends no probe.
    if (result === undefined && wholeEnv && !firstRunSaid && !bandProbed) {
      bandProbed = true
      if (await noCliOnPath($, env)) {
        firstRunSaid = true
        $.ui.toast(REPLY_NO_CLI, { timeoutMs: HINT_TOAST_MS })
      }
    }
    // The pixel corner's hold runs out without a view too.
    await lookWithoutView($)
    return delayAfter(reading, now)
  }
  // A CLI older than this plugin reads: said once per session; its band and toasts go on as far as it reads.
  if (reading.tooOld && !firstRunSaid) {
    firstRunSaid = true
    $.ui.toast(REPLY_TOO_OLD, { timeoutMs: HINT_TOAST_MS })
  }
  // The reading's facts (`readAnswer`): an object that is no view is hidden, never current (the context cleared, the
  // baseline kept, nothing toasted); an idle answer is read slowly.
  const { view, firstRun, isView, idle, hidden } = reading
  if (clears === c) await update($, pace, () => ({ ranAt: now, idle }))
  const parts = hidden ? null : linePartsOf(view)
  await update($, band, (cur) =>
    clears === c ? (hidden ? null : { text: view.line, ...(parts !== null ? { parts } : {}) }) : cur,
  )

  // The competitions this reading speaks for (`entriesOf`, plugin 0.14.0): a view's main entry, then each extra
  // team's entry it lists; none for an answer that is no view.
  const entries: Entry[] = isView ? entriesOf(view) : []

  // The celebration's competition, first: a view (current or not) or the first-run object naming another competition
  // than the record's (neither the main view's nor an extra team's entry's), or none (the first run's is ''), drops it
  // and stops the redraws. The fallback object names no competition and leaves it (the 60 s bound ends it); a failed
  // run returned above.
  if (isView || firstRun) {
    const rec = await read($, celebration)
    const slugs = isView ? entries.map((e) => e.slug) : [slugOf(view)]
    if (rec !== null && !slugs.includes(rec.slug)) {
      stopTicker()
      await update($, celebration, (cur) => (cur !== null && cur.at === rec.at ? null : cur))
    }
  }

  // The pixel corner's goal moment, a goal by either side of the picked team's match (`pickedGoal`), decided against
  // the baseline the toasts compare with (replaced below), whatever the `toasts` option says; written to the pixel
  // memory, with the hold, by the look set at the end of this run (`applyLook`), which writes nothing while the look
  // is off.
  let scored: Scored | null = null
  // The readings this view vouches for: the main view and each extra team's entry that is current. The two shapes
  // that are no view have none: each clears the context and keeps the baseline.
  const current = entries.filter((e) => e.view.current === true)
  if (current.length > 0) {
    const prev = await read($, baseline)
    // The look's entry (`lookEntryOf`, decision C): its goal against its own competition's record (`talliesFor`, by
    // its slug), when it is current.
    const look = lookEntryOf(view)
    const lookCurrent = look.view.current === true
    const seen = teamThemeOn && teamScene === 'pixel' && celebrateOn && lookCurrent ? pickedGoal(look.view, talliesFor(prev, look)) : null
    // The board's word (plugin 0.12.0): this view's goal word as the toasts read it, kept with the goal.
    if (seen !== null) scored = { ...seen, at: now, word: wordsOf(view).goal }
    // Each current reading's moments against its own competition's record, found by its slug wherever the baseline
    // holds it (`talliesFor`), the main view first, then the entries in order; an entry that is not current says
    // nothing and keeps its record.
    const said: Array<{ slug: string; moments: MatchMoments[] }> = []
    let hint: string | null = null
    for (const e of current) {
      let moments = momentsFor(e.view, talliesFor(prev, e), option)
      // No team pinned (`toasts: pinned`, the main view stating no pick and a readable `CLAUDINHO_TEAM` or none): the
      // session's first live goal of the main view from a record that names its sides is said as under `all` (the
      // first match in the view's order, with its celebration), then one hint on how to pin; every other moment of
      // the main view, as `pinned` with no pin: nothing. The extra teams' entries are read as ever.
      if (e.main && option === 'pinned' && view.pick === null && view.pickUnreadable === undefined && !tasteSaid) {
        // The taste is the first live goal from a record that names its sides: a moment with a `goal` play (one side
        // up by exactly 1). A correction, a shootout update, a jump of two goals, or any moment of a record with no
        // `names` (CLI 0.11.2's, a session the update toast reached) is not it, and is not said.
        const liveIds = new Set(itemsOf(view).map((m) => m.id))
        const first = momentsFor(view, talliesFor(prev, e), 'all').find((m) => liveIds.has(m.id) && m.plays.some((p) => p.kind === 'goal'))
        if (first !== undefined) {
          tasteSaid = true
          moments = [first]
          hint = pinHint(view)
        }
      }
      said.push({ slug: e.slug, moments })
    }
    for (const s of said) for (const m of s.moments) for (const text of m.texts) $.ui.toast(text)
    if (hint !== null) $.ui.toast(hint, { timeoutMs: HINT_TOAST_MS })
    const played = celebrateOn
      ? said.flatMap((s) => s.moments.filter((m) => m.plays.length > 0).map((m) => ({ ...m, slug: s.slug })))
      : []
    // What the current reading of the celebration's competition says of its match (its competition was asked above):
    // its score differing from the one the goal was decided on drops it (playing or waiting). The null stops the
    // redraws too; a goal this run decided is written after. A reading of its competition that is not current says
    // nothing.
    const rec = await read($, celebration)
    const recView = rec === null ? undefined : current.find((e) => e.slug === rec.slug)?.view
    if (rec !== null && recView !== undefined && (differsFromRecord(recView, rec) || (rec.kind === 'fulltime' && !fullTimeStands(recView, rec)))) {
      stopTicker()
      await update($, celebration, (cur) => (cur !== null && cur.at === rec.at ? null : cur))
    } else if (rec !== null && recView !== undefined && !fullTimeStands(recView, rec)) {
      // A full-time play queued behind a goal, no longer standing: the queue alone is dropped; the goal play stays
      // under its own rules (a stretch on screen past the goal ends there).
      await update($, celebration, (cur) => {
        if (cur === null || cur.at !== rec.at) return cur
        const { queue: _dropped, ...kept } = cur
        return kept
      })
    }
    // Each competition's record, one per slug: replaced by its current reading, kept by one that is not (wherever the
    // baseline held it), dropped when the view lists no entry for it (`nextBaseline`).
    await update($, baseline, (cur) => nextBaseline(cur, entries))
    // The celebration of the run's LAST match with a play (across the main view and the entries, in their order),
    // decided now: its first play, and full time's queued behind a goal from the same read, under its competition.
    // The one clear-generation check is inside the write, the latest point: a clear since the spawn (also while the
    // clock is read) wins, and the run writes nothing.
    const goal = played[played.length - 1]
    const [first, ...queue] = goal?.plays ?? []
    if (goal !== undefined && first !== undefined) {
      const at = await $.clock.now()
      let wrote = false
      await update($, celebration, (cur) => {
        wrote = clears === c
        return wrote
          ? {
              ...first,
              at,
              slug: goal.slug,
              id: goal.id,
              ...(goal.score ? { score: goal.score } : {}),
              ...(goal.shootout ? { shootout: goal.shootout } : {}),
              ...(queue.length > 0 ? { queue: queue.slice(0, 1) } : {}),
            }
          : cur
      })
      if (wrote) {
        playingAt = at
        playedMs = 0
        playFrom = holdTurn ? null : at
        lastPlayedAt = at
        if (holdTurn) stopTicker()
        else startTicker($)
      }
    }
    // The context is the view's (across your teams), kept while any of its readings is current, until the earliest
    // deadline of the current readings and of every reading that lists a live match (`earliestStale`).
    await update($, lastContext, () => ({
      context: typeof view.context === 'string' && view.context !== '' ? view.context : null,
      staleAfter: earliestStale(entries),
      ranAt: now,
    }))
    // The match pane's news: the current reading of the bound match's competition (the main view or an extra team's
    // entry) against the band's previous observation of it. The re-read runs on its own, never holding the band's run.
    const b = bound
    const paneReading = b === null ? undefined : current.find((e) => e.slug === b.slug)
    if (paneReading !== undefined && paneNews(paneReading.view)) reread($)
  } else {
    // A view with no current reading, of any competition, says nothing about play: the context clears, and the
    // baseline goes through the rule a current reading's does (`nextBaseline`): each record stays, found by its slug
    // wherever it sat (the main slot or an extra one), and a record whose competition the view lists no entry for is
    // dropped, except the previous main record the base's exception keeps (a view with no `also`, over a baseline
    // with no extra team's record, leaves it as it was). Only a current reading replaces a record (a current view of
    // another competition compares nothing and replaces it; a disappearance rebases), so a change across the gap is
    // said at the next current reading, late, never lost while the match stays in the list. A reading the rule leaves
    // the baseline unchanged by writes nothing. An answer that is no view keeps the baseline whole.
    if (isView) {
      const prev = await read($, baseline)
      if (!sameBaseline(prev, nextBaseline(prev, entries))) await update($, baseline, (cur) => nextBaseline(cur, entries))
    }
    await update($, lastContext, () => null)
  }
  // The team look, last: the band, the toasts and the context are already done, and it never rejects. A band run's
  // reading had a surface that draws the band (the roster asked before the spawn).
  await applyLook($, reading, { scored })
  return delayAfter(reading, now)
}

/**
 * Starts the pace once per module load: the first run right after the hook resolves (never inside it); every run then
 * arms the next (`delayAfter`). Returns whether it started it now.
 */
function ensurePace($: EngineInterface, option: ToastsOption): boolean {
  if (paced) return false
  paced = true
  $.clock.after(0, () => {
    void tick($, option, true)
  })
  return true
}

export const register: Register = (on, options) => {
  const option: ToastsOption = TOASTS_OPTIONS.includes(options.toasts as ToastsOption)
    ? (options.toasts as ToastsOption)
    : 'pinned'
  // Only the string `off` turns the celebration off.
  celebrateOn = options.celebrate !== 'off'
  // Only the string `off` turns the prompt context off.
  contextOn = options.context !== 'off'
  // One of the four codes is that language; anything else (`auto`, unset, unknown) is auto.
  languageOption = isLang(options.language) ? options.language : 'auto'
  // Only the string `on` turns the team look on.
  teamThemeOn = options.teamTheme === 'on'
  // Exactly `pitch` or `pixel` is that scene; anything else (`band`, unset, unknown) is the band.
  teamScene = options.teamScene === 'pitch' || options.teamScene === 'pixel' ? options.teamScene : null
  // Only the string `left` puts the pixel corner at the bottom left; anything else (`right`, unset, unknown) is the right.
  scenePlace = options.teamScenePlace === 'left' ? 'left' : 'right'

  on('session.start', async ($, e, next) => {
    // A new session (or a reload): the first-run toast, the band's PATH probe and the no-pin taste may be said again,
    // and the module's memory of the team look is forgotten (a reload's engine dropped the look the old module set; a
    // set from before answers into nothing). The person's off is the session's (`lookOff`) and is not reset here.
    firstRunSaid = false
    bandProbed = false
    tasteSaid = false
    lookKey = null
    lookLive = false
    lookDrawn = false
    lookStands = false
    lookSets += 1
    lookGen += 1
    stopGoalEnd()
    // The pixel corner's memory: a match seen before the start is not this session's.
    forgetPixel()
    // `/claudinho` in every session, headless included: the person types it. A registration refused leaves the start
    // as it was.
    try {
      await $.command.register({ name: 'claudinho', description: COMMAND_DESCRIPTION })
    } catch {
      // No command this session; the band goes on.
    }
    // The start's own surface is not the question (the desktop app's is null, as `-p`'s): the roster is. A read that
    // rejects is unknown: the pace starts, and each run asks again.
    let start: boolean
    try {
      start = await drawable($)
    } catch {
      start = true
    }
    if (start) ensurePace($, option)
    return next(e)
  })

  on('session.attach', ($, e, next) => {
    // The app that draws a look: a goal still on that no app has shown is kept for it.
    if (drawsLook(e.surface)) void keepGoalForApp($)
    // A band surface attached: the pace if it is not running, and a run at once either way.
    if (drawsBand(e.surface) && !ensurePace($, option)) {
      $.clock.after(0, () => {
        void tick($, option, true)
      })
    }
    return next(e)
  })

  on('session.detach', async ($, e, next) => {
    // The session is ending: nothing to do.
    if (e.reason === 'end') return next(e)
    // The client is already out of the roster here. The last band surface gone: the band cleared at once, so a quick
    // re-attach never shows an old line. No run and no timer started.
    const r = await next(e)
    if (!(await mayRun($))) await clear($)
    return r
  })

  on('turn.start', (_$, e, next) => {
    // A main-loop turn holds the celebration: paused at its last frame drawn, no redraws asked.
    holdTurn = true
    pausePlayback(Math.max(lastPlayedAt, playFrom ?? 0))
    stopTicker()
    return next(e)
  })

  on('turn.complete', ($, e, next) => {
    // Only the main loop's turn ends the hold (a subagent's turn ends with its `agentId`); the ticker again after the
    // hook returns, when there is still something to play.
    if (e.agentId === undefined) {
      holdTurn = false
      $.clock.after(0, () => {
        void resumeTicker($)
      })
    }
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const width = e.props.bodyColumns
    if (typeof width === 'number' && Number.isInteger(width) && width > 0) columns = width
    const shown = await read($, band)
    const rec = celebrateOn ? await read($, celebration) : null
    const now = rec === null ? 0 : await $.clock.now()
    // (1) A survey holds the band, or there is no room: nothing of ours, as before; the celebration paused, no redraws.
    if (e.props.hasSurvey || e.props.maxRows < 1) {
      pausePlayback(now)
      stopTicker()
      return next(e)
    }
    const elements = $.ui.resolve(e)
    const { Box, Text } = elements
    // The CLI fitted the line to the width asked, its `+N` suffix reserved; the engine's cut is the backstop. Its
    // `lineParts`, kept only when they join to the line, draw each `strong` part bold. A band beneath ours in the hook
    // chain (a plugin registered after ours, or the engine's own) stays, under our line.
    const lineRow =
      shown === null ? null : Array.isArray(shown.parts) ? (
        <Text wrap="truncate-end">
          {shown.parts.map((p, i) =>
            p.style === 'strong' ? (
              <Text key={`part-${i}`} bold>
                {p.text}
              </Text>
            ) : (
              <Text key={`part-${i}`}>{p.text}</Text>
            ),
          )}
        </Text>
      ) : (
        <Text wrap="truncate-end">{shown.text}</Text>
      )
    const withLine = async (above: RenderChildren[]) =>
      above.length === 0 && shown === null ? next(e) : (
        <Box flexDirection="column">
          {above}
          {lineRow}
          {await next(e)}
        </Box>
      )
    // (2) Nothing to play (no record, spent, or older than 60 s and not on screen): the band as before.
    if (rec === null || !playable(rec, now)) {
      if (rec !== null) stopTicker()
      return withLine([])
    }
    // (3) Held (a main-loop turn, or the drawn isWorking) or no room for a row: our line alone; the celebration paused,
    // no redraws.
    const rows = Math.min(3, e.props.maxRows - 2)
    const heldNow = holdTurn || e.props.isWorking === true
    if (heldNow || rows <= 0) {
      pausePlayback(now)
      stopTicker()
      return withLine([])
    }
    // (4) Playing: the play on screen and its frame from the time on screen, then our line (never an old one brought
    // back), then the band beneath.
    if (playFrom === null) playFrom = now
    lastPlayedAt = now
    // A pause no event ends (a survey, no room, a hold seen only in the drawn `isWorking`) stopped the redraws: the
    // playing draw starts them again.
    if (!ticker) startTicker($)
    let t = playedAt(now)
    let play: ClaudinhoPlay = rec
    for (const p of playsOf(rec)) {
      play = p
      if (t < playLength(p)) break
      t -= playLength(p)
    }
    const step = Math.floor(t / FRAME_MS)
    const frame = Math.min(GOAL_FRAMES - 1, step)
    if (play.kind === 'goal' || play.kind === 'fulltime') {
      // The goal moments (a record that carries `names`): the mascot in three rows, else the words alone, drawn by
      // `./celebration`, the one drawing the plugin's demo plays too. The goal word is the one the play was built with,
      // whole on every frame (no character reveal).
      let middle: RenderChildren
      let top: string
      let bottom: string
      if (play.kind === 'goal') {
        if (rows === 1) return withLine([goalRow(elements, play.word, words(play.team, play.minute), 'row-0')])
        middle = goalRow(elements, play.word, play.team)
        if (rows === 2) {
          return withLine(
            play.detail === ''
              ? [middle]
              : [
                  middle,
                  <Text key="row-2" wrap="truncate-end">
                    {play.detail}
                  </Text>,
                ],
          )
        }
        top = celebrationBall(frame, columns)
        bottom = play.detail === '' ? ' ' : play.detail
      } else {
        middle = resultRow(elements, `${play.heading} · ${play.result}`)
        if (rows < 3) return withLine([middle])
        top = ' '
        bottom = ' '
      }
      // The mascot's column beside the three rows: in the desktop app the three rows as one Svg (text art comes apart
      // in its proportional face; the surface decides, and the app's table holds `Svg`), else as text.
      return withLine([celebrationRow(elements, e.surface, step, { top, middle, bottom })])
    }
    // A record whose match carries no `names` (CLI 0.11.2): today's banner frames.
    const text = play.kind === 'banner' ? play.text : ''
    return withLine(
      celebrationRows(frame, rows, text, columns).map((row, i) => (
        <Text key={`row-${i}`} wrap="truncate-end">
          {row}
        </Text>
      )),
    )
  })

  on('command.run', { command: 'claudinho' }, async ($, e) => {
    // The command answers by itself (never `next`): one run on the band's PATH, the band's reading of the answer. No
    // `--columns` (the CLI's own 200-column ceiling, never the window's), none of the band's state touched. The text
    // after it is read once, trimmed, and only compared: `match` opens the pane; `theme`, `theme off` and `theme on`
    // are the team look's; `theme` and any other word is the phrases' reply, at once; anything else is ignored.
    // Neither call rejects out of here: `runEnv` never rejects, and the spawn's rejection is a failed run.
    const typed = typeof e.args === 'string' ? e.args.trim() : ''
    // Any other word after `theme`: the phrases, at once (no run, nothing set or cleared, no footer).
    if (!(typed === THEME_OFF_WORDS || typed === THEME_ON_WORDS) && THEME_OTHER.test(typed)) return { text: REPLY_LOOK_PHRASES }
    const env = await runEnv($)
    const wholeEnv = runEnvKept !== null
    const lang = await runLang($)
    let result: RunResult | undefined
    try {
      result = await $.process.run(['claudinho', 'ambient', '--json', ...langArgs(lang)], {
        timeoutMs: RUN_TIMEOUT_MS,
        stdin: '',
        ...(env ? { env } : {}),
      })
    } catch {
      // No binary, a timeout, a refused spawn: no answer.
    }
    const reading = readAnswer(result)
    // A view stating its `lang` marks the CLI as localizing before any match run (headless too: no band run there).
    markLocalizes(reading)
    // The team look's three phrases: their own replies, a reply made from a view ending with its footer as every
    // reply does (a reading that is no view keeps the reply it had: the plain one below, or the phrase's sentence alone).
    const ask: LookAsk | null =
      typed === THEME_WORD ? 'show'
      : typed === THEME_OFF_WORDS ? 'off'
      : typed === THEME_ON_WORDS ? 'on'
      : null
    if (ask !== null) {
      const said = await lookCommand($, ask, reading)
      if (said === null) return { text: await plainReply($, reading, result === undefined, env, wholeEnv) }
      return { text: reading.answered && reading.isView ? withFooter(said, reading.view) : said }
    }
    // Any other run's view may set the team look, as the band's does (nothing under the option off).
    await applyLook($, reading)
    if (typed === PANE_WORD) {
      // The pane: the match of this same reading, read and opened inside the hook. A pane that opened with the CLI's
      // rows, on a surface that draws it now, carries the attribution and the disclaimer: the reply is the line and a
      // short note. Otherwise (headless, nothing to bind, a first read that failed) the bare reply.
      let opened = false
      try {
        opened = await openPane($, reading, env)
      } catch {
        // The engine's calls failed: no pane this time; the reply stands.
      }
      if (opened && reading.answered && reading.isView && (await mayRun($))) {
        return { text: `${viewReply(reading.view, reading)}${PANE_OPEN_NOTE}` }
      }
    }
    // A rejected run whose handed PATH, the whole lookup, holds no CLI says what to install (no view: no footer to
    // relay); any other answer as the band reads it.
    return { text: await plainReply($, reading, result === undefined, env, wholeEnv) }
  })

  on('ui.close', { id: PANE_ID }, async ($, e, next) => {
    // The pane closed: its re-reads stop and its generation moves on, so a read in flight from before writes nothing.
    try {
      await closePane($)
    } catch {
      // A state write failed: the binding and the timers are already gone.
    }
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE_ID }, async ($, e, next) => {
    // The pane draws its value alone: the CLI's rows, each wrapped (never cut sideways), laid out at the pane's own
    // width when the engine gives one (`bodyColumns`, a positive integer) and the value carries the rows' roles
    // (`paneLayout`: a narrow dock splits the named event rows and indents the continuation of a long row), else
    // verbatim; then a blank row and the footer dimmed; or one fixed sentence. Its size is the engine's (the body
    // scrolls); no Button.
    const v = await read($, pane)
    if (v === null) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    const width = e.props.bodyColumns
    const rows: PaneDrawnRow[] = []
    if (v.refreshFailed) rows.push({ text: PANE_REFRESH_FAILED })
    if (v.kind === 'failed') rows.push({ text: PANE_FAILED })
    else if (v.kind === 'noView') rows.push({ text: PANE_NO_VIEW })
    else {
      // The CLI's styled rows when it printed them (CLI 0.12.0), else its `lines` as before.
      if (Array.isArray(v.rows)) {
        if (typeof width === 'number' && Number.isInteger(width) && width > 0 && Array.isArray(v.roles)) {
          rows.push(...paneLayout(v.rows, v.roles, width))
        } else {
          for (const parts of v.rows) rows.push(parts.length === 0 ? { text: ' ' } : { text: '', parts })
        }
      } else {
        for (const line of v.lines) rows.push({ text: line === '' ? ' ' : line })
      }
      const footer = [v.attribution, v.disclaimer].filter((s): s is string => typeof s === 'string')
      if (footer.length > 0) {
        rows.push({ text: ' ' })
        for (const s of footer) rows.push({ text: s, dim: true })
      }
    }
    const drawn = (row: PaneDrawnRow, key: string) =>
      row.parts ? (
        <Text key={key} wrap="wrap">
          {row.parts.map((p, j) => (
            <Text key={`part-${j}`} {...partStyle(p.style)}>
              {p.text}
            </Text>
          ))}
        </Text>
      ) : row.dim ? (
        <Text key={key} dimColor wrap="wrap">
          {row.text}
        </Text>
      ) : (
        <Text key={key} wrap="wrap">
          {row.text}
        </Text>
      )
    return (
      <Box flexDirection="column">
        {rows.map((row, i) =>
          row.indent ? (
            <Box key={`row-${i}`} paddingLeft={row.indent}>
              {drawn(row, 'text')}
            </Box>
          ) : (
            drawn(row, `row-${i}`)
          ),
        )}
      </Box>
    )
  })

  on('ui.render', { component: 'Backdrop' }, ($, e, next) => {
    // The team look's scene: under `teamTheme: on`, on the desktop app (and the mobile surface, should the phone ever
    // ask for a scene a desktop session set), for a scene of ours, one Svg: a
    // pitch or pixel scene this module set and still keeps, its drawing; else a name that is a band's, the band made
    // from the two colors the name carries. Anything else (the option off, another surface, another plugin's scene, a
    // name of ours no longer kept, a name that is no band's) is left to what is beneath. The surface is compared here,
    // not through `drawsLook`, so the elements `$.ui.resolve` gives are the two apps' (the ones that hold `Svg`).
    if (!teamThemeOn || (e.surface !== 'desktop' && e.surface !== 'mobile') || e.props.plugin !== PLUGIN_NAME) return next(e)
    const kept = scenes.find((s) => s.name === e.props.scene)
    const source = kept?.source ?? bandSvg(e.props.scene)
    if (source === undefined) return next(e)
    const { Svg } = $.ui.resolve(e)
    return <Svg source={source} alt={kept?.alt ?? BAND_ALT} />
  })

  on('prompt.submit', async ($, e, next) => {
    // The last current view's context, while that view is inside its own deadline and its run is recent. Never a
    // subprocess here: the timer's last run is the only source. Under `context: off`, nothing beside the prompt.
    if (!contextOn) return next(e)
    const record = await read($, lastContext)
    if (record?.context) {
      const now = await $.clock.now()
      const deadline = record.staleAfter === null ? Number.NaN : Date.parse(record.staleAfter)
      if (Number.isFinite(deadline) && now < deadline && now - record.ranAt < CONTEXT_MAX_AGE_MS) {
        return next({ ...e, context: [...(e.context ?? []), record.context] })
      }
    }
    return next(e)
  })
}
