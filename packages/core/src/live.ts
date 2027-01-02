/**
 * Shared live-data access: the static bundled schedule is the base truth; live
 * provider state is merged over it by match id. Used by every client (CLI, MCP,
 * notifier) so the overlay logic lives in exactly one place.
 */
import { EspnAdapter, ProviderError } from './adapters/espn';
import { fetchMeta } from './adapters/meta';
import type { ProviderAdapter } from './adapters/types';
import { byKickoff, isFinished, isLive } from './normalize';
import {
  allFixtures,
  fixturesByGroup,
  fixturesByTeam,
  IN_PLAY_HOLD_MS,
  isKnockoutStage,
  LIVE_WINDOW_MS,
  nextFixtureForTeam,
  isUpcoming,
} from './schedule';
import { rosterAtZero, type GroupStandings } from './standings';
import { localDate, shiftUtcDate } from './time';
import type { Match, SeasonInfo, Stage, Team } from './types';
import { isPlaceholderSide } from './bracket/placeholders';
import { buildBracketView } from './bracket/resolve';
import { loadBracketTopology } from './bracket/topology';
import type { BracketResult, BracketView } from './bracket/types';

import { bracketCapability, bundleApplies, standingsShapeOf, standingsTablesOf, teamKind } from './competition';
import { contradicted, resolveClub, rosterFor, teamLists } from './teams';
import { takeBounded } from './trust/bounded';
import { LEAGUE_TABLE_KEY } from './trust/espn';
import { agreedSeason } from './trust/season';
import { isTeam, sealTeam } from './trust/match';
import { humanLabel } from './trust/roles';
import type { Pin } from './userConfig';
import { SCHEDULE_AHEAD_DAYS, SCHEDULE_LOOKBACK_DAYS } from './span';
import { type BetweenEditions, partialOfRead } from './verdict';

/** Provider names {@link makeAdapter} can construct (the CLI validates against this). */
export const KNOWN_SOURCES = ['espn'] as const;

/**
 * Whether a source names a provider {@link makeAdapter} can construct: THE
 * question for every caller that must not ask a provider it does not name (a
 * command's precheck, the refresher, the trigger that starts one).
 */
export function isKnownSource(source: string): boolean {
  return (KNOWN_SOURCES as readonly string[]).includes(source);
}

export interface AdapterOptions {
  /**
   * The competition the adapter will fetch. REQUIRED: the caller is the edge
   * that resolved it (see `resolveCompetition`), and an adapter that picked a
   * default here would be a second place where the competition is decided.
   */
  competition: string;
  /**
   * Enrich group-stage fixtures with their group letter (one extra standings
   * request per poll). Default on; the statusline refresher turns it off because
   * it never renders group letters.
   */
  enrichGroups?: boolean;
  /** Clock, injectable for tests; drives the provider cooldown window. */
  now?: () => number;
}

/**
 * Construct a provider adapter for a `--source` name (default: espn). An
 * unknown source FAILS LOUD instead of silently running ESPN — `--source foo`
 * previously no-op'd, which lied about what the flag did (attribution stayed
 * honest, but the advertised knob did nothing).
 */
export function makeAdapter(source: string, opts: AdapterOptions): ProviderAdapter {
  switch (source) {
    case 'espn':
      return new EspnAdapter({
        competition: opts.competition,
        enrichGroups: opts.enrichGroups,
        now: opts.now,
      });
    default:
      throw new Error(
        `Unknown data source "${source}" (available: ${KNOWN_SOURCES.join(', ')})`,
      );
  }
}

/**
 * Merge live matches over a base set by id. Live entries replace base entries
 * with the same id; unknown ids are appended.
 */
export function mergeLive(base: Match[], live: Match[]): Match[] {
  const byId = new Map(base.map((m) => [m.id, m]));
  for (const m of live) byId.set(m.id, m);
  return [...byId.values()];
}

export interface LiveResult {
  matches: Match[];
  /** True when the provider call failed and we fell back to static data. */
  degraded: boolean;
  /**
   * The live-data provider that served this result (e.g. "espn"), for
   * attribution. Absent when `degraded` — the bundled static schedule, served
   * by no live provider, must not be attributed to one.
   */
  source?: string;
  /**
   * The season the provider reported for the response behind this result.
   * Absent when the provider stated none or the fetch failed, and for a live
   * read at a season turn, whose days state two. A fact about THIS result:
   * `today 2024-06-14` reports the season of that day.
   */
  season?: SeasonInfo;
  /**
   * The read says its competition is between editions (see
   * {@link betweenEditionsOf}): a replacement verdict. The live read's
   * `matches` is then empty (it keeps the matches in play); the dated read
   * keeps the window's records, and states it only when the asked local date
   * holds none of them. Never stated on the bundled competition.
   */
  betweenEditions?: BetweenEditions;
  /**
   * The read behind the result said it was not whole (see
   * `VerdictSource.partial`): the provider sent records the result does not
   * hold. `omitted` is how many, when the read knew it. Absent for a whole
   * read, for an adapter that said nothing about its answer, and for a failed
   * read (which is `degraded`).
   */
  partial?: { omitted?: number };
  /**
   * The dated read only: the bundled skeleton was merged under the provider's
   * records (the bundled competition, and no season stated or the bundle's
   * own). The day's list is then the bundle's, whole, and a fixture whose
   * record was left out shows without its live state; without it, a record
   * left out is simply absent. Request-local: never written to a cache.
   */
  skeleton?: true;
  /**
   * The dated read only, when it succeeded: the ids of the records the
   * provider's window held (what the overlay served). A surface compares it
   * with the fixtures it displays (see `dayAttribution`). Request-local: never
   * written to a cache.
   */
  served?: readonly string[];
}

/**
 * The clock a read counts by when its caller gave none: the adapter's read
 * clock (`ProviderAdapter.now`, the one its reads and its cooldown count by; a
 * test injects it there), else the wall clock.
 */
function clockOf(adapter: ProviderAdapter): Date {
  return new Date(adapter.now?.() ?? Date.now());
}

/**
 * THE clock of a request: the one its caller gave (a test's, a command's
 * context), else the adapter's read clock ({@link clockOf}: the clock the
 * adapter's reads and its cooldown count by, the wall clock in production).
 * A surface reads it ONCE per request, after resolving its adapter, and hands
 * it to every read and every rendering of the request, so a lookup and a
 * countdown in one answer agree on "now".
 */
export function requestClock(adapter: ProviderAdapter, given?: Date): Date {
  return given ?? clockOf(adapter);
}

/**
 * The provider's calendar day (`YYYY-MM-DD`) for an instant; the UTC day when
 * the adapter states none; '' for an instant that is not one (it files under
 * no day).
 */
function providerDayOf(adapter: ProviderAdapter, instant: Date): string {
  if (Number.isNaN(instant.getTime())) return '';
  return adapter.bucketDay?.(instant) || instant.toISOString().slice(0, 10);
}

/**
 * BETWEEN EDITIONS: the one rule, for every read that can state it (the dated
 * read, the live read, `next` and `match` off the bundle, each from the read
 * it actually made). Stated exactly when:
 *   (a) the read succeeded and said it was WHOLE (an incomplete read may have
 *       left out the very record that contradicts it);
 *   (b) its season states an end date, which a composed season keeps only
 *       when every stating response stated the same one (`agreedSeason`);
 *   (c) the provider's day of that end date is STRICTLY before the day asked
 *       (the end day itself is still the edition's). That day is what is
 *       stated (`ended`). It is the provider's STATED season end, an
 *       administrative date, not the last match: on the real feed the World
 *       Cup's slug states Dec 31 and league seasons follow each other, so the
 *       sentence is said where the provider says a season ended and no next
 *       one has started;
 *   (d) the surface has nothing to present. Nothing in the whole read, before
 *       the surface's own filter, is scheduled or in play (a fixture of ANY
 *       club still to be played means the competition is not between
 *       editions). For the live read, `next` and `match`, a finished,
 *       cancelled or postponed record (the previous final, inside the
 *       lookback) does not block it: it is neither current nor their answer.
 *       For the DATED read the body is the asked LOCAL date's records (`onDate`,
 *       the viewer's zone): any record on that date, a finished result
 *       included, is that day's body and blocks it. So a UTC viewer asking the
 *       final's UTC date (the day after the provider's end day) sees the final,
 *       and the day after says "between editions".
 * A verdict about a RESPONSE, not a competition: the day a dormant slug states
 * its next edition, it stops being said. Never on the bundled competition,
 * whose edition the bundle decides.
 */
