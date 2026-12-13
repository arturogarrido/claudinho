/**
 * The SCHEDULE slice of the refresher's cache, as rules (0.11, 2.6b).
 *
 * Off the bundled competition nothing told the refresher when a match could be
 * in play, so it polled around the clock. This slice does:
 *
 *   - an INDEX of the fixtures ahead, from a discovery read about once an hour
 *     (`getScheduleAhead` in core);
 *   - a CONTINUATION (`inPlayUntil`) for a match that was seen in play: it
 *     keeps the gate open past the fixture's window until the provider says
 *     the match is over, or six hours after kickoff;
 *   - a PROBE after a discovery that failed: one live read that asks "is
 *     something in play that the schedule would have told me about?";
 *   - FULL TIME, as a whole live read says it (`settleFinished`): a match the
 *     read returned finished is off in the index, so the gate closes at full
 *     time.
 *
 * Everything here is a pure function of a slice (an extra team's gate: of its
 * snapshot) and a time. What is read back from the file is believed only within
 * bounds (`scheduleView`): the file is input, and none of it may open the gate
 * for ever, silence discovery, or make the hot path do unbounded work.
 */
import {
  byKickoff,
  entryInLiveWindow,
  IN_PLAY_HOLD_MS,
  isLive,
  MAX_LIVE_FINISHED,
  MAX_SCHEDULE_INDEX,
  type Match,
  readCachedScheduleIndex,
  SCHEDULE_AHEAD_DAYS,
  type ScheduleAheadResult,
  type ScheduleEntry,
  scheduleEntryOf,
  sealSeason,
  type SeasonInfo,
  takeBounded,
} from '@claudinho/core';
import { type CacheState, MAX_STATE_RECORDS, type ScheduleSlice, stampAgeMs, validStamp } from './cache';
import { playSeenIds } from './play';

/**
 * Full records kept for display (the countdown, the syncing line). The competition's gate never depends on them; an
 * extra team's asks them whose a match is ({@link teamGateOpen}), and one with no record is maybe that team's.
 */
export const SCHEDULE_DISPLAY_MAX = 64;
/** A fixture is RELEVANT from six hours before now: the match in play is exactly what must not be lost. */
export const RELEVANT_BACK_MS = 6 * 60 * 60_000;
/** A match seen in play keeps the gate open until its kickoff plus this, at most (core's one constant). */
export { IN_PLAY_HOLD_MS };
/** After a discovery that succeeded: the next one. */
export const DISCOVERY_TTL_MS = 60 * 60_000;
/** After the n-th consecutive failure: this × 2^(n−1), at most `DISCOVERY_TTL_MS`. */
export const DISCOVERY_RETRY_MS = 5 * 60_000;
/** `failures` above this says nothing more: the wait is already at its cap. */
const MAX_FAILURES = 32;
/**
 * How far ahead of now an index entry can be and still be believed. Discovery
 * reads to the end of the provider's day `SCHEDULE_AHEAD_DAYS` after today:
 * at most fifteen days from now (an hour more when the clocks change). One
 * day more is the margin. An entry further out was not written by discovery,
 * and a well-formed one would hold the gate open later than anything read.
 */
export const SCHEDULE_HORIZON_MS = (SCHEDULE_AHEAD_DAYS + 2) * 24 * 60 * 60_000;

/** Whether an entry's kickoff is within the span discovery reads (an earlier one is not this rule's business). */
function withinHorizon(entry: ScheduleEntry, now: number): boolean {
  return Date.parse(entry.kickoff) <= now + SCHEDULE_HORIZON_MS;
}

/** A schedule slice as it is believed at a time. */
export interface ScheduleView {
  /** Every fixture the schedule knows, in kickoff order; `undefined` when there is no schedule. */
  index: ScheduleEntry[] | undefined;
  /**
   * The index holds every stored record: a list, each record sealed, no id
   * repeated, none past the horizon. False when there is no index.
   */
  indexIntact: boolean;
  /** Age of the latest discovery ATTEMPT (Infinity: never, or a stamp that cannot be trusted). */
  attemptAgeMs: number;
  /** That attempt's stamp, re-emitted in one form; absent when it cannot be trusted. */
  attemptedAt: string | undefined;
  /** The stamp of the last discovery that succeeded, on the same terms. */
  updatedAt: string | undefined;
  /** The answer that produced the index said it was whole (`true` in the file, nothing else). */
  complete: boolean;
  /** Consecutive failed discoveries. */
  failures: number;
  /** Epoch ms until which a match seen in play keeps the gate open; only while believed. */
  inPlayUntil: number | undefined;
  /** A discovery failed and no live read has asked since. */
  probe: boolean;
  /** The season of the response that produced the slice. */
  season: SeasonInfo | undefined;
}

