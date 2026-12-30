/**
 * ESPN adapter — the free, keyless default/fallback source.
 *
 * Uses ESPN's unofficial public scoreboard endpoint:
 *   https://site.api.espn.com/apis/site/v2/sports/soccer/fifa.world/scoreboard
 *
 * Undocumented and unguaranteed — but confirmed to return real 2026 fixtures
 * (teams, ISO-UTC kickoffs, venues, status). The SCHEDULED/FT mapping is
 * verified against live data; the in-play minute/score path is best-effort and
 * should be re-verified during an actual live match.
 */
import type { GroupStandings } from '../standings';
import { groups as bundledGroups } from '../schedule';
import {
  type MapContext,
  type StandingsShape,
  parseEspnEvent,
  parseEspnEvents,
  parseEspnStandings,
  parseEspnTeams,
} from '../trust/espn';
import { agreedSeason, parseEspnSeason } from '../trust/season';
import type { Match, SeasonInfo, Team } from '../types';
import { readJsonBounded, ResponseTooLargeError } from './http';
import { attachFetchMeta, fetchMeta } from './meta';
import type { FetchWindowOptions, ProviderAdapter, ProviderCapabilities } from './types';

export type { MapContext };

import { isLive } from '../normalize';
import { parsedValue } from '../trust/result';
import { standingsShapeOf } from '../kinds';
import { BUNDLED_SLUG } from '../supported';
import { USER_AGENT } from '../userAgent';

const ESPN_SOCCER = 'https://site.api.espn.com/apis/site/v2/sports/soccer';
/** Default competition slug (the 2026 World Cup): the bundled one, written once in the supported table's module. */
export const DEFAULT_COMPETITION = BUNDLED_SLUG;

/**
 * Reject declared response bodies past this before JSON.parse — a hijacked
 * endpoint must not be able to balloon the refresher's memory every ~15s.
 * (A day's scoreboard is tens of KB; a month's, the largest thing asked for,
 * was 845 KB for the World Cup's June.) Shared by the Polymarket provider. The
 * bytes actually read are counted too (`readJsonBounded`), so a body with no
 * declared length is cut at the same cap.
 */
export const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

/**
 * Provider cooldown after a 429/403 (audit A12): the window a throttled
 * adapter refuses to fetch in. `Retry-After` is honoured in both RFC 9110 forms
 * (delay-seconds and HTTP-date) up to MAX_COOLDOWN_MS — a longer request is
 * capped, never silently shortened below the cap — and DEFAULT_COOLDOWN_MS
 * applies when the header is absent or unreadable.
 */
export const DEFAULT_COOLDOWN_MS = 5 * 60_000;
export const MAX_COOLDOWN_MS = 15 * 60_000;

/** The cooldown a `Retry-After` header asks for, as milliseconds from `nowMs`, bounded. */
export function retryAfterMs(header: string | null | undefined, nowMs: number): number {
  if (typeof header !== 'string' || header.trim() === '') return DEFAULT_COOLDOWN_MS;
  const h = header.trim();
  let ms: number | undefined;
  if (/^\d+$/.test(h)) ms = Number(h) * 1000;
  else {
    const at = Date.parse(h);
    if (Number.isFinite(at)) ms = at - nowMs;
  }
  if (ms === undefined || !Number.isFinite(ms)) return DEFAULT_COOLDOWN_MS;
  return Math.min(Math.max(ms, 0), MAX_COOLDOWN_MS);
}

/** Build an ESPN soccer base URL for a competition slug (e.g. "fifa.friendly"). */
export function competitionBase(slug: string): string {
  return `${ESPN_SOCCER}/${slug}`;
}

/**
 * The competition a bare base URL serves: its last path segment, which is what
 * {@link competitionBase} put there. Only for an adapter constructed from a
 * `baseUrl` alone (tests, a custom host); anything that is not a flat slug
 * reads as `custom`, which is never the bundled competition, and so does a base
 * with no path: its host is no segment. The query and
 * fragment are cut by plain scans, not by the one expression `/[?#].*$/` they
 * were cut by, because its work grew with the square of the length on a base
 * holding many `?` or `#` before a line terminator (a code scanning alert); the
 * scans give its answers: the cut starts at the first `?` or `#` that no line
 * terminator follows, and there is no cut when each one has a terminator after it.
 */
