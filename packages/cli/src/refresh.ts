/**
 * Cache refresher — the COLD PATH. Runs as a detached child spawned by the
 * statusline (or as a standalone). Acquires a lock, fetches live state only
 * during a live window, and atomically writes the cache. Network happens here
 * and only here, never on the statusline hot path.
 */
import { spawn } from 'node:child_process';
import {
  allFixtures,
  bundleApplies,
  isUpcoming,
  byKickoff,
  getKnockoutFixtures,
  getLiveRead,
  getScheduleAhead,
  isKnockoutStage,
  isKnownSource,
  type LiveReadResult,
  makeAdapter,
  parseCachedMatch,
  parsedValue,
  provenLastGoal,
  sealSeason,
  teamKind,
  type Match,
  type Pin,
  type ProviderAdapter,
  type SeasonInfo,
  type TeamKind,
} from '@claudinho/core';
import {
  admitAttempt,
  ageMs,
  attemptDue,
  backoffInEffect,
  believedDeadline,
  type CachedLiveMatch,
  type CacheState,
  ensureBackoffVisible,
  fixturesAgeMs,
  fixturesAttemptAgeMs,
  holdsLock,
  isLockFresh,
  type LockToken,
  MAX_STATE_RECORDS,
  readAttemptRecord,
  readCurrentState,
  readState,
  readTurns,
  releaseLock,
  claimLock,
  publishState,
  settleAttempt,
  snapshotUnhealable,
  stampAgeMs,
  writeTurn,
} from './cache';
import {
  applyDiscovery,
  carriedIndex,
  discoveryDue,
  raiseInPlay,
  scheduleGateOpen,
  type ScheduleView,
  scheduleView,
  settleFinished,
  teamGateOpen,
} from './scheduleSlice';
import { carriedState } from './carry';
import { advancePlay, NO_READ, type PlayState } from './play';
import { inLiveWindow, isMatchShaped, isOthersMatch, LIVE_TTL_MS, sealFixtures } from './statusline';

/** Don't re-fetch if the cache is younger than this (anti-stampede). */
const MIN_REFRESH_MS = 12_000;

/**
 * The live slice of an EXTRA saved team's competition is refreshed when it is
 * older than this: half the main one's rate (`LIVE_TTL_MS`), because one
 * provider host answers for all of them ({@link refreshTarget}).
 */
const EXTRA_LIVE_TTL_MS = 30_000;


/**
 * Knockout pairings change only when a match finishes, so the cached resolved
 * `fixtures` refresh on a much slower cadence than live scores — a few-minute lag
 * on a multi-day countdown is invisible, and this bounds the off-live-window
 * polling the statusline triggers to ~4 fetches/hour.
 */
const FIXTURES_TTL_MS = 15 * 60_000;

/**
 * BUT a successful fetch that returns ZERO resolved fixtures (ESPN hasn't filed
 * the pairings yet — the phase boundary, or the first poll as knockouts lock in)
 * must NOT suppress re-polling for the full 15min, or the statusline sits on
 * "⚽ —" long after the pairings appear. So an empty result is trusted only
 * briefly. (A provider ERROR is different — handled fail-closed by keeping the
 * prior cache; this is about a real-but-empty success.)
 */
const FIXTURES_EMPTY_TTL_MS = 60_000;

/**
 * How long the provider is left alone after it throttles/blocks us (429/403),
 * plus up to a minute of jitter so a fleet of statuslines doesn't retry in
 * lockstep. Persisted as `backoffUntil` and honored by every refresh trigger.
 * The FLOOR every throttle gets, however short the wait the provider asked for
 * (`Retry-After: 0` included); a longer one is honoured.
 */
const BACKOFF_MS = 5 * 60_000;
const BACKOFF_JITTER_MS = 60_000;

/**
 * Whether the cycle's adapter was throttled (429/403) in THIS cycle, however
 * short the wait it was given. A cycle's adapter is built fresh, never armed
 * from outside, and an armed cooldown is never cleared, so its deadline exists
 * exactly when a throttle arrived. "Is the cooldown still running?" is another
 * question: with `Retry-After: 0` it never is, and the throttle was counted as
 * an ordinary failure with no backoff at all.
 */
function throttledThisCycle(adapter: ProviderAdapter): boolean {
  return adapter.cooldownUntil !== undefined;
}

/**
 * Whether the cached knockout `fixtures` are stale enough to refetch. Uses the
 * short empty-TTL when the cache holds no resolved fixtures (re-poll soon at the
 * boundary), the long TTL once it holds some (pairings are stable). A recent
 * ATTEMPT also suppresses a refetch: a FAILED fetch keeps `fixturesUpdatedAt`
 * untouched (fail-closed), which used to collapse the cadence into a retry
 * every lock cycle (~15s) for the whole outage — now failures re-poll on the
 * same short cadence as an empty result.
 */
function fixturesStale(state: CacheState | undefined, now: number): boolean {
  const ttl = (state?.fixtures?.length ?? 0) > 0 ? FIXTURES_TTL_MS : FIXTURES_EMPTY_TTL_MS;
  if (fixturesAgeMs(state, now) <= ttl) return false; // `>` boundary matches shouldRefresh's LIVE_TTL
  return fixturesAttemptAgeMs(state, now) > FIXTURES_EMPTY_TTL_MS;
}

/** The soonest upcoming static fixture (cheap; bundle is in memory). */
function nextStaticUpcoming(nowMs: number): Match | undefined {
  return [...allFixtures()].sort(byKickoff).find((m) => isUpcoming(m, new Date(nowMs)));
}

/**
 * We're in the knockout phase (and on the bundled competition, the only one
 * with a bundled bracket) when the next upcoming fixture is a knockout — that's
 * exactly when the statusline needs live-resolved pairings the bundle lacks.
 */
export function inKnockoutPhase(nowMs: number, competition: string): boolean {
  if (!bundleApplies(competition)) return false;
  const next = nextStaticUpcoming(nowMs);
  return !!next && isKnockoutStage(next.stage);
}

/**
 * The stamp of a live slice that was never read. Off the bundle the first
 * snapshot can be written by a cycle that only discovered: its live slice says
 * "nothing in play" without anyone having asked, so its stamp must never look
 * fresh (the statusline would trust it for five minutes, and a probe that is
 * owed would be skipped as already answered).
 */
const NEVER = new Date(0).toISOString();

/**
 * The record of play a cycle carries, from the snapshot it read under the lock:
 * believed and expired by the writer's clock (`advancePlay` with no read), so
 * every publish of the cycle carries it, a cycle that reads nothing live
 * included.
 */
function carriedPlay(base: CacheState | undefined, now: Date, kind: TeamKind): PlayState {
  return advancePlay(base?.play, NO_READ, now, kind);
}