const NO_SCHEDULE: ScheduleView = {
  index: undefined,
  indexIntact: false,
  attemptAgeMs: Number.POSITIVE_INFINITY,
  attemptedAt: undefined,
  updatedAt: undefined,
  complete: false,
  failures: 0,
  inPlayUntil: undefined,
  probe: false,
  season: undefined,
};

/** A stamp from the file, re-emitted in one form; nothing if `stampAgeMs` would not trust it. */
function trustedStamp(value: unknown, now: number): string | undefined {
  return typeof value === 'string' && Number.isFinite(stampAgeMs(value, now))
    ? new Date(Date.parse(value)).toISOString()
    : undefined;
}

/**
 * Read a stored slice (its display records are not read here: they are sealed
 * by the one reader of cached fixtures, where they are shown). Each field is
 * believed on its own terms, so one bad field never takes the others with it:
 *   - the index is whole or absent (`readCachedScheduleIndex`), and an entry
 *     further ahead than discovery reads (`SCHEDULE_HORIZON_MS`) is not
 *     believed; `indexIntact` says no stored record was left out;
 *   - the stamps go through `stampAgeMs` (one in the future is "never": a bad
 *     `attemptedAt` makes discovery due, not silent for years), and they are
 *     read even when the index is not believed, so a poisoned index is paced
 *     like any other state, never retried on every cycle;
 *   - `inPlayUntil` counts only while it is ahead and at most
 *     `IN_PLAY_HOLD_MS` ahead;
 *   - `failures` is a small whole number or zero; `probe` is `true` or false.
 */
export function scheduleView(raw: unknown, now: number): ScheduleView {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ...NO_SCHEDULE };
  const s = raw as Record<string, unknown>;
  // A stamp as this product writes one (the cache's own rule), or nothing.
  const until = validStamp(s.inPlayUntil) ? Date.parse(s.inPlayUntil) : undefined;
  const failures =
    typeof s.failures === 'number' && Number.isInteger(s.failures) && s.failures >= 0
      ? Math.min(s.failures, MAX_FAILURES)
      : 0;
  const stored = readCachedScheduleIndex(s.index);
  const index = stored?.entries.filter((entry) => withinHorizon(entry, now));
  return {
    index,
    indexIntact: stored?.whole === true && index?.length === stored.entries.length,
    attemptAgeMs: stampAgeMs(typeof s.attemptedAt === 'string' ? s.attemptedAt : undefined, now),
    attemptedAt: trustedStamp(s.attemptedAt, now),
    updatedAt: trustedStamp(s.updatedAt, now),
    complete: s.complete === true,
    failures,
    inPlayUntil: until !== undefined && now < until && until - now <= IN_PLAY_HOLD_MS ? until : undefined,
    probe: s.probe === true,
    season: sealSeason(s.season),
  };
}

/**
 * What a publisher carries when it republishes the slice from a view: the
 * index as believed, whole only while the stored one was whole AND read back
 * intact. A slice whose stored index lost an entry when read back stays not
 * whole until a whole discovery replaces it.
 */
export function carriedIndex(view: ScheduleView): { index: ScheduleEntry[] | undefined; complete: boolean } {
  return { index: view.index, complete: view.complete && view.indexIntact };
}

/**
 * Whether a discovery is due. Anchored on the latest ATTEMPT in every case, so
 * no answer can make discovery due again at once: 60 minutes after a success,
 * 5 minutes × 2^(n−1) (at most 60) after the n-th consecutive failure, and now
 * when none was ever attempted (an age of Infinity is past every wait).
 */
