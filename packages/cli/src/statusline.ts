/**
 * Statusline rendering — the HOT PATH. Pure, synchronous, no network: it reads
 * a cached snapshot and the static schedule and returns one compact line.
 * Live scores come from the cache (refreshed out of band); the countdown to the
 * next fixture is computed live from a kickoff time it already holds, so it
 * ticks for free on every render even with no refresh. On the bundled
 * competition that kickoff is the static schedule's (with the refresher's
 * resolved knockout pairings merged in); off it, the cache's schedule slice's.
 */
import {
  allFixtures,
  type AmbientLinePart,
  byKickoff,
  countdown,
  COUNTDOWN_NOW,
  countdownPhrase,
  fixturesInLiveWindow,
  hasLiveWindow,
  isLive,
  isPlaceholderSide,
  isTournamentWindowOver,
  LIVE_WINDOW_MS,
  mergeLive,
  isUpcoming,
  isOtherTeam,
  isPinnedSide,
  displayWidth,
  parseCachedMatch,
  parsedValue,
  type BoundedList,
  truncateVisible,
  withFlag,
  scoreline,
  type Match,
  type Pin,
  type TeamKind,
  t as i18n,
} from '@claudinho/core';
import { ageMs, type CacheState } from './cache';
import { IdCopies, namedId } from './onePerId';
import { playRecordIds } from './play';
import { scheduleGateOpen, scheduleView } from './scheduleSlice';

// The live-window constant lives in core (shared with the market-relevance
// gate); re-exported here so existing call sites keep importing from this file.
export { LIVE_WINDOW_MS };
/** Don't display cached live scores older than this (avoid stale scores). */
export const DISPLAY_STALE_MS = 5 * 60_000;

/**
 * Shown once every bundled fixture has been played, in place of a permanent,
 * unexplained "⚽ —": it names the edition and points at the switch (`claudinho
 * follow --list`). English-only like the rest of the statusline (a deliberate
 * carve-out from the four-locale rule for the two ambient surfaces), and CTA-free
 * by design — no star ask, no URL on the hot path.
 */
export const TOURNAMENT_COMPLETE_LINE = '⚽ World Cup 2026 is complete · claudinho follow --list';

/**
 * The line for "nothing known": no live match read, no window to sync in, no
 * fixture to count down to (and no sign-off). Not "nothing is on".
 */
export const NOTHING_KNOWN_LINE = '⚽ —';

/**
 * The line with nothing chosen (no `--competition`, no `CLAUDINHO_COMPETITION`,
 * no saved choice): the one command that chooses, instead of a score. The
 * statusline reads no cache and starts no refresher for it.
 */
export const FIRST_RUN_LINE = '⚽ claudinho follow';

/**
 * Whose match an ambient surface prefers: `CLAUDINHO_TEAM`, a CODE compared as
 * it always was (no roster read on the hot path); or the saved pin, a team
 * (`{ id?, code, name }`), matched by core's one pin predicate
 * (`isPinnedSide`): one with an id by `isTeam` against the sealed records (the
 * id decides, whatever the labels), one without (the World Cup's nations) by
 * code.
 */
export type AmbientPick = { readonly code: string } | { readonly team: Pin } | undefined;

/**
 * THE preference of the ambient surfaces inside ONE competition: the picked
 * team's matches FIRST, the others after them, each group in the order given.
 * A preference, never a filter: nothing is dropped (the statusline's `+N` and
 * the hook's list keep the others). No pick, or a pick that matches nothing:
 * the order as given. What a surface SHOWS is ordered by {@link yoursFirst},
 * which asks this one for the main competition's.
 */
export function pickAmbientMatch<M extends Match>(matches: readonly M[], pick: AmbientPick): M[] {
  if (!pick) return [...matches];
  const first: M[] = [];
  const rest: M[] = [];
  for (const m of matches) (isPicked(m, pick) ? first : rest).push(m);
  return [...first, ...rest];
}

/** Whether the pick names a side of this match (the one rule `pickAmbientMatch` sorts by). */
export function isPicked(m: Match, pick: AmbientPick): boolean {
  if (!pick) return false;
  if ('code' in pick) {
    const code = pick.code.toUpperCase();
    return m.home?.code === code || m.away?.code === code;
  }
  // The one pin predicate (core `isPinnedSide`): by code for a pin without an
  // id, which the config reader believes on the bundled competition alone (its
  // nations carry no id; a nation's FIFA code is unique there, and the feed's
  // name need not equal the bundle's); by `isTeam` for one with an id.
  return (m.home !== undefined && isPinnedSide(m.home, pick.team)) || (m.away !== undefined && isPinnedSide(m.away, pick.team));
}

/**
 * An extra saved team (`claudinho follow --also`) as the ambient surfaces read
 * it beside the main competition: the team, its own competition's snapshot and
 * that competition's written facts, all resolved by the caller (this module
 * reads no file and no environment). The readers below are the main
 * competition's own, over this snapshot and narrowed to the team: you follow
 * one team there, not the competition, so another club's match is neither
 * shown, counted nor synced. The caller hands in the teams IN EFFECT; with
 * none, every answer is the main competition's alone.
 */
export interface AlsoTeam {
  /** The competition's slug. */
  readonly competition: string;
  readonly team: Pin;
  /** That competition's own snapshot, as `state` is the main one's. */
  readonly state: CacheState | undefined;
  /** Whether the bundled schedule describes THAT competition (`PromptOpts.defaultCompetition`, its own). */
  readonly defaultCompetition: boolean;
  /** THAT competition's written kind: a club and a nation can share a line. */
  readonly teamKind: TeamKind;
}

/** A match and whose it is: an extra team's (`also`), or, with none, the main competition's. */
export interface FollowedMatch {
  readonly match: Match;
  readonly also?: AlsoTeam;
}

/** An extra team's matches: the live ones read, or the ones in their window. */
interface AlsoMatches {
  readonly of: AlsoTeam;
  readonly items: readonly Match[];
}

/** What {@link countdownSchedule} reads of a snapshot. */
interface ScheduleRead {
  readonly cachedFixtures: Match[];
  readonly schedule: Match[];
}

/** A followed snapshot's live matches, and whether its cached list was scanned to its end and readable. */
interface SnapshotLive {
  /** Whose snapshot: the main competition's has no `team`. */
  readonly of: Pick<AlsoTeam, 'state' | 'defaultCompetition' | 'teamKind'> & { readonly team?: Pin };
  readonly items: readonly Match[];
  readonly complete: boolean;
  /** Its schedule, for a caller that already read it. */
  readonly read?: ScheduleRead;
  /** What it holds in play, for a caller that asks more than its window. */
  readonly held?: HeldInPlay;
}

/** An extra team's live matches, from its own snapshot. */
export interface AlsoLive extends SnapshotLive {
  readonly of: AlsoTeam;
  /** Its scan dropped a split id it read (`onePerId.ts`): the match dropped may be the team's, so `items` is not all it holds of the team. */
  readonly splitRead: boolean;
}

/**
 * THE order of your matches and everyone's, on every ambient surface (the
 * statusline's live line and its syncing matchup, the hook's list, `vibe`'s
 * segment): the main competition's picked match, each extra team's in the
 * file's order, then the rest, the main competition's others as given. `yours`
 * is how many lead: one per team, because a team plays one match at a time (a
 * second one a snapshot claims is with the rest, so no file can make the part
 * of the line that is never cut longer than your teams). `mainPicked`: the
 * first is the main pick's. With no extra team it is
 * {@link pickAmbientMatch}'s order, whole.
 */