/**
 * A live read's in-play records as the snapshot stores them: each with
 * `lastGoal`, the goal that made its score as the read's timeline PROVES it
 * (core's `provenLastGoal`), or `null`. The writer then strips every `events`
 * key; the proof is made here, while the read still has them.
 */
function liveWithLastGoal(matches: readonly Match[]): CachedLiveMatch[] {
  return matches.map((m) => ({ ...m, lastGoal: provenLastGoal(m) }));
}

/**
 * The record of play after a live read (core's `getLiveRead`, asked with the
 * record's seen ids): advanced only by a read that succeeded, was not degraded
 * and said it was whole; any other leaves it as carried.
 */
function playAfterRead(play: PlayState, r: LiveReadResult, at: Date, kind: TeamKind): PlayState {
  const whole = !r.degraded && r.complete === true;
  return advancePlay(play, { whole, matches: r.matches, finished: r.finished ?? [], finishedTruncated: r.finishedTruncated === true }, at, kind);
}

/**
 * The live-fetch adapter for a VALIDATED source and the refresh's competition.
 * ONE constructor for every competition: the statusline never renders group
 * letters, so the standings request that enriches them is skipped everywhere.
 * It used to be skipped on the default path only — off-default each poll made
 * TWO requests, on the path that then polled around the clock (the bundle
 * cannot describe another competition's windows; since 0.11 that competition's
 * own discovered schedule does, see `refreshOffBundle`). Never constructs a provider
 * under a label it doesn't match: runRefresh validates `source` against
 * KNOWN_SOURCES before calling this (makeAdapter throws as defense in depth).
 */
function liveAdapter(source: string, competition: string, now?: () => number): ProviderAdapter {
  return makeAdapter(source, { competition, enrichGroups: false, now });
}

export interface RefreshOpts {
  source?: string;
  /**
   * The competition to refresh. Required: the refresher is told (by the
   * config of the process that runs it), it never resolves one itself.
   */
  competition: string;
  /**
   * The other followed competitions: this one's turn is written down among
   * theirs once the lock is held. The provider is one host, so a throttle in
   * the snapshot or the note of any of them stops this cycle, asked then (one
   * can have been refused since this refresher was chosen) and again before a
   * second request. Nothing else of theirs is asked, nothing of it is written.
   */
  beside?: readonly string[];
  now?: Date;
  /** Backoff jitter in ms (tests inject 0). Default: random up to BACKOFF_JITTER_MS. */
  jitterMs?: number;
}

/**
 * Perform one refresh cycle (idempotent, lock-guarded).
 *
 * A cycle whose base read is undefined (no snapshot of this scope and format
 * could be read: none, unreadable, rejected) is paced by the scope's attempt
 * record (0.11, ledger row D8), on EVERY lane: the bundle's live and knockout
 * reads, the off-bundle discovery and live reads, both idle writers, and the
 * unknown-source idle publish. Under the lock, in this order
 * (`admitNoBaseCycle`, then `settleNoBaseCycle`):
 *   1. the record believed and not due → return: nothing written, nothing
 *      looked at, nothing asked;
 *   2. RECORD the attempt (`admitAttempt`: `{ at, count + 1 }` written and read
 *      back); recorded, the cycle goes on with no look. Only an attempt that
 *      could not be recorded asks the look, last: the gate fails closed only
 *      where the look sees that a publish could not heal
 *      (`snapshotUnhealable`): with a directory, or an entry that is not a
 *      link whose own mode denies its owner a read (a regular file, a pipe, a
 *      socket: the replacement keeps the bits) where a file made there with
 *      those bits does not read back (measured: the directory's inherited
 *      permissions), at the snapshot's path, a record that is not visible →
 *      release the lock and return, nothing published, nothing asked; in every
 *      other state (no entry; a link, of which nothing is kept; any other entry
 *      whose owner-read bit is set: a pipe, a cache file refused, a cache file
 *      that opened and was rejected: bad JSON, another format, over the
 *      reader's bound; an entry whose bit is clear where such a file reads
 *      back) the cycle goes on whether or not the attempt could be recorded;
 *   3. the lane, as before. The choice of the idle snapshot is the FIRST
 *      look's: with nothing due (a believed throttle included) it calls the
 *      idle writer, which reads the base under the lock, admits, and publishes
 *      the idle snapshot (carrying the deadline when one is in effect), with no
 *      request. Under the lock the bundle and off-bundle lanes return with
 *      nothing published when nothing is due (a throttle that arrived between
 *      the first look and the lock included), the admission standing; else the
 *      lane's work and its own throttle checks, the throttle settled in the
 *      note whatever the record did;
 *   4. SETTLE, only while the lock is still ours: the snapshot reads back
 *      usable → the record is reset to `count: 0` (`settleAttempt`; a reset
 *      that fails leaves the admission record); else the admission stands.
 * A cycle with a readable base neither reads nor writes the record.
 */