function competitionOfBase(baseUrl: string): string {
  const lineEnd = Math.max(
    baseUrl.lastIndexOf('\n'),
    baseUrl.lastIndexOf('\r'),
    baseUrl.lastIndexOf('\u2028'),
    baseUrl.lastIndexOf('\u2029'),
  );
  const cut = baseUrl.slice(lineEnd + 1).search(/[?#]/);
  const kept = cut < 0 ? baseUrl : baseUrl.slice(0, lineEnd + 1 + cut);
  const authority = kept.indexOf('://');
  const path = authority < 0 ? kept : kept.slice(authority + 3).split('/').slice(1).join('/');
  const last = path.split('/').filter(Boolean).pop() ?? '';
  return /^[a-zA-Z0-9._-]{1,64}$/.test(last) ? last : 'custom';
}

/**
 * Interactive commands must not hang for the old 15s default when the feed
 * black-holes. The requests of one window are sent together, so a window waits
 * one of these, not one per part; a command that chains two reads (`bracket`:
 * the knockout span, then standings; `markets next`: the span, then its
 * candidate's days) can wait two before degraded output, and `next <club>` off
 * the bundle three (the schedule ahead, standings, then, for a name they do
 * not settle, the team lists, sent together). Callers with different budgets (tests,
 * the future gateway) still override via `timeoutMs`.
 */
const DEFAULT_TIMEOUT_MS = 6000;

/** How long one standings fetch is shared between fetchStandings/fetchGroupMap. */
const STANDINGS_SHARE_MS = 30_000;

export type ProviderErrorKind = 'http' | 'timeout' | 'parse';

/**
 * Classified provider failure, so a caller that got a degraded result can tell
 * a throttle/block (back off — hammering makes it worse) from a timeout or a
 * shape change (plain degraded, retry on the normal cadence).
 */
export class ProviderError extends Error {
  readonly kind: ProviderErrorKind;
  readonly status?: number;
  /** For a throttle: how long the adapter will refuse to fetch (bounded). */
  retryAfterMs?: number;
  /**
   * Set on ONE refusal: a response whose envelope was read and whose list was
   * not empty, but held no record that could be read. It is not a kind of its
   * own: to every reader of `kind` it is the `parse` failure it always was (for
   * a single read it is one). A caller that composes several answers into one
   * (discovery: a window per month) asks this to tell such a list from an
   * envelope nobody could read, which is refused with the same kind and
   * without it. `season` is the one that response stated, if it stated one.
   */
  readonly noReadableRecord?: { readonly season?: SeasonInfo };
  constructor(
    message: string,
    kind: ProviderErrorKind,
    status?: number,
    detail: { noReadableRecord?: { readonly season?: SeasonInfo } } = {},
  ) {
    super(message);
    this.name = 'ProviderError';
    this.kind = kind;
    this.status = status;
    if (detail.noReadableRecord) this.noReadableRecord = detail.noReadableRecord;
  }
  /** 429/403 — the upstream is refusing us; retrying at the live cadence makes it worse. */
  get throttled(): boolean {
    return this.kind === 'http' && (this.status === 429 || this.status === 403);
  }
}

// ---- ESPN response shapes (only the fields we read) ----

// ---- parsing lives at the trust boundary ----
//
// This adapter is now FETCH only. Every rule about what a payload must look
// like — cardinality, identity, roles, bounds — lives in `trust/espn.ts`, so
// there is no second copy to drift from. Ten rounds of review were, over and
// over, one path enforcing a rule its sibling did not.

/**
 * Convert "YYYY-MM-DD" or "YYYYMMDD" to ESPN's compact "YYYYMMDD".
 * Defensive: strips any non-digit so a stray value can't alter the query
 * structure (callers validate dates up front; this is the last line).
 */
function toEspnDate(d: string): string {
  return d.replace(/\D/g, '').slice(0, 8);
}

/**
 * How a window is asked for. ESPN refuses every date RANGE (`dates=A-B`, HTTP
 * 400 since Oct 2 2026) and serves one day (`dates=YYYYMMDD`) and one calendar
 * month (`dates=YYYYMM`). A year is served too, cut at 100 events: never used.
 * So a short window is asked for a day at a time and a longer one a month at a
 * time; a window that would take more requests than that is refused unasked.
 */
export const WINDOW_DAY_REQUESTS = 3;
export const WINDOW_MONTH_REQUESTS = 3;
/** The `limit` sent with every scoreboard request. A response that fills it may have been cut. */
const SCOREBOARD_LIMIT = 300;

/**
 * The zone ESPN files a fixture's day in. Measured on the real feed (Oct 2
 * 2026): over 16 day requests in three competitions, each of the 35 fixtures
 * came back under its kickoff's date in this zone, 9 of them under a different
 * UTC date; a month request holds nothing outside itself by this zone's date.
 * The canary re-checks it daily.
 */
const PROVIDER_ZONE = 'America/New_York';
const providerDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: PROVIDER_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** A calendar date given as `YYYY-MM-DD` or `YYYYMMDD`, as `YYYYMMDD`; nothing if it is not a real date. */
function calendarDay(input: string): string | undefined {
  const digits = typeof input === 'string' ? input.replace(/-/g, '') : '';
  if (!/^\d{8}$/.test(digits)) return undefined;
  const y = Number(digits.slice(0, 4));
  const m = Number(digits.slice(4, 6));
  const d = Number(digits.slice(6, 8));
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d
    ? digits
    : undefined;
}

const utcOf = (day: string) =>
  Date.UTC(Number(day.slice(0, 4)), Number(day.slice(4, 6)) - 1, Number(day.slice(6, 8)));

/** The requests a window takes: its days, or the months it touches. Bounded before anything is listed. */
function windowAsks(start: string, end: string): { asks: string[]; byMonth: boolean } | undefined {
  const days = Math.round((utcOf(end) - utcOf(start)) / 86_400_000) + 1;
  if (days < 1) return undefined;
  if (days <= WINDOW_DAY_REQUESTS) {
    const asks: string[] = [];
    for (let i = 0; i < days; i++) {
      asks.push(new Date(utcOf(start) + i * 86_400_000).toISOString().slice(0, 10).replace(/-/g, ''));
    }
    return { asks, byMonth: false };
  }
  const asks: string[] = [];
  let y = Number(start.slice(0, 4));
  let m = Number(start.slice(4, 6));
  const last = end.slice(0, 6);
  for (;;) {
    const month = `${String(y).padStart(4, '0')}${String(m).padStart(2, '0')}`;
    asks.push(month);
    if (month === last) return { asks, byMonth: true };
    if (asks.length >= WINDOW_MONTH_REQUESTS) return undefined;
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
}

/** Map a single ESPN event into the canonical Match model. Exported for tests. */
export function mapEspnEvent(ev: unknown, ctx: MapContext = {}): Match | undefined {
  return parsedValue(parseEspnEvent(ev, ctx));
}

/**
 * Project an ESPN standings payload onto group tables. Exported for tests.
 * `competition` states whose rows these are (its written kind decides whether
 * a row's team is flagged, and a payload of another league, or of none it
 * states, gives no table); absent, the teams are clubs and nothing is compared.
 */
export function parseStandings(data: unknown, competition?: string): GroupStandings[] {
  return [...parseEspnStandings(data, 'groups', undefined, competition).items];
}

/**
 * A readable prefix is usable provider data; an unreadable payload with no
 * usable records is a parse failure, not an authoritative empty answer.
 * `season` is what the response (or every part of a window) stated, carried on
 * the refusal of a list that was not empty (see `ProviderError.noReadableRecord`).
 */
function usableProviderItems<T>(
  kind: 'scoreboard' | 'standings' | 'teams',
  parsed: { readonly items: readonly T[]; readonly total: number; readonly complete: boolean },
  hasUsableRecord = parsed.items.length > 0,
  season?: SeasonInfo,
): T[] {
  // A genuinely empty provider list is authoritative. A non-empty list from
  // which we could not accept one record is not, even when every refusal was a
  // `definitive-none` and therefore did not make the batch incomplete.
  if (!hasUsableRecord && (!parsed.complete || parsed.total > 0)) {
    // Marked only when the list held something: an incomplete EMPTY account is
    // an envelope that could not be read (a standings payload with no list of
    // tables reaches here that way), and that is not this refusal.
    throw new ProviderError(
      `ESPN ${kind} payload had no readable records`,
      'parse',
      undefined,
      parsed.total > 0 ? { noReadableRecord: season ? { season } : {} } : {},
    );
  }
  return [...parsed.items];
}

/** One parsed scoreboard response and the parser's account of it. */
interface ScoreboardPart {
  readonly items: readonly Match[];
  readonly total: number;
  readonly complete: boolean;
  /** The response filled the request's limit: what came after its last record is unknown. */
  readonly full: boolean;
  /** The parser's count of records left out (see `parseEspnEvents`); absent when `full`: the tail is not counted. */
  readonly omitted?: number;
  readonly season?: SeasonInfo;
}

export interface EspnAdapterOptions {
  /**
   * The competition to fetch (an ESPN slug). Default: the 2026 World Cup. The
   * base URL is derived from it unless `baseUrl` overrides where to fetch. An
   * answer that does not name this competition as its league is refused.
   */
  competition?: string;
  /**
   * Override the base URL (tests, a custom host). With no `competition` stated,
   * the last segment of the base's path is the slug every answer must name: a
   * base that ends in no slug must state `competition`, or reads no answer.
   */
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /**
   * Expected standings groups for completeness checks and definitive group
   * validation. Defaults to the bundled groups for the default World Cup base;
   * custom bases leave the scope open unless supplied. Declaring custom groups
   * does not authorize use of the bundled World Cup roster on failure.
   */
  expectedStandingsGroups?: readonly string[];
  /**
   * Enrich group-stage matches with their group letter via the standings
   * endpoint (one extra request). Default true. Set false on the hot live-poll
   * path, where group letters aren't needed and the extra call is wasteful.
   */
  enrichGroups?: boolean;
  /** Clock, injectable for tests. Drives the throttle cooldown window. */
  now?: () => number;
}

export class EspnAdapter implements ProviderAdapter {
  readonly name = 'espn';
  readonly competition: string;
  /** Where this adapter fetches; fixed at construction, like the competition. */
  private readonly base: string;
  readonly capabilities: ProviderCapabilities = { push: false, latencyHintSec: 45 };
  readonly expectedStandingsGroups?: readonly string[];
  readonly standingsFallbackGroups?: readonly string[];

  /** How this competition's standings payload is read (`standingsShapeOf`, from `STANDINGS_SHAPE`). */
  private readonly standingsShape: StandingsShape;

  /** Short-lived group-letter maps, by team code and by team id (built lazily from standings). */
  private groupMap?: { at: number; value: Record<string, string>; byId: Record<string, string> };

  /**
   * One in-flight/recent standings fetch shared by fetchStandings and
   * fetchGroupMap, so a command like `bracket` hits the endpoint once instead
   * of twice, and a long-lived MCP server stays fresh (short TTL). A rejected
   * fetch clears the slot — a transient failure is never cached.
   */
  private standingsShared?: { at: number; promise: Promise<GroupStandings[]> };

  /**
   * The most recent request failure (best-effort under concurrency; cleared
   * when a new request starts). A post-hoc hint for callers whose result path
   * fails closed to `degraded` booleans but who still need to distinguish a
   * throttle (persist a backoff) from an ordinary blip.
   */
  lastError?: ProviderError;

  /**
   * A retained throttle (audit A12): after a 429/403 every call inside the
   * window throws the provider's last answer WITHOUT a request. A server-
   * lifetime MCP adapter is covered by this alone; the CLI pre-arms each
   * process from its persisted cache via `armCooldown`.
   */
  private cooldownUntilMs?: number;
  private cooldownError?: ProviderError;
  private readonly cooldownListeners = new Set<(untilMs: number) => void>();
  private readonly clock: () => number;

  constructor(private readonly opts: EspnAdapterOptions = {}) {
    this.clock = opts.now ?? (() => Date.now());
    this.competition =
      opts.competition ??
      (opts.baseUrl === undefined ? DEFAULT_COMPETITION : competitionOfBase(opts.baseUrl));
    this.base = opts.baseUrl ?? competitionBase(this.competition);
    // By own property, like every written table (`standingsShapeOf`).
    this.standingsShape = standingsShapeOf(this.competition);
    // The bundled groups and roster describe the default competition only, and
    // only when nothing redirected where we fetch.
    const bundled = this.competition === DEFAULT_COMPETITION && opts.baseUrl === undefined;
    const expected = opts.expectedStandingsGroups ?? (bundled ? bundledGroups() : undefined);
    this.expectedStandingsGroups = expected ? [...expected] : undefined;
    // A custom competition can declare its expected letters for completeness
    // without claiming that its teams match the bundled World Cup roster.
    this.standingsFallbackGroups = bundled && expected ? [...expected] : undefined;
  }

  /** The clock this adapter counts by (see `ProviderAdapter.now`). */
  now(): number {
    return this.clock();
  }

  /** Epoch ms until which requests are refused, when a cooldown is armed. */
  get cooldownUntil(): number | undefined {
    return this.cooldownUntilMs;
  }

  /**
   * Arm the cooldown from outside — a fresh CLI process reading the backoff
   * its refresher persisted. The retained error reads as a throttle so every
   * caller's `degraded` path and the refresher's persistence treat it as one.
   */
  armCooldown(untilMs: number, reason?: ProviderError): void {
    const nowMs = this.clock();
    const error =
      reason ?? new ProviderError('ESPN request skipped: provider cooldown in effect', 'http', 429);
    error.retryAfterMs = Math.max(0, untilMs - nowMs);
    this.arm(untilMs, error);
  }

  /**
   * Be told whenever the cooldown window is armed or EXTENDED — the way a
   * caller persists a throttle that arrives from a still-running request after
   * its own call already returned (review P2 on #128). Returns unsubscribe.
   */
  onCooldown(listener: (untilMs: number) => void): () => void {
    this.cooldownListeners.add(listener);
    return () => {
      this.cooldownListeners.delete(listener);
    };
  }

  /**
   * The ONE place a window is set. Concurrent requests can each carry a
   * Retry-After; the LATEST expiry wins — a shorter one arriving second must
   * never shorten a longer active window (review P2 on #128).
   */
  private arm(untilMs: number, error: ProviderError): void {
    if (this.cooldownUntilMs !== undefined && untilMs <= this.cooldownUntilMs) return;
    this.cooldownUntilMs = untilMs;
    this.cooldownError = error;
    for (const listener of this.cooldownListeners) listener(untilMs);
  }

  async fetchByDate(dateISO: string): Promise<Match[]> {
    return this.fetchScoreboard(toEspnDate(dateISO));
  }

  /**
   * The provider's calendar day (`YYYY-MM-DD`) for an instant: the day a
   * fixture kicking off then is filed under. See {@link PROVIDER_ZONE}. Used
   * to keep, from a month's response, the fixtures a window asked for; the
   * canary checks the rule against the real feed.
   */
  bucketDay(instant: Date): string {
    return Number.isNaN(instant.getTime()) ? '' : providerDay.format(instant);
  }

  /**
   * Every fixture whose provider day is in `[startDate, endDate]`, composed
   * from the request forms the provider accepts (see `WINDOW_DAY_REQUESTS`):
   * never a range. The parts are sent together, so the wait is one timeout,
   * not one per part, and EVERY part is settled before the window answers: a
   * throttle that arrives after a sibling's quick failure has armed the
   * cooldown by the time a caller looks at it.
   *
   * ONE result with ONE account, built in the order the parts were asked for
   * (never the order they arrived in):
   *   - any part's failure fails the window. A response whose envelope cannot
   *     be read is a failed part (see `readScoreboard`), whatever its siblings
   *     hold. If a part was throttled, the window's error is the throttle the
   *     adapter retains (the one whose deadline is latest, counted from when
   *     each was received); otherwise it is the first failed part's.
   *   - a part that filled the request's limit fails the window: its tail is
   *     unknown.
   *   - the season. A response states the season of the DATE asked, and a
   *     competition turns on its own date (June 1, July 1, January 1, ...), so
   *     the parts of a window can state two. The window states the one its
   *     stating parts agree on; a part that states none does not veto them.
   *     Its start and end date are kept only when every stating part stated
   *     the same one (`agreedSeason`): agreeing on the year is not agreeing on
   *     when the edition ends. `seasons` lists every distinct season the parts
   *     stated, in the order asked (empty: none stated). Two seasons are then
   *     one of two answers:
   *       strictly (the default): a failure. "Unknown" would be the wrong
   *         account of a known disagreement: an absent season lets the bundled
   *         schedule apply, and lets a cached slice from another season stand.
   *         Every caller that merges the bundle or keeps a slice asks this way.
   *       `acrossSeasons`: the window is composed, states no `season`, and
   *         `seasons` names both. A window composes across seasons only when
   *         its caller merges nothing and keeps no slice, where a refusal would
   *         spend its requests on a verdict nobody can act on. Three callers
   *         do: the live read (it keeps only the matches in play); the dated
   *         read OFF the bundle (there is no skeleton to merge); and the match
   *         read off the bundle (it refreshes one record it found itself).
   *     (Discovery states a season by a different rule, every month the same;
   *     see `getScheduleAhead`. The two stay two.)
   *   - it is complete only if every part is. `omitted` is the parts' counts
   *     summed (see `parseEspnEvents`), plus each second copy across parts;
   *     0 exactly when the window is complete.
   *   - a fixture is filed under exactly one day, so two parts cannot hold the
   *     same one. If they ever do, it is the parser's rule for a duplicate:
   *     the first copy, in the order asked, is the one that counts, the second
   *     is counted as omitted, and the window says it is not complete. Copies
   *     are compared BEFORE a month is narrowed to the window, so a second copy
   *     that falls outside it (the same id, another kickoff) is still a
   *     contradiction.
   * Everything but the season is the same in both modes. It is a union of
   * responses taken moments apart, not one snapshot: a fixture moved between
   * two parts being answered can be in neither.
   */
  async fetchWindow(
    startDate: string,
    endDate: string,
    opts: FetchWindowOptions = {},
  ): Promise<Match[]> {
    const start = calendarDay(startDate);
    const end = calendarDay(endDate);
    const plan = start && end ? windowAsks(start, end) : undefined;
    if (!start || !end || !plan) {
      // Refused before any request: not two real dates, reversed, or longer
      // than the bound. A caller's mistake must not become provider traffic.
      throw new ProviderError(`ESPN window refused: ${startDate}..${endDate}`, 'parse');
    }
    const settled = await Promise.allSettled(plan.asks.map((dates) => this.readScoreboard(dates)));
    const failures = settled.flatMap((r) => (r.status === 'rejected' ? [r.reason as ProviderError] : []));
    if (failures.length > 0) {
      const throttle = failures.find((e) => e instanceof ProviderError && e.throttled);
      // Each throttle armed the cooldown as it was received, and `arm` keeps
      // the one whose deadline is latest. Comparing the delays each asked for
      // would pick a 60s received first over a 59s received five seconds later.
      throw throttle ? (this.cooldownError ?? throttle) : failures[0];
    }
    const parts = settled.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    // A part that filled its limit lost an unknown tail: later days of the
    // window may be missing, and nothing in the part says which. That is not a
    // refused record beside readable siblings; the window cannot be composed.
    if (parts.some((part) => part.full)) {
      throw new ProviderError(
        `ESPN window ${startDate}..${endDate}: a response filled its limit of ${SCOREBOARD_LIMIT} events and may be cut`,
        'parse',
      );
    }
    // Every distinct season the parts stated, by year, in the order asked.
    const seasons: SeasonInfo[] = [];
    for (const part of parts) {
      const stated = part.season;
      if (stated && !seasons.some((s) => s.year === stated.year)) seasons.push(stated);
    }
    if (seasons.length > 1 && opts.acrossSeasons !== true) {
      throw new ProviderError(
        `ESPN window ${startDate}..${endDate} spans seasons ${seasons
          .map((s) => s.year)
          .sort()
          .join(' and ')}`,
        'parse',
      );
    }
    // The season the stating parts agree on; none when none stated one, or
    // when two were stated and the window was asked across them. Agreeing on
    // the YEAR is not agreeing on the dates: the composed season keeps its
    // start and end date only when every stating part stated the same one
    // (`agreedSeason`), so an end date one day disputes or leaves out is not
    // read as the edition's end ("between editions" decides from it).
    const season =
      seasons.length === 1
        ? agreedSeason(parts.flatMap((part) => (part.season ? [part.season] : [])))
        : undefined;
    // The window is ONE batch. "A non-empty payload with no readable record is
    // a failure" is asked of all of it: a day whose only RECORD is unreadable
    // is a refused record beside readable siblings, not an outage. (A day
    // whose envelope is unreadable never gets here: it failed as a part.)
    usableProviderItems<Match>(
      'scoreboard',
      {
        items: parts.flatMap((part) => part.items),
        total: parts.reduce((n, part) => n + part.total, 0),
        complete: parts.every((part) => part.complete),
      },
      undefined,
      season,
    );
    const seen = new Set<string>();
    const fixtures: Match[] = [];
    let complete = true;
    // Unknown (undefined) if any part's count is: none is here, since a part
    // that filled its limit was refused above. The count is over the RESPONSES
    // the window was composed from, a month response whole: a record the
    // provider sent outside the span counts too (a refused record often has
    // no readable date, which is why it was refused), as it already makes
    // `complete` false. So it bounds what the span may be missing; it is not
    // a count of what the span lost.
    let omitted: number | undefined = 0;
    for (const part of parts) {
      if (!part.complete) complete = false;
      omitted = omitted === undefined || part.omitted === undefined ? undefined : omitted + part.omitted;
      for (const m of part.items) {
        // Identity first, over everything the parts hold: a second copy is a
        // contradiction wherever its kickoff puts it, and a record left out.
        if (seen.has(m.id)) {
          complete = false;
          if (omitted !== undefined) omitted += 1;
          continue;
        }
        seen.add(m.id);
        if (plan.byMonth) {
          // A month holds more than the window: keep what the window asked for.
          const day = this.bucketDay(new Date(m.kickoff)).replace(/-/g, '');
          if (day < start || day > end) continue;
        }
        fixtures.push(m);
      }
    }
    // `seen` is everything the parts held; the result can hold less (a month
    // narrowed to the window). What was read is stated beside it.
    return attachFetchMeta(fixtures, {
      complete,
      ...(season ? { season } : {}),
      seasons,
      ...(omitted !== undefined ? { omitted } : {}),
      ...(seen.size > fixtures.length ? { mentioned: [...seen] } : {}),
    });
  }

  /**
   * In-play matches from ESPN's DEFAULT scoreboard bucket only (no `dates`). This
   * single bucket misses a late kickoff ESPN files under an adjacent day, so it
   * is a fallback for window-less callers — the domain `getLiveMatches` wraps a
   * ±1-day window around this to catch boundary-crossing matches. Prefer it.
   */
  async fetchLive(): Promise<Match[]> {
    const today = await this.fetchScoreboard();
    // The filter makes a new array; the response's metadata goes with it.
    return attachFetchMeta(
      today.filter((m) => isLive(m.status)),
      fetchMeta(today),
    );
  }

  /** Standings endpoint URL (lives under apis/v2, not site/v2; derived from base). */
  private standingsUrl(): string {
    return `${this.base.replace('/apis/site/v2/', '/apis/v2/')}/standings`;
  }

  /** The shared standings fetch (see {@link standingsShared}). */
  private sharedStandings(): Promise<GroupStandings[]> {
    const now = Date.now();
    if (this.standingsShared && now - this.standingsShared.at < STANDINGS_SHARE_MS) {
      return this.standingsShared.promise;
    }
    const promise = this.get(this.standingsUrl()).then((d) => {
      // The adapter states its own competition: its written kind decides
      // whether a row's team is a nation (flagged) or a club (no flag).
      const parsed = parseEspnStandings(d, this.standingsShape, this.expectedStandingsGroups, this.competition);
      // The parser's own account rides on the result, as for a scoreboard: a
      // refused row marks its table partial, but a refused TABLE (a key two
      // children claim, a name that is no group) leaves no trace on the
      // survivors. Two facts, kept apart: `complete` (every record read) and
      // the inventory (every table child became a table).
      return attachFetchMeta(
        usableProviderItems<GroupStandings>(
          'standings',
          parsed,
          parsed.items.some((table) => table.rows.length > 0),
        ),
        { complete: parsed.complete, inventoryComplete: parsed.inventory === 'complete' },
      );
    });
    this.standingsShared = { at: now, promise };
    // Never cache a transient failure: a rejected fetch frees the slot so the
    // next caller retries instead of inheriting it for 30s. A fulfilled parse,
    // including one that omitted malformed rows, is stable for these bytes.
    void promise.catch(() => {
      if (this.standingsShared?.promise === promise) this.standingsShared = undefined;
    });
    return promise;
  }

  /**
   * Authoritative, cumulative tables from the standings endpoint, read for the
   * shape this competition is written down as (`STANDINGS_SHAPE`). Throws on
   * fetch failure, and when nothing in the payload could be read. A malformed
   * row is omitted without hiding its readable siblings (its table says
   * `partial`); a child that did not become a table is omitted too, and the
   * result's metadata then says the inventory is not complete.
   */
  async fetchStandings(): Promise<GroupStandings[]> {
    return this.sharedStandings();
  }

  /**
   * The competition's team list: the provider's default one, or the one it
   * keeps for `season` (a year). Asked only after a team could not be
   * resolved from the table and the fixtures ahead, so it is not cached. Throws on fetch
   * failure, on an envelope that is not this competition's list, and on a list
   * that is not empty and holds no readable team; a list some of whose records
   * were left out says it is not `complete`.
   *
   * The metadata states no season. The provider labels EVERY answer with its
   * current season, also when another was asked for, so the answer never proves
   * which season it is, and nothing may state one.
   */
  async fetchTeams(season?: number): Promise<Team[]> {
    const url = new URL(`${this.base}/teams`);
    if (season !== undefined) url.searchParams.set('season', String(season));
    const parsed = parseEspnTeams(await this.get(url.toString()), this.competition);
    return attachFetchMeta(usableProviderItems<Team>('teams', parsed), { complete: parsed.complete });
  }

  /**
   * Build (and briefly cache) a team-code -> group-letter map from the standings
   * endpoint. Best-effort: returns {} if standings are unavailable — but a
   * transient failure is NOT cached, and a partial successful parse expires at
   * the standings TTL, so neither can silently drop group letters for the
   * adapter's lifetime.
   * Reuses the same parse/fetch as {@link fetchStandings}, so the two never
   * drift and one command never fetches standings twice.
   */
  async fetchGroupMap(force = false): Promise<Record<string, string>> {
    return (await this.groupMaps(force)).value;
  }

  /**
   * Both group maps from one standings read. A fixture's team that has an id
   * is enriched from the id map alone; the code map serves a team with no id,
   * and every team when the standings rows carried no ids (see `MapContext`).
   */
  private async groupMaps(
    force = false,
  ): Promise<{ value: Record<string, string>; byId: Record<string, string> }> {
    const now = Date.now();
    if (!force && this.groupMap && now - this.groupMap.at < STANDINGS_SHARE_MS) {
      return this.groupMap;
    }
    try {
      const tables = await this.sharedStandings();
      // A code two tables hold names neither group (two clubs share `CAR` in
      // the Libertadores): the later table used to win. Ids decide. The tables
      // are counted across EVERY table, lettered or not, before any is left
      // out below: a code a lettered group shares with a numbered or nested
      // table (`Group A` and `Group B1`) is two teams too.
      const holders = new Map<string, Set<GroupStandings>>();
      for (const t of tables) {
        for (const r of t.rows) {
          const held = holders.get(r.team.code) ?? new Set<GroupStandings>();
          held.add(t);
          holders.set(r.team.code, held);
        }
      }
      const value: Record<string, string> = {};
      const byId: Record<string, string> = {};
      for (const t of tables) {
        // A table's key is not a fixture's group. Only a lettered group names
        // one: a league table would put "Group LEAGUE" on a fixture, and a
        // numbered or nested key (`A1`, `A-B`) stays out until a fixture can
        // carry the table's full label.
        if (!/^[A-Z]$/.test(t.group)) continue;
        for (const r of t.rows) {
          if (holders.get(r.team.code)?.size === 1) value[r.team.code] = t.group;
          if (r.team.id !== undefined) byId[r.team.id] = t.group;
        }
      }
      this.groupMap = { at: Date.now(), value, byId };
      return this.groupMap;
    } catch {
      // standings optional — group letters absent for THIS call; retry next call
      return { value: {}, byId: {} };
    }
  }

  private async fetchScoreboard(dates?: string): Promise<Match[]> {
    const part = await this.readScoreboard(dates);
    return attachFetchMeta(usableProviderItems<Match>('scoreboard', part, undefined, part.season), {
      complete: part.complete,
      ...(part.season ? { season: part.season } : {}),
      seasons: part.season ? [part.season] : [],
      // A response that filled its limit states no count: its tail is unknown.
      ...(part.omitted !== undefined ? { omitted: part.omitted } : {}),
    });
  }

  /**
   * One scoreboard response, parsed, with the parser's account of it. The
   * "a non-empty payload with no readable record is a failure" rule is NOT
   * applied here: it belongs to the whole answer, and a window is one answer
   * made of several of these. An unreadable ENVELOPE (another league's answer
   * is one: `trust/league.ts`) is refused here, for
   * every caller: it says nothing about its day, so no sibling can stand in
   * for it (and a single read of one always was a failure).
   */
  private async readScoreboard(dates?: string): Promise<ScoreboardPart> {
    const url = new URL(`${this.base}/scoreboard`);
    url.searchParams.set('limit', String(SCOREBOARD_LIMIT));
    if (dates) url.searchParams.set('dates', dates);

    // Group enrichment and the scoreboard are independent requests — run them
    // concurrently so an interactive command pays max(latency), not the sum.
    // fetchGroupMap never rejects, so only a scoreboard failure propagates.
    const [groups, data] = await Promise.all([
      this.opts.enrichGroups === false
        ? Promise.resolve({ value: {}, byId: {} })
        : this.groupMaps(),
      this.get(url.toString()),
    ]);
    // One call, one boundary: `parseEspnEvents` bounds the record count BEFORE
    // parsing anything and drops what it cannot read. The adapter no longer
    // decides any of that — which is the point, since every duplicated rule was
    // a place for the two copies to drift.
    const parsed = parseEspnEvents(data, {
      // The adapter's own competition: its written kinds decide the flag and the stage grammar.
      competition: this.competition,
      groupByTeam: groups.value,
      // An EMPTY id map means the standings carried no ids, not that no team is
      // in a group: pass none, so codes are consulted.
      ...(Object.keys(groups.byId).length > 0 ? { groupByTeamId: groups.byId } : {}),
    });
    if (!parsed.readable) {
      throw new ProviderError('ESPN scoreboard payload had no readable records', 'parse');
    }
    // What the provider said about THIS response rides on THIS result (see
    // adapters/meta.ts) — never on the adapter, where an overlapping call would
    // overwrite it. An unreadable season is simply absent; it is never guessed.
    const season = parsedValue(parseEspnSeason(data));
    // So is the parser's own account of the payload: a refused record is
    // omitted (its readable siblings stay usable), and the result says that it
    // does not hold everything that was sent.
    // A response that fills the request's limit may have been cut by it, and a
    // cut is silent: the records that are there all parse. Measured (Oct 2
    // 2026): the provider returns a chronological prefix of exactly `limit`
    // events (100 when none is sent; a month asked with limit=10 returns its
    // first 10). So a full response is never called complete. Its readable
    // prefix stays usable to a single read, as a payload over the parser's own
    // cap always was; a WINDOW refuses it (see fetchWindow). The largest month
    // measured holds 79 events.
    const full = parsed.total >= SCOREBOARD_LIMIT;
    return {
      items: parsed.items,
      total: parsed.total,
      complete: parsed.complete && !full,
      full,
      // What a full response left out is not known: its tail was never sent.
      ...(full ? {} : { omitted: parsed.omitted }),
      season,
    };
  }

  private async get(url: string): Promise<unknown> {
    const nowMs = this.clock();
    // Inside a retained throttle window nothing is requested: the provider's
    // last answer is the answer (audit A12).
    if (
      this.cooldownError &&
      this.cooldownUntilMs !== undefined &&
      nowMs < this.cooldownUntilMs
    ) {
      this.lastError = this.cooldownError;
      throw this.cooldownError;
    }
    const doFetch = this.opts.fetchImpl ?? fetch;
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      this.opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    );
    this.lastError = undefined;
    try {
      let res: Awaited<ReturnType<typeof doFetch>>;
      try {
        res = await doFetch(url, {
          signal: controller.signal,
          // ESPN never legitimately redirects; following one would sidestep the
          // fixed-host guarantee, so treat any redirect as a failure (degraded).
          redirect: 'error',
          headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
        });
      } catch (e) {
        // AbortError is our own timer; anything else is network/TLS/redirect.
        throw (e as Error)?.name === 'AbortError'
          ? new ProviderError(`ESPN request timed out: ${url}`, 'timeout')
          : new ProviderError(`ESPN request failed: ${(e as Error)?.message ?? e}`, 'http');
      }
      if (!res.ok) {
        const pe = new ProviderError(
          `ESPN request failed: ${res.status} ${res.statusText}`,
          'http',
          res.status,
        );
        if (pe.throttled) {
          // The provider asked us to go away: remember for how long, and refuse
          // to ask again until then (Retry-After honoured, bounded). Measured
          // from RECEIPT, not from when the request started — a slow response
          // must not have its latency subtracted from the delay (review P2).
          const receiptMs = this.clock();
          pe.retryAfterMs = retryAfterMs(res.headers?.get?.('retry-after'), receiptMs);
          this.arm(receiptMs + pe.retryAfterMs, pe);
        }
        // Nobody reads an error body: the throw ends the request (the catch
        // below aborts it), so a provider that answers an error and keeps
        // writing does not hold the connection (F4).
        throw pe;
      }
      // Bounded on the bytes actually consumed, declared or not (audit A11).
      try {
        return await readJsonBounded(res, MAX_RESPONSE_BYTES);
      } catch (e) {
        if (e instanceof ResponseTooLargeError) {
          throw new ProviderError(`ESPN response too large: ${e.bytes} bytes`, 'parse');
        }
        throw new ProviderError(
          `ESPN response unparseable: ${(e as Error)?.message ?? e}`,
          'parse',
        );
      }
    } catch (e) {
      const pe =
        e instanceof ProviderError
          ? e
          : new ProviderError(String((e as Error)?.message ?? e), 'http');
      // A failed request is ended, its body unread: an error status, a body
      // refused or unreadable, and a response whose body cannot be cancelled at
      // all (a 205 hands over `body: null`). The abort reaches a response that
      // has already arrived and ends its transfer; a body read to its end is
      // past its reach, and nothing else of the request remains.
      controller.abort();
      this.lastError = pe;
      // Opt-in diagnostics: live incidents were previously undiagnosable (every
      // failure collapsed to a bare `degraded` boolean). stderr only — stdout
      // belongs to the MCP protocol / statusline.
      if (typeof process !== 'undefined' && process.env?.CLAUDINHO_DEBUG) {
        process.stderr.write(
          `claudinho: espn ${pe.kind}${pe.status ? ` ${pe.status}` : ''}: ${url}\n`,
        );
      }
      throw pe;
    } finally {
      clearTimeout(timer);
    }
  }
}
