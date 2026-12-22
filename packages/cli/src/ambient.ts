/**
 * The ambient reader of `claudinho ambient --json`: the statusline's line, the
 * hook's block and the structured twin of what they read, from one cache
 * snapshot per followed competition. Its own module, beside the two renderers it calls
 * (`statusline.ts`, `hook.ts`), so neither renderer imports the other. The hot
 * path's rules: pure, no network, no market, no file read.
 */
import type { AmbientAlso, AmbientFinishedMatch, AmbientMatch, AmbientView, CompetitionKey, Match, MatchEvent, Pin, TeamKind } from '@claudinho/core';
import { allFixtures, isPinnedSide, parseCachedMatch, parsedValue, sealEvent, selectedCompetition, selectionExtras, takeBounded } from '@claudinho/core';
import { type CacheState, stampAgeMs, validStamp } from './cache';
import { hookLine, hookNames, renderHook } from './hook';
import { IdCopies, namedId } from './onePerId';
import { FINISHED_TTL_MS, MAX_PLAY, playRecordIds } from './play';
import {
  type AlsoTeam,
  type AmbientPick,
  countdownFixture,
  countdownSchedule,
  DISPLAY_STALE_MS,
  defaultTeamKind,
  isPicked,
  liveRecordsFromCache,
  liveWhole,
  NOTHING_KNOWN_LINE,
  pickAmbientMatch,
  promptLine,
  type PromptOpts,
  isOthersMatch,
  syncingWindow,
  TOURNAMENT_COMPLETE_LINE,
} from './statusline';

/** What the ambient view reads beyond the line's options. */
export interface AmbientOpts extends PromptOpts {
  /**
   * The SAVED pin (`claudinho follow <alias> --team`, `cfg.pin`): the side a
   * record's `pinned` names, whatever `pick` prefers (`CLAUDINHO_TEAM`'s code
   * picks a match; it never pins one). Absent: the pin `pick` carries, if any.
   */
  pin?: Pin;
  /** The main competition's slug, which `lead` names for a match of its own (asked for only with `also`). */
  competition?: string;
}

/**
 * The ambient view as the cache gives it: the command adds the main selection, the language and its words, the
 * disclaimer, the attribution and the pick.
 */
export type AmbientRead = Omit<AmbientView, 'api' | 'competition' | 'lang' | 'words' | 'disclaimer' | 'attribution' | 'pick' | 'pickUnreadable'>;

/** The side of a record the saved pin names (core's `isPinnedSide`, home first), or `null`. */
function pinnedSideOf(m: Match, pin: Pin | undefined): 'home' | 'away' | null {
  if (pin === undefined) return null;
  if (isPinnedSide(m.home, pin)) return 'home';
  return isPinnedSide(m.away, pin) ? 'away' : null;
}

/** The kinds a `lastGoal` may be: a goal, an own goal, a penalty (never a card or a substitution). */
const SCORING = new Set<MatchEvent['type']>(['GOAL', 'OWN_GOAL', 'PEN']);

/**
 * A record's stored `lastGoal` as the view carries it: re-sealed by core's one
 * event constructor (`sealEvent`), and only a scoring event (`GOAL`,
 * `OWN_GOAL`, `PEN`) whose `teamCode` is the code of the record's side its
 * `side` names (an own goal's credited side), a side whose regulation score is
 * at least 1; anything else is `null`.
 */
function lastGoalOf(m: Match, raw: unknown): MatchEvent | null {
  if (raw === undefined || raw === null) return null;
  const e = sealEvent(raw);
  if (!e || !SCORING.has(e.type)) return null;
  if (e.teamCode !== (e.side === 'home' ? m.home.code : m.away.code)) return null;
  // The side it credited has scored: the score it sits beside never contradicts it.
  return (m.score?.[e.side] ?? 0) >= 1 ? e : null;
}

