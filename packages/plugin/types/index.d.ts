/**
 * The contract of the claudinho plugin: what it keeps in the session (`$.state`), each value under
 * `PluginState.claudinho`. (The CLI's own contract number, the `api` that `claudinho ambient --json` prints first, is
 * compared with the plugin's `CLI_API_FLOOR`, 1: a number raised only when the CLI changes its objects so an older
 * plugin would misread them, never a version; a view with none, CLI 0.12.0 to 0.13.1, is read as before. A view's
 * `syncing`, an added key, says the line is the syncing line: the band's pace reads it, and with no such key a
 * countdown more than an hour out whose view is not current waits a minute at most.) Everything is read from `claudinho ambient --json`, the installed CLI's view of its
 * local cache, and the match pane's rows from `claudinho match <id> --json`; the plugin never fetches (the CLI does). A view is readable when it carries its `live` list and says what its line
 * is, `idle` and `empty` as two booleans (`@claudinho/cli` 0.11.2 or later); anything else (the first-run object, the
 * fallback object, a view from an older CLI) is no view: hidden, never current, the baseline kept. Off Windows every
 * run hands the CLI `CLAUDINHO_AMBIENT_ALSO=1` (plugin 0.14.0): with extra teams saved (CLI 0.17.0), a view then ends
 * with `lead` (the match its line names first) and `also` (one entry per extra team), and each entry the plugin reads
 * (at most two) is read as a view of its own competition.
 */

/**
 * The band's line as the CLI fitted it, or null when there is nothing to show, the last run failed, or a run found no
 * surface that draws the band (none attached, or the roster could not be read). `parts`: the CLI's `lineParts` (at most
 * 64, each a text and, for a score token the fit kept whole, the style `strong`), kept only when their texts joined
 * equal `text` exactly; the band then draws each `strong` part bold. Absent (an older CLI, or parts that do not join to
 * the line): the plain line.
 */
export type ClaudinhoBand = { text: string; parts?: Array<{ text: string; style?: 'strong' }> } | null

/**
 * The band's last run: when it started (the clock's milliseconds) and whether the CLI said its answer was idle (the
 * first-run object, nothing chosen; or a view whose `idle` is true, the edition over). The pace itself is the module's
 * one armed timer, sized from each run's answer (plugin 0.7.0); this record is a guard: a run the timer did not force
 * is not made within five minutes of an idle one. `ranAt` is read only while `idle` is true; `{ ranAt: 0, idle: false }`
 * is what a clear leaves (a run that found no surface that draws the band, or the last such surface detached).
 */
export type ClaudinhoPace = { ranAt: number; idle: boolean }

/**
 * The identity of a live record's `lastGoal` (CLI 0.12.0): the goal's kind, its minute and added time, the side it
 * counted for, and the player when named. Two `lastGoal` objects are the same goal when every field is equal; a
 * `lastGoal` the previous current view already carried is not the goal that made a new score.
 */
export type ClaudinhoGoal = {
  type: 'GOAL' | 'OWN_GOAL' | 'PEN'
  minute: number
  added?: number
  side: 'home' | 'away'
  player?: string
}

/**
 * One live match as the toasts remember it: its id, its two tallies, and (a record that carries `names`, CLI 0.12.0)
 * its `lastGoal` identity when it had one. A record without `names` (CLI 0.11.2) keeps no `lastGoal`: its toast is
 * the CLI's record's own `line`, and the plugin reads neither field for it.
 */
export type ClaudinhoTally = {
  id: string
  score?: { home: number; away: number }
  shootout?: { home: number; away: number }
  lastGoal?: ClaudinhoGoal
}

/** One competition's live matches as the toasts remember them: its slug and each match's tallies. */
export type ClaudinhoTallies = { slug: string; items: ClaudinhoTally[] }

/**
 * The toasts' baseline, at most one record per competition's slug, each that competition's last CURRENT reading. A
 * record is found by its slug, never by its slot, so a team moved between the main competition and an extra one keeps
 * its record. `slug` and `items` are the main slot (the shape a load before plugin 0.14.0 wrote, so its value still
 * reads): the main view's record, written by every current main view, and kept, wherever it sat, through a main view
 * that is not current. A main view of another competition that is not current, with no record of its own, leaves the
 * previous main record there when no entry of the view lists that record's slug. `also` (plugin 0.14.0) holds the
 * extra teams' records, one per entry of the view's `also`: a current entry writes its record, and an entry that is
 * not current keeps it, wherever it sat. A record whose competition a reading that is a view lists no entry for is
 * otherwise dropped (a view with no `also` drops every extra team's), so its return is a first observation. A failed
 * run, or an answer that is no view, keeps all. Null before any current reading.
 */