export async function runRefresh(opts: RefreshOpts): Promise<void> {
  const now = opts.now ?? new Date();
  const nowMs = now.getTime();
  const source = opts.source ?? 'espn';
  const competition = opts.competition;
  const beside = opts.beside ?? [];
  // The lock, and with it this competition's TURN: with others followed
  // beside it, the turn is written down here, before anything is asked, and
  // spent whatever the cycle then meets. A lock someone else holds spends none.
  const takeLock = (): LockToken | undefined => {
    const token = claimLock();
    if (token && beside.length > 0) writeTurn(source, [competition, ...beside], competition, nowMs);
    return token;
  };

  // ARCH-10 applies to the refresher too, not just interactive precheck: an
  // unknown source must never poll a provider it doesn't name (the cache scope
  // would be LABELED with the fake source while carrying ESPN data — review P2
  // on PR #78). Fail closed: write ONE idle DEGRADED snapshot so the
  // statusline's no-cache spawn trigger goes quiet (`refreshWanted` asks the
  // same `isKnownSource` and starts nothing once it exists), and never touch
  // the network. Interactive commands error loudly for the same config. Read
  // through the scope-aware reader, like every other lane.
  if (!isKnownSource(source)) {
    if (!readCurrentState(source, competition)) {
      const idle = claimLock();
      if (idle) {
        let admitted = false;
        try {
          // Under the lock, and only if nobody wrote one in the meantime (the
          // same rule as the idle snapshot below), past the gate: a record not
          // yet due stops it, and so does an attempt that cannot be recorded
          // where a publish could not heal what is at the snapshot's path
          // (`snapshotUnhealable`: it would be rewritten on every tick);
          // otherwise it goes on whether or not the attempt was recorded. A publish that did not happen (refused: an older snapshot's throttle could not be noted)
          // leaves that snapshot, whose deadline every trigger still reads;
          // nothing was asked, so there is no throttle to settle.
          if (!readCurrentState(source, competition) && admitNoBaseCycle(source, competition, nowMs, () => snapshotUnhealable(source, competition))) {
            admitted = true;
            publishState(
              {
                updatedAt: now.toISOString(),
                live: [],
                liveComplete: false, // nothing was read
                degraded: true, // no live provider served this scope — never claim otherwise
                source,
                competition,
                play: { seen: [], finished: [] }, // nothing was read, and no snapshot to carry one from
              },
              idle,
            );
          }
        } finally {
          if (admitted) settleNoBaseCycle(source, competition, idle, nowMs);
          releaseLock(idle);
        }
      }
    }
    return;
  }

  /**
   * The scope's snapshot, read NOW. A snapshot from a different
   * source/competition can't be reused — start fresh (and refetch both parts)
   * so e.g. a friendlies cache never bleeds into the WC. (The per-scope cache
   * file already isolates this; defense in depth.) What a cycle carries of it
   * holds one record per match id (`carriedState`).
   */
  const readBase = (): CacheState | undefined => {
    const cached = readState(source, competition);
    return cached && cached.source === source && cached.competition === competition
      ? carriedState(cached)
      : undefined;
  };
  /**
   * Nothing to fetch — but make sure a scope-stamped snapshot EXISTS. The
   * statusline spawns a refresher whenever it finds no cache, so a missing
   * file outside every window (post-tournament, off-hours, fresh installs)
   * would otherwise fork a do-nothing child on EVERY statusline tick, forever
   * (the post-final spawn loop — F5 review PERF-1). `live: []` is honest by
   * construction here: on the bundled competition the bundled schedule says no
   * match can be in play, and off it a missing snapshot always has a discovery
   * due — unless what stopped us is a backoff, and then the snapshot says so
   * (degraded, with the deadline). Written under the lock, and only if nobody
   * wrote one in the meantime; with none read, only past the gate
   * (`admitNoBaseCycle`): not while a believed record is not due, and, where
   * a publish could not heal what is at the snapshot's path
   * (`snapshotUnhealable`: it would be rewritten on every tick), only once the
   * attempt reads back; in every other state it is written whether or not the
   * attempt could be recorded.
   */
  const writeIdleSnapshot = (): void => {
    const idle = takeLock();
    if (!idle) return;
    let admitted = false;
    try {
      if (readBase()) return;
      if (!admitNoBaseCycle(source, competition, nowMs, () => snapshotUnhealable(source, competition))) return;
      admitted = true;
      // A publish that did not happen (refused: an older snapshot's throttle
      // could not be noted, so that snapshot stays and still carries it) needs
      // nothing more: no request was made, and the next trigger asks again.
      const until = backoffInEffect(undefined, source, competition, nowMs);
      publishState(
        {
          updatedAt: now.toISOString(),
          live: [],
          liveComplete: false, // nothing was read
          degraded: until !== undefined,
          source,
          competition,
          ...(until !== undefined ? { backoffUntil: new Date(until).toISOString() } : {}),
          play: { seen: [], finished: [] }, // nothing was read, and no snapshot to carry one from
        },
        idle,
        nowMs,
      );
    } finally {
      if (admitted) settleNoBaseCycle(source, competition, idle, nowMs);
      releaseLock(idle);
    }
  };

  // Off the bundled competition the bundled schedule says nothing: the cycle is
  // discovery, then a live read only when a match can be in play.
  if (!bundleApplies(competition)) {
    await refreshOffBundle({ now, source, competition, beside, takeLock, readBase, writeIdleSnapshot, jitterMs: opts.jitterMs });
    return;
  }

  /**
   * What a snapshot says is due.
   *
   * While a provider backoff (429/403) is in effect, NOTHING — retrying a
   * block at the live cadence makes it worse. The statusline fails closed
   * meanwhile (stale snapshot → countdown / `⚽ —`, never a wrong score). The
   * backoff is the later of the snapshot's and the scope's note (a throttle a
   * command met while a refresher held the lock).
   *
   * Two INDEPENDENT cadences: live scores (~12s, only in a live window) and
   * resolved knockout fixtures (~15min, only in the knockout phase). Each part
   * skips if its own slice is still fresh — a live write must not block a due
   * fixtures fetch, or vice-versa.
   */
  const plan = (snapshot: CacheState | undefined) => {
    const inBackoff = backoffInEffect(snapshot, source, competition, nowMs) !== undefined;
    return {
      needLive:
        !inBackoff &&
        inLiveWindow(nowMs) &&
        (!snapshot || ageMs(snapshot, nowMs) >= MIN_REFRESH_MS),
      needFixtures:
        !inBackoff && inKnockoutPhase(nowMs, competition) && fixturesStale(snapshot, nowMs),
    };
  };

  // A first look, WITHOUT the lock. It may only decide not to ask: a snapshot
  // gets fresher, never staler, so "nothing is due" cannot be wrong for long.
  // A decision TO ask is never made here (see below).
  const first = readBase();
  const early = plan(first);
  if (!early.needLive && !early.needFixtures) {
    if (!first) writeIdleSnapshot();
    return;
  }

  const token = takeLock();
  if (!token) return;
  let admitted = false;
  try {
    // THE decision, from the state as it is now that the lock is ours. The
    // first look ran before the lock: between the two, another refresher can
    // have published a fresh slice, or a backoff, and released. Acting on the
    // first look fetched again inside the cadence, right after being told to
    // stop.
    const base = readBase();
    if (heldBeside(source, beside, nowMs)) return;
    // No usable base: the gate first, before anything else (see `runRefresh`'s
    // order). A record not yet due: nothing is done. An attempt that cannot be
    // recorded: nothing is done where a publish could not heal what is at the
    // snapshot's path (`snapshotUnhealable`); otherwise the cycle goes on.
    if (base === undefined) {
      if (!admitNoBaseCycle(source, competition, nowMs, () => snapshotUnhealable(source, competition))) return;
      admitted = true;
    }
    const { needLive, needFixtures } = plan(base);
    if (!needLive && !needFixtures) return;

    // Carry the slice we're NOT refreshing this cycle so a fixtures-only refresh
    // doesn't drop live (and vice-versa).
    let live: CachedLiveMatch[] = base?.live ?? [];
    // Carried with the slice it describes (as read back); with no snapshot,
    // an empty slice nothing read is not whole.
    let liveComplete: boolean | undefined = base ? base.liveComplete : false;
    let degraded = base?.degraded ?? false;
    let updatedAt = base?.updatedAt ?? now.toISOString();
    // The record of play, carried (expired by this cycle's clock) unless a
    // live read advances it.
    const kind = teamKind(competition);
    let play = carriedPlay(base, now, kind);
    let fixtures = base?.fixtures;
    let fixturesUpdatedAt = base?.fixturesUpdatedAt;
    let fixturesAttemptedAt = base?.fixturesAttemptedAt;
    // The snapshot's season: the cached one (sealed like any other value read
    // back from the file) until this cycle's live response replaces it.
    let season: SeasonInfo | undefined = sealSeason(base?.season);
    // The season the `fixtures` slice belongs to: what was STORED WITH IT while
    // the slice is carried, its own response's once this cycle refetches it.
    // Never re-derived from the live season, which can go unknown in between.
    let fixturesSeason: SeasonInfo | undefined = sealSeason(base?.fixturesSeason);
    // The adapter runs on the refresher's clock (an injected `now` plus the
    // real time elapsed since), so its absolute cooldown deadline and the
    // snapshot's `backoffUntil` are on the same timeline.
    const realStart = Date.now();
    const clock = () => nowMs + (Date.now() - realStart);
    const adapter = liveAdapter(source, competition, clock);

    if (needLive) {
      // Use the domain helper, not adapter.fetchLive() directly: it fetches a
      // ±1-day window around `now` so a late kickoff filed under the provider's
      // adjacent day bucket is still detected (see core getLiveRead). Without
      // this the statusline cache reads empty mid-match and shows a countdown.
      // getLiveRead fails closed internally; the try also guards adapter
      // construction so any error degrades rather than skipping the cache write.
      // Its `complete` is stored with the slice: an empty list from a read that
      // was not whole does not say nothing is on.
      try {
        // Asked with the ids seen in play, so the cap on the finished records
        // never drops one of them.
        const r = await getLiveRead(adapter, now, play.seen.map((e) => e.id));
        live = liveWithLastGoal(r.matches);
        liveComplete = r.complete === true;
        degraded = r.degraded;
        play = playAfterRead(play, r, now, kind);
        // The stored season describes the response that last refreshed `live`.
        // A response that ANSWERED replaces it with whatever it stated — and if
        // it stated no readable season, with nothing: fresh live data must not
        // be published under the previous response's season. A fetch that
        // failed replaced nothing, so the snapshot keeps the season it had.
        if (!r.degraded) season = r.season;
      } catch {
        liveComplete = false;
        degraded = true;
      }
      updatedAt = now.toISOString();
    }

    // The backoff again, before the second lane, asked the way every reader
    // asks it and at the time it is NOW: a command can have been told to stop
    // while the first lane was in flight (the note), and a deadline the
    // snapshot carried can have come inside the bound since the cycle decided.
    // A throttle this cycle met itself stops the lane too, however short its
    // wait: the provider is not asked again before the floor every throttle
    // gets (the adapter's own cooldown can already be over).
    if (
      needFixtures &&
      !throttledThisCycle(adapter) &&
      backoffInEffect(base, source, competition, clock()) === undefined &&
      !heldBeside(source, beside, clock())
    ) {
      // Fail closed: getKnockoutFixtures returns degraded on a provider error —
      // KEEP the prior cached fixtures + timestamp rather than caching an empty
      // list as a real "no knockouts" (a transient outage must never read as
      // "your team is out"). Only a SUCCESSFUL fetch updates the slice + clock;
      // the ATTEMPT clock always advances so failures re-poll on the short
      // cadence instead of every lock cycle.
      fixturesAttemptedAt = now.toISOString();
      try {
        const r = await getKnockoutFixtures(adapter, now);
        // An answer that left records out cannot prove a fixture is gone.
        // What it means for a slice that already holds something depends on
        // what is KNOWN about the two seasons:
        //   - the same season: a union. What the slice held and this answer
        //     did not READ stays, while it is still to be played. "Read" is
        //     asked of everything the answer read (`mentioned`), not of the
        //     upcoming ties it returns: a tie the provider just postponed was
        //     read, and must not be put back.
        //   - different seasons: the answer replaces the slice, as a whole
        //     answer does (one season per snapshot).
        //   - either one unknown: nothing can be merged (the two could be
        //     different editions) and nothing may be erased, so this is not an
        //     answer. The slice stands as it was, with its own stamp, and the
        //     attempt stamp paces the next ask, as after a failed fetch.
        // A slice with no tie still to be played has nothing an answer could
        // erase: any answer is taken.
        // A record the fixture readers refuse (by their two checks) is no such tie.
        const held = (fixtures ?? []).filter((m) => isMatchShaped(m) && parsedValue(parseCachedMatch(m, { events: false, teamKind: kind })) !== undefined);
        const atStake = held.some((old) => isUpcoming(old, now));
        const incomplete = !r.degraded && r.complete === false && atStake;
        const seasonsKnown = !!r.season && !!fixturesSeason;
        if (r.degraded || (incomplete && !seasonsKnown)) {
          /* keep prior fixtures + timestamp; retry on the short cadence */
        } else {
          const read = new Set(r.mentioned ?? r.fixtures.map((m) => m.id));
          const kept =
            incomplete && r.season?.year === fixturesSeason?.year
              ? held.filter((old) => !read.has(old.id) && isUpcoming(old, now))
              : [];
          const union = [...r.fixtures, ...kept].sort(byKickoff);
          // A slice past the file's bound would make its readers reject the
          // whole snapshot: no answer, as `applyDiscovery` says of an index.
          if (union.length <= MAX_STATE_RECORDS) {
            fixtures = union;
            fixturesUpdatedAt = now.toISOString();
            fixturesSeason = r.season;
          }
        }
      } catch {
        /* keep prior fixtures + timestamp; retry next cycle */
      }
    }

    // ONE SEASON PER SNAPSHOT. The state's season is the live response's. The
    // fixtures slice stays only if nothing says it belongs to a DIFFERENT one:
    // carried from a cache written for another season (a rollover), or just
    // refetched but answered for another season (an old binary in a new
    // edition: its bundled knockout window still answers for the bundle's
    // year). Either way it is dropped, never merged — the cache is replaced
    // whole. An unknown season on either side is not "different". (The hot
    // path cannot detect a new season; it takes this one refresh. The backoff
    // below is about the provider, not a season, and stays.)
    //
    // The ATTEMPT stamp stays too. It records that the window was asked for,
    // which is true whatever became of the answer, and it is what paces the
    // next ask: a cache with neither stamp is "infinitely stale", so erasing
    // it here made a disagreement that persists refetch the window on every
    // prompt. With it, a slice dropped right after its own fetch is asked for
    // again on the empty-result cadence, and a carried one as soon as its last
    // attempt is that old — once, promptly, which is what a rollover wants.
    if (season && fixturesSeason && season.year !== fixturesSeason.year) {
      fixtures = undefined;
      fixturesUpdatedAt = undefined;
      fixturesSeason = undefined;
    }

    const backoffUntil = backoffToPublish(base, adapter, source, competition, nowMs, clock(), opts.jitterMs);

    // Fenced on ownership: if the lease went stale mid-fetch and a successor
    // took over, its snapshot is newer than ours and must stand (audit A10).
    // A publish that THROWS (a failed atomic write) published nothing: for
    // everything that follows it is a publish that did not happen, and the
    // throttle this cycle met is still settled below.
    let published = false;
    try {
      published = publishState(
        {
          updatedAt,
          live,
          ...(liveComplete !== undefined ? { liveComplete } : {}),
          degraded,
          source,
          competition,
          ...(fixtures ? { fixtures } : {}),
          ...(fixturesUpdatedAt ? { fixturesUpdatedAt } : {}),
          ...(fixturesAttemptedAt ? { fixturesAttemptedAt } : {}),
          ...(backoffUntil ? { backoffUntil } : {}),
          ...(season ? { season } : {}),
          // Stored with the slice it describes, and only while that slice exists.
          ...(fixtures && fixturesSeason ? { fixturesSeason } : {}),
          play,
        },
        token,
        // The cycle's clock, not the carried live stamp: the throttle a
        // snapshot of another format carried is judged at the time it is now.
        clock(),
      );
    } catch {
      published = false;
    }
    settleBackoff(published, backoffUntil, source, competition, clock());
  } finally {
    if (admitted) settleNoBaseCycle(source, competition, token, nowMs);
    releaseLock(token);
  }
}