function betweenEditionsOf(
  adapter: ProviderAdapter,
  read: { readonly complete?: boolean; readonly season?: SeasonInfo } | undefined,
  records: readonly Match[],
  dayAsked: string,
  onDate: readonly Match[] = [],
): BetweenEditions | undefined {
  if (bundleApplies(adapter.competition)) return undefined;
  if (onDate.length > 0) return undefined;
  if (read?.complete !== true) return undefined;
  const endDate = read.season?.endDate;
  if (!endDate) return undefined;
  // The provider's END DAY: what the rule decides on, and what is stated (an
  // instant at 03:59Z on Oct 9 is the provider's Oct 8).
  const ended = providerDayOf(adapter, new Date(endDate));
  if (!ended) return undefined;
  if (!(ended < dayAsked)) return undefined;
  if (records.some((m) => m.status === 'SCHEDULED' || isLive(m.status))) return undefined;
  const label = read.season?.label;
  return label ? { ended, label } : { ended };
}

/** Human label for a live-data provider name (attribution). Text only. */
export function liveSourceLabel(source: string): string {
  const known: Record<string, string> = { espn: 'ESPN' };
  return known[source] ?? source.charAt(0).toUpperCase() + source.slice(1);
}

/**
 * Matches for a date, preferring live provider data, falling back to the static
 * schedule on any provider/network error (graceful degradation).
 *
 * Off the bundled competition there is no skeleton to merge, so the window is
 * asked ACROSS a season turn, as the live read asks it: on a turn day its
 * three days state two seasons, the records are served as they are, each on
 * its own day, and the result states no season. On the bundle it is asked
 * strictly: two seasons there would let the skeleton merge over another
 * edition's day, and the refusal protects it. Off the bundle a read whose
 * edition ended before the asked date, with nothing current in it and NOTHING
 * on the asked local date, says "between editions" ({@link betweenEditionsOf});
 * a date on or before the end day is a historical question, answered as asked.
 * `matches` is the window's records in every case: the surface files them by
 * the viewer's date.
 *
 * The result also says what it is made of: `partial` when the window said it
 * was not whole (the count when it knew it), `skeleton` when the bundled
 * schedule was merged under the records, and `served`, the ids the window
 * held. The last two are request-local: a surface reads them to attribute the
 * day it displays (`dayAttribution`) and to say what an empty day means.
 *
 * `tz` is the viewer's zone, the one the surface files the records by (pass
 * the same effective zone: `resolveTz`). A caller that names none asks in the
 * provider's zone, the days the window is counted in.
 */
export async function getMatchesForDate(
  adapter: ProviderAdapter,
  dateISO: string,
  tz?: string,
): Promise<LiveResult> {
  const day = dateISO.slice(0, 10);
  const merges = bundleApplies(adapter.competition);
  try {
    // A local calendar day can straddle two adjacent UTC dates (a 01:00Z
    // kickoff is the previous evening in the Americas). Callers group by the
    // *local* date, so ask for a ±1-day window (the adapter composes it: the
    // provider refuses date ranges) and merge by id. Asking only for `day`
    // would leave a boundary match showing from the static schedule with no
    // live score.
    const live = adapter.fetchWindow
      ? merges
        ? await adapter.fetchWindow(shiftUtcDate(day, -1), shiftUtcDate(day, 1))
        : await adapter.fetchWindow(shiftUtcDate(day, -1), shiftUtcDate(day, 1), { acrossSeasons: true })
      : await adapter.fetchByDate(day);
    const meta = fetchMeta(live);
    const season = meta?.season;
    // The asked local date's records: what the surface will present as the day.
    const onDate = live.filter(
      (m) => (tz ? localDate(m.kickoff, tz) : providerDayOf(adapter, new Date(m.kickoff))) === day,
    );
    const between = betweenEditionsOf(adapter, meta, live, day, onDate);
    // The skeleton is merged ONLY when it is this competition's schedule AND
    // this response's edition; otherwise the day is whatever the provider
    // served, and nothing else (A03). The result says which (`skeleton`): on a
    // read that was not whole, a merged day is still whole (a fixture whose
    // record was left out shows without its live state), and an unmerged one
    // simply lacks the record.
    const merged = bundleApplies(adapter.competition, season);
    return {
      matches: mergeLive(merged ? allFixtures() : [], live),
      degraded: false,
      source: adapter.name,
      ...(season ? { season } : {}),
      ...(between ? { betweenEditions: between } : {}),
      ...partialOfRead(meta),
      ...(merged ? { skeleton: true as const } : {}),
      // What the overlay held, for the day's attribution (`dayAttribution`).
      served: live.map((m) => m.id),
    };
  } catch {
    // No provider answer: nothing reported a season, so the bundle stays what
    // it is — the edition it was built from.
    const merged = bundleApplies(adapter.competition);
    return { matches: merged ? allFixtures() : [], degraded: true, ...(merged ? { skeleton: true as const } : {}) };
  }
}

export interface StandingsResult {
  /** The tables, sorted by key (`A`, `A1`, `A-B`, `LEAGUE`, or a written one); each table's rows in standings order. */
  tables: GroupStandings[];
  /** True when no authoritative table was available; tables may be a static roster or empty. */
  degraded: boolean;
  /** Provider that served the authoritative result, including an empty one (absent when degraded). */
  source?: string;
  /**
   * The verdict of an ALL-TABLES read whose provider sent a table that could
   * not be read: `tables` holds the ones that were, and is not the whole
   * competition. Never set on a keyed read: a table that was found was read
   * (it says `partial` itself if rows are missing), and one that was not found
   * is `degraded`, not "no such group", while a table may be missing or when
   * the competition writes that key down.
   */
  incomplete?: true;
  /** The competition is written down as having no table (`STANDINGS_SHAPE` `none`): nothing was asked. */
  inapplicable?: true;
  /** Beside `inapplicable`: what it is said of, for its sentence (core `verdictNotice`). */
  capability?: 'standings';
}

/**
 * Whether a competition is WRITTEN DOWN as having the table of this key, now: a
 * named one, or a league's one table. Groups are drawn, not written: a letter
 * nobody sent may be a group that does not exist. A league that plays a stage
 * in groups writes both forms and is served one at a time: once the other is,
 * every table of it (`served`), this one is not being played, and is no table.
 */
function writesTable(competition: string, key: string, served: readonly GroupStandings[]): boolean {
  const written = Object.values(standingsTablesOf(competition) ?? {});
  if (standingsShapeOf(competition) !== 'league') return written.includes(key);
  if (key !== LEAGUE_TABLE_KEY && !written.includes(key)) return false;
  const other = key === LEAGUE_TABLE_KEY ? written : [LEAGUE_TABLE_KEY];
  return other.length === 0 || !other.every((k) => served.some((t) => t.group === k));
}

/**
 * Authoritative group tables, preferring the provider's cumulative standings and
 * FAILING CLOSED when none is available. An adapter with explicit bundled-
 * roster compatibility may use the roster-at-zero; otherwise it returns an
 * empty degraded result because expected group letters alone do not prove the
 * bundle belongs to the same competition.
 *
 * Deliberately does NOT compute a table from a live-match window: that silently
 * drops earlier matchdays and reports a wrong, partial table (e.g. all-zeros for
 * a group not playing today) — the bug this replaced. A degraded roster is
 * explicitly zeroed; a confidently-wrong table is the failure mode we refuse.
 *
 * Read `inapplicable` first (below): without it, an empty `tables` with
 * `degraded: false` means either the fetch succeeded but
 * the asked-for group wasn't in it, or the group is definitively outside the
 * adapter's declared scope (caller renders "no such group"). A group declared
 * in that expected scope but omitted from a partial
 * provider result takes the degraded fallback instead of rendering as an
 * authoritative empty table. An aggregate read also falls back when any group
 * in that scope is absent; one result-level verdict cannot honestly describe a
 * mix of live tables and static roster tables. Transport failure without
 * explicit bundled-roster compatibility stays empty and degraded; it must
 * never borrow the bundled World Cup roster.
 *
 * `group` is a table KEY (`A`, `A1`, `A-B`, `LEAGUE`, or one written down for its
 * name), matched in any case.
 *
 * A competition written down as having no table answers `inapplicable` for any
 * key, with no request and no attribution, as `getBracket` does for a league
 * with no bracket: the fact is ours, not an answer of the provider's.
 *
 * Two different things can be "not whole". A table whose rows were refused is
 * `partial` (on the table). A provider result from which a whole TABLE is
 * missing has an incomplete inventory (`fetchMeta`), and what that means
 * depends on what was asked:
 *   - with an expected scope, the scope decides, as above (and a table outside
 *     it is not shown);
 *   - without one, an all-tables read returns the tables that were read and
 *     says `incomplete` (when NO table was read it is `degraded`: there is
 *     nothing to qualify); a keyed read returns the table if it was read, and
 *     is `degraded` if it was not: the missing table may be the one asked for.
 * An EMPTY list is whole (no table is served yet): an all-tables read is empty
 * and healthy, and a keyed one is "no such table" only for a key the
 * competition does not write down ({@link writesTable}).
 */