export function discoveryDue(view: ScheduleView): boolean {
  const wait =
    view.failures > 0
      ? Math.min(DISCOVERY_RETRY_MS * 2 ** (view.failures - 1), DISCOVERY_TTL_MS)
      : DISCOVERY_TTL_MS;
  return view.attemptAgeMs >= wait;
}

/**
 * The live gate off the bundle: open only when a match can be in play. A
 * fixture that is on is inside its window, or a match seen in play has not
 * been seen to end, or (for the refresher and its triggers, `probe: true`) a
 * failed discovery is owed one live read. A probe is a question, not a reason
 * to SAY a match is on: the statusline asks with `probe: false`.
 */
export function scheduleGateOpen(view: ScheduleView, now: number, opts: { probe: boolean }): boolean {
  if (opts.probe && view.probe) return true;
  if (view.inPlayUntil !== undefined && now < view.inPlayUntil) return true;
  // A fixture's live window is core's one rule (`entryInLiveWindow`), which the next kickoff asks too.
  return (view.index ?? []).some((entry) => entryInLiveWindow(entry, now));
}

/** A cached record before any seal: whatever the file holds. */
type RawRecord = { readonly id?: unknown; readonly status?: unknown } | null | undefined;

/**
 * The live gate of an EXTRA saved team's competition (`claudinho follow
 * --also`), off the bundle, for the hot path's trigger: you follow one team
 * there, so another club's match opens nothing. It is open only INSIDE the
 * competition's own gate ({@link scheduleGateOpen}, the probe included), so a
 * refresher it starts has a read to make, and then for a probe owed or for a
 * fixture that is not known to be another club's and that one of its sources
 * has on (the index, or a record of its own: the schedule's or the live
 * list's), or that the record of play still holds as seen in play (`play.seen`,
 * {@link playSeenIds}: a match a schedule read found over before a whole live
 * read recorded its full time, which only a whole live read does). The record
 * of play is the competition's, not the team's: another club's match in it is
 * known as such only by a record of it, like an entry that is on. One the
 * live list has in play counts also when the schedule already has it
 * finished: without another live read its old score stays on the line
 * until the snapshot is too old to show, and full time is recorded by a whole
 * live read that returns it finished (`advancePlay`). It is open for:
 *   - one in its window (what the statusline can call syncing is always read);
 *   - past it, one that kicked off under `IN_PLAY_HOLD_MS` ago (the hold's own
 *     bound): it is taken to be under way until something says it is over. The
 *     live list says so by leaving it out, when that list is whole and was read
 *     after the schedule; one read before it, or not whole, does not.
 * Both bounds hold for a match seen in play as for one on: kicked off under
 * `IN_PLAY_HOLD_MS` ago (the competition's own continuation has the same bound,
 * so this one never outlives it), and the whole list read after the schedule is
 * the last word. Once the record of play no longer holds a match (a whole
 * read recorded its full time, or left it out), it opens the gate only as any
 * entry does: while one of its sources still has it on, under the bounds
 * above.
 * Known to be another club's: every record of that id says so (`isOthers`, the
 * display's own cheap test of a raw record). Yours, one with no record and one
 * whose record does not say open the gate alike: a read too many, never a
 * frozen score. Both lists are bounded before any record is looked at.
 */
export function teamGateOpen(
  state: CacheState | undefined,
  view: ScheduleView,
  now: number,
  isOthers: (record: unknown) => boolean,
): boolean {
  if (!scheduleGateOpen(view, now, { probe: true })) return false;
  if (view.probe) return true;
  const live = takeBounded<RawRecord>(state?.live, MAX_STATE_RECORDS);
  const ahead = takeBounded<RawRecord>(state?.schedule?.fixtures, MAX_STATE_RECORDS);
  const others = new Map<unknown, boolean>();
  for (const record of [...live, ...ahead]) others.set(record?.id, isOthers(record) && others.get(record?.id) !== false);

  const named = [...ahead, ...live].flatMap((record) => (record && scheduleEntryOf(record as Match)) ?? []);
  const seen = playSeenIds(state?.play, now);
  const entries = [...(view.index ?? []), ...named].filter((entry) => (entry.on || seen.has(entry.id)) && others.get(entry.id) !== true);
  const listIsLastWord = state?.liveComplete === true && Date.parse(state.updatedAt) >= Date.parse(view.updatedAt ?? '');
  const listed = new Set(live.map((record) => record?.id));
  const maybeUnderWay = ({ id, kickoff }: ScheduleEntry): boolean => {
    const since = now - Date.parse(kickoff);
    return since >= 0 && since < IN_PLAY_HOLD_MS && (!listIsLastWord || listed.has(id));
  };
  return entries.some((entry) => entryInLiveWindow(entry, now) || maybeUnderWay(entry));
}