/**
 * The gate of a cycle whose base read is undefined (0.11, ledger row D8),
 * under the lock and before anything else the cycle does. One rule for every
 * lane; `unhealable` asks whether the look SEES that a publish could not heal
 * what is at the snapshot's path (`snapshotUnhealable`: a directory, or an
 * entry that is not a link whose own mode denies its owner a read where a
 * file made there with those bits does not read back). It is a function,
 * asked LAST and only there: once the record was found due and the attempt
 * could not be recorded, the one case its answer changes. A record that is
 * not due returns with nothing written and nothing looked at, and an admitted
 * cycle makes no look (no probe). False (the caller then publishes nothing,
 * asks nothing, and releases the lock):
 * - when the scope's attempt record is believed and not due (nothing is
 *   written, nothing looked at), in every case: a snapshot that is absent or
 *   rejected, with a working record, stays paced;
 * - when the state is unhealable and the attempt cannot be made visible
 *   (`admitAttempt`: the record written is not the one read back). A publish
 *   cannot repair either state (an atomic write's rename cannot replace a
 *   directory, and the replacement keeps the mode bits of whatever it
 *   replaces but a link, and nothing else of it, so the replacement of an
 *   entry whose owner-read bit is clear, a file or a pipe, is ours and
 *   unreadable unless the directory lets a new file with those bits be read,
 *   which `lookAtEntry` measures with a probe), so an attempt nobody can see
 *   would be a cycle per tick.
 * Everywhere else the attempt is recorded when it can be, and the cycle goes
 * on either way. Where the rename lands it replaces what is there with a file
 * of ours that reads back, so one cycle heals it: no entry; a link (nothing
 * of it is kept); any other entry whose owner-read bit is set (the
 * replacement keeps that bit, and none of an access-control list or another
 * owner): a pipe or a socket, a cache file refused (an access-control list,
 * another owner's 0600), and a cache file that opened and was rejected (bad
 * JSON, another format version, over the reader's bound, another scope's);
 * and an entry whose bit is clear where a file made with those bits reads
 * back (an inherited allow-read entry on the directory). The look cannot see
 * a flag the system keeps beside the mode (an immutable or append-only flag),
 * so an entry under one is answered as it would be without it: where the look
 * finds it healable it is not gated although the rename over it is refused:
 * its publish is one that did not happen, and the record left as its
 * admission paces the next cycle where the record works; where it does not,
 * each cycle runs as before this record existed; where the look finds it
 * unhealable it is gated like the unflagged entry. Gating the states a
 * publish heals left a scope whose record could not be written or read with
 * no usable snapshot ever (the statusline
 * rendering with no snapshot: on the World Cup the bundled schedule's
 * countdown, `live · syncing…` or its sign-off; off it `⚽ —`; until the
 * record was removed too), where the base healed in a cycle.
 */