export async function getStandings(
  adapter: ProviderAdapter,
  group?: string,
): Promise<StandingsResult> {
  if (standingsShapeOf(adapter.competition) === 'none') {
    return { tables: [], degraded: false, inapplicable: true, capability: 'standings' };
  }
  const want = group?.toUpperCase();
  const expected = adapter.expectedStandingsGroups;
  if (want && expected && !expected.includes(want)) {
    return { tables: [], degraded: false };
  }
  if (adapter.fetchStandings) {
    try {
      const all = await adapter.fetchStandings();
      // With an expected scope a table outside it is not this competition's.
      const inScope = expected ? all.filter((t) => expected.includes(t.group)) : all;
      const tables = (want ? inScope.filter((t) => t.group === want) : [...inScope]).sort((a, b) =>
        a.group.localeCompare(b.group),
      );
      if (expected) {
        const availableGroups = new Set(tables.map((table) => table.group));
        const expectedGroupWasOmitted = want
          ? expected.includes(want) && tables.length === 0
          : expected.some((group) => !availableGroups.has(group));
        if (!expectedGroupWasOmitted) {
          return { tables, degraded: false, source: adapter.name };
        }
      } else {
        const inventoryComplete = fetchMeta(all)?.inventoryComplete !== false;
        // What was read is returned: every table with the verdict that some
        // are missing, or the one table that was asked for (no verdict about
        // the batch: it was read, and says `partial` itself if rows are
        // missing). NOTHING read while a table is missing is neither "no such
        // group" nor an empty answer that says it is not whole: it is
        // unavailable, for any adapter, and takes the fallback below. So is a
        // table the competition writes down, whatever the provider sent: it
        // exists, and it was not served (`writesTable` says when it does not).
        const unserved = want !== undefined && tables.length === 0 && writesTable(adapter.competition, want, all);
        if (!unserved && (tables.length > 0 || inventoryComplete)) {
          return {
            tables,
            degraded: false,
            source: adapter.name,
            ...(!want && !inventoryComplete ? { incomplete: true as const } : {}),
          };
        }
      }
    } catch {
      // fall through to the degraded fallback
    }
  }
  const fallbackGroups = adapter.standingsFallbackGroups;
  const letters = fallbackGroups
    ? want
      ? fallbackGroups.includes(want)
        ? [want]
        : []
      : [...new Set(fallbackGroups)].sort((a, b) => a.localeCompare(b))
    : [];
  const tables = letters
    .map((g) => ({ group: g, rows: rosterAtZero(fixturesByGroup(g)) }))
    .filter((t) => t.rows.length > 0);
  return { tables, degraded: true };
}

/**
 * Knockout-phase UTC window for a single live overlay fetch (first knockout
 * kickoff through the final), DERIVED from the bundled schedule — never a
 * hardcoded calendar. This keeps the `CLAUDINHO_COMPETITION` repurposing seam
 * honest (a future bundle for another tournament resolves its own window) and
 * can't rot after this tournament ends. For the 2026 bundle it derives to
 * exactly the former literals (20260628–20260719); a parity test pins that.
 * `null` when the bundle has no knockout fixtures — callers skip the overlay.
 */
let knockoutWindowMemo: { start: string; end: string } | null | undefined;
export function knockoutWindow(): { start: string; end: string } | null {
  if (knockoutWindowMemo === undefined) knockoutWindowMemo = knockoutWindowOf(allFixtures());
  return knockoutWindowMemo;
}

/** The rule behind `knockoutWindow`, over the fixtures given: the earliest to the latest knockout UTC day. */
export function knockoutWindowOf(fixtures: readonly Match[]): { start: string; end: string } | null {
  const days = fixtures
    .filter((m) => isKnockoutStage(m.stage))
    .map((m) => m.kickoff.slice(0, 10).replace(/-/g, ''))
    .filter((d) => d.length === 8);
  // YYYYMMDD strings: the default sort orders them as dates (Math.min/max would turn them into numbers).
  const sorted = [...days].sort();
  const start = sorted[0];
  const end = sorted[sorted.length - 1];
  return start !== undefined && end !== undefined ? { start, end } : null;
}

/**
 * Knockout bracket with hybrid slot resolution: confirmed FT winners/losers from
 * the live overlay; group slots project from live standings once a group has started.
 */
export async function getBracket(
  adapter: ProviderAdapter,
  opts: { stage?: Stage; lang?: string } = {},
): Promise<BracketResult> {
  // A capability with three values (see `bracketCapability`). Off the bundle
  // there is no topology, no fetch and no attribution either way; what differs
  // is what the reader is told. A league season with no knockout tie of its
  // own HAS no bracket (`inapplicable`); any other competition may have one we
  // do not offer yet (`unsupported`, audit A03).
  const capability = bracketCapability(adapter.competition);
  if (capability === 'inapplicable') {
    const view: BracketView = { stages: [], degraded: false, standingsDegraded: false, inapplicable: true };
    return { view, degraded: false, standingsDegraded: false, inapplicable: true };
  }
  if (capability === 'unsupported') {
    const view: BracketView = { stages: [], degraded: false, standingsDegraded: false, unsupported: true };
    return { view, degraded: false, standingsDegraded: false, unsupported: true };
  }
  const topology = loadBracketTopology();
  const base = allFixtures().filter((m) => isKnockoutStage(m.stage));

  let matches = base;
  let liveDegraded = true;
  let source: string | undefined;
  /** The window's own verdict on its answer, when it said the answer was not whole. */
  let partial: { partial?: { omitted?: number } } = {};

  // No window capability (or no window) means no overlay fetch happened, so
  // the result is degraded and attributes no provider — the bundled skeleton
  // is not a successful fetch (audit A06; mirrors getKnockoutFixtures).
  const win = knockoutWindow();
  if (adapter.fetchWindow && win) {
    try {
      const live = await adapter.fetchWindow(win.start, win.end);
      matches = mergeLive(base, live);
      liveDegraded = false;
      source = adapter.name;
      partial = partialOfRead(fetchMeta(live));
    } catch {
      // static skeleton only
    }
  }

  const standings = await getStandings(adapter);
  // Standings can attribute a bracket whose overlay is missing ONLY when they
  // actually served a table the group slots project from. A successful but
  // EMPTY read contributed no bracket fact, so it names no provider — otherwise
  // "structure only" and "Live data: ESPN" print together (review P2, A06).
  if (!source && !standings.degraded && standings.source && standings.tables.length > 0) {
    source = standings.source;
  }

  const view = buildBracketView(
    topology,
    matches,
    standings.tables,
    standings.degraded,
    liveDegraded,
    opts.stage,
    opts.lang,
  );
  if (source) view.source = source;

  return {
    view,
    degraded: liveDegraded,
    standingsDegraded: standings.degraded,
    source,
    // The ties that were read are in the view; the verdict says the window
    // held more than that. Never `degraded`: the read succeeded.
    ...partial,
  };
}