export type ClaudinhoBaseline = (ClaudinhoTallies & { also?: ClaudinhoTallies[] }) | { also: ClaudinhoTallies[] } | null

/**
 * The prompt context's record: the context block of the last view whose main reading or an extra team's entry was
 * CURRENT (null when it had none; the view's block, across your teams), its display deadline (`staleAfter`, ISO 8601,
 * or null: the earliest of that view's current readings' and of each of its readings that lists a live match, current
 * or not; null when one of them states none) and when its run started. Cleared by a view with no current reading,
 * kept through a failed run.
 */
export type ClaudinhoContext = { context: string | null; staleAfter: string | null; ranAt: number } | null

/**
 * One play of the goal celebration, by its kind, each with its own length on screen:
 * - `banner` (3 s): a view whose record carries no `names` (CLI 0.11.2), today's frames: a ball crossing a row, an
 *   English "GOAL" banner growing, then `text`, the goal's toast line (`⚽` and the CLI's record line);
 * - `goal` (3 s): a goal toast for the pinned side (with no `pinnedSide`, any goal toast): the mascot, the ball crossing
 *   the top row, `word` (the view's goal word the toast was built with: `GOAL!`, `¡GOL!`; whole on every frame) and
 *   `team` on the middle row, `detail` on the bottom row (the scorer and the goal's minute, the own-goal detail and the
 *   minute, or the record's clock minute alone, as built); `minute` is the one-row form's minute;
 * - `fulltime` (5 s): full time for the pinned side on a win or a draw: the mascot beside `<heading> · <result>`, the
 *   words it was built with (`Full time`, and `<team> win` or `Draw`, filled); `outcome` is the result as evidence (the
 *   winning side and team, each `null` for a draw: `ClaudinhoOutcome`), the one thing a later view is compared with.
 */
export type ClaudinhoPlay =
  | { kind: 'banner'; text: string }
  | { kind: 'goal'; word: string; team: string; minute: string; detail: string }
  | { kind: 'fulltime'; outcome: ClaudinhoOutcome; heading: string; result: string }

/**
 * A full-time play's evidence: the winning side (`null` for a draw) and the winning team's identity as the finished
 * record states it, its `id` when it carries one, else its `code` and `name` (each `null` when the record states
 * none); `null` for a draw. A later current view keeps the play only with the same side and the same identity.
 */
export type ClaudinhoOutcome = {
  winner: 'home' | 'away' | null
  team: { id: string } | { code: string | null; name: string | null } | null
}

/**
 * The goal celebration's record: its first play (its `kind` and that kind's fields) and `queue`, the plays after it
 * (at most one: full time's, behind a goal decided in the same read, its own 5 s), played one after the other as one
 * stretch; when the run that saw it decided it (the clock's milliseconds), the competition it was decided in (the
 * `competition.slug` of the main view, or of the extra team's entry whose match it is (plugin 0.14.0); `''` when the
 * main view states none), the match's id, and that match's regulation and shootout tallies in the reading it was
 * decided on (each when present: its own evidence; a finished record's at full time). Both
 * plays are under one hold while Claude works and one 60-second drop counted from `at`. Its four writers, in a run's
 * order: any answer whose competitions (the main view's and its entries') do not include the record's, or that names
 * none, current or not (a view, or the first-run object; the fallback object names none and leaves it), nulls it; its
 * match's score changing in any later current reading of its competition (by `id`, in the
 * live list or the finished list, whatever the `toasts` filter: a tally both carry differing from the record's, a
 * correction or a later goal the plugin did not see as one; an absent match or tally is no news) nulls it, both
 * plays with it; a full-time play is kept only while each later current reading of its competition lists its match in
 * `finished` with the same result (its `outcome`, never its words): a current reading listing it live again, listing
 * it nowhere, or giving another result (or none)
 * drops that play (the record when the play is its own, its `queue` when it follows a goal, the goal play then kept
 * under the rules above); the run's last match with a play writes it (a run a clear superseded writes nothing; never under `celebrate:
 * off`); and the band's clear nulls it. The draw's guard: a record another module load wrote (its `at` not this
 * load's) is never played; it stays in state until a goal or a clear replaces it. A played or expired record also
 * stays until the next one replaces it (the draw ignores it). The draw reads it; its frames are not state.
 */