export function yoursFirst(
  main: readonly Match[],
  pick: AmbientPick,
  also: readonly AlsoMatches[],
): { ordered: FollowedMatch[]; yours: number; mainPicked: boolean } {
  const mine = pickAmbientMatch(main, pick).map((match): FollowedMatch => ({ match }));
  const mainPicked = mine[0] !== undefined && isPicked(mine[0].match, pick);
  const lead = mainPicked ? 1 : 0;
  const extras = also.map(({ of, items }) => items.map((match): FollowedMatch => ({ match, also: of })));
  const first = [...mine.slice(0, lead), ...extras.flatMap((e) => e.slice(0, 1))];
  return { ordered: [...first, ...mine.slice(lead), ...extras.flatMap((e) => e.slice(1))], yours: first.length, mainPicked };
}

/**
 * Whether a cached record, RAW or sealed, can only be a match of two teams
 * other than `team` (core's `isOtherTeam`, of both sides). Asked before any
 * seal, it is the cheap half of an extra team's narrowing: a league's list
 * holds twenty other clubs' matches, and a seal is the hot path's cost. Every
 * other record is sealed, as the main competition's are, and the sealed one
 * says whose it is ({@link isPicked}); one that still does not say (a side with
 * no id, under another label) is unreadable to that team's reader, never
 * another club's.
 */
export function isOthersMatch(record: unknown, team: Pin): boolean {
  if (!record || typeof record !== 'object') return false;
  const { home, away } = record as { home?: unknown; away?: unknown };
  return isOtherTeam(home, team) && isOtherTeam(away, team);
}

/**
 * Terminals whose renderer doesn't compose regional-indicator pairs into flag
 * emoji — they show the boxed letters instead (🇨🇭 → "CH", 🇧🇦 → "BA"), which is
 * noisier than the plain 3-letter code. We default these to codes.
 */
const FLAGLESS_TERMINALS = new Set(['WarpTerminal']);

/**
 * Whether to render emoji flags in the statusline/hook. Explicit CLAUDINHO_FLAGS
 * wins (on/off); otherwise auto — off on a terminal known not to render flag
 * emoji (e.g. Warp), on everywhere else. Pure given an env snapshot so callers
 * resolve it once and pass the boolean into the (env-free) render functions.
 */
export function flagsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = (env.CLAUDINHO_FLAGS ?? '').trim().toLowerCase();
  if (v === 'off' || v === '0' || v === 'no' || v === 'false') return false;
  if (v === 'on' || v === '1' || v === 'yes' || v === 'true') return true;
  return !FLAGLESS_TERMINALS.has(env.TERM_PROGRAM ?? '');
}
/** Refresh the cache when it's older than this during a live window. */
export const LIVE_TTL_MS = 15_000;

/** Are we inside a potential live window for any fixture? (cheap, static) */
export function inLiveWindow(now = Date.now(), fixtures: Match[] = allFixtures()): boolean {
  return fixturesInLiveWindow(now, fixtures).length > 0;
}

/**
 * Both sides known — neither is an unresolved bracket placeholder (🏳️). A club
 * side has no flag and IS known: a club fixture is resolved.
 */
function isResolvedFixture(m: Match): boolean {
  return !isPlaceholderSide(m.home) && !isPlaceholderSide(m.away);
}

/**
 * Minimal Match shape the render paths rely on: `id` (mergeLive keying),
 * `kickoff` string (byKickoff sorts with localeCompare — a missing kickoff
 * throws), and both team codes. A cached element failing this is DROPPED, so a
 * partially-poisoned cache degrades to "that fixture is missing" instead of
 * throwing the whole statusline blank.
 */
function isMatchShaped(m: unknown): m is Match {
  const x = m as Match | null | undefined;
  return (
    !!x &&
    typeof x === 'object' &&
    typeof x.id === 'string' &&
    typeof x.kickoff === 'string' &&
    !!x.home?.code &&
    !!x.away?.code
  );
}

/**
 * How long after its kickoff a fixture the feed still lists as SCHEDULED stays
 * the countdown's (inclusive): a kickoff the feed has not marked live yet. The
 * provider's status lags the whistle by minutes (measured Oct 17, 2026: about
 * five), and in that gap the countdown must not jump to the next match. Past
 * this, a fixture still SCHEDULED is not due: the line moves on.
 */
export const KICKOFF_DUE_MS = 30 * 60_000;

/**
 * A DUE fixture: its kickoff passed by at most {@link KICKOFF_DUE_MS} (kickoff
 * <= now <= kickoff + the bound), its status exactly SCHEDULED. An unreadable
 * kickoff is never due. The countdown leaves out one the snapshot holds in play
 * ({@link heldInPlay}), as it does an upcoming one.
 */
function isDue(m: Match, nowMs: number): boolean {
  if (m.status !== 'SCHEDULED') return false;
  const k = Date.parse(m.kickoff);
  return k <= nowMs && nowMs <= k + KICKOFF_DUE_MS;
}

/**
 * An UPCOMING fixture, as the countdown has it: its kickoff strictly after the
 * request's clock (and, by core's `isUpcoming`, not postponed or cancelled). A
 * kickoff at or before the clock is a candidate only as a due one
 * ({@link isDue}): exactly at kickoff, a record LIVE, HT or FT is not "now".
 */
function isAhead(m: Match, nowMs: number): boolean {
  return Date.parse(m.kickoff) > nowMs && isUpcoming(m, new Date(nowMs));
}

/** What one snapshot holds in play ({@link heldInPlay}). */
export interface HeldInPlay {
  /** Whether it holds this fixture in play. */
  readonly holds: (m: Match) => boolean;
  /** The ids its live list has in play ({@link inPlayIds}). */
  readonly liveIds: () => ReadonlySet<string>;
}

/**
 * THE rule for a fixture HELD IN PLAY, which the countdown never names and the
 * syncing window takes before its kickoff: the fixture's kickoff is within
 * {@link KICKOFF_DUE_MS} of the clock, before or after, inclusive, and its own
 * record says it is in play, or the snapshot's record of play holds its id (`playRecordIds`: seen in play, or
 * finished in the record's last 10 minutes), or its live list has it in play
 * ({@link inPlayIds}) in a snapshot whose stamp is believed (`stampAgeMs`) and
 * no earlier than {@link KICKOFF_DUE_MS} before that kickoff. Past either bound
 * the evidence can be of another day: a match called off and moved keeps its
 * old live record until the next live read.
 *
 * Neither set is read before a fixture inside the bound is asked of, and each
 * is read at most once: one answer is made a snapshot and handed to its
 * readers.
 */
export function heldInPlay(state: CacheState | undefined, nowMs: number): HeldInPlay {
  let played: ReadonlySet<string> | undefined;
  let live: ReadonlySet<string> | undefined;
  const liveIds = () => (live ??= inPlayIds(state));
  // When the live list was read; a stamp nobody believes is before every kickoff.
  const readMs = nowMs - ageMs(state, nowMs);
  return {
    liveIds,
    holds: (m) => {
      const k = Date.parse(m.kickoff);
      if (!(Math.abs(nowMs - k) <= KICKOFF_DUE_MS)) return false;
      if (isLive(m.status)) return true;
      played ??= playRecordIds(state?.play, nowMs);
      return played.has(m.id) || (readMs >= k - KICKOFF_DUE_MS && liveIds().has(m.id));
    },
  };
}