export interface MatchByIdResult {
  match?: Match;
  degraded: boolean;
  /**
   * The provider this answer credits. On the bundle: only when the overlay
   * held the match shown. Off it: whenever the schedule was read from the
   * provider (discovery), with a match to show or not; also beside
   * `earlierRecord`, whose record the provider served. Absent when discovery
   * failed.
   */
  source?: string;
  /** Off the bundle a fixture list to look an id up in does not exist yet (audit A03). */
  unsupported?: true;
  /**
   * Off the bundle: the span searched for an id that a WHOLE read did not
   * hold, in the provider's calendar days (`YYYY-MM-DD`, discovery's span:
   * yesterday to 14 days ahead). "Not found in this window" is not "no such
   * match": a plain field of the answer, not a verdict.
   */
  window?: { from: string; to: string };
  /**
   * The read behind the answer was not whole (see `VerdictSource.partial`):
   * an absent id is then not known to be absent, and a found record's refresh
   * left a record out.
   */
  partial?: { omitted?: number };
  /** The read's edition ended and nothing in it is current (a replacement verdict). */
  betweenEditions?: BetweenEditions;
  /**
   * On the bundle, when the read succeeded: the ids of the records its window
   * held (what the overlay served), as the dated read states them. A shown
   * match not among them is the bundled schedule's row, its live state
   * unconfirmed: the surfaces say so through the day's rule
   * (`dayAttribution`). Request-local: never written to a cache. Not a verdict.
   */
  served?: readonly string[];
  /**
   * Off the bundle, with `degraded`: `match` is the provider's own EARLIER
   * record (read by discovery in this command), whose state could not be
   * refreshed: the refresh failed, or did not hold it. Not the bundled
   * schedule, which is what a degraded match is on the bundle. Says which
   * not-live sentence a surface prints; not a verdict.
   */
  earlierRecord?: true;
}

/**
 * Extra slack past the static live window for team-query candidate selection:
 * a knockout match in extra time + penalties runs to ~kickoff + 180 min, well
 * past LIVE_WINDOW_MS (140). The slack only widens which fixture we *check*
 * with a live overlay — the overlay's status, not the clock, then decides.
 */
const EXTRA_TIME_SLACK_MS = 60 * 60_000;

/**
 * The fixture a team-scoped MARKET query should be about, live-confirmed.
 * Static window math alone fails twice at the edges: a match in extra time
 * (now > kickoff + 140min, still LIVE) would be skipped for next week's
 * fixture, and a just-finished match (inside the window, already FT) would be
 * selected over the next one. So: pick the in-window candidate using a widened
 * window, overlay live state, and fall through to the next fixture when the
 * overlay says the candidate is finished. Degraded fetches keep the static
 * candidate (fail-closed: the market-relevance gate then errs toward showing
 * nothing rather than something wrong).
 */
export async function marketFixtureForTeam(
  adapter: ProviderAdapter,
  code: string,
  now: Date = new Date(),
): Promise<MatchByIdResult> {
  if (!bundleApplies(adapter.competition)) return { match: undefined, degraded: false, unsupported: true };
  const nowMs = now.getTime();
  // Overlay the live knockout window so a knockout team's fixtures RESOLVE — the
  // bundle's KO slots are 🏳️ placeholders, so a purely static lookup answers "no
  // upcoming fixture" for a team past its group stage (same root cause as
  // getNextFixtureForTeam). Fail closed to the static skeleton on a provider error.
  let fixtures = allFixtures();
  // No window capability (or no window) means the knockout overlay was never
  // fetched: a knockout tie may be unresolvable and the skeleton is not a
  // successful fetch — the same rule as getBracket/getNextFixtureForTeam
  // (audit A06, sibling found by the call-site sweep).
  let overlayFailed = false;
  /** The knockout window's verdict on its answer (nothing when it was whole, said nothing, or failed). */
  let windowRead: { partial?: { omitted?: number } } = {};
  const win = knockoutWindow();
  if (adapter.fetchWindow && win) {
    try {
      const live = await adapter.fetchWindow(win.start, win.end);
      fixtures = mergeLive(fixtures, live);
      windowRead = partialOfRead(fetchMeta(live));
    } catch {
      overlayFailed = true; // KO overlay unavailable — a knockout tie may be unresolvable
    }
  } else {
    overlayFailed = true;
  }
  const candidate = fixturesByTeam(code, fixtures).find((m) => {
    const k = Date.parse(m.kickoff);
    return nowMs >= k && nowMs <= k + LIVE_WINDOW_MS + EXTRA_TIME_SLACK_MS;
  });
  /** The candidate's own-day refresh's verdict, when one was made. */
  let refreshRead: { partial?: { omitted?: number } } = {};
  if (candidate) {
    // The refresh's verdict is merged with the window's below; what it served
    // describes the refresh alone, not the market answer, and is not kept.
    const { partial, served: _served, ...r } = await getMatchById(adapter, candidate.id, now);
    refreshRead = partial ? { partial } : {};
    // A second read that fails hands back the BUNDLED fixture, which for a
    // knockout tie is a placeholder. The candidate came from the overlay that
    // did answer: keep it, and keep the failure's `degraded`.
    const m = r.degraded ? candidate : (r.match ?? candidate);
    if (!isFinished(m.status)) return { ...r, match: m, ...bothReads(windowRead, refreshRead) };
    // Confirmed finished → the team's market story has moved on.
  }
  const next = nextFixtureForTeam(code, { from: now, fixtures });
  // When the overlay fetch failed the static skeleton can't resolve a knockout
  // tie, so flag degraded — lets a caller say "feed unavailable" rather than the
  // misleading "no upcoming fixture" for a team past its group stage. Whatever
  // is returned, the reads it was chosen from say whether they were whole.
  return { match: next, degraded: overlayFailed, ...bothReads(windowRead, refreshRead) };
}

/**
 * The `partial` verdict of an answer chosen from two reads (the knockout
 * window, then a candidate's own day): stated when EITHER read stated it.
 * The counts are SUMMED, over the responses, like the window's own count (a
 * fixture in two parts counts its second copy): a record both reads refused
 * counts in each. An upper bound on the records left out, never a lower one
 * (the larger of the two under-counted when the reads refused different
 * records). Stated with no count when a read that stated the verdict did not
 * know its count. A read that failed, was whole, or said nothing contributes
 * nothing.
 */
function bothReads(
  ...reads: ReadonlyArray<{ partial?: { omitted?: number } }>
): { partial?: { omitted?: number } } {
  const stated = reads.flatMap((r) => (r.partial ? [r.partial] : []));
  if (stated.length === 0) return {};
  let omitted: number | undefined = 0;
  for (const p of stated) omitted = omitted === undefined || p.omitted === undefined ? undefined : omitted + p.omitted;
  return partialOfRead({ complete: false, omitted });
}

export interface NextFixtureResult {
  fixture?: Match;
  /** True when the live overlay fetch failed and only the static skeleton was used. */
  degraded: boolean;
  /**
   * The provider this answer credits (absent when degraded). On the bundle:
   * only when the live overlay served the fixture shown. Off it: whenever the
   * schedule was read from the provider (discovery), with a fixture to show or
   * not; absent too when nothing was asked (a pin no team can be built from).
   */
  source?: string;
  /** Off the bundle "next" is built on a schedule we do not have yet (audit A03). */
  unsupported?: true;
  /**
   * Off the bundle: the query as asked, bounded as a label. What the answer's
   * sentences name when no team was resolved.
   */
  query?: string;
  /** Off the bundle: the club the query resolved to (by its provider id). */
  team?: Team;
  /** Off the bundle: two or more clubs matched the query; no fixture is picked. */
  candidates?: Team[];
  /**
   * The roster the competition has holds no team by that name (a replacement
   * verdict): off the bundle the table and the team lists read whole, one of
   * them naming somebody of this edition (the latest season's list), and a whole read of the span; on the World Cup the bundled nations (`nationArg`).
   */
  unknownTeam?: true;
  /** What `unknownTeam` rests on, which its sentence names (see `VerdictSource.rosterEvidence`). */
  rosterEvidence?: 'table' | 'bundle';
  /**
   * Off the bundle: the roster is not known whole (a table or a team list
   * missing or partial, nobody in them for this season, a team with no id in a
   * table or a fixture, a fixture and the roster disagreeing about a team, or
   * no answer), and the query matched no club, or only one with no
   * id, or only by a code or a fuzzy name that the unknown rest may share. (No
   * table, and lists read whole: a query that matched no club
   * answers the horizon, or `partial` when the span was not read whole.) A replacement verdict, not an outage: the provider
   * answered.
   */
  rosterIncomplete?: true;
  /**
   * Off the bundle: a WHOLE read of the span (yesterday to 14 provider days ahead)
   * held no match that can be the club's next. The days ahead: a plain field
   * of the answer, whose sentence is the empty body's own text, never a verdict.
   */
  horizon?: { days: number };
  /** Off the bundle: the read's edition ended and nothing in it is current (a replacement verdict). */
  betweenEditions?: BetweenEditions;
  /** Off the bundle: the season the discovery stated, when it stated one. */
  season?: SeasonInfo;
  /**
   * The knockout window said its answer was not whole: a record it was sent
   * is not in it (see `VerdictSource.partial`). `fixture` is still what was
   * read; a team whose tie was the record left out has none, and that is not
   * "eliminated". Absent when the window was whole, failed, or said nothing.
   */
  partial?: { omitted?: number };
}