export type ClaudinhoCelebration =
  | (ClaudinhoPlay & {
      at: number
      slug: string
      id: string
      score?: { home: number; away: number }
      shootout?: { home: number; away: number }
      queue?: ClaudinhoPlay[]
    })
  | null

/** One part of a pane row: its text and its style (`strong` bold, `dim` dimmed, `accent` and `flair` the theme's
 * `success` colour, `quote` dimmed italic; none: plain). */
export type ClaudinhoPanePart = { text: string; style?: 'strong' | 'dim' | 'accent' | 'quote' | 'flair' }
/** One pane row: its parts, in order. */
export type ClaudinhoPaneRow = ClaudinhoPanePart[]

/**
 * The match pane's generation: a number that only grows, never null, which a new binding takes its own value from
 * (a reload starts the module's values over; this number does not). Its two writers: `/claudinho match` binding a
 * match (+1) and the `ui.close` hook for the pane `match` (+1). What fences an answer from before a close or a reopen
 * is the module's binding and the pane value's own `gen`, both checked inside the write.
 */
export type ClaudinhoPaneGen = number

/**
 * The match pane's value (`/claudinho match`), read by the pane's draw alone: the generation it was written under, the
 * competition (`slug`) and match `id` it is bound to, what the last `claudinho match <id> --json` read said (`rows`:
 * one JSON value whose `lines` is an array of strings; `noView`: one JSON value without such `lines`; `failed`: no
 * answer), the CLI's `lines` (at most 150, each cut at 600 characters), its styled `rows` when it printed them (CLI
 * 0.12.0: each row the parts of the line at its index, kept only when every row's parts join to that line; at most 150
 * rows of at most 64 parts, each row cut at 600 characters; a style the plugin does not draw is a plain part), beside
 * them each row's `roles` (the one fact of the CLI's `rows[i].role` the drawing uses: `'event'` when that role is
 * exactly `'event'`, else null; written with `rows` alone, as long as `rows`, so a value from a plugin load before
 * them has none and the pane draws it as before) and its `attribution` and `disclaimer` (each a
 * non-empty string cut at 1,000 characters, else absent), whether the last re-read failed (the rows kept from the read
 * before it), and the fields the re-reads decide by: the answered match's `status` and `kickoff` (null with no match),
 * and whether that status is final (`FT`, `POSTPONED`, `CANCELLED`). Its writers: the open, twice under its new
 * generation (first a provisional value before its read, `rows` holding the view's line and its footer, with no status
 * or kickoff; then its read's answer, while its binding is still the module's), a re-read only while its generation is
 * the binding's (a failed one keeps the rows and sets `refreshFailed`), and the
 * `ui.close` hook, which nulls it. Null before the first open and after a close.
 */
export type ClaudinhoPane = {
  gen: number
  slug: string
  id: string
  kind: 'rows' | 'noView' | 'failed'
  lines: string[]
  rows?: ClaudinhoPaneRow[]
  roles?: Array<'event' | null>
  attribution?: string
  disclaimer?: string
  refreshFailed: boolean
  status: string | null
  kickoff: string | null
  final: boolean
} | null

/**
 * The team look turned off for the session (plugin 0.8.0): `true` from `/claudinho theme off` until `/claudinho theme
 * on`, `false` before either. Kept in the session's state so it holds across a reload of the plugin (a `/config` change
 * or `/reload-plugins` starts the module again); no `session.start` resets it. While it is `true` no reading sets a
 * look. Its two writers are those two phrases, under `teamTheme: on` alone; a read that fails is taken as `true`.
 */
export type ClaudinhoLookOff = boolean

declare module 'claude-code' {
  interface PluginState {
    claudinho: {
      band: ClaudinhoBand
      pace: ClaudinhoPace
      baseline: ClaudinhoBaseline
      context: ClaudinhoContext
      celebration: ClaudinhoCelebration
      paneGen: ClaudinhoPaneGen
      pane: ClaudinhoPane
      lookOff: ClaudinhoLookOff
    }
  }
}