/**
 * The countdown's RESOLVED candidates, earliest kickoff first: the upcoming
 * fixtures ({@link isAhead}) and the due ones ({@link isDue}) together, none
 * the snapshot holds in play ({@link heldInPlay}). Skips unresolved knockout
 * placeholders so the countdown fails closed to "⚽ —" rather than leaking
 * "🏳️ vs 🏳️" once the group stage ends and every static fixture is a
 * placeholder.
 */
function countdownCandidates(nowMs: number, fixtures: readonly Match[], held: HeldInPlay): Match[] {
  return [...fixtures]
    .sort(byKickoff)
    .filter((m) => isResolvedFixture(m) && (isAhead(m, nowMs) || isDue(m, nowMs)) && !held.holds(m));
}

export interface PromptOpts {
  /**
   * Whose match the line prefers (`pickAmbientMatch`): `CLAUDINHO_TEAM` by code,
   * else the saved pin. With that team's match in play the line shows it and
   * COUNTS the others (`+N`); the syncing matchup and the countdown name its
   * fixture first. A preference, never a filter: with nothing of that team's,
   * the line is what it is with no pick.
   */
  pick?: AmbientPick;
  /**
   * The extra saved teams in effect, in the file's order ({@link AlsoTeam}).
   * Absent or empty: the main competition alone, as ever.
   */
  also?: readonly AlsoTeam[];
  /** Compact (flags + score only). When false, includes 3-letter codes. */
  compact?: boolean;
  /**
   * Max live matches to show inline before collapsing the rest into "+N".
   * Capped at DEFAULT_MAX_SEGMENTS regardless — this is a one-line surface.
   * It limits the others, never one of YOUR matches ({@link yoursFirst}).
   */
  max?: number;
  /** Render emoji flags (default true); false → 3-letter codes (flagless terminals). */
  flags?: boolean;
  now?: Date;
  /**
   * Whether the bundled (World Cup) schedule actually describes what we're
   * following. False when `CLAUDINHO_COMPETITION` points elsewhere, which makes
   * the bundle's "every window has elapsed" answer meaningless — so the
   * post-tournament sign-off is suppressed and we fall back to `⚽ —`.
   * Resolved by the caller (this module stays env-free, like `flags`).
   */
  defaultCompetition?: boolean;
  /**
   * The cached teams' kind, the competition's written fact (`TEAM_KIND`),
   * resolved by the caller like `defaultCompetition`: a `nation` side carries
   * its generated flag, a `club` side none. Absent: `nation` on the bundled
   * competition (the World Cup fields nations, by the written table), `club`
   * off it. It is not the same question as `defaultCompetition`: six nation
   * competitions are not the bundle.
   */
  teamKind?: TeamKind;
  /**
   * The width to fit the line to, in display columns (`ambient --columns N`):
   * never wider than the line's own ceiling, {@link MAX_LINE_COLUMNS}. Absent
   * (or not a positive number): that ceiling, as `prompt` has always had it.
   */
  columns?: number;
  /**
   * The language of the line's own tokens, passed by `ambient --json` alone
   * (the CLI's resolved `lang`, never read from the environment here): the
   * countdown is core's `countdownPhrase`, the syncing phrase core's
   * `ambient.syncing`, the live segment's `HT` and `LIVE` core's `status.ht`
   * and `status.live`. The overflow marker (`+N`, `+more`), the sign-off and
   * nothing known stay English in every language. Absent: today's English
   * literals, as `prompt`, `hook` and `vibe` print them.
   */
  lang?: string;
}

/**
 * The kind a hot-path reader seals the cache with when its caller stated none:
 * the bundle fields nations; anything else is read as clubs (no flag is
 * generated from a name nobody vouched for).
 */
export function defaultTeamKind(defaultCompetition: boolean | undefined): TeamKind {
  return defaultCompetition === false ? 'club' : 'nation';
}

/**
 * A team's compact token: its emoji flag, or its code when flags are off OR
 * the side has no flag (a club): nothing in the flag's place.
 */
function teamTok(t: { code: string; flag?: string }, flags: boolean): string {
  return flags && t.flag ? t.flag : t.code;
}

/**
 * One match as a segment (no leading icon), e.g. "🇪🇸 1–1 🇮🇶 87'", or a
 * club's "ARS 2–1 CHE 50'", with where its score token is in it (`score`, the
 * code-unit offset of `scoreline(m)`), which the band's parts style.
 */
function matchSegment(m: Match, compact: boolean, flags: boolean, lang?: string): Segment {
  // The status tokens in `lang` when the caller passed one (`ambient --json`), else the English literals.
  const ht = lang === undefined ? 'HT' : i18n(lang, 'status.ht');
  const live = lang === undefined ? 'LIVE' : i18n(lang, 'status.live');
  const minute = m.status === 'HT' ? ht : m.minute ? `${m.minute}'` : live;
  // Codes only when flags are off: a flagless terminal would render the flag
  // as boxed letters, so the code already carries that info without the
  // noise. Compact and non-compact converge there (the code is the whole
  // token). A side with no flag (a club) renders its code in either layout.
  const home = !flags ? m.home.code : compact ? teamTok(m.home, true) : withFlag(m.home.code, m.home.flag, 'home');
  const away = !flags ? m.away.code : compact ? teamTok(m.away, true) : withFlag(m.away.code, m.away.flag, 'away');
  const score = scoreline(m);
  return { text: `${home} ${score} ${away} ${minute}`, score: [home.length + 1, home.length + 1 + score.length] };
}

/** A range of a line's text, in UTF-16 code units: `[start, end)`. */
type Range = readonly [number, number];

/** A live segment's text and its score token's range in it. */
interface Segment {
  readonly text: string;
  readonly score: Range;
}

/** A line as the renderer chose it, with the ranges of its score tokens (`strong` in the band's parts). */
interface Rendered {
  readonly text: string;
  readonly strong: readonly Range[];
  /** The match it names first, before any cut; absent on a line that names none. */
  readonly lead?: FollowedMatch;
  /** It is the syncing line. */
  readonly syncing?: true;
}

/** A line with no score token in it: the countdown, the syncing line, nothing known, the sign-off. */
const plain = (text: string, of: Pick<Rendered, 'lead' | 'syncing'> = {}): Rendered => ({ text, strong: [], ...of });

/** How many leading code units two strings share. */
function sharedPrefix(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a.charCodeAt(i) === b.charCodeAt(i)) i++;
  return i;
}

/**
 * The ranges that survive a cut of `from` into `to`: a cut keeps a prefix of
 * the text (then its ellipsis), so a range survives whole when it ends inside
 * the prefix the two share; a token the cut went through is not kept.
 */
function keptRanges(from: string, to: string, ranges: readonly Range[]): Range[] {
  if (from === to) return [...ranges];
  const kept = sharedPrefix(from, to);
  return ranges.filter(([, end]) => end <= kept);
}

/**
 * The band's parts of a line: its text split at the score ranges, those
 * `strong`, the rest plain, no empty part. Their texts joined must be the
 * line; when they would not be (a range out of order or outside the text),
 * the line is one plain part.
 */