/**
 * A team's next UPCOMING fixture, LIVE-RESOLVED across the knockout phase.
 *
 * The bundled schedule's knockout slots are resultless placeholders (home/away
 * are slot refs like "Group A winner", never a nation — see
 * {@link sanitizeBundledFixture}), so a purely static lookup goes blind the
 * moment a team's last GROUP game passes: `next MEX` answers "no upcoming
 * fixture" even after ESPN has confirmed Mexico's Round-of-32 tie. Overlay the
 * live knockout window (the SAME window {@link getBracket} asks for) so the
 * merged set carries the resolved nations, then pick the team's next fixture
 * with kickoff ≥ now. (Strictly upcoming — the in-play match is `getLiveMatches`'
 * job, preserving the pre-overlay `next` semantics.)
 *
 * Fails closed: on any provider error it falls back to the static result
 * (`degraded: true`), so a feed outage degrades to "no fixture" rather than
 * inventing one — advancement is never read from the static skeleton.
 */
export async function getNextFixtureForTeam(
  adapter: ProviderAdapter,
  code: string,
  now: Date = new Date(),
): Promise<NextFixtureResult> {
  if (!bundleApplies(adapter.competition)) return nextOffBundle(adapter, code, now);
  const base = allFixtures();
  let matches = base;
  let degraded = true;
  let liveById: Set<string> | undefined;
  let partial: { partial?: { omitted?: number } } = {};
  // Without a window capability nothing was fetched: stay degraded, attribute
  // nothing (audit A06; mirrors getKnockoutFixtures).
  const win = knockoutWindow();
  if (adapter.fetchWindow && win) {
    try {
      const live = await adapter.fetchWindow(win.start, win.end);
      matches = mergeLive(base, live);
      degraded = false;
      liveById = new Set(live.map((m) => m.id));
      partial = partialOfRead(fetchMeta(live));
    } catch {
      // Static skeleton only — fail closed; never invent a knockout pairing.
    }
  }
  // Strictly the next UPCOMING fixture (kickoff ≥ now), preserving the pre-overlay
  // `next` semantics — the in-play match is `live`'s job, not `next`'s. With a
  // window that was not whole, the tie of a team whose record was left out is
  // the bundle's placeholder, which carries slot codes, never the team's: it
  // is not selected, and the answer is "none read" with the verdict.
  const fixture = nextFixtureForTeam(code, { from: now, fixtures: matches });
  // Attribute the provider only when the live overlay actually served the chosen
  // fixture — a static group game (not in the knockout-window fetch) is not
  // "Live data: ESPN". Mirrors getMatchById's hit-based attribution.
  const source = fixture && liveById?.has(fixture.id) ? adapter.name : undefined;
  return { fixture, degraded, source, ...partial };
}

/**
 * A fixture `next` may answer with: a match in play, or one still scheduled
 * whose kickoff is at most `IN_PLAY_HOLD_MS` behind the request's clock. Past
 * that, a match the provider still lists as not started is one nobody moved
 * on: answering with it would hide the team's real next match. Before it, the
 * kickoff may only be delayed, so it stays.
 */
function canBeNext(m: Match, now: Date): boolean {
  return isLive(m.status) || (m.status === 'SCHEDULED' && !(now.getTime() > Date.parse(m.kickoff) + IN_PLAY_HOLD_MS));
}

/**
 * `next <club>` off the bundled competition, in this order:
 *   1. the schedule ahead (discovery: one or two month requests; ONE read per
 *      command, reused for the clubs its fixtures name and for the fixture). Failed: `degraded`, never "no fixture";
 *   2. between editions, asked of that read BEFORE any club is resolved: a
 *      fixture of ANY club still to be played means it is not;
 *   3. the roster (`rosterFor`, after discovery: the adapter's shared
 *      standings read serves both) and the resolution (`resolveClub`). Only
 *      when that is `unknown` or `unresolved`, or `ambiguous` over a roster not
 *      known whole, the provider's team lists
 *      (`teamLists`: one or two requests) and the resolution ONCE more, over
 *      the table's teams, then the lists', then the fixtures': a team can be in
 *      the competition and in neither its table nor its fixtures ahead. A
 *      fixture's team the first look matched and could not prove, which the
 *      table or the lists contradict (`contradicted`), ends it before: that is
 *      `rosterIncomplete`, whatever the second look would find. Then:
 *      `ambiguous` is the candidates and no fixture; `unknown` is a
 *      replacement verdict; `unresolved` with a table asked for (the table or
 *      a list not read whole, nobody in them for this season, or a row with no id) is the
 *      `rosterIncomplete` verdict, and with no table it is the same verdict
 *      when the query matched a club the read cannot identify, or cannot show
 *      to be the only one (the lists hold nobody of this season), or a list was not read
 *      whole, else a club the read decides about, like a known one;
 *   4. the fixture: the club's earliest by kickoff that is not finished,
 *      cancelled or postponed (in play included, with its score), nor still
 *      scheduled hours after its kickoff (`canBeNext`), selected by
 *      `isTeam` with the resolved team (equal ids decide when both carry one;
 *      a side with another club's id is never this club's fixture);
 *   5. a read that was not whole: the fixture with `partial`, or none with
 *      `partial` and no horizon (none READ is not none);
 *   6. a whole read and none: `horizon`, the span's days ahead.
 * Every answer after step 1 that is not `degraded` rests on that read, so it
 * credits the provider (`source`), with a fixture to show or not.
 */
async function nextOffBundle(adapter: ProviderAdapter, asked: string, now: Date): Promise<NextFixtureResult> {
  const query = humanLabel(asked, 40);
  const named = query ? { query } : {};
  const discovery = await getScheduleAhead(adapter, now);
  if (discovery.degraded) return { degraded: true, ...named };
  const season = discovery.season ? { season: discovery.season } : {};
  // What every answer read from the provider says, whatever it shows.
  const read = { degraded: false, source: adapter.name, ...named, ...season };
  const between = betweenEditionsOf(adapter, discovery, discovery.fixtures, providerDayOf(adapter, now));
  if (between) return { ...read, betweenEditions: between };

  const roster = await rosterFor(adapter);
  let resolution = resolveClub(query, roster, discovery.fixtures);
  let listsWhole = true;
  const unproven = 'unproven' in resolution ? (resolution.unproven ?? []) : [];
  if (resolution.outcome === 'unknown' || resolution.outcome === 'unresolved' || unproven.length > 0) {
    const lists = await teamLists(adapter, discovery);
    listsWhole = lists.complete;
    const teams = [...roster.teams, ...lists.teams];
    // Asked of the teams a FIXTURE names, never of a table's own copy, which the lists may spell another way.
    if (unproven.some((team) => !roster.teams.includes(team) && contradicted(team, teams))) {
      return { ...read, rosterIncomplete: true };
    }
    resolution = resolveClub(
      query,
      { ...roster, teams, complete: roster.complete && listsWhole, listsWhole, current: roster.teams.length > 0 || lists.current },
      discovery.fixtures,
    );
  }
  if (resolution.outcome === 'ambiguous') {
    return { ...read, candidates: resolution.candidates };
  }
  if (resolution.outcome === 'unknown') {
    // "No such team" is claimed only from a WHOLE read: a refused record of an
    // incomplete one may be the club's fixture (a club in no table and on no
    // list). Not whole: the partial empty body, as for a known club with
    // nothing read.
    if (discovery.complete !== true) {
      return { ...read, ...partialOfRead({ complete: false, omitted: discovery.omitted }) };
    }
    return { ...read, unknownTeam: true, rosterEvidence: 'table' };
  }
  if (resolution.outcome === 'unresolved' && roster.tableAsked) {
    // Not knowing is not "no such team": the roster is not known whole.
    // Nor is it an outage: the provider answered (its own verdict).
    return { ...read, rosterIncomplete: true };
  }
  if (resolution.outcome === 'unresolved' && (resolution.unproven || resolution.idless.length > 0 || !listsWhole)) {
    // No table, and a club was matched that is not known to be the only one (the
    // lists hold nobody), or was found with no id, or a list that could name it
    // was not read whole: "no fixture within the span" would be said of a team
    // nobody has identified. Not an outage either, as above.
    return { ...read, rosterIncomplete: true };
  }
  const team = resolution.outcome === 'resolved' ? resolution.team : undefined;
  return teamAhead(adapter, discovery, team, { ...named, ...season }, now);
}