/**
 * The continuation after a read: the later of what it was (while still ahead)
 * and, for each match the read holds IN PLAY, that match's kickoff plus
 * `IN_PLAY_HOLD_MS`. An observation never lowers it; a match the provider
 * leaves in play for ever stops counting six hours after its kickoff; and no
 * kickoff can put it more than six hours from now.
 */
export function raiseInPlay(was: number | undefined, read: readonly Match[], now: number): number | undefined {
  let until = was !== undefined && was > now ? was : undefined;
  for (const m of read) {
    if (!isLive(m.status)) continue;
    const kickoff = Date.parse(m.kickoff);
    if (!Number.isFinite(kickoff)) continue;
    const deadline = Math.min(kickoff + IN_PLAY_HOLD_MS, now + IN_PLAY_HOLD_MS);
    if (deadline > now && (until === undefined || deadline > until)) until = deadline;
  }
  return until;
}

/**
 * Full time, as a WHOLE live read says it: each record the read returned
 * FINISHED with a score (core's `getLiveRead`, `finished`: the three days'
 * records, at most `MAX_LIVE_FINISHED`) replaces the slice's copy of it. Its index entry becomes the record's own (`scheduleEntryOf`:
 * `on: false`), and its display record the read's. Without it the schedule,
 * read about once an hour, still had the match on after full time, and the
 * gate stayed open to the end of its 140-minute window (measured: 114 to 132
 * more requests a competition). The display record is replaced as well as the
 * entry: an extra team's gate, the countdown and the syncing line read the
 * display records; the competition's gate stays on the index alone (the
 * records are capped at {@link SCHEDULE_DISPLAY_MAX}, the index is not).
 *
 * This is discovery's rule ("whatever an answer read is taken from it") asked
 * of a live read, and it acts only on what was READ, never on an absence. The
 * caller passes a whole read's records alone, as only a whole read records
 * full time (`advancePlay`): a read that is not whole can hold a copy another
 * of its parts contradicts (a match filed on two days, the first copy kept),
 * and settling it would stop the reads that record full time. A whole read
 * whose finished list was cut at its cap settles what the list holds (core
 * keeps the matches seen in play first; an absence decides nothing). Nothing
 * is added: an id the slice does not hold, or a record whose entry cannot be
 * sealed, changes neither list for that id. The slice's season and its
 * completeness are claims about what discovery read; neither changes. A record
 * read finished and then in play again is read again when a discovery finds it
 * in play, as after a discovery that read it finished. Both lists stay in
 * kickoff order (a moved match takes the read's kickoff); neither is changed
 * in place.
 */
export function settleFinished(
  slice: { index: readonly ScheduleEntry[] | undefined; fixtures: readonly Match[] },
  finished: readonly Match[],
): { index: ScheduleEntry[] | undefined; fixtures: Match[] } {
  const read = new Map<string, { record: Match; entry: ScheduleEntry }>();
  for (const record of takeBounded<Match>(finished, MAX_LIVE_FINISHED)) {
    const entry = record && scheduleEntryOf(record);
    if (entry && !read.has(entry.id)) read.set(entry.id, { record, entry });
  }
  if (read.size === 0) return { index: slice.index && [...slice.index], fixtures: [...slice.fixtures] };
  const index = slice.index?.map((e) => read.get(e.id)?.entry ?? e).sort((a, b) => a.kickoff.localeCompare(b.kickoff));
  const fixtures = slice.fixtures.map((m) => read.get(m.id)?.record ?? m).sort(byKickoff);
  return { index, fixtures };
}

/** What a slice holds that an answer is compared with. */
export interface StoredSchedule {
  index: readonly ScheduleEntry[] | undefined;
  fixtures: readonly Match[];
  season: SeasonInfo | undefined;
}