function partsOf(line: string, strong: readonly Range[]): AmbientLinePart[] {
  const parts: AmbientLinePart[] = [];
  let at = 0;
  for (const [start, end] of strong) {
    if (start < at || end <= start || end > line.length) return [{ text: line }];
    if (start > at) parts.push({ text: line.slice(at, start) });
    parts.push({ text: line.slice(start, end), style: 'strong' });
    at = end;
  }
  if (at < line.length || parts.length === 0) parts.push({ text: line.slice(at) });
  return parts.map((p) => p.text).join('') === line ? parts : [{ text: line }];
}

/**
 * Render the one-line status. Pure: given a cache snapshot and options, returns
 * the string. Never throws on bad input.
 */
/**
 * The live matches we can trust from a cache snapshot: cache must be recent,
 * `live` must be an array, and each entry must be a well-formed match. Guards
 * against a corrupt cache (?? only catches null/undefined) so callers never
 * throw on bad input. Returns [] when there's nothing trustworthy/live.
 */
/**
 * Cache records the hot path will sanitize. Far above any real matchday (12),
 * and the ceiling on how much work a cache file can make the statusline do.
 *
 * A cache holding more live matches than this is already lying — an attacker
 * with write access could equally have deleted the real fixture — so the
 * trade-off is bounded work against a hypothetical hidden record, and work
 * wins on a surface that renders on every prompt.
 */
export const MAX_LIVE_CONSIDERED = 64;

/**
 * Records we are willing to SEAL before giving up, however many look live.
 *
 * Higher than the result cap so junk cannot crowd out a real match, but finite
 * so a poisoned cache cannot make the hot path scale with the file.
 */
const MAX_LIVE_EXAMINED = 512;

/**
 * The first pass of every scan of a cached list ({@link scanLive},
 * {@link sealFixtures}, {@link teamSchedule}), which seals nothing: the records
 * the second pass reads, in the file's order. Each of the first
 * {@link MAX_LIVE_EXAMINED} names its id before any test, a later record of an
 * id is compared with the first and read no further (`onePerId.ts`), and no
 * record of an id whose records differ is given, so it takes no sealed place.
 * `skips`: a record this reader leaves unread (another club's match, for an
 * extra team's); it still names its id. `splitRead`: a split id some record of
 * which was not skipped, so the list read is not whole.
 */
function firstRecords(list: readonly unknown[], skips?: (record: unknown) => boolean): { records: readonly unknown[]; splitRead: boolean } {
  const copies = new IdCopies();
  const first: unknown[] = [];
  const examined = Math.min(list.length, MAX_LIVE_EXAMINED);
  for (let i = 0; i < examined; i++) {
    const rec = list[i];
    const skipped = skips?.(rec) === true;
    const id = namedId(rec);
    if (id !== undefined && copies.repeats(id, rec, skipped)) continue;
    if (!skipped) first.push(rec);
  }
  if (!copies.anySplit) return { records: first, splitRead: false };
  const split = (rec: unknown): boolean => {
    const id = namedId(rec);
    return id !== undefined && copies.isSplit(id);
  };
  return { records: first.filter((rec) => !split(rec)), splitRead: copies.splitRead };
}

/**
 * Cached knockout fixtures, sealed until we have enough — NOT sliced first.
 *
 * The sibling of the live-list bug, and it survived the round that fixed that
 * one: this took the first 64 records passing a cheap shape test and sealed
 * those, so 64 malformed shapes could hide the first real resolved pairing and
 * the statusline fell back to "⚽ —" with a confirmed tie sitting in the cache.
 * Bound the CANDIDATES examined, not the RESULTS kept.
 *
 * One record per match id ({@link firstRecords}): an id whose records differ
 * gives none, and the list is then not `complete`. `truncated` only when
 * records past the examined bound, or past the sealed cap, were left unread; a
 * later copy is compared, so it is not one.
 *
 * `events: false` — this surface renders a scoreline, not a timeline, and
 * sealing per-event labels is the dominant cost on a 150ms budget.
 *
 * `kind` is the competition's written team kind: a nation side keeps its
 * generated flag, a club side has none (the call states it; nothing is
 * inferred from the records).
 */
export function sealFixtures(raw: unknown, kind: TeamKind): BoundedList<Match> {
  if (raw === undefined) {
    return { items: [], total: 0, shown: 0, truncated: false, complete: true };
  }
  if (!Array.isArray(raw)) {
    return { items: [], total: 0, shown: 0, truncated: false, complete: false };
  }
  const { records, splitRead } = firstRecords(raw);
  const out: Match[] = [];
  let truncated = raw.length > MAX_LIVE_EXAMINED;
  let readable = !splitRead;
  for (const rec of records) {
    if (out.length >= MAX_LIVE_CONSIDERED) {
      truncated = true;
      break;
    }
    if (!isMatchShaped(rec)) {
      readable = false;
      continue;
    }
    const sealed = parsedValue(parseCachedMatch(rec, { events: false, teamKind: kind }));
    if (sealed) out.push(sealed);
    else readable = false;
  }
  const complete = !truncated && readable;
  return {
    items: out,
    // Exact only when complete; otherwise this is the number actually sealed.
    // Callers use a nonnumeric marker for an incomplete scan.
    total: out.length,
    shown: out.length,
    truncated,
    complete,
  };
}

export function liveMatchesFromCache(
  state: CacheState | undefined,
  nowMs: number,
  /** The competition's written team kind (see `sealFixtures`), stated by every caller. */
  kind: TeamKind,
  /** An extra team's reader: that team's matches alone. Another club's is examined, never sealed, and is no reason to call the list incomplete. */
  team?: Pin,
): BoundedList<Match> {
  return scanLive(state, nowMs, kind, team).list;
}

/** Each extra team's live matches, from its own snapshot: what the line, the hook and `vibe` add to the main list. */
export function alsoLive(also: readonly AlsoTeam[] | undefined, nowMs: number): AlsoLive[] {
  return (also ?? []).map((of) => {
    const { list, splitRead } = scanLive(of.state, nowMs, of.teamKind, of.team);
    return { of, items: list.items, complete: list.complete, splitRead };
  });
}

/** A followed snapshot's own syncing window ({@link syncingWindow}), an extra team's being that team's alone. */
function ownWindow({ of, complete, read, held }: SnapshotLive, nowMs: number, pick?: AmbientPick): Match[] | undefined {
  const { cachedFixtures, schedule } = read ?? countdownSchedule(of.state, of.defaultCompetition, of.teamKind, of.team);
  return syncingWindow(of.state, nowMs, liveWhole(complete, of.state), of.defaultCompetition, cachedFixtures, schedule, pick, held ?? heldInPlay(of.state, nowMs), of.team);
}

/**
 * Whether the live matches a surface shows are ALL it can say of the followed
 * competitions (else it says "more", with no number: `+more`, the hook's last
 * line). Not when a cached list was not scanned whole (an extra team's that
 * holds that team's match is enough: it is all you follow there, unless its
 * scan dropped a split id it read, `splitRead`: the match dropped may be the
 * team's), and not when a snapshot with no live match read is in its own
 * syncing window: by itself it would say "syncing", and another competition's
 * live match must not hide that. With one competition followed the second
 * never applies (a live line has a match read from it).
 */