function admitNoBaseCycle(source: string, competition: string, nowMs: number, unhealable: () => boolean): boolean {
  if (!attemptDue(readAttemptRecord(source, competition, nowMs), nowMs)) return false;
  if (admitAttempt(source, competition, nowMs) !== undefined) return true;
  // The look last, and only here: its answer changes the gate only for an attempt that could not be recorded.
  return !unhealable();
}

/**
 * The settlement of an admitted cycle, after its last publish (done, refused,
 * thrown or never tried): while the lock is still ours, a snapshot that reads
 * back usable resets the record to `count: 0`; a snapshot that does not leaves
 * the admission record, its count already raised. Nothing is written once
 * ownership is lost (the successor's files are the successor's). The reset's
 * own result is not acted on: one that fails leaves the admission record,
 * unread while the snapshot is usable. The throttle's settlement
 * (`settleBackoff`) is apart from this and runs whatever the record did.
 * Never throws: it runs in a `finally` that must still release the lock.
 */
function settleNoBaseCycle(source: string, competition: string, token: LockToken, nowMs: number): void {
  try {
    if (!holdsLock(token)) return;
    if (readCurrentState(source, competition) === undefined) return;
    settleAttempt(source, competition, nowMs);
  } catch {
    /* the admission record stands */
  }
}

/**
 * The backoff a cycle publishes. ONE place, for the bundled cycle and the one
 * off the bundle.
 *
 * The provider told us to go away (429/403) → persist a jittered backoff that
 * every refresh trigger honors: never shorter than `BACKOFF_MS` from the
 * cycle's start, however short the wait the provider asked for (a throttle
 * with `Retry-After: 0` is still a throttle), and at least as long as the
 * provider's own Retry-After (already bounded by the adapter — audit A12).
 * Read the adapter's RETAINED window, not lastError (a later non-throttle
 * failure overwrites lastError while the window stands), and persist its
 * ABSOLUTE deadline: the provider's Retry-After counts from receipt, so a slow
 * response must not have its latency subtracted (review P2 on #128).
 *
 * EVERY writer of a deadline keeps the later of the ones it believes: the one
 * the snapshot carried and the scope's note (the same question every reader
 * asks), and the one this cycle was given. An expired or unbelievable one
 * takes no part, so it is dropped here rather than carried forever.
 */
function backoffToPublish(
  base: CacheState | undefined,
  adapter: ProviderAdapter,
  source: string,
  competition: string,
  nowMs: number,
  at: number,
  jitterMs: number | undefined,
): string | undefined {
  const armed = adapter.cooldownUntil;
  const jitter = jitterMs ?? Math.floor(Math.random() * BACKOFF_JITTER_MS);
  const deadlines = [
    backoffInEffect(base, source, competition, at),
    throttledThisCycle(adapter) ? Math.max(armed ?? 0, nowMs + BACKOFF_MS) + jitter : undefined,
  ].filter((d): d is number => d !== undefined);
  return deadlines.length > 0 ? new Date(Math.max(...deadlines)).toISOString() : undefined;
}