/**
 * The snapshot's finished records (its record of play's `finished`, see
 * `play.ts`), as the ambient view lists them: only from a snapshot whose live
 * read was whole, each entry for `FINISHED_TTL_MS` from its own stamp by the
 * reader's clock, whatever the snapshot's display window (after the last match
 * ends the refresher stops polling, so the snapshot ages past that window
 * while its entries are still inside their own ten minutes); a stamp in the
 * future is not believed. Bounded before any per-entry work; each record
 * sealed by the live records' constructor (`events: false`, the competition's
 * kind), status `FT` with a score; never one whose id an examined live record
 * holds in play (`inPlay`, which gives the statusline's `inPlayIds`, asked only
 * once an entry reaches that check, after its stamp, its seal and, for an extra
 * team's reader, the team check, so another club's entry builds no set; a live
 * record counts when it passes the live reader's cheap test, sealed or not,
 * another club's or not, whatever the snapshot's age, so for at most the
 * entry's own ten minutes; a finished record left in the live list keeps
 * nothing out), one record per id
 * (`onePerId.ts`: every examined entry whose `match.id` is a string names it,
 * before its stamp is read or an extra team's reader skips it; a later entry
 * of an id is compared whole, `{ match, at }`, with the first, never sealed;
 * an id whose entries differ lists none). A malformed slice or entry lists
 * nothing for it, and never throws. An extra team's (`team`): that team's
 * alone; another club's is never sealed when a side's provider id says whose it
 * is (`isOthersMatch`), and is dropped after its seal when no side carries one.
 */
function finishedFromCache(
  state: CacheState | undefined,
  nowMs: number,
  kind: TeamKind,
  inPlay: () => ReadonlySet<string>,
  team?: Pin,
): Match[] {
  if (state?.liveComplete !== true) return [];
  const play = state.play as unknown;
  if (!play || typeof play !== 'object' || Array.isArray(play)) return [];
  const out: Match[] = [];
  const copies = new IdCopies();
  for (const raw of takeBounded<unknown>((play as { finished?: unknown }).finished, MAX_PLAY)) {
    if (!raw || typeof raw !== 'object') continue;
    const { match, at } = raw as { match?: unknown; at?: unknown };
    const others = team !== undefined && isOthersMatch(match, team);
    const id = namedId(match);
    if (id !== undefined && copies.repeats(id, raw, others)) continue;
    if (!validStamp(at)) continue;
    const atMs = Date.parse(at);
    if (atMs > nowMs || nowMs - atMs >= FINISHED_TTL_MS) continue;
    if (others) continue;
    const sealed = parsedValue(parseCachedMatch(match, { events: false, teamKind: kind }));
    if (sealed?.status !== 'FT' || !sealed.score) continue;
    // The team's check before the in-play set: another club's entry the raw check let through builds no set.
    if (team !== undefined && !isPicked(sealed, { team })) continue;
    if (inPlay().has(sealed.id)) continue;
    out.push(sealed);
  }
  return copies.anySplit ? out.filter((m) => !copies.isSplit(m.id)) : out;
}

/** What one followed competition's snapshot says: the keys the view and each of its `also` entries share. */
type SnapshotRead = Pick<
  AmbientView,
  'live' | 'finished' | 'current' | 'syncing' | 'next' | 'degraded' | 'source' | 'updatedAt' | 'staleAfter'
>;

/** What a snapshot is read by: its competition's written facts, whose match it prefers, and the request's clock. */
interface SnapshotOpts {
  readonly nowMs: number;
  readonly defaultCompetition: boolean;
  readonly kind: TeamKind;
  readonly flags: boolean;
  readonly pick: AmbientPick;
  readonly pin: Pin | undefined;
  /** The ids its record of play holds (`playRecordIds`), read once by the caller. */
  readonly played: ReadonlySet<string>;
  /** An extra team's snapshot: that team's matches alone. */
  readonly team?: Pin;
}

/**
 * ONE followed competition's snapshot as the view states it, the main one's
 * and each extra team's by the SAME rules: the live list from the statusline's
 * own reader (`liveRecordsFromCache`: the display window, the examine cap, no
 * `events`), ordered by the one preference (`pickAmbientMatch`), each record
 * marked `picked` (the preference's side) and `pinned` (the saved pin's, by
 * core's `isPinnedSide`, with `pinnedSide` naming which) and carrying the
 * hook's own names and line for it (`hookNames`, `hookLine`, the formatter
 * `claudinho hook` prints with) and its stored `lastGoal` re-sealed (core's
 * `sealEvent`), with the reader's own `total`/`shown`/`truncated`/`complete`;
 * the record of play's finished matches, from a snapshot whose live read was
 * whole, each for its own ten minutes (`finished`); whether THIS snapshot is
 * in its syncing window (`syncingWindow`, the line's one rule), and so whether
 * its list is `current` (a believed snapshot's inside its display window, not
 * degraded, its read whole as the snapshot states, not syncing); the fixture
 * the countdown would name from it (`countdownFixture`, the line's own rule: an
 * upcoming fixture or a DUE one, a kickoff the feed has not marked live yet),
 * never a match this same list has (one that kicked off before its time);
 * the snapshot's own facts and the deadline of its live scores, its stamp
 * judged by the reader's own rule (`stampAgeMs`).
 */