export function liveListsWhole(main: SnapshotLive, also: readonly AlsoLive[], nowMs: number): boolean {
  const syncing = (s: SnapshotLive) => s.items.length === 0 && ownWindow(s, nowMs) !== undefined;
  return main.complete && !syncing(main) && also.every((a) => (a.items.length > 0 && !a.splitRead) || (a.complete && !syncing(a)));
}

/**
 * {@link liveMatchesFromCache}, with the cached record each sealed match was
 * made from (`sources[i]` for `list.items[i]`), for the one reader that reads a
 * field the seal does not carry: the ambient view's `lastGoal`, which it
 * re-seals itself. The list is the same list, by the same rules.
 */
export function liveRecordsFromCache(
  state: CacheState | undefined,
  nowMs: number,
  kind: TeamKind,
  team?: Pin,
): { list: BoundedList<Match>; sources: readonly object[] } {
  const { list, sources } = scanLive(state, nowMs, kind, team);
  return { list, sources };
}

/**
 * The ids the snapshot's RAW live list holds in play: the id of every record
 * among its first {@link MAX_LIVE_EXAMINED} (the live scan's examined) that
 * reads as in play ({@link readsInPlay}: a live status and a code on both
 * sides), whether or not it seals, whether or not an extra team's reader skips
 * it as another club's, a first copy of its id or a later one, and whatever the
 * snapshot's age: the live list's display window (`DISPLAY_STALE_MS`) is not
 * asked here. Each reader has its own bound on a stale record: the finished
 * list hides a match only for its entry's own ten minutes (`FINISHED_TTL_MS`),
 * and {@link heldInPlay} asks when the list was read. A finished record left in
 * the live list is not in play there, and keeps nothing out. Built only for a
 * finished entry that reaches its check, or for a fixture near its kickoff that
 * the record of play does not hold.
 */
function inPlayIds(state: CacheState | undefined): Set<string> {
  const inPlay = new Set<string>();
  const raw: unknown = state?.live;
  if (!Array.isArray(raw)) return inPlay;
  const examined = Math.min(raw.length, MAX_LIVE_EXAMINED);
  for (let i = 0; i < examined; i++) {
    const rec: unknown = raw[i];
    const id = namedId(rec);
    if (id !== undefined && readsInPlay(rec)) inPlay.add(id);
  }
  return inPlay;
}

/** The live reader's cheap test, before any seal: a record that reads as in play (a live status, a code on both sides). */
function readsInPlay(raw: unknown): raw is object {
  if (!raw || typeof raw !== 'object') return false;
  const m = raw as Match;
  return isLive(m.status) && !!m.home?.code && !!m.away?.code;
}

/**
 * THE live list's scan, for {@link liveMatchesFromCache},
 * {@link liveRecordsFromCache} and {@link alsoLive}.
 *
 * One record per match id (`onePerId.ts`): every examined record whose `id` is
 * a string names it, before an extra team's reader skips it as another club's;
 * a later record of an id is compared with the first, never sealed, and takes
 * no place among the {@link MAX_LIVE_CONSIDERED} sealed (it is one of the
 * {@link MAX_LIVE_EXAMINED} examined); an id whose records differ gives none,
 * and the list is then not whole unless every record of it was another club's
 * skipped by an extra team's reader (`splitRead`: a split id some record of
 * which was read).
 *
 * Two passes over the examined records. The first names every id and compares
 * every later copy, and seals nothing; the second tests and seals. So a split
 * id is known before any record is sealed: none of its records is sealed, and
 * it takes no sealed place. The second pass reads, in the file's order, each
 * first record of an id that is not split, and each record that names none,
 * that an extra team's reader does not skip; the {@link MAX_LIVE_CONSIDERED}
 * sealed places go to the first of them that seal. With no more records than
 * that for it to read, it reads the same records whatever the order.
 *
 * The cap on the sealed stops SEALING, not examining: the first pass reads on
 * to the examined cap, so a record past it still names its id and a later copy
 * is still compared; a record the second pass reads past it is left unsealed,
 * and the list is then cut (`truncated`, not `complete`).
 */
function scanLive(
  state: CacheState | undefined,
  nowMs: number,
  kind: TeamKind,
  team: Pin | undefined,
): { list: BoundedList<Match>; sources: readonly object[]; splitRead: boolean } {
  const fresh = state && ageMs(state, nowMs) < DISPLAY_STALE_MS;
  const rawLive = fresh ? state?.live : [];
  if (!Array.isArray(rawLive)) {
    return { list: { items: [], total: 0, shown: 0, truncated: false, complete: false }, sources: [], splitRead: false };
  }
  const liveArr = rawLive;

  // SEAL UNTIL WE HAVE ENOUGH — do not slice first and seal the slice.
  //
  // Sealing is grapheme-level over ~8 fields, so it cannot run on every record
  // of an unbounded file (measured 2,487ms at 20,000 records against a 150ms
  // budget). The previous fix took the first 64 records passing a CHEAP shape
  // test and sealed those — which meant 64 records that merely LOOK live, and
  // seal to nothing, consumed the whole budget and hid a real live match behind
  // them. The statusline showed a countdown while a match was being played,
  // which is the failure this surface exists to avoid.
  //
  // Bounding the CANDIDATES examined keeps the work bounded; bounding the
  // RESULTS keeps a real match from being crowded out by junk.
  const out: Match[] = [];
  const sources: object[] = [];
  // Pass 1, nothing sealed. With every record another club's (an extra team's reader), pass 2 reads nothing.
  const { records, splitRead } = firstRecords(liveArr, team && ((raw) => isOthersMatch(raw, team)));
  // Every record that sealed, kept or not: an extra team's reader pays for the ones that turn out another club's.
  let sealedCount = 0;
  // An id whose records differ gave none of them, and the list is then not whole.
  let readable = !splitRead;
  // A record past the sealed cap that the scan would have sealed: the list is cut there.
  let unsealed = false;
  // Pass 2, over the records pass 1 gave.
  for (const raw of records) {
    // Past the sealed cap a record is not sealed (pass 1 named its id and compared its copies).
    if (sealedCount >= MAX_LIVE_CONSIDERED) {
      unsealed = true;
      continue;
    }
    // Cheap test first: it costs nothing and skips most junk without sealing.
    if (!readsInPlay(raw)) {
      readable = false;
      continue;
    }
    const m = raw as Match;
    const sealed = parsedValue(parseCachedMatch(m, { events: false, teamKind: kind }));
    if (sealed) sealedCount++;
    // One that sealed and is not the team's is another club's, or does not say whose it is (a side with no id): the list
    // is then not whole. A pin with no id is known by its code alone, which a sealed side always states.
    if (sealed && (team === undefined || isPicked(sealed, { team }))) {
      out.push(sealed);
      sources.push(raw);
    } else if (!sealed || (team?.id !== undefined && !isOthersMatch(sealed, team))) readable = false;
  }
  const truncated = liveArr.length > MAX_LIVE_EXAMINED || unsealed;
  const complete = !truncated && readable;

  return {
    list: {
      items: out,
      total: out.length,
      shown: out.length,
      truncated,
      // False when we stopped early or a record was unreadable. In either case an
      // empty list must not render as the authoritative "nothing is on".
      complete,
    },
    sources,
    splitRead,
  };
}

/**
 * Live-match segments rendered before the rest collapse to "+N". A World Cup
 * matchday peaks well below this; the cap exists so a poisoned cache cannot
 * decide how long the user's prompt line is.
 */