/**
 * Steps 4 to 6 of `next` off the bundle, for a team already resolved (or none):
 * its earliest fixture that can still be next (`canBeNext`) in discovery's span, selected by
 * `isTeam` (equal ids decide when both carry one); `partial` on a read that
 * was not whole (with the fixture if it was read, none READ otherwise);
 * `horizon` on a whole read with none. The provider discovery read is credited
 * on each of them. The one tail of `nextOffBundle` and {@link nextFixtureForPin}.
 */
function teamAhead(
  adapter: ProviderAdapter,
  discovery: ScheduleAheadResult,
  team: Team | undefined,
  said: Pick<NextFixtureResult, 'query' | 'season'>,
  now: Date,
): NextFixtureResult {
  const fixture = team
    ? discovery.fixtures.find((m) => canBeNext(m, now) && (isTeam(m.home, team) || isTeam(m.away, team)))
    : undefined;
  const whole = discovery.complete === true;
  return {
    degraded: false,
    source: adapter.name,
    ...(said.query !== undefined ? { query: said.query } : {}),
    ...(team ? { team } : {}),
    ...(said.season !== undefined ? { season: said.season } : {}),
    ...(fixture ? { fixture } : {}),
    ...(whole ? {} : partialOfRead({ complete: false, omitted: discovery.omitted })),
    ...(whole && !fixture ? { horizon: { days: SCHEDULE_AHEAD_DAYS } } : {}),
  };
}

/**
 * The next fixture of a SAVED team (`claudinho follow <alias> --team <name>`):
 * a team already resolved when it was saved, so it is never resolved again.
 *
 * Off the bundle: discovery's span as `next <club>` reads it (the same month
 * requests, the same between-editions question first), and the fixture
 * selected by `isTeam` with the pin (an id on both decides: a side carrying
 * another club's id is never the pin's, whatever its labels). No roster is
 * read: the pin is the identity. `team` is the pin, on every answer, and the
 * provider is credited as `next <club>` credits it; a pin `sealTeam` refuses
 * asks nothing and names neither. The verdicts are `next`'s (`partial`,
 * `betweenEditions`; never `unknownTeam` or `rosterIncomplete`, which are
 * about resolving a name). The team is built by the one constructor
 * (`sealTeam` with the competition's written kind). On the bundle the nations
 * carry no id: by code, exactly as `next <code>` answers.
 */
export async function nextFixtureForPin(
  adapter: ProviderAdapter,
  pin: Pin,
  now: Date = new Date(),
): Promise<NextFixtureResult> {
  // The pinned team through the ONE constructor, with the competition's
  // written kind: a nation's flag generated, a club with no flag key.
  const team = sealTeam(pin, teamKind(adapter.competition));
  if (!team) return { degraded: false };
  // On the bundle the answer is `next <code>`'s, by the bundle's convention.
  if (bundleApplies(adapter.competition)) return getNextFixtureForTeam(adapter, team.code, now);
  const discovery = await getScheduleAhead(adapter, now);
  if (discovery.degraded) return { degraded: true, team };
  const season = discovery.season ? { season: discovery.season } : {};
  const between = betweenEditionsOf(adapter, discovery, discovery.fixtures, providerDayOf(adapter, now));
  if (between) return { degraded: false, source: adapter.name, team, ...season, betweenEditions: between };
  return teamAhead(adapter, discovery, team, season, now);
}

export interface KnockoutFixturesResult {
  /** Resolved (both nations known) upcoming knockout fixtures, sorted by kickoff. */
  fixtures: Match[];
  /** True when the overlay fetch failed — caller must NOT cache this as "none". */
  degraded: boolean;
  /** Off the bundle there is no knockout window to fetch (audit A03). */
  unsupported?: true;
  /**
   * The season the provider reported for THIS response (absent when it stated
   * none, or on failure). The fixtures belong to it — which need not be the
   * season a live read made in the same breath answered for.
   */
  season?: SeasonInfo;
  /**
   * False when the provider sent records this result does not hold (one it
   * could not read, or two that contradict each other). A fixture that is
   * absent from such a result is not known to be gone: a caller that keeps a
   * previous answer must not let this one erase it. Absent or true otherwise.
   */
  complete?: boolean;
  /**
   * Stated only with `complete: false`: the id of every fixture this answer
   * DID read, whatever became of it. `fixtures` holds the ties that are
   * resolved and still to be played; a tie the provider postponed, cancelled,
   * started, un-resolved or moved outside the span was read and set aside (the
   * last by the window itself: see `FetchMeta.mentioned`). A caller keeping a
   * previous answer must ask "was it read?" of this list, not of `fixtures`,
   * or it puts back what the provider just took away.
   */
  mentioned?: readonly string[];
  /**
   * The verdict a surface prints for `complete: false` (see
   * `VerdictSource.partial`), with the count of records left out when the
   * window knew it. Stated exactly when `complete` is false.
   */
  partial?: { omitted?: number };
}

/**
 * The RESOLVED upcoming knockout fixtures from the live overlay — the data the
 * hot-path statusline can't fetch itself but needs to show a real next-match
 * countdown (e.g. "⚽ 🇲🇽 vs 🇪🇨 in 2d") instead of a 🏳️ placeholder. The cold-path
 * refresher calls this and caches the result; the statusline reads the cache.
 *
 * Returns only fixtures where BOTH sides are resolved (neither is the 🏳️ placeholder) and kickoff
 * ≥ now, so a slot ESPN hasn't filled yet is simply absent (the statusline then
 * fails closed to "⚽ —", never a placeholder). **Fails closed with
 * `degraded: true` on a provider error** — the caller must keep its prior cached
 * fixtures rather than cache an empty list as a real "no knockouts" (a transient
 * outage must never read as "your team is out").
 */
export async function getKnockoutFixtures(
  adapter: ProviderAdapter,
  now: Date = new Date(),
): Promise<KnockoutFixturesResult> {
  if (!bundleApplies(adapter.competition)) return { fixtures: [], degraded: true, unsupported: true };
  const win = knockoutWindow();
  if (!adapter.fetchWindow || !win) return { fixtures: [], degraded: true };
  let live: Match[];
  try {
    live = await adapter.fetchWindow(win.start, win.end);
  } catch {
    return { fixtures: [], degraded: true };
  }
  const fixtures = live
    .filter(
      (m) =>
        isKnockoutStage(m.stage) &&
        isUpcoming(m, now) &&
        !isPlaceholderSide(m.home) &&
        !isPlaceholderSide(m.away),
    )
    .sort(byKickoff);
  const meta = fetchMeta(live);
  return {
    fixtures,
    degraded: false,
    ...(meta?.season ? { season: meta.season } : {}),
    // What the answer READ is the window's own account when it returned less
    // than it read (a tie moved outside the span, a second copy).
    ...(meta?.complete === false
      ? { complete: false, mentioned: meta.mentioned ?? live.map((m) => m.id) }
      : {}),
    ...partialOfRead(meta),
  };
}

/**
 * A single match by id, with live overlay. The provider's scoreboard buckets
 * days in its own zone (ESPN: US/Eastern), so a fixture's UTC date can differ
 * from the scoreboard day it's filed under — a 02:00Z kickoff belongs to the
 * previous ET evening, and fetching only the UTC date silently misses its live
 * state (the match then renders from the static schedule as if scheduled).
 * Fetch the ±1-day window around the fixture's UTC date instead — the same
 * trick `getMatchesForDate` uses — and fall back to the static fixture on any
 * provider error.
 */
export async function getMatchById(
  adapter: ProviderAdapter,
  id: string,
  now?: Date,
): Promise<MatchByIdResult> {
  if (!bundleApplies(adapter.competition)) return matchOffBundle(adapter, id, now ?? clockOf(adapter));
  const base = allFixtures().find((m) => m.id === id);
  if (!base) return { match: undefined, degraded: false };
  const day = base.kickoff.slice(0, 10);
  try {
    const live = adapter.fetchWindow
      ? await adapter.fetchWindow(shiftUtcDate(day, -1), shiftUtcDate(day, 1))
      : await adapter.fetchByDate(day);
    const hit = live.find((m) => m.id === id);
    // Attribute the provider only when live data actually served the match —
    // a static fixture rendered after a successful-but-missing fetch is not
    // "Live data: ESPN". The window's own verdict rides beside it: a record it
    // left out may be this match's (then the bundle's row is shown, with no
    // live state and no attribution) or a sibling's.
    return {
      match: hit ?? base,
      degraded: false,
      source: hit ? adapter.name : undefined,
      ...partialOfRead(fetchMeta(live)),
      // What the overlay held: a shown record not among them is the bundle's.
      served: live.map((m) => m.id),
    };
  } catch {
    return { match: base, degraded: true };
  }
}