function snapshotRead(state: CacheState | undefined, opts: SnapshotOpts): SnapshotRead {
  const { nowMs, defaultCompetition, kind, pick, pin, team } = opts;
  // The hook's own options for each record's line: the same flags, and its
  // roster names on the bundled competition.
  const hookOpts = { flags: opts.flags, pin: defaultCompetition };

  const { list, sources, inPlay } = liveRecordsFromCache(state, nowMs, kind, team);
  // Each sealed record's stored `lastGoal`, re-sealed by core's one event
  // constructor and kept only as a scoring event of its own side (one object
  // per listed record, at most the list's cap); any other value is null.
  const lastGoals = new Map<Match, AmbientMatch['lastGoal']>();
  list.items.forEach((m, i) => {
    lastGoals.set(m, lastGoalOf(m, (sources[i] as { lastGoal?: unknown } | undefined)?.lastGoal));
  });
  const items: AmbientMatch[] = pickAmbientMatch(list.items, pick).map((m) => ({
    ...m,
    picked: isPicked(m, pick),
    pinned: pin !== undefined && (isPinnedSide(m.home, pin) || isPinnedSide(m.away, pin)),
    pinnedSide: pinnedSideOf(m, pin),
    names: hookNames(m, defaultCompetition),
    line: hookLine(m, hookOpts),
    lastGoal: lastGoals.get(m) ?? null,
  }));
  const { cachedFixtures, schedule } = countdownSchedule(state, defaultCompetition, kind, team);
  // `next` is never a match `live` lists. An absent schedule is the whole bundle.
  const listed = new Set(items.map((m) => m.id));
  const ahead = listed.size > 0 ? (schedule ?? allFixtures()).filter((m) => !listed.has(m.id)) : schedule;
  // The snapshot's stamp by the reader's own rule (`stampAgeMs`, as
  // `liveMatchesFromCache` judges it): one further in the future than the
  // skew allowance is not believed, and gives neither a stamp nor a deadline.
  // A believed one is re-emitted canonically, with the instant its live
  // scores stop being shown.
  const age = stampAgeMs(state?.updatedAt, nowMs);
  const stamp = state && Number.isFinite(age) ? Date.parse(state.updatedAt) : undefined;
  const staleAt = stamp === undefined ? undefined : new Date(stamp + DISPLAY_STALE_MS);
  // The finished records, each for its own ten minutes (not the display window), none a live record holds in play.
  const finished: AmbientFinishedMatch[] = finishedFromCache(
    state,
    nowMs,
    kind,
    inPlay,
    team,
  ).map((m) => ({ ...m, pinnedSide: pinnedSideOf(m, pin), names: hookNames(m, defaultCompetition), line: hookLine(m, hookOpts) }));
  // The list is current when the reader's window holds the snapshot, the
  // snapshot is not degraded (as the line's own rule has it: a degraded
  // snapshot means the fetch failed, not that the feed said nothing; a live
  // record it still carries is listed, best effort, and is not current), the
  // snapshot SAYS the read that filled its live slice was whole
  // (`liveComplete: true`; one that says nothing, written before the field,
  // is not current until the next refresh), and the snapshot is not in its own
  // syncing window (asked, like the line asks it, only with no live match read
  // from it): never the line's, which another competition's match may decide.
  // And an empty list is current only when its scan was whole: one cut at the
  // cap, or holding a record nobody could read, does not say nothing is on.
  const syncing =
    list.items.length === 0 &&
    syncingWindow(state, nowMs, liveWhole(list.complete, state), defaultCompetition, cachedFixtures, schedule, pick, team) !==
      undefined;
  return {
    live: { items, total: list.total, shown: list.shown, truncated: list.truncated, complete: list.complete },
    finished,
    current:
      stamp !== undefined &&
      age < DISPLAY_STALE_MS &&
      state?.degraded !== true &&
      state?.liveComplete === true &&
      (list.complete || items.length > 0) &&
      !syncing,
    syncing,
    next: countdownFixture(nowMs, ahead, pick, opts.played) ?? null,
    degraded: state?.degraded === true,
    source: typeof state?.source === 'string' ? state.source : null,
    updatedAt: stamp === undefined ? null : new Date(stamp).toISOString(),
    staleAfter: staleAt === undefined || Number.isNaN(staleAt.getTime()) ? null : staleAt.toISOString(),
  };
}