const DEFAULT_MAX_SEGMENTS = 8;

/**
 * Hard ceiling on the whole rendered line, in display columns.
 *
 * The statusline's contract is a single short line in someone's prompt. Every
 * field is capped, but nothing capped the LINE — a poisoned cache produced a
 * ~850 KB single line. Applied as a wrapper over every branch rather than at
 * each `return`, so a branch added later cannot forget it.
 */
const MAX_LINE_COLUMNS = 200;

export function renderPrompt(state: CacheState | undefined, opts: PromptOpts = {}): string {
  return promptLine(state, opts).line;
}

/**
 * ONE render of the line, both forms: `unfitted`, what the renderer chose
 * before the width's final cut (so `TOURNAMENT_COMPLETE_LINE` and
 * `NOTHING_KNOWN_LINE` are themselves there, whatever the width), and `line`,
 * that string fitted to the width (`renderPrompt`'s answer). `ambient --json`
 * says what the line is from the first and prints the second. With them, what
 * only the renderer knows of the line it chose, whatever the width: whether it
 * is the syncing line, and the match it names first (`lead`), so no reader
 * works out the order again.
 */
export function promptLine(
  state: CacheState | undefined,
  opts: PromptOpts = {},
  /**
   * What the snapshot holds in play, from a caller that renders more than the
   * line (`ambientView`, which asks the same answer for `next`). Absent: the
   * line's own. Its sets are read only for a fixture near its kickoff
   * ({@link heldInPlay}), and the countdown's fixtures are asked of only when
   * there is no live match to show.
   */
  held?: HeldInPlay,
): { line: string; unfitted: string; parts: AmbientLinePart[]; syncing: boolean; lead: FollowedMatch | undefined } {
  const rendered = renderPromptLine(state, opts, held);
  const unfitted = rendered.text;
  const line = truncateVisible(unfitted, lineColumns(opts));
  // The band's parts, from the score ranges the fitter placed, through the
  // final cut as through every other: a token it went through is not strong.
  return {
    line,
    unfitted,
    parts: partsOf(line, keptRanges(unfitted, line, rendered.strong)),
    syncing: rendered.syncing === true,
    lead: rendered.lead,
  };
}

function renderPromptLine(state: CacheState | undefined, opts: PromptOpts = {}, given?: HeldInPlay): Rendered {
  const now = opts.now ?? new Date();
  const nowMs = now.getTime();
  const defaultCompetition = opts.defaultCompetition ?? true;
  const compact = opts.compact ?? true;
  const flags = opts.flags ?? true;
  const pick = opts.pick;
  const kind = opts.teamKind ?? defaultTeamKind(defaultCompetition);
  const held = given ?? heldInPlay(state, nowMs);

  const liveList = liveMatchesFromCache(state, nowMs, kind);
  const extras = alsoLive(opts.also, nowMs);
  const { ordered: live, yours, mainPicked } = yoursFirst(liveList.items, pick, extras);

  // The static bundle MERGED with the refresher's cached resolved knockout
  // fixtures — the bundle's KO slots are 🏳️ placeholders the hot path can't
  // resolve itself, so this overlay is how the statusline shows real pairings
  // (still NETWORK-FREE: reads only the cache). Used by both the syncing and
  // next-fixture branches below.
  const read = countdownSchedule(state, defaultCompetition, kind);
  const main: SnapshotLive = { of: { state, defaultCompetition, teamKind: kind }, items: liveList.items, complete: liveList.complete, read, held };
  const { schedule } = read;
  const width = lineColumns(opts);

  if (live.length > 0) {
    // Yours first (a preference, never a filter). When the main pick is in play
    // the line shows it, and the extra teams' beside it, and COUNTS the others
    // (`+N`): the matches the user asked about, and nothing dropped silently.
    // Otherwise every live match inline, separated by " · ".
    // CLAUDINHO_MAX caps how many render before the rest collapse to "+N", but
    // it is opt-IN: with no filter and no env var, `max` defaulted to
    // live.length, so the count was UNBOUNDED. A poisoned cache listing 500
    // matches produced a single ~850 KB "line", and this surface's entire
    // contract is that it is one short line in the user's prompt.
    // The cap is for the others: `yours` (at most one per saved team) is bounded
    // by itself, and none of it is cut for a count.
    const cap = opts.max && opts.max > 0 ? Math.min(opts.max, DEFAULT_MAX_SEGMENTS) : DEFAULT_MAX_SEGMENTS;
    const shown = live.slice(0, mainPicked ? yours : Math.max(yours, cap));
    // "+N" is only used when the reader finished and therefore knows the exact
    // set. An incomplete scan gets a nonnumeric marker: unexamined records may
    // be junk or valid matches, so no exact count exists.
    const overflow = live.length - shown.length;
    // The overflow marker is the honest part of this line — it is what says the
    // list is incomplete — so it must survive the width cap. Truncating the
    // whole line afterwards cut the marker off the end, turning a truncated
    // list back into one that looks complete. Reserve its room and append it;
    // a segment that does not fit beside it is counted in it.
    const segments = shown.map(({ match }) => matchSegment(match, compact, flags, opts.lang));
    return { ...fitLiveLine(segments, overflow, liveListsWhole(main, extras, nowMs), width), lead: live[0] };
  }

  // What each extra team has in its own snapshot: its syncing window (below)
  // and its countdown. Read only now: a live match beats both.
  const ahead = extras.map((a) => ({
    ...a,
    read: countdownSchedule(a.of.state, a.of.defaultCompetition, a.of.teamKind, a.of.team),
    held: heldInPlay(a.of.state, nowMs),
  }));

  // Cold/stale cache during a live window: say "live · syncing" (see
  // `syncingWindow`, the one rule, which the ambient view asks too).
  const win = ownWindow(main, nowMs, pick);
  const alsoWin = ahead.flatMap((a) => {
    const items = ownWindow(a, nowMs);
    return items ? [{ of: a.of, items }] : [];
  });
  if (win || alsoWin.length > 0) {
    const { ordered } = yoursFirst(win ?? [], pick, alsoWin);
    const first = ordered[0];
    // Drop the matchup when the first fixture in its window is still a
    // placeholder (a knockout the overlay hasn't resolved), or when off the
    // bundle there is none (the gate alone says a match can be on): never paste
    // a placeholder pairing; just say a match is on and we're syncing.
    const matchup =
      first && isResolvedFixture(first.match)
        ? `${teamTok(first.match.home, flags)} vs ${teamTok(first.match.away, flags)} `
        : '';
    const more = ordered.length - 1;
    const syncing = opts.lang === undefined ? 'live · syncing…' : i18n(opts.lang, 'ambient.syncing');
    return plain(fitWithMarker(`⚽ ${matchup}${syncing}`, more > 0 ? ` +${more}` : '', width), {
      syncing: true,
      ...(matchup ? { lead: first } : {}),
    });
  }

  // Nothing (relevant) live → next-fixture countdown over the merged schedule
  // (resolved knockout pairings show; unresolved 🏳️ slots are skipped, so this
  // fails closed to "⚽ —", never "🏳️ vs 🏳️"), the picked team's next first.
  // A DUE fixture (a kickoff passed by at most `KICKOFF_DUE_MS` that the feed
  // still lists as SCHEDULED) is a candidate beside the upcoming ones: the feed
  // lags the whistle, and the line must not jump to next week's match
  // meanwhile. A kickoff at or before the request's clock reads
  // "⚽ <home> vs <away> now" (core's `countdown` decides). A match the snapshot
  // holds in play is never one (`heldInPlay`); an extra team's is asked of its
  // OWN snapshot.
  const lead = soonestOfYours(
    countdownFixture(nowMs, schedule, pick, held),
    pick,
    ahead.map(({ of, read: own, held: theirs }) => ({ of, next: countdownFixture(nowMs, own.schedule, undefined, theirs) })),
  );
  if (lead) {
    const next = lead.match;
    const matchup = `${teamTok(next.home, flags)} vs ${teamTok(next.away, flags)}`;
    // In `lang` (`ambient --json`), core's one countdown phrase: the language's bare word for a kickoff at or before
    // the clock (`ahora`), else its `in`-phrase (`en 17m`). With none (`prompt`, `hook`, `vibe`), the English literals.
    if (opts.lang !== undefined) return plain(`⚽ ${matchup} ${countdownPhrase(opts.lang, next.kickoff, now)}`, { lead });
    const left = countdown(next.kickoff, now);
    return plain(left === COUNTDOWN_NOW ? `⚽ ${matchup} ${COUNTDOWN_NOW}` : `⚽ ${matchup} in ${left}`, { lead });
  }

  // Tournament provably over (every bundled fixture's window has closed) → sign
  // off instead of a permanent, unexplained "⚽ —". Deliberately NO star CTA and
  // no URL: this is the hot path, which re-renders on every prompt forever, and
  // star CTAs are interactive-surface-only (see starNudge.ts / AGENTS.md). The
  // sign-off WITH the CTA lives on `today`/`live`/`next`, where a human reads it.
  // Note this is checked AFTER the countdown, so a schedule with an unresolved
  // fixture still to come (a knockout slot not filled yet) falls through to
  // "⚽ —", never to the sign-off; a picked team with no fixture left counts
  // down to the next one of anyone's (the pick is a preference).
  // Gated on the bundled competition: the bundled schedule describes the World
  // Cup, so with CLAUDINHO_COMPETITION pointing elsewhere its "windows elapsed"
  // answer says nothing about that feed — signing off there would be a permanent
  // wrong line on a live competition. Falls back to "⚽ —". It is the MAIN
  // competition's alone: a finished World Cup followed beside another says nothing.
  if (defaultCompetition && isTournamentWindowOver(nowMs, schedule)) {
    return plain(TOURNAMENT_COMPLETE_LINE);
  }

  return plain(NOTHING_KNOWN_LINE);
}