/**
 * After a cycle's final publish, refused, failed or done. A deadline the cycle
 * holds counts only once a reader will find it, so it goes to the note, which
 * needs no lock, as a command's does (`ensureBackoffVisible`; a deadline the
 * note already holds is only read): a refused publish (the lease was lost: the
 * snapshot is the successor's, and the successor may not have met this
 * throttle), a failed one (the write THREW: the caller passes it as not
 * published), a publish into a snapshot nobody can read, and a reader of
 * another format (which rejects this snapshot whole) would all miss it there.
 * One place, for the bundled cycle and the one off the bundle.
 *
 * The two idle-snapshot writers (`runRefresh`'s, for an unknown source and for
 * a cycle with nothing to ask) settle nothing: no request was made, so the
 * only deadline they write is one already in effect: the note's, or one a
 * snapshot of another format carried, which `writeState` notes before
 * replacing it.
 */
function settleBackoff(
  published: boolean,
  backoffUntil: string | undefined,
  source: string,
  competition: string,
  at: number,
): void {
  if (backoffUntil) ensureBackoffVisible(source, competition, Date.parse(backoffUntil), at);
  if (!published && process.env.CLAUDINHO_DEBUG) {
    process.stderr.write(
      'claudinho: refresh snapshot not published (lease lost to a successor, the write failed, or an older snapshot\'s throttle could not be noted)\n',
    );
  }
}

/**
 * One cycle for a competition the bundled schedule does not describe.
 *
 * Under the lock, from the state read under it: discovery if it is due (the
 * schedule ahead, on its own cadence; its attempt is written BEFORE the
 * request, counted as a failure); the backoff again; the gate, on the slice as
 * it now is; a live read if the gate is open and the live slice is at least
 * `MIN_REFRESH_MS` old; then ONE final publish. The slice's rules are pure
 * functions in `scheduleSlice.ts`; this is the order they are applied in, and
 * where `attemptedAt`, `updatedAt`, `failures`, `inPlayUntil` and `probe` are
 * written.
 *
 * If that final publish is refused (the lease was lost), what stands is the
 * attempt written before the request, unless a successor has published since:
 * a discovery counted as failed, so the next one waits as after any failure
 * (5 minutes × 2^n after n consecutive failures before it, at most 60), and
 * what this cycle read is read again then.
 *
 * A cycle that only discovers copies the live slice and its stamp through
 * untouched. The knockout `fixtures` slice is the bundle's and is never filled
 * here.
 */
async function refreshOffBundle(c: {
  now: Date;
  source: string;
  competition: string;
  beside: readonly string[];
  takeLock: () => LockToken | undefined;
  readBase: () => CacheState | undefined;
  writeIdleSnapshot: () => void;
  jitterMs: number | undefined;
}): Promise<void> {
  const { now, source, competition, beside, readBase } = c;
  const nowMs = now.getTime();
  const plan = (snapshot: CacheState | undefined) => {
    const view = scheduleView(snapshot?.schedule, nowMs);
    const inBackoff = backoffInEffect(snapshot, source, competition, nowMs) !== undefined;
    return {
      view,
      needDiscovery: !inBackoff && discoveryDue(view),
      needLive:
        !inBackoff &&
        scheduleGateOpen(view, nowMs, { probe: true }) &&
        ageMs(snapshot, nowMs) >= MIN_REFRESH_MS,
    };
  };

  // A first look, WITHOUT the lock: it may only decide not to ask.
  const first = readBase();
  const early = plan(first);
  if (!early.needDiscovery && !early.needLive) {
    if (!first) c.writeIdleSnapshot();
    return;
  }

  const token = c.takeLock();
  if (!token) return;
  let admitted = false;
  try {
    const base = readBase();
    if (heldBeside(source, beside, nowMs)) return;
    // No usable base: the gate first (see `runRefresh`'s order and the bundle
    // lane's comment): not due, nothing; an attempt that cannot be recorded
    // stops the cycle only where a publish could not heal what is at the
    // snapshot's path (`snapshotUnhealable`).
    if (base === undefined) {
      if (!admitNoBaseCycle(source, competition, nowMs, () => snapshotUnhealable(source, competition))) return;
      admitted = true;
    }
    const { view, needDiscovery, needLive } = plan(base);
    if (!needDiscovery && !needLive) return;

    const realStart = Date.now();
    const clock = () => nowMs + (Date.now() - realStart);
    const adapter = liveAdapter(source, competition, clock);

    // The live slice, carried unless this cycle reads it, with what it says
    // of the read that filled it (as read back; with no snapshot, an empty
    // slice nothing read is not whole).
    let live: CachedLiveMatch[] = base?.live ?? [];
    let liveComplete: boolean | undefined = base ? base.liveComplete : false;
    let degraded = base?.degraded ?? false;
    let updatedAt = base?.updatedAt ?? NEVER;
    // The record of play, carried (expired by this cycle's clock) on every
    // publish, the attempt's before discovery included, unless a live read
    // advances it.
    const kind = teamKind(competition);
    let play = carriedPlay(base, now, kind);
    let season: SeasonInfo | undefined = sealSeason(base?.season);
    // The schedule slice AS IT IS BELIEVED (`scheduleView`): what is carried
    // and written back is what was read through the rules, never the raw file.
    // A republish is whole only while the stored index read back intact (`carriedIndex`).
    let { index, complete } = carriedIndex(view);
    // Sealed with the competition's written team kind, like every cached match.
    let display: Match[] = [...sealFixtures(base?.schedule?.fixtures, teamKind(competition)).items];
    let scheduleSeason = view.season;
    let scheduleUpdatedAt = view.updatedAt;
    let attemptedAt = view.attemptedAt;
    let failures = view.failures;
    let inPlayUntil = view.inPlayUntil;
    let probe = view.probe;
    let throttled = false;

    const snapshot = (backoffUntil: string | undefined): CacheState => ({
      updatedAt,
      live,
      ...(liveComplete !== undefined ? { liveComplete } : {}),
      degraded,
      source,
      competition,
      ...(backoffUntil ? { backoffUntil } : {}),
      ...(season ? { season } : {}),
      schedule: {
        ...(index ? { index, complete } : {}),
        ...(display.length > 0 ? { fixtures: display } : {}),
        ...(scheduleUpdatedAt ? { updatedAt: scheduleUpdatedAt } : {}),
        ...(attemptedAt ? { attemptedAt } : {}),
        failures,
        ...(scheduleSeason ? { season: scheduleSeason } : {}),
        ...(inPlayUntil !== undefined ? { inPlayUntil: new Date(inPlayUntil).toISOString() } : {}),
        ...(probe ? { probe: true } : {}),
      },
      play,
    });

    if (needDiscovery) {
      // The attempt is WRITTEN before the request is made, counted as a
      // failure until an answer corrects it: a refresher that dies in the
      // middle has still paced the next one. If it cannot be written, nothing
      // is asked.
      const before = { attemptedAt, failures };
      attemptedAt = now.toISOString();
      failures = before.failures + 1;
      let written = false;
      try {
        written = publishState(snapshot(undefined), token, clock());
      } catch {
        written = false;
      }
      if (!written) return;

      const answer = await getScheduleAhead(adapter, now);
      if (throttledThisCycle(adapter)) {
        // A throttle is not a failed discovery, however short its wait. It is
        // not counted, the attempt is taken back (discovery is due again when
        // the backoff ends, with no wait of its own on top), nothing else is
        // asked in this cycle, and no probe is owed. The backoff published
        // below has the floor every throttle gets.
        throttled = true;
        attemptedAt = before.attemptedAt;
        failures = before.failures;
      } else {
        const next = applyDiscovery({ index, fixtures: display, season: scheduleSeason }, answer, nowMs);
        if (next) {
          index = next.index;
          display = next.fixtures;
          scheduleSeason = next.season;
          complete = next.complete;
          scheduleUpdatedAt = now.toISOString();
          failures = 0;
          // A match in play that no window covers is found here.
          inPlayUntil = raiseInPlay(inPlayUntil, answer.fixtures, nowMs);
        } else {
          // ONE path for every failure: the slice stands, the failure cadence
          // applies, and one live read is owed.
          probe = true;
        }
      }
    }

    // The backoff again (a command can have been told to stop while discovery
    // was in flight), then the gate, on the slice as it now is.
    const blocked =
      throttled || backoffInEffect(base, source, competition, clock()) !== undefined || heldBeside(source, beside, clock());
    const viewNow: ScheduleView = { ...view, index, inPlayUntil, probe };
    if (!blocked && scheduleGateOpen(viewNow, nowMs, { probe: true })) {
      if (ageMs(base, nowMs) >= MIN_REFRESH_MS) {
        // The stamp is the moment the read was ADMITTED, not the start of a
        // cycle that first waited for discovery.
        const liveAt = clock();
        try {
          // Asked with the ids seen in play (the cap never drops one of them).
          const r = await getLiveRead(adapter, now, play.seen.map((e) => e.id));
          live = liveWithLastGoal(r.matches);
          liveComplete = r.complete === true;
          degraded = r.degraded;
          // Advanced at the moment the read was admitted, the live stamp's time.
          play = playAfterRead(play, r, new Date(liveAt), kind);
          // Full time, as this read says it: a match a WHOLE read returned
          // finished is off in the schedule, so the gate closes at full time,
          // not at the end of the match's window (`settleFinished`). Only a
          // whole read, as only a whole read records full time (`advancePlay`):
          // one that is not whole can hold a copy another of its parts
          // contradicts, and settling it would stop the reads that record it.
          if (!r.degraded && r.complete === true) {
            ({ index, fixtures: display } = settleFinished({ index, fixtures: display }, r.finished ?? []));
          }
          if (!r.degraded) season = r.season;
          // An observation never lowers the continuation; only a read that
          // succeeded, was WHOLE and holds no match in play ends it.
          if (r.matches.length > 0) inPlayUntil = raiseInPlay(inPlayUntil, r.matches, nowMs);
          else if (!r.degraded && r.complete) inPlayUntil = undefined;
        } catch {
          liveComplete = false;
          degraded = true;
        }
        updatedAt = new Date(liveAt).toISOString();
      }
      // Asked just now, or answered by a read less than `MIN_REFRESH_MS` old:
      // either way the probe has its answer, whatever that was.
      probe = false;
    }

    const backoffUntil = backoffToPublish(base, adapter, source, competition, nowMs, clock(), c.jitterMs);
    // A publish that THROWS (a failed atomic write) is one that did not
    // happen: the throttle this cycle met is still settled.
    let published = false;
    try {
      published = publishState(snapshot(backoffUntil), token, clock());
    } catch {
      published = false;
    }
    settleBackoff(published, backoffUntil, source, competition, clock());
  } finally {
    if (admitted) settleNoBaseCycle(source, competition, token, nowMs);
    releaseLock(token);
  }
}