/**
 * `match <id>` off the bundled competition. The id is looked for in the
 * schedule ahead (discovery's span and requests), then refreshed from its own
 * day. Every transition (each but the first credits the provider, `source`:
 * the schedule was read from it, with a match to show or not):
 *   - discovery failed: `degraded`;
 *   - the id absent from a read that was not whole: `partial`, no window (not
 *     read is not "not found");
 *   - the id absent from a whole read: between editions when that read says
 *     so, else `window` (the span searched, provider days), never "no such
 *     match";
 *   - the id found: its provider day ±1, asked ACROSS seasons (nothing is
 *     merged and no slice kept: the one record is refreshed). That read
 *     failed: the month's record (the provider served it moments ago in this
 *     command), `degraded` (its state could not be refreshed). It holds the
 *     id: that record, with `partial` when the read was not whole. It does
 *     not: the month's record, `degraded` (the provider's latest whole word on
 *     those days did not hold it, so it is not presented as refreshed), with
 *     `partial` when not whole.
 */
async function matchOffBundle(adapter: ProviderAdapter, id: string, now: Date): Promise<MatchByIdResult> {
  const discovery = await getScheduleAhead(adapter, now);
  if (discovery.degraded) return { degraded: true };
  const record = discovery.fixtures.find((m) => m.id === id);
  if (!record) {
    // Absent from a schedule the provider served: it is credited all the same.
    const read = { degraded: false, source: adapter.name };
    if (discovery.complete !== true) {
      return { ...read, ...partialOfRead({ complete: false, omitted: discovery.omitted }) };
    }
    const between = betweenEditionsOf(adapter, discovery, discovery.fixtures, providerDayOf(adapter, now));
    if (between) return { ...read, betweenEditions: between };
    const span = scheduleSpan(adapter, now);
    return { ...read, window: { from: span.start, to: span.end } };
  }
  const day = providerDayOf(adapter, new Date(record.kickoff));
  try {
    const fresh = adapter.fetchWindow
      ? await adapter.fetchWindow(shiftUtcDate(day, -1), shiftUtcDate(day, 1), { acrossSeasons: true })
      : await adapter.fetchByDate(day);
    const partial = partialOfRead(fetchMeta(fresh));
    const hit = fresh.find((m) => m.id === id);
    return hit
      ? { match: hit, degraded: false, source: adapter.name, ...partial }
      : { match: record, degraded: true, source: adapter.name, ...partial, earlierRecord: true };
  } catch {
    return { match: record, degraded: true, source: adapter.name, earlierRecord: true };
  }
}

// Discovery's span: its own module (the verdict sentences name it too).
export { SCHEDULE_AHEAD_DAYS, SCHEDULE_LOOKBACK_DAYS } from './span';

export interface ScheduleAheadResult {
  /** Every fixture read in the span, in ANY status, by kickoff. */
  fixtures: Match[];
  /** The schedule could not be had (a failed request, a refused window): the caller keeps what it has. */
  degraded: boolean;
  /**
   * The season every month's response stated, when they all stated the SAME
   * one (by year); absent when one stated none, when two stated different
   * ones, or on failure. A month whose list held no readable record states what
   * its response stated. Two months can state two seasons (the provider's
   * season turns on June 1): the fixtures of both are returned, and the answer
   * states none, because no one season describes all of them.
   */
  season?: SeasonInfo;
  /**
   * Every distinct season the months' responses stated, by year, in month
   * order (as `FetchMeta.seasons`): empty when none stated one, two across a
   * season turn, where `season` is absent. Stated on every answer that is not
   * `degraded`. What `teamLists` takes the latest season from.
   */
  seasons?: readonly SeasonInfo[];
  /**
   * False when the provider sent records this result does not hold (one it
   * could not read, a month whose list held no readable record, one fixture in
   * both months), or when the adapter says nothing about its answer. A fixture
   * absent from such a result is not known to be gone. Stated on every answer
   * that is not `degraded`.
   */
  complete?: boolean;
  /**
   * Stated with `complete: false`: the id of every fixture either month's
   * response held, BEFORE the months are narrowed to the span. A caller keeping
   * a previous answer asks "was it read?" of this list, not of `fixtures` (a
   * fixture moved beyond the span was read, and must not be put back).
   */
  mentioned?: readonly string[];
  /**
   * Stated with `complete: false` when the count is known: the provider
   * records the answer left out (each month's own count, and each second copy
   * across the months). Absent when a month's count is not known (a month that
   * read nothing states none). What `partialOfRead` reads beside `complete`.
   */
  omitted?: number;
}

/**
 * Discovery's span for a moment, in the PROVIDER's calendar days: from
 * `SCHEDULE_LOOKBACK_DAYS` back to `SCHEDULE_AHEAD_DAYS` ahead, added as dates
 * (a daylight-saving change does not move it). One computation, so the span
 * discovery reads and the span `match <id>` says it searched are the same.
 */
export function scheduleSpan(adapter: ProviderAdapter, now: Date): { start: string; end: string } {
  const today = providerDayOf(adapter, now);
  return {
    start: shiftUtcDate(today, -SCHEDULE_LOOKBACK_DAYS),
    end: shiftUtcDate(today, SCHEDULE_AHEAD_DAYS),
  };
}

/** `YYYY-MM-DD` of the first and last day of the month a day is in. */
function monthOf(day: string): { first: string; last: string } {
  const y = Number(day.slice(0, 4));
  const m = Number(day.slice(5, 7));
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { first: `${day.slice(0, 8)}01`, last: `${day.slice(0, 8)}${String(last).padStart(2, '0')}` };
}

/**
 * The schedule ahead: every fixture from `SCHEDULE_LOOKBACK_DAYS` back to
 * `SCHEDULE_AHEAD_DAYS` ahead, counted in the PROVIDER's calendar days and
 * added as dates (a daylight-saving change does not move the span). What the
 * cold-path refresher reads, about once an hour, to know when a match can be
 * in play in a competition the bundled schedule does not describe.
 *
 * Each calendar month the span touches is its OWN window, asked whole (first
 * day to last), so it is exactly one month request whatever part of the month
 * is in the span (a two- or three-day fragment passed as itself would be asked
 * a day at a time). One request, or two, sent together and both settled before
 * this answers (a throttle on one is retained by the adapter whatever the
 * other did). Two windows, not one window of two months: a response states the
 * season of the dates asked, and a composed window asked strictly (as these
 * are) refuses two seasons. So the answer states a season only when every
 * month stated the same one: discovery's own rule, not the window's (a window
 * states the season its stating parts agree on).
 *
 * "A list that is not empty and holds no readable record is a failure" is
 * asked of the WHOLE discovery, as a window asks it of all its parts: a month
 * refused that way (`ProviderError.noReadableRecord`) read nothing, so the
 * answer is not whole and nothing of that month is in `mentioned`, while the
 * other month's fixtures are returned. If no month read a record, the
 * discovery failed. Any other failure of either window fails it:
 * `degraded`, nothing else.
 */