/** The width a line is fitted to: the caller's `columns`, never above the ceiling. */
function lineColumns(opts: PromptOpts): number {
  const c = opts.columns;
  return typeof c === 'number' && c >= 1 ? Math.min(Math.floor(c), MAX_LINE_COLUMNS) : MAX_LINE_COLUMNS;
}

/**
 * A line and its overflow marker fitted to `width`: the marker is the honest
 * part of the line (it says the list goes on), so its room is RESERVED and it
 * is appended after the cut, never cut off the end. A body with no room left
 * beside the marker is dropped whole (no ellipsis), so the line is the marker
 * alone; a width that cannot hold the marker itself gets the marker cut to
 * it, never anything wider.
 */
function fitWithMarker(body: string, marker: string, width: number): string {
  const markerWidth = displayWidth(marker);
  if (markerWidth > width) return truncateVisible(marker, width);
  const room = width - markerWidth;
  return (room < 1 ? '' : truncateVisible(body, room)) + marker;
}

/**
 * The live line fitted to `width`: whole segments are kept while they fit
 * beside the marker, and the ones that do not are COUNTED in it (`+N`), as the
 * ones past `max` are; an incomplete scan keeps its nonnumeric `+more`. Only a
 * single segment wider than the width is cut, its marker reserved. The score
 * token of each segment placed is a range of the result (`strong`), unless
 * the cut went through it.
 */
function fitLiveLine(segments: readonly Segment[], overflow: number, complete: boolean, width: number): Rendered {
  const markerFor = (dropped: number): string =>
    !complete ? ' +more' : overflow + dropped > 0 ? ` +${overflow + dropped}` : '';
  const bodyOf = (kept: number): string => '⚽ ' + segments.slice(0, kept).map((g) => g.text).join(' · ');
  let kept = segments.length;
  while (kept > 1 && displayWidth(bodyOf(kept)) + displayWidth(markerFor(segments.length - kept)) > width) kept--;
  const body = bodyOf(kept);
  const text = fitWithMarker(body, markerFor(segments.length - kept), width);
  // Each placed segment's score range in the body: '⚽ ', then the segments
  // joined by ' · '.
  const ranges: Range[] = [];
  let offset = '⚽ '.length;
  for (const g of segments.slice(0, kept)) {
    ranges.push([offset + g.score[0], offset + g.score[1]]);
    offset += g.text.length + ' · '.length;
  }
  // The fit keeps a prefix of the body, then the marker: a range survives when
  // it ends inside what was kept of the body (a body dropped whole keeps none).
  return { text, strong: keptRanges(body, text, ranges).filter(([, end]) => end <= text.length) };
}

/**
 * {@link countdownSchedule} for an extra team: the same cached list merged over
 * the same schedule, holding that team's fixtures alone. Another team's record
 * is sealed only when its id is one of this team's fixtures: the feed replaced
 * that pairing, and the fixture is this team's no longer. Every other one is
 * examined and left out, so none costs a seal or takes a place in the list. One
 * record per match id ({@link firstRecords}): an id whose records differ, another
 * team's among them, changes nothing, so on the bundle its own fixture stands.
 */
function teamSchedule(raw: unknown, kind: TeamKind, team: Pin, defaultCompetition: boolean): ScheduleRead {
  const yours = (m: Match) => isPicked(m, { team });
  // Every bundled id keeps its place, another team's as undefined: two ties at one kickoff are told apart by this order, the main reader's.
  const byId = new Map((defaultCompetition ? allFixtures() : []).map((m): [string, Match | undefined] => [m.id, yours(m) ? m : undefined]));
  const cachedFixtures: Match[] = [];
  let sealed = 0;
  for (const rec of firstRecords(Array.isArray(raw) ? raw : []).records) {
    if (sealed >= MAX_LIVE_CONSIDERED) break;
    if (!isMatchShaped(rec) || (isOthersMatch(rec, team) && !byId.get(rec.id))) continue;
    const m = parsedValue(parseCachedMatch(rec, { events: false, teamKind: kind }));
    if (m) sealed++;
    if (!m || (!defaultCompetition && !hasLiveWindow(m.status))) continue;
    byId.set(m.id, yours(m) ? m : undefined);
    if (yours(m)) cachedFixtures.push(m);
  }
  return { cachedFixtures, schedule: [...byId.values()].filter((m) => m !== undefined) };
}

/**
 * What the countdown and the syncing line read: on the bundled competition
 * the static schedule merged with the refresher's resolved knockout pairings,
 * off it the schedule slice's display records alone (never the bundle). With
 * `team`, an extra team's reader ({@link teamSchedule}): both hold that team's
 * fixtures alone.
 */