/**
 * Whether a match can be in play, as far as the hot path can know: on the
 * bundled competition the bundled schedule's windows; off it, the schedule
 * slice's gate (a discovered window, a match seen in play, or a probe owed).
 * An extra saved team's (`team`), off the bundle: only a match that can be that
 * team's ({@link teamGateOpen}).
 */
function liveGateOpen(
  now: number,
  state: CacheState | undefined,
  competition: string,
  view?: ScheduleView,
  team?: Pin,
): boolean {
  if (bundleApplies(competition)) return inLiveWindow(now);
  const slice = view ?? scheduleView(state?.schedule, now);
  if (team) return teamGateOpen(state, slice, now, (record) => isOthersMatch(record, team));
  return scheduleGateOpen(slice, now, { probe: true });
}

// ---- the lanes: whether each read of a competition is due, from its snapshot
// alone (no file is opened). ----

/** The LIVE lane: the gate open, and the live slice older than its pace (an extra team's, the slower one). */
function liveDue(now: number, state: CacheState | undefined, competition: string, view?: ScheduleView, team?: Pin): boolean {
  return ageMs(state, now) > (team ? EXTRA_LIVE_TTL_MS : LIVE_TTL_MS) && liveGateOpen(now, state, competition, view, team);
}

/** The knockout `fixtures` lane: the bundle's, in its knockout phase. */
function fixturesDue(now: number, state: CacheState | undefined, competition: string): boolean {
  return inKnockoutPhase(now, competition) && fixturesStale(state, now);
}

/** The DISCOVERY lane: off the bundle, its own cadence anchored on the last attempt. */
function discoveryIsDue(now: number, state: CacheState | undefined, competition: string, view?: ScheduleView): boolean {
  return !bundleApplies(competition) && discoveryDue(view ?? scheduleView(state?.schedule, now));
}

/**
 * Whether a refresh that is due may start now: no refresher is running, and
 * LAST no backoff is in effect (the snapshot's, or the scope's note). The note
 * is one more small file, so it is looked at only once a refresh would
 * otherwise be started, not on every prompt inside a window
 * (`backoff-hotpath.test.ts` counts the reads).
 */
function mayStart(now: number, state: CacheState | undefined, competition: string, source: string): boolean {
  return !isLockFresh(now) && backoffInEffect(state, source, competition, now) === undefined;
}

/**
 * Decide whether a refresh is warranted right now (live window + stale cache +
 * no active backoff + nobody already refreshing). Pass the already-read `state`
 * to avoid a second cache read on the hot path.
 */
export function shouldRefresh(
  now: number,
  state: CacheState | undefined,
  competition: string,
  source = 'espn',
  /** The schedule slice, already read. */
  view?: ScheduleView,
): boolean {
  return liveDue(now, state, competition, view) && mayStart(now, state, competition, source);
}