/** An extra team's entry of the view, in the keys' order: its competition (a saved choice, always), its team, its own snapshot. */
function alsoEntry(of: AlsoTeam, nowMs: number, flags: boolean): AmbientAlso {
  const { live, finished, current, syncing, next, degraded, source, updatedAt, staleAfter } = snapshotRead(of.state, {
    nowMs,
    defaultCompetition: of.defaultCompetition,
    kind: of.teamKind,
    flags,
    pick: { team: of.team },
    pin: of.team,
    played: playRecordIds(of.state?.play, nowMs),
    team: of.team,
  });
  // A selected competition: core's key is present (see `selectionExtras`).
  const { competition } = selectionExtras(selectedCompetition(of.competition, 'saved')) as { competition: CompetitionKey };
  return { competition, pick: of.team, live, finished, current, syncing, next, degraded, source, updatedAt, staleAfter };
}

/**
 * THE ambient reader of `claudinho ambient --json` (core's `AmbientView`, less
 * what the command knows): the line `prompt` prints and the block `hook`
 * prints (their own renderers, with the SAME options and one clock), what that
 * line IS (`idle`, `empty`, `syncing`: from the one render, before the width's
 * cut) and its parts as the fitter placed them (`lineParts`), and the
 * structured twin of what they read: the main competition's snapshot
 * ({@link snapshotRead}; the record of play's ids read ONCE, without a seal,
 * and handed to the line and to `next` alike, so with no extra team `next` is
 * the fixture a countdown line names). With extra teams in effect (`also`, for
 * a reader that asked): the line and the block are across all of them, the
 * main snapshot's own keys are not, and two keys are added, the match the line
 * names first (`lead`) and each extra team's own snapshot (`also`). Pure and
 * total like `renderPrompt`: no network, no market, no file read, and a
 * malformed snapshot never throws.
 */
export function ambientView(state: CacheState | undefined, opts: AmbientOpts = {}): AmbientRead {
  const now = opts.now ?? new Date();
  const nowMs = now.getTime();
  const defaultCompetition = opts.defaultCompetition ?? true;
  const flags = opts.flags ?? true;
  // The language is the line's alone (`promptLine`): the hook's block stays English.
  const { lang, ...rest } = opts;
  const read = { ...rest, now };
  // ONE render of the line: what it is is read before the width's cut (a
  // narrow band cuts the text, never what the view says of it).
  // The record of play's ids, read once (`playRecordIds`: its bounds, no
  // seal) for the line's countdown and for `next`.
  const played = playRecordIds(state?.play, nowMs);
  const prompt = promptLine(state, { ...read, lang }, played);
  const context = renderHook(state, read);
  const main = snapshotRead(state, {
    nowMs,
    defaultCompetition,
    kind: opts.teamKind ?? defaultTeamKind(opts.defaultCompetition),
    flags,
    pick: opts.pick,
    pin: opts.pin ?? (opts.pick && 'team' in opts.pick ? opts.pick.team : undefined),
    played,
  });
  const also = (opts.also ?? []).map((of) => alsoEntry(of, nowMs, flags));
  const { lead } = prompt;
  const competition = lead?.also?.competition ?? opts.competition;
  return {
    ...main,
    line: prompt.line,
    lineParts: prompt.parts,
    idle: prompt.unfitted === TOURNAMENT_COMPLETE_LINE,
    empty: prompt.unfitted === NOTHING_KNOWN_LINE,
    // The LINE's, not the main snapshot's (which `current` has asked).
    syncing: prompt.syncing,
    context: context === '' ? null : context,
    ...(also.length > 0 ? { lead: lead && competition !== undefined ? { competition, id: lead.match.id } : null, also } : {}),
  };
}