export function countdownSchedule(
  state: CacheState | undefined,
  defaultCompetition: boolean,
  kind: TeamKind,
  team?: Pin,
): ScheduleRead {
  const raw = defaultCompetition ? state?.fixtures : state?.schedule?.fixtures;
  if (team !== undefined) return teamSchedule(raw, kind, team, defaultCompetition);
  // Sanitized like the live slice: cached fixtures render on the
  // countdown/syncing lines, so they get the same poisoned-cache defense.
  // Malformed entries (null, {}, missing kickoff/teams) are dropped, never
  // allowed to throw the whole statusline blank downstream.
  // On the bundled competition they are the refresher's resolved knockout
  // pairings; off it, the schedule slice's display records (the knockout slice
  // is the bundle's and is never filled there).
  const cachedFixtureList = sealFixtures(raw, kind);
  // A partial fixture overlay cannot prove a pairing is absent, but every
  // sealed pairing it does contain is safe to display. Off the bundle, a
  // display record the provider says is postponed, cancelled or FINISHED has
  // no window and nothing to count down to: it is named nowhere on the line,
  // by the index's own rule (`hasLiveWindow`).
  const cachedFixtures = defaultCompetition
    ? [...cachedFixtureList.items]
    : cachedFixtureList.items.filter((m) => hasLiveWindow(m.status));
  // Off the bundle the skeleton is ANOTHER competition's schedule: the
  // countdown may read cached fixtures only, never the bundle (audit A03).
  const bundle = defaultCompetition ? allFixtures() : [];
  const schedule = cachedFixtures.length ? mergeLive(bundle, cachedFixtures) : bundle;
  return { cachedFixtures, schedule };
}

/**
 * THE syncing window, asked only when no live match was read: a countdown here
 * is actively misleading (a match is on, and the schedule alone tells us
 * that), so the line says "live · syncing" until the refresher lands a
 * snapshot. A FRESH, NON-DEGRADED snapshot whose live slice is whole
 * (`liveWhole`: the scan, and the read that filled it as the snapshot states)
 * is trusted as-is (per the feed nothing is in play: early FT, delay,
 * postponement) and is no window; a degraded snapshot means "the fetch failed", not "the feed
 * said empty", so it must not bring the countdown back mid-match. An
 * incomplete scan only justifies "syncing" when the schedule says a match may
 * actually be on: on a quiet morning (or after the tournament), cache junk
 * must not turn into a false live-score outage claim. Returns the fixtures in
 * their window, and with them any whose kickoff is ahead and that the snapshot
 * holds in play ({@link heldInPlay}: it kicked off early), the picked team's
 * first, or undefined when there is no window. Off the bundle the list may be
 * empty: the gate alone says a match can be on. An extra team's (`team`) is
 * never empty, and names both sides: that competition's gate may be open for
 * another club's match, so without a fixture of the team's to name there is
 * nothing of yours to sync.
 */
/**
 * Whether the live slice the line read is WHOLE: the scan was
 * (`liveMatchesFromCache`'s `complete`), and the snapshot does not say the
 * read that filled it was not (`liveComplete: false`: an omitted record is
 * never "nothing on"). A snapshot that says nothing (written before the field)
 * is judged by its scan alone, as it always was.
 */
export function liveWhole(scanComplete: boolean, state: CacheState | undefined): boolean {
  return scanComplete && state?.liveComplete !== false;
}

export function syncingWindow(
  state: CacheState | undefined,
  nowMs: number,
  /** Whether the live slice is whole ({@link liveWhole}). */
  liveComplete: boolean,
  defaultCompetition: boolean,
  /** The sealed cached fixtures `countdownSchedule` read. */
  cachedFixtures: readonly Match[],
  schedule: Match[],
  pick: AmbientPick,
  /** What the snapshot holds in play. */
  held: HeldInPlay,
  /** An extra team's window: `cachedFixtures` and `schedule` are that team's alone (`countdownSchedule`). */
  team?: Pin,
): Match[] | undefined {
  if (team !== undefined) {
    const own = syncingWindow(state, nowMs, liveComplete, defaultCompetition, cachedFixtures, schedule, pick, held)?.filter(isResolvedFixture);
    return own?.length ? own : undefined;
  }
  const cacheFresh = !!state && state.degraded !== true && ageMs(state, nowMs) < DISPLAY_STALE_MS;
  if (cacheFresh && liveComplete) return undefined;
  const early = (m: Match) => Date.parse(m.kickoff) > nowMs && held.holds(m);
  if (!defaultCompetition) {
    // Off the bundle the schedule slice's GATE says whether a match can be in
    // play: a discovered fixture inside its window, or a match that was seen
    // in play and not yet seen to end. Not a probe: that is the refresher
    // asking a question, not a reason to say a match is on.
    if (!scheduleGateOpen(scheduleView(state?.schedule, nowMs), nowMs, { probe: false })) return undefined;
    // The fixtures there is a full record for (one that has none was left out
    // by `countdownSchedule`), inside their (flat) window or held in play
    // before it, the picked team's first.
    return pickAmbientMatch(
      cachedFixtures
        .filter((m) => {
          const k = Date.parse(m.kickoff);
          return (k <= nowMs && nowMs < k + LIVE_WINDOW_MS) || early(m);
        })
        .sort(byKickoff),
      pick,
    );
  }
  const ahead = schedule.filter(early).sort(byKickoff);
  const win = pickAmbientMatch([...fixturesInLiveWindow(nowMs, schedule), ...ahead], pick);
  return win.length > 0 ? win : undefined;
}

/**
 * The fixture the countdown names, THE rule the statusline line and `claudinho
 * ambient --json`'s `next` both use: among the RESOLVED upcoming fixtures (a
 * kickoff strictly after the clock) and the DUE ones (a kickoff passed by at
 * most {@link KICKOFF_DUE_MS}, inclusive, still SCHEDULED), never one the
 * snapshot holds in play (`held`), before its kickoff or after it, earliest
 * kickoff first, the picked team's first (an unresolved placeholder slot is
 * skipped, so the line fails closed to "⚽ —", never a placeholder pairing). A
 * kickoff at or before the clock is a candidate only as a due one, on the
 * bundled competition as off it.
 */
export function countdownFixture(
  nowMs: number,
  schedule: Match[],
  pick: AmbientPick,
  /** What the snapshot that schedule is from holds in play ({@link heldInPlay}). */
  held: HeldInPlay,
): Match | undefined {
  return pickAmbientMatch(countdownCandidates(nowMs, schedule, held), pick)[0];
}

/**
 * The match the countdown names across the saved teams: the SOONEST of yours,
 * a tie to the main competition's, then in the file's order. The main
 * competition's counts as yours when it is the pick's, or when there is no pick
 * (with no team there, the competition is what you follow). Only with nothing
 * of yours ahead is it the main competition's next of anyone, as it is for a
 * pick alone: a preference, never a filter.
 */
function soonestOfYours(
  main: Match | undefined,
  pick: AmbientPick,
  also: ReadonlyArray<{ readonly of: AlsoTeam; readonly next: Match | undefined }>,
): FollowedMatch | undefined {
  const yours: FollowedMatch[] = also.flatMap(({ of, next }) => (next ? [{ match: next, also: of }] : []));
  if (main && (!pick || isPicked(main, pick))) yours.unshift({ match: main });
  let soonest = yours[0];
  for (const y of yours) {
    if (soonest && Date.parse(y.match.kickoff) < Date.parse(soonest.match.kickoff)) soonest = y;
  }
  return soonest ?? (main && { match: main });
}