/**
 * Decide whether to refresh the cached knockout `fixtures` — the trigger that
 * keeps the statusline's next-match countdown live OUTSIDE live windows (when
 * `shouldRefresh` is false). True only in the knockout phase, when the cached
 * fixtures are stale, no backoff is active, and nobody's already refreshing.
 * Pass the already-read `state` to avoid a second cache read on the hot path.
 */
export function shouldRefreshFixtures(
  now: number,
  state: CacheState | undefined,
  competition: string,
  source = 'espn',
): boolean {
  return fixturesDue(now, state, competition) && mayStart(now, state, competition, source);
}

/**
 * Decide whether to DISCOVER: off the bundled competition, when the schedule
 * ahead is due to be read again (its own cadence, anchored on the last
 * attempt), no backoff is in effect, and nobody is already refreshing.
 */
export function shouldDiscover(
  now: number,
  state: CacheState | undefined,
  competition: string,
  source = 'espn',
  view?: ScheduleView,
): boolean {
  return discoveryIsDue(now, state, competition, view) && mayStart(now, state, competition, source);
}

/** A followed competition as the trigger asks of it. */
export interface RefreshScope {
  /** The competition's slug. */
  readonly competition: string;
  /** Its snapshot, already read by the caller for what it shows. */
  readonly state: CacheState | undefined;
  /** An EXTRA saved team's competition: that team. Absent on the main one, whatever team is pinned there. */
  readonly team?: Pin;
}

/**
 * Whether a followed competition has anything due: a match can be in play and
 * the live slice is stale, the knockout slice is due (on the bundle), discovery
 * is due (off it), or there is no snapshot at all. A source nobody can ask: the
 * refresher refuses it and writes one idle, degraded snapshot with no schedule
 * (`runRefresh`, the same question). Once that exists there is nothing to
 * start, ever: "no schedule" is not "discovery is due" for a provider that is
 * never asked.
 */
function scopeDue(now: number, { competition, state, team }: RefreshScope, source: string): boolean {
  if (!state) return true;
  if (!isKnownSource(source)) return false;
  // Off the bundle the slice is read ONCE for both of its questions.
  const view = bundleApplies(competition) ? undefined : scheduleView(state.schedule, now);
  return liveDue(now, state, competition, view, team) || fixturesDue(now, state, competition) || discoveryIsDue(now, state, competition, view);
}

/** Whether a snapshot already read says the provider refused its last cycle, and to wait until later than `now`. */
const heldInMemory = ({ state }: RefreshScope, now: number): boolean =>
  !!state?.backoffUntil && believedDeadline(Date.parse(state.backoffUntil), now) !== undefined;

/**
 * THE trigger, for every hot-path surface (the statusline, the hook, `ambient
 * --json`): the ONE followed competition to start a refresher for now, or
 * nothing. `scopes`: the main competition first, then each extra saved team's
 * in the file's order; every one in effect, whatever the surface shows, so no
 * two surfaces choose differently. One refresher per run, whatever is due. In
 * this order, each step asked only when the one before left something to start:
 *   1. what is due, and a throttle still running, from the snapshots already
 *      read;
 *   2. the lock: never while a refresher is running;
 *   3. one with no snapshot is passed over while its attempt record says the
 *      last attempt is too recent (a snapshot nobody can read looks like none
 *      on every tick; a readable one never opens the record);
 *   4. of two or more, the one that has waited longest since its last turn
 *      (`readTurns`: a refresher spends it when it takes its lock) or its last
 *      live read, whichever is the later; never either, first; equal, the order
 *      of `scopes`. A turn is spent whatever the refresher then met (a refusal,
 *      its death, a file that cannot be written), so none has two while another
 *      that is due waits, however far apart the runs are;
 *   5. LAST the throttle of EVERY followed competition, in its snapshot or its
 *      note: the provider is one host, so a backoff met for one holds them all.
 * No network.
 */
export function refreshTarget(now: number, scopes: readonly RefreshScope[], source = 'espn'): string | undefined {
  const due = scopes.filter((scope) => scopeDue(now, scope, source));
  if (due.length === 0 || scopes.some((scope) => heldInMemory(scope, now)) || isLockFresh(now)) return undefined;
  const ready = due.filter(({ competition, state }) => !!state || attemptDue(readAttemptRecord(source, competition, now), now));
  const turns = ready.length > 1 ? readTurns(source) : {};
  const waited = ({ competition, state }: RefreshScope): number => Math.min(stampAgeMs(turns[competition], now), ageMs(state, now));
  const next = ready.reduce<RefreshScope | undefined>((first, scope) => (first && waited(first) >= waited(scope) ? first : scope), undefined);
  if (!next || scopes.some(({ competition, state }) => backoffInEffect(state, source, competition, now) !== undefined)) return undefined;
  return next.competition;
}

/**
 * For a refresher: whether the snapshot or the note of any of the other
 * followed competitions holds a throttle. The provider is one host.
 */
function heldBeside(source: string, beside: readonly string[], at: number): boolean {
  return beside.some((competition) => backoffInEffect(undefined, source, competition, at) !== undefined);
}

/**
 * {@link refreshTarget}, then the start. The refresher is told of the other
 * followed competitions: it writes down its turn among them, and asks their
 * throttles again under its lock (one can be refused between this choice and
 * the child's first step).
 */
export function startRefresh(now: number, scopes: readonly RefreshScope[], source: string): void {
  const target = refreshTarget(now, scopes, source);
  if (target === undefined) return;
  spawnRefresh(source, target, scopes.map(({ competition }) => competition).filter((competition) => competition !== target));
}

/** {@link refreshTarget} for one competition followed alone: whether to start its refresher now. */
export function refreshWanted(
  now: number,
  state: CacheState | undefined,
  competition: string,
  source = 'espn',
): boolean {
  return refreshTarget(now, [{ competition, state }], source) !== undefined;
}

/**
 * Fire-and-forget a detached refresher process. Returns immediately; the child
 * outlives this process and writes the cache for the next render.
 */
export function spawnRefresh(source: string, competition: string, beside: readonly string[] = []): void {
  try {
    const entry = process.argv[1];
    if (!entry) return;
    const told = beside.length > 0 ? ['--beside', beside.join(',')] : [];
    const child = spawn(process.execPath, [entry, '_refresh', '--source', source, ...told], {
      detached: true,
      stdio: 'ignore',
      // The child resolves its competition at ITS edge, from its environment.
      // Hand it the one this process already resolved, so the refresher writes
      // the cache the statusline that spawned it will read — whatever source
      // (flag, environment, later a saved choice) the parent's selection had.
      env: { ...process.env, CLAUDINHO_COMPETITION: competition },
      // Windows: a detached child gets its own console window without this —
      // the statusline would flash one every ~12–15s during live matches.
      windowsHide: true,
    });
    child.unref();
  } catch {
    /* best effort — never break the hot path */
  }
}