export async function getScheduleAhead(
  adapter: ProviderAdapter,
  now: Date = new Date(),
): Promise<ScheduleAheadResult> {
  if (!adapter.fetchWindow) return { fixtures: [], degraded: true };
  const dayOf = (instant: Date): string => providerDayOf(adapter, instant);
  const { start, end } = scheduleSpan(adapter, now);
  // 16 days touch one month or two.
  const months = [monthOf(start)];
  if (monthOf(end).first !== months[0]?.first) months.push(monthOf(end));

  const settled = await Promise.allSettled(
    months.map((month) => (adapter.fetchWindow as NonNullable<typeof adapter.fetchWindow>)(month.first, month.last)),
  );
  /** A month whose list held records and none that could be read; nothing for any other outcome. */
  const readNothing = (r: PromiseSettledResult<Match[]>) =>
    r.status === 'rejected' && r.reason instanceof ProviderError ? r.reason.noReadableRecord : undefined;
  if (settled.some((r) => r.status === 'rejected' && !readNothing(r))) return { fixtures: [], degraded: true };

  let complete = true;
  /** The records left out, summed over the months; undefined once one month's count is not known. */
  let omitted: number | undefined = 0;
  /** What each month's response stated, in month order. */
  const seasons: Array<SeasonInfo | undefined> = [];
  /** Every id read so far, by any month: what it returned and what its window set aside. */
  const read = new Set<string>();
  const fixtures: Match[] = [];
  for (const r of settled) {
    if (r.status === 'rejected') {
      // It read nothing: the answer is not whole, and what its response stated is still stated.
      complete = false;
      omitted = undefined;
      seasons.push(readNothing(r)?.season);
      continue;
    }
    const window = r.value;
    const meta = fetchMeta(window);
    // Absent is not true: an adapter that says nothing about its answer has
    // not said it is whole.
    if (meta?.complete !== true) complete = false;
    omitted =
      omitted === undefined
        ? undefined
        : meta?.complete === true
          ? omitted
          : meta?.omitted !== undefined
            ? omitted + meta.omitted
            : undefined;
    seasons.push(meta?.season);
    /** What EARLIER months read: the question "is this a second copy?" is asked of that, not of this month. */
    const before = new Set(read);
    for (const id of meta?.mentioned ?? []) read.add(id);
    for (const m of window) {
      read.add(m.id);
      // One fixture is filed under one day, so two months cannot both hold it.
      // If they do, the first copy, in month order, is the one that counts
      // (the window's own rule for its parts) WHEREVER it fell, inside the
      // span or not, and the answer is not whole.
      if (before.has(m.id)) {
        complete = false;
        if (omitted !== undefined) omitted += 1;
        continue;
      }
      const kickoff = new Date(m.kickoff);
      if (Number.isNaN(kickoff.getTime())) {
        complete = false;
        if (omitted !== undefined) omitted += 1;
        continue;
      }
      const day = dayOf(kickoff);
      if (day < start || day > end) continue;
      fixtures.push(m);
    }
  }
  // Nothing was read, and a month's list was not empty: the whole discovery
  // holds no readable record, which is a failure, not an empty schedule.
  if (read.size === 0 && settled.some((r) => r.status === 'rejected')) return { fixtures: [], degraded: true };
  // One season for the answer only when every month stated it, by year; and
  // its dates only where every month stated the same one (`agreedSeason`).
  const first = seasons[0];
  const season =
    first && seasons.every((s) => s?.year === first.year)
      ? agreedSeason(seasons.filter((s): s is SeasonInfo => s !== undefined))
      : undefined;
  const distinct: SeasonInfo[] = [];
  for (const stated of seasons) {
    if (stated && !distinct.some((s) => s.year === stated.year)) distinct.push(stated);
  }
  fixtures.sort(byKickoff);
  return {
    fixtures,
    degraded: false,
    ...(season ? { season } : {}),
    seasons: distinct,
    complete,
    ...(complete ? {} : { mentioned: [...read], ...(omitted !== undefined && omitted > 0 ? { omitted } : {}) }),
  };
}

/**
 * Currently-live matches; empty + degraded on error.
 *
 * The provider buckets its scoreboard by its own day (ESPN: US/Eastern), so a
 * late kickoff that crossed the day boundary lands in an ADJACENT bucket — a
 * 04:00Z match still live at 76' while the provider's default "today" bucket
 * already shows the prior, all-FT day. A bare `adapter.fetchLive()` reads only
 * that single default bucket, so it silently MISSES such a match and `live` /
 * the statusline / the hook show "nothing live" mid-match. Fetch the ±1-day UTC
 * window around `now` instead — the same trick {@link getMatchesForDate} and
 * {@link getMatchById} use — and filter to in-play, so no live match can hide in
 * an adjacent bucket. Adapters without a window fetch fall back to `fetchLive()`.
 */
export async function getLiveMatches(
  adapter: ProviderAdapter,
  now: Date = new Date(),
): Promise<LiveResult> {
  // The surfaces get the read's VERDICT (`partial`, stated when the response
  // said it was not whole), not the refresher's boolean, which is also false
  // for an adapter that said nothing and for a failed read.
  // Nor the finished records the refresher's record of play reads: what every
  // surface gets is the in-play list, unchanged.
  const { complete: _complete, finished: _finished, finishedTruncated: _truncated, ...result } = await getLiveRead(adapter, now);
  return result;
}

/** The finished records a live read returns, at most (the refresher's record of play keeps as many). */
export const MAX_LIVE_FINISHED = 64;

/** A live read with the answer's own account of itself: what the refresher decides from. */
export interface LiveReadResult extends LiveResult {
  /**
   * True only when the provider's answer said every record in it was read.
   * Absent is not true, and a failed read is not whole: a read that is not
   * whole and holds no match in play does not prove none is.
   */
  complete: boolean;
  /**
   * The window's records with status `FT` that hold a score, as the adapter
   * sealed them, asked of the whole window before the in-play filter: the ids
   * the caller passed as `seen` first, in the window's order, then the others,
   * at most {@link MAX_LIVE_FINISHED}. `[]` for a failed read. The evidence of
   * full time for a match the refresher saw in play; never on
   * {@link getLiveMatches}' result.
   */
  finished: Match[];
  /**
   * The cap left finished records out: an id the caller saw that is absent
   * from `finished` may then be one of them, so its absence decides nothing.
   */
  finishedTruncated: boolean;
}

/**
 * The window's finished records that hold a score, the `seen` ids first (each
 * group in the window's order), at most {@link MAX_LIVE_FINISHED}. Chosen
 * ids-first so the cap never drops a match the caller saw in play.
 */
function finishedOf(records: readonly Match[], seen: readonly string[]): { finished: Match[]; truncated: boolean } {
  const wanted = new Set(takeBounded<string>(seen, MAX_LIVE_FINISHED));
  const done = records.filter((m) => m.status === 'FT' && m.score !== undefined);
  const first = done.filter((m) => wanted.has(m.id));
  const rest = done.filter((m) => !wanted.has(m.id));
  const all = [...first, ...rest];
  return { finished: all.slice(0, MAX_LIVE_FINISHED), truncated: all.length > MAX_LIVE_FINISHED };
}

/**
 * {@link getLiveMatches}, keeping the window's `complete` verdict (read from
 * the window's result BEFORE the in-play filter makes a new array), and the
 * window's finished records (`finished`, chosen ids-first by `seen`, the ids
 * the refresher's record of play holds as seen in play). For the cold-path
 * refresher, which keeps polling after a match was seen in play until a WHOLE
 * read holds none.
 */
export async function getLiveRead(
  adapter: ProviderAdapter,
  now: Date = new Date(),
  seen: readonly string[] = [],
): Promise<LiveReadResult> {
  try {
    const day = now.toISOString().slice(0, 10);
    // Asked ACROSS seasons, as the other two callers that merge nothing ask
    // (off the bundled competition, the dated read and the match refresh). A
    // day response states the season of the date asked, so at a competition's
    // season turn the three days state two; a strict window refuses that, and
    // the score of a match played those days was lost after three requests
    // were spent. This read keeps only the matches in play and merges nothing
    // (no bundle, no kept slice), so both editions are a usable answer. The
    // result then states no season: no one season describes it.
    const fetched = adapter.fetchWindow
      ? await adapter.fetchWindow(shiftUtcDate(day, -1), shiftUtcDate(day, 1), { acrossSeasons: true })
      : await adapter.fetchLive();
    const meta = fetchMeta(fetched);
    const season = meta?.season;
    const matches = fetched.filter((m) => isLive(m.status));
    // Asked of the whole read, BEFORE the in-play filter: a match scheduled in
    // the window means the competition is not between editions. The previous
    // final (finished) neither blocks it nor is shown: the filter keeps none.
    const between = betweenEditionsOf(adapter, meta, fetched, providerDayOf(adapter, now));
    // Asked of the whole window too, before the in-play filter.
    const done = finishedOf(fetched, seen);
    return {
      matches,
      degraded: false,
      source: adapter.name,
      ...(season ? { season } : {}),
      ...(between ? { betweenEditions: between } : {}),
      // The read's own verdict, for the surfaces: stated only when the
      // response SAID it was not whole (with the count when it knew it). The
      // boolean below is the refresher's, unchanged: false for that, for an
      // adapter that said nothing, and for a failed read alike.
      ...partialOfRead(meta),
      complete: meta?.complete === true,
      finished: done.finished,
      finishedTruncated: done.truncated,
    };
  } catch {
    return { matches: [], degraded: true, complete: false, finished: [], finishedTruncated: false };
  }
}