/** What a discovery answer makes of the slice. */
export interface DiscoveredSchedule {
  index: ScheduleEntry[];
  fixtures: Match[];
  season?: SeasonInfo;
  complete: boolean;
}

/**
 * What a discovery answer does to the slice, or `undefined` when the discovery
 * FAILED (the slice stands as it was, and the failure cadence applies): a
 * degraded answer, or an index that would exceed its bound.
 *
 * "At stake" means the slice holds at least one relevant record.
 *
 *   answer                                    nothing at stake   something at stake
 *   complete                                  stored             replaces the slice
 *   incomplete, same season                   stored             a union by id (below)
 *   incomplete, a season unknown either side  stored             a union by id (below)
 *   incomplete, KNOWN to be another season    stored             replaces the slice
 *
 * An unknown season is an ordinary state here, not a provider that forgot to
 * state one: for the sixteen days a span touches two seasons, every answer
 * states none. So only an answer KNOWN to be another season may delete what it
 * did not read. (The bundled path's knockout slice keeps its own rule: there a
 * season unknown on either side leaves the slice as it was.)
 *
 * The season STORED is a claim about every entry of the slice, so it is never
 * given to an entry the answer did not read. It is the answer's (or none, if
 * the answer stated none) when the answer is stored or replaces the slice, and
 * after a union that kept nothing; after a union that KEPT entries, it is the
 * answer's only when the slice's season and the answer's were already known to
 * be the same, and none otherwise. A kept entry labelled with a season it was
 * never read under could be deleted by the next answer of "another" season.
 *
 * The union: a relevant record the slice held and the answer did not READ
 * stays (unless it is further ahead than discovery reads: such an entry was
 * never written by discovery); everything read is taken from the answer.
 * "Read" is asked of the answer's own account (`mentioned`, taken before a
 * month is narrowed to the span): a fixture read as postponed gets
 * `on: false`, and one moved beyond the span is gone, not put back at its old
 * kickoff.
 *
 * A result with more relevant fixtures than the index holds is a failed
 * discovery too: the index is whole or it does not exist.
 */
export function applyDiscovery(
  prev: StoredSchedule,
  answer: ScheduleAheadResult,
  now: number,
): DiscoveredSchedule | undefined {
  if (answer.degraded) return undefined;
  const relevant = (kickoff: string) => Date.parse(kickoff) >= now - RELEVANT_BACK_MS;
  const read = answer.fixtures.filter((m) => relevant(m.kickoff));
  const readEntries = read.flatMap((m) => {
    const entry = scheduleEntryOf(m);
    return entry ? [entry] : [];
  });
  // A union never carries an entry beyond the span discovery reads.
  const atStake = (prev.index ?? []).filter((entry) => relevant(entry.kickoff) && withinHorizon(entry, now));
  const complete = answer.complete === true;

  let kept: ScheduleEntry[] = [];
  // Only an answer KNOWN to be another season replaces what it did not read.
  const anotherSeason = !!answer.season && !!prev.season && answer.season.year !== prev.season.year;
  if (!complete && !anotherSeason) {
    const mentioned = new Set(answer.mentioned ?? answer.fixtures.map((m) => m.id));
    kept = atStake.filter((entry) => !mentioned.has(entry.id));
  }
  const index = [...readEntries, ...kept].sort((a, b) => a.kickoff.localeCompare(b.kickoff));
  if (index.length > MAX_SCHEDULE_INDEX) return undefined;

  // Full records for display: the answer's, and the ones carried for what was kept.
  const keptIds = new Set(kept.map((entry) => entry.id));
  const fixtures = [...read, ...prev.fixtures.filter((m) => keptIds.has(m.id))]
    .sort(byKickoff)
    .slice(0, SCHEDULE_DISPLAY_MAX);
  // Kept entries keep their provenance: the answer's season is theirs only if
  // the two seasons were already known to be the same.
  const sameSeason = !!answer.season && !!prev.season && answer.season.year === prev.season.year;
  const season = kept.length === 0 || sameSeason ? answer.season : undefined;
  return { index, fixtures, ...(season ? { season } : {}), complete };
}

/** The slice type, re-exported for the callers of these rules. */
export type { ScheduleSlice };
