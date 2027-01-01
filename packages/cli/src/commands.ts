import {
  allFixtures,
  bundleApplies,
  countdownPhrase,
  fixturesByDate,
  humanLabel,
  isTournamentWindowOver,
  formatDate,
  formatKickoff,
  kickoffLabel,
  kickoffPassed,
  parseDayArg,
  resolveDayArg,
  weekdayShort,
  formatBracketList,
  formatBracketTree,
  dateNoneRead,
  dateUnreached,
  dayAttribution,
  liveNoneRead,
  marketsNoneRead,
  matchNoneReadSentence,
  matchWindowSentence,
  nextHorizonSentence,
  nextNoneReadSentence,
  tableData,
  tableKeyArg,
  tableTitle,
  marketDisplayable,
  servedExtras,
  verdictExtras,
  verdictNotice,
  verdictQualifiers,
  cacheableKeys,
  getMarketSignals,
  resolvedValues,
  getMatchById,
  requestClock,
  isFinished,
  isLive,
  isReliableMarketSignal,
  isValidTimeZone,
  localDate,
  lookupTeam,
  makeMarketProvider,
  marketBlock,
  marketFixtureForTeam,
  marketLine,
  marketsCoverCompetition,
  marketScopeVerdict,
  modeLine,
  nextFixtureForPin,
  selectedCompetition,
  selectionExtras,
  competitionValue,
  selectionRefusal,
  selectionVerdict,
  capabilitiesOf,
  entryOf,
  listCompetitions,
  SUPPORTED,
  type CompetitionSelection,
  type SelectedCompetition,
  type NextFixtureResult,
  type FollowedTeam,
  MAX_ALSO,
  type Pin,
  pinsElsewhere,
  pinUnder,
  savedTeamsInEffect,
  savedSlug,
  competitionLabel,
  followedTeamsLabel,
  type UserConfig,
  type UserConfigRead,
  MARKETS_SCOPE_NOTE,
  marketSignalRendersFor,
  marketRelevant,
  matchFlair,
  matchFlairs,
  matchLocation,
  HASHTAG,
  resolveMarketSource,
  resolveTz,
  scoreline,
  t as i18n,
  momentWords,
  normalizeLang,
  isPinnedSide,
  joinSegments,
  liveSourceLabel,
  stageLabelI18n,
  teamKind,
  worldCupTeamId,
  timelineParts,
  type Stage,
  AMBIENT_API,
  type AmbientView,
  type CompetitionKey,
  DISCLAIMER,
  aheadFromEntries,
  dayCovered,
  dayPointer,
  livePointer,
  nextDayLines,
  nextDayReachable,
  nextKickoffLines,
  pointerExtras,
  pointerWanted,
  readAhead,
  scheduleSpan,
  todayCommand,
  readableTeam,
  typedTeam,
  type AheadRead,
} from '@claudinho/core';
import Table from 'cli-table3';
import { type CliConfig, edgeSelection, readSavedChoice } from './config';
import type { Translator } from './i18n';
import {
  awayCell,
  awayColumn,
  dataSource,
  disclaimer,
  flairOpts,
  header,
  homeCell,
  homeColumn,
  matchLine,
  midColumn,
  type Painter,
  painterFor,
  statusWord,
  tableTeamCell,
} from './format';
import { tilde } from './home';
import {
  getLiveMatches,
  getMatchesForDate,
  getNextFixtureForTeam,
  getStandings,
  getBracket,
  isKnownSource,
  KNOWN_SOURCES,
  makeAdapter,
} from './data';
import { readMarketCache, writeMarketCache } from './marketCache';
import { bumpRunCount, REPO_URL, shouldNudge } from './starNudge';
import { TAGLINE } from './tagline';
import type {
  Match,
  MarketProvider,
  MarketSignal,
  MarketSignalOptions,
  ProviderAdapter,
} from '@claudinho/core';
import { backoffInEffect, type CacheState, readCurrentState } from './cache';
import { DISCOVERY_TTL_MS, RELEVANT_BACK_MS, scheduleView } from './scheduleSlice';
import { ambientView } from './ambient';
import {
  type AlsoLive,
  alsoLive,
  type AlsoTeam,
  type AmbientPick,
  FIRST_RUN_LINE,
  flagsEnabled,
  NOTHING_KNOWN_LINE,
  liveMatchesFromCache,
  renderPrompt,
  yoursFirst,
} from './statusline';
import { renderHook } from './hook';
import { runRefresh, startRefresh } from './refresh';
import {
  type CursorStatusLinePayload,
  readCursorPayload,
  renderPromptOutput,
} from './cursorPayload';
import {
  CLAUDE_MCP_ONELINER,
  type InitResult,
  initCursorStatusline,
  initHook,
  initPlugin,
  initStatusline,
} from './install';
import { type BackoffLook, lookAtBackoff, withPersistedBackoff } from './providerBackoff';
import { writeFileAtomic } from './paths';
import { wrapLines } from './wrap';
import { rmSync } from 'node:fs';

/**
 * Command context. `adapter` and `adapters` are an optional injection seam:
 * production leaves both unset (commands build an adapter from `cfg.source`
 * and the competition they answer for), tests pass fakes so they never touch
 * the network. `adapter` is for the config's competition, `adapters` for the
 * saved extra ones (`next` across the saved teams reads several). An injected
 * adapter must serve the competition it is read for: the selection says what
 * the answer is for and the adapter reads it, so with any injected, a
 * competition none of them serves is refused before any read
 * ({@link adapterServing}), and the body and its label can never disagree.
 */
type Ctx = {
  cfg: CliConfig;
  t: Translator;
  adapter?: ProviderAdapter;
  adapters?: readonly ProviderAdapter[];
  marketProvider?: MarketProvider;
  /** Injection seam for time-dependent gates (market relevance, live windows). */
  now?: Date;
};

/**
 * The injected adapter, or one constructed from the configured source —
 * either way armed from the persisted provider backoff and persisting a
 * throttle it meets (audit A12; see providerBackoff.ts).
 */
function adapterFor(ctx: Ctx): ProviderAdapter {
  return adapterServing(ctx, ctx.cfg.competition);
}

/**
 * {@link adapterFor} for a stated competition: the selection's for every
 * competition-answering command; for `next` across the saved teams, each
 * team's; for `follow --team`, the competition being followed (resolved
 * exactly as the flag would be). `look` is the one look a command that asks
 * about several competitions together took at their backoffs (`lookAtBackoff`);
 * without it the adapter's own competition is looked at.
 */
function adapterServing(
  { cfg, adapter, adapters = [], now }: Ctx,
  competition: string,
  look?: BackoffLook,
): ProviderAdapter {
  const injected = adapter ? [adapter, ...adapters] : adapters;
  const serving = injected.find((a) => a.competition === competition);
  // An injected adapter for another competition would answer one competition
  // under another's name: refused before any is wrapped or read, and never
  // replaced by one that would reach the network.
  if (injected.length > 0 && !serving) {
    throw new InputError(
      `The injected adapter serves ${injected.map((a) => a.competition).join(', ')}; the command selected ${competition}.`,
    );
  }
  return withPersistedBackoff(serving ?? makeAdapter(cfg.source, { competition }), cfg.source, now, look);
}

/** Per-fetch budgets so optional market enrichment never blocks core output. */
type MarketFetchOpts = { deadlineMs?: number; timeoutMs?: number };
// Default-on annotation (today/match): tight — must not block render.
const DEFAULT_ON_MARKET_OPTS: MarketFetchOpts = { deadlineMs: 2000, timeoutMs: 2500 };
// The dedicated `markets` command: the user is explicitly waiting, so allow more.
const MARKETS_CMD_OPTS: MarketFetchOpts = { deadlineMs: 12000, timeoutMs: 6000 };

/**
 * Market signals for a set of matches. With an injected provider (tests), use it
 * directly. Otherwise read through a short on-disk cache (positive AND negative)
 * around the default provider so repeated cold commands don't re-hit the data
 * source. NEVER reached from the statusline/hook hot path.
 */
/**
 * Signals, plus whether we actually managed to CHECK every fixture.
 *
 * `complete: false` means at least one fixture was never resolved — a timeout,
 * an unreadable payload, a deadline. It is not the same as "this fixture has no
 * market", and collapsing the two is how an outage renders as the confident
 * "No market signals available", which is the confidently-wrong output this
 * project refuses everywhere else.
 */
interface MarketSignalsResult {
  readonly signals: Map<string, MarketSignal>;
  readonly complete: boolean;
}

type MarketProviderFactory = (source: string | undefined, competition: string) => MarketProvider;

/**
 * `now` is the request's clock, REQUIRED: the provider stamps a signal's
 * staleness by the clock it is handed (`options.now`), so a read without it
 * would judge a signal priced at the request's clock by the wall clock. It is
 * handed to the provider on every branch (the injected provider, a free one,
 * the Polymarket cache miss), and a cache hit is sealed against it, so its
 * staleness is this request's. The market cache's TTL is its own (not the
 * request's clock).
 */
export async function marketSignalsFor(
  ctx: Ctx,
  matches: Match[],
  baseOpts: MarketFetchOpts,
  now: Date,
  providerFactory: MarketProviderFactory = makeMarketProvider,
): Promise<MarketSignalsResult> {
  const opts: MarketSignalOptions = { ...baseOpts, now };
  if (ctx.marketProvider) {
    const b = await getMarketSignals(ctx.marketProvider, matches, opts);
    return { signals: resolvedValues(b), complete: b.complete };
  }
  const source = resolveMarketSource();
  // Dev/demo/no-op providers ('fake'/'none') are free — skip the on-disk cache.
  if (source !== 'polymarket') {
    const b = await getMarketSignals(providerFactory(source, ctx.cfg.competition), matches, opts);
    return { signals: resolvedValues(b), complete: b.complete };
  }
  const competition = ctx.cfg.competition;
  // The cache's TTL on its own clock (the wall clock); a hit sealed against the
  // request's, so its staleness is this request's judgement, not the writer's.
  const { signals: cached, checked: cachedIds } = readMarketCache(
    'polymarket',
    competition,
    Date.now(),
    now,
  );
  const result = new Map<string, MarketSignal>();
  const miss: Match[] = [];
  for (const m of matches) {
    const hit = cached.get(m.id);
    // A cached signal that would not RENDER for THIS fixture is not a hit. It
    // is keyed by match id, but the fixture behind that id can change (a
    // knockout slot degrading back to a placeholder), and keeping it both hid
    // the market line and suppressed the refetch that could produce a real one.
    if (hit && marketSignalRendersFor(m, hit)) {
      result.set(m.id, hit);
      continue;
    }
    if (!hit && cachedIds.has(m.id)) continue; // definitive negative within TTL
    miss.push(m);
  }
  let complete = true;
  if (miss.length > 0) {
    const batch = await getMarketSignals(providerFactory('polymarket', competition), miss, opts);
    const fetched = resolvedValues(batch);
    // Cache hits and remembered negatives are settled; only the fetched slice
    // can leave us not knowing.
    complete = batch.complete;
    // Negative-cache only ids whose verdict may be REMEMBERED (see
    // `isCacheable`): a conclusion drawn from a payload we READ, which includes
    // a stable ambiguity. A shape we could not read and a deadline that expired
    // are omitted, so neither suppresses the refetch that would recover.
    writeMarketCache('polymarket', competition, [...cacheableKeys(batch)], fetched);
    for (const [id, s] of fetched) result.set(id, s);
  }
  return { signals: result, complete };
}

/**
 * Strict-gated signals for the default-on annotation; empty when markets are off.
 * `now` is the request's clock (the one its command read once): relevance and
 * freshness are judged by it, never by the wall clock.
 */
async function reliableMarketSignals(
  ctx: Ctx,
  matches: Match[],
  now: Date,
): Promise<MarketSignalsResult> {
  if (ctx.cfg.markets === false) return { signals: new Map(), complete: true };
  // Market reads are pre-match/in-play artifacts: never fetch (or show) them
  // for finished matches — "markets favor X" after full time reads as a bug.
  const relevant = matches.filter((m) => marketRelevant(m, now));
  if (relevant.length === 0) return { signals: new Map(), complete: true };
  const raw = await marketSignalsFor(ctx, relevant, DEFAULT_ON_MARKET_OPTS, now);
  const out = new Map<string, MarketSignal>();
  for (const [id, s] of raw.signals) {
    const m = relevant.find((x) => x.id === id);
    // Re-check against the fixture being shown: a cached signal must not render
    // against a degraded placeholder that inherited its id (fail closed).
    if (m && isReliableMarketSignal(s, { now }) && marketSignalRendersFor(m, s)) out.set(id, s);
  }
  return { signals: out, complete: raw.complete };
}

async function reliableMarketSignalFor(
  ctx: Ctx,
  match: Match,
  now: Date,
): Promise<{ signal: MarketSignal | undefined; complete: boolean }> {
  const result = await reliableMarketSignals(ctx, [match], now);
  return { signal: result.signals.get(match.id), complete: result.complete };
}

function out(line = ''): void {
  process.stdout.write(line + '\n');
}

function emitJson(data: unknown): void {
  out(JSON.stringify(data, null, 2));
}

/**
 * The mode line: which competition the answer is for, and where that choice
 * came from when it was the flag or the environment (core `modeLine`). ONE
 * dimmed line on every competition-answering TEXT answer, right after its
 * header (first, where the answer has none). Never on `--json`, which carries
 * the `competition` key instead ({@link competitionKey}).
 */
function modeOut(cfg: CliConfig, c: Painter): void {
  out(modeRow(cfg, c));
}

/** The mode line as a row, for a renderer that builds its rows before printing them. */
function modeRow(cfg: CliConfig, c: Painter): string {
  return c.dim(`  ${modeLine(cfg.selection, cfg.lang)}`);
}

/** The structured twin of the mode line: `--json`'s `competition` key (core `selectionExtras`). */
function competitionKey(cfg: CliConfig): ReturnType<typeof selectionExtras> {
  return selectionExtras(cfg.selection);
}

/** A command refused input; the caller should stop and exit non-zero. */
export class InputError extends Error {}

/**
 * A selection's refusal (core `selectionRefusal`) as the CLI prints it, as
 * lines: a refused value's lines (the value and the nearest aliases, then the
 * aliases) each wrapped at the stream's width (`columns`, else 80), broken at
 * spaces so an alias is never split, with `indent` before every line. Nothing
 * chosen is its one sentence as it is, never broken inside the commands it
 * names. Empty for a competition.
 */
function refusalLines(selection: CompetitionSelection, lang: string, columns: number | undefined, indent = ''): string[] {
  // Before core bounds it: a cut can fall inside the home folder's name.
  const said = selectionRefusal(selection.kind === 'refused' ? { ...selection, value: tilde(selection.value) } : selection, lang);
  if (said === undefined) return [];
  return selection.kind === 'refused' ? wrapLines(said, columns, indent) : [`${indent}${said}`];
}

/** A selection's refusal as the input error the CLI raises: printed on stderr, so wrapped at its width. */
function refusalError(selection: CompetitionSelection, lang: string): InputError | undefined {
  const lines = refusalLines(selection, lang, process.stderr.columns);
  return lines.length > 0 ? new InputError(lines.join('\n')) : undefined;
}

/** An explicit `--lang` or a zone nobody knows: said on stderr, never fatal (English, or the system's zone, stands in). */
function warnInputs(cfg: CliConfig, t: Translator): void {
  if (cfg.langRequestedUnsupported) {
    process.stderr.write(t('warn.lang', { lang: tilde(cfg.langRequestedUnsupported) }) + '\n');
  }
  if (cfg.tz && !isValidTimeZone(cfg.tz)) {
    process.stderr.write(t('warn.tz', { tz: tilde(cfg.tz) }) + '\n');
  }
}

/**
 * Validate shared inputs before a command runs:
 *  - an explicit `--tz` that's invalid → warn to stderr (non-fatal; core falls
 *    back to the system zone anyway).
 *  - a refused competition (`--competition foo`) → throw InputError naming it
 *    and the aliases, before any request.
 *  - NO competition chosen (no flag, no environment, no saved choice) → throw
 *    InputError with the one sentence that says how to choose, before any
 *    request or cache read; on `--json` the valid object
 *    `{ competition: null, noCompetition: true }` goes to stdout first. A
 *    command that needs no competition (`team`) passes `{ competition: false }`.
 *  - an explicit day that the day grammar does not read (core `parseDayArg`:
 *    YYYY-MM-DD, today, tomorrow, yesterday, a weekday, +N) → throw
 *    InputError. Only the grammar is asked here: which day it names needs the
 *    request's clock ({@link askedDay}).
 */
function precheck(
  cfg: CliConfig,
  t: Translator,
  date?: string,
  { competition = true }: { competition?: boolean } = {},
): void {
  warnInputs(cfg, t);
  // A value core's grammar names no competition by (from `--competition` or
  // CLAUDINHO_COMPETITION) is refused with the nearest aliases and the list,
  // wrapped at stderr's width, before any request:
  // an unknown value is never a request. (What a valid one selects is said on
  // stdout, by the mode line; nothing is warned on stderr.) Nothing chosen is
  // the first run: the sentence says `claudinho follow`.
  const refusal = refusalError(cfg.selection, cfg.lang);
  if (refusal !== undefined && (cfg.selection.kind !== 'none' || competition)) {
    // The structured twin of the sentence: what `--json` reads, through core.
    if (cfg.json && cfg.selection.kind === 'none') {
      emitJson({ ...selectionExtras(cfg.selection), ...verdictExtras(selectionVerdict(cfg.selection)) });
    }
    throw refusal;
  }
  // An unknown --source/CLAUDINHO_SOURCE used to silently run ESPN — the flag
  // lied. Fail loud with the valid list (core makeAdapter also throws, as
  // defense in depth; this gives the localized, prefix-free message).
  if (!isKnownSource(cfg.source)) {
    throw new InputError(
      t('err.source', { source: tilde(cfg.source), sources: KNOWN_SOURCES.join(', ') }),
    );
  }
  if (date !== undefined && !parseDayArg(date)) {
    throw new InputError(t('err.date', { date: tilde(date) }));
  }
}

/**
 * The calendar day a day-taking command (`today`, `markets <date>`) asks
 * for, and today's, both in the viewer's zone at the request's
 * clock: the argument through core's one grammar (`parseDayArg`, already asked
 * by {@link precheck} before any request), today when there is none.
 */
function askedDay(arg: string | undefined, now: Date, tz: string | undefined, t: Translator): { date: string; today: string } {
  const today = localDate(now.toISOString(), tz);
  if (arg === undefined) return { date: today, today };
  const parsed = parseDayArg(arg);
  if (!parsed) throw new InputError(t('err.date', { date: tilde(arg) }));
  return { date: resolveDayArg(parsed, now, tz), today };
}

/**
 * What a team-taking command (`next`, `markets next`) is about,
 * by ONE precedence: the argument, then `CLAUDINHO_TEAM` (an empty one is
 * absent), then the saved pin (`cfg.pin`: a pin belongs to its competition,
 * core `pinUnder`, so it is set whenever the file pins a team in the selected
 * competition, whoever chose it, and never under another). A query is
 * resolved as it always was; the pin is a team already resolved when it was
 * saved, and is never resolved again. Nothing of the three: undefined (the
 * command's usage error). One team, always: `next` about several saved teams
 * does not ask here ({@link nextAcross}).
 */
type TeamAsked = { readonly query: string; readonly from: 'argument' | 'env' } | { readonly pin: Pin };
function teamAsked(team: string | undefined, cfg: CliConfig): TeamAsked | undefined {
  if (team !== undefined) return { query: team, from: 'argument' };
  const env = teamEnvOf();
  // Refused (`TeamEnv`): it names no team, and says so (it is
  // still the override: never the pin).
  if (env.kind === 'refused') throw new InputError(ENV_TEAM_UNREADABLE);
  if (env.kind === 'set') return { query: env.query, from: 'env' };
  return cfg.pin ? { pin: cfg.pin } : undefined;
}

/**
 * `CLAUDINHO_TEAM` in one of three states, the ONE reading the team-taking
 * commands and `follow`'s report share: unset (or empty); set with a readable
 * label (`readableTeam`); set with nothing readable (blanks, a tab,
 * an invisible character, an emoji) or with more than a team's name can be,
 * which the team-taking commands refuse (off the World Cup they also refuse a
 * name whose label lost a letter: `typedTeam`). The refused label, what `follow`
 * reports, is the value cut for display.
 */
type TeamEnv =
  | { readonly kind: 'unset' }
  | { readonly kind: 'set'; readonly query: string; readonly label: string }
  | { readonly kind: 'refused'; readonly label: string };
function teamEnvOf(): TeamEnv {
  const raw = process.env.CLAUDINHO_TEAM;
  if (!raw) return { kind: 'unset' };
  return readableTeam(raw) ? { kind: 'set', query: raw, label: humanLabel(raw.trim()) } : { kind: 'refused', label: humanLabel(raw) };
}

/** CLAUDINHO_TEAM refused: nothing readable in it, or wider than a name can be (English, like the usage sentences). */
const ENV_TEAM_UNREADABLE = "CLAUDINHO_TEAM names no team: pass one as the argument, or set CLAUDINHO_TEAM to a team's name or code.";

/**
 * A team-taking command's usage sentence, TRUE in each state it is said in:
 * the teams pinned for OTHER competitions are named as such, each with its
 * competition (it is not "none pinned": a pin belongs to its competition);
 * otherwise the three ways to give a team.
 */
function teamUsage(command: string, cfg: CliConfig): string {
  const file = cfg.userConfig?.read.kind === 'read' ? cfg.userConfig.read.config : undefined;
  const elsewhere = cfg.pin ? [] : pinsElsewhere(cfg.competition, file);
  const [first] = elsewhere;
  if (first && elsewhere.length === 1) {
    return `Usage: claudinho ${command} <team> (the pinned team, ${first.team.name}, is ${competitionLabel(first.competition)}'s, not this competition's)`;
  }
  if (first) {
    return `Usage: claudinho ${command} <team> (the pinned teams, ${followedTeamsLabel(elsewhere)}, are not this competition's)`;
  }
  return `Usage: claudinho ${command} <team> (or set CLAUDINHO_TEAM, or pin one: claudinho follow <alias> --team <name>)`;
}

/**
 * Resolve a team query (an argument or CLAUDINHO_TEAM, the same env the
 * statusline/hook honor, so "my team" is configured once) to a FIFA code.
 *
 * Accepts a nation NAME as well as a code — "mexico" / "DR Congo" / "Türkiye" all
 * resolve via {@link lookupTeam}, so `claudinho next mexico` just works. An exact
 * code resolves directly; an ambiguous name errors with the candidates rather than
 * guessing; a raw 3-letter code not in the bundled roster still passes through
 * uppercased (the escape hatch for CLAUDINHO_COMPETITION / other feeds).
 */
function resolveTeamArg(raw: string, usage: string, t: Translator, competition: string): string {
  if (!raw) throw new InputError(usage);
  // The bundled roster names the World Cup's nations and nothing else. Off the
  // bundle it is ANOTHER competition's roster and is never consulted: `ALA`
  // fuzzy-matched New Zealand there, and `RAC` Curaçao. The token passes
  // through (a code uppercased, anything else as a bounded label) to a command
  // that answers "not available for this competition" (the market sidecar);
  // `next` takes the query as typed instead (`teamQuery`).
  if (!bundleApplies(competition)) {
    if (/^[A-Za-z]{3}$/.test(raw)) return raw.toUpperCase();
    const label = typedTeam(raw);
    // Nothing readable to pass through (invisible characters only), or more
    // than a name can hold: that is the same as no team at all.
    if (!label) throw new InputError(usage);
    return label;
  }
  const { team: hit, matches } = lookupTeam(raw);
  if (hit) return hit.code;
  if (matches.length > 1) throw new InputError(ambiguousTeams(t, raw, matches));
  if (/^[A-Za-z]{3}$/.test(raw)) return raw.toUpperCase();
  throw new InputError(t('team.none', { query: tilde(raw) }));
}

/** "X is ambiguous. Did you mean: A (AAA), B (BBB)", localized via the keys cmdTeam renders. */
function ambiguousTeams(t: Translator, query: string, teams: ReadonlyArray<{ name: string; code: string }>): string {
  // team.ambiguous ends in ":".
  return `${t('team.ambiguous', { query: tilde(query) })} ${teams.map((m) => `${m.name} (${m.code})`).join(', ')}`;
}

/**
 * The team a `next` is about. On the bundled competition, a nation resolved as
 * {@link resolveTeamArg} resolves it. Off it, the query AS TYPED, whole or
 * refused (`typedTeam`): core resolves a club against the competition's own roster
 * (by name or code, any case: `Arsenal`, `ars`, `O&M`), and answers with the
 * candidates when several match.
 */
function teamQuery(raw: string, usage: string, t: Translator, competition: string): string {
  if (bundleApplies(competition)) return resolveTeamArg(raw, usage, t, competition);
  const label = typedTeam(raw);
  if (!label) throw new InputError(usage);
  return label;
}

/**
 * One team's answer, and the config it is said with: the whole answer of
 * `next` about one team, or one of those it gives across the saved teams. Both
 * forms print it through {@link nextRows} and {@link nextData}.
 */
interface NextAnswer {
  /** The invocation's config for the competition the answer is for (its selection, its pin). */
  readonly cfg: CliConfig;
  /** The team as a sentence repeats it: a nation's code on the World Cup; elsewhere the query ({@link askedAs}), or the pin's name. */
  readonly code: string;
  /** A query as `--json` repeats it, where a sentence repeats it another way: as it was typed. */
  readonly query?: string;
  readonly next: NextFixtureResult;
}

/** A query as an answer repeats it: what was read of it (`typedTeam`), without the home folder. */
const askedAs = (query: string): string => humanLabel(tilde(query));

/** Who an answer says it is about: the club resolved, else the team as it was asked. */
function nextLabel({ code, next }: NextAnswer): string {
  return next.team?.name ?? code;
}

/** A saved team's answer in `cfg`'s competition (core `nextFixtureForPin`: the pin is never resolved again). */
async function pinnedAnswer(adapter: ProviderAdapter, cfg: CliConfig, pin: Pin, now: Date): Promise<NextAnswer> {
  // The World Cup's nations are named by code; any other competition's team by its name.
  const code = bundleApplies(cfg.competition) ? pin.code : pin.name;
  return { cfg, code, next: await nextFixtureForPin(adapter, pin, now) };
}

/**
 * The next fixture `next` answers with, for the ONE team asked
 * ({@link teamAsked}): a query through `getNextFixtureForTeam` (core resolves
 * it), the saved pin through `nextFixtureForPin` (by its id, or by code for
 * the World Cup's nations; no roster read). Live-resolved either way: the
 * bundled knockout slots are resultless placeholders, so a static lookup goes
 * blind once a team's group games pass; core overlays the live knockout window
 * (off the bundled competition it reads the schedule ahead). With it, the
 * request's clock (the one given, else the adapter's read clock), read once:
 * the one the read took, for the caller's rendering of it.
 */
async function nextAsked(ctx: Ctx, team: string | undefined, usage: string): Promise<{ answer: NextAnswer; now: Date }> {
  const { cfg, t } = ctx;
  const asked = teamAsked(team, cfg);
  if (!asked) throw new InputError(usage);
  if ('pin' in asked) {
    const adapter = adapterFor(ctx);
    const now = requestClock(adapter, ctx.now);
    return { answer: await pinnedAnswer(adapter, cfg, asked.pin, now), now };
  }
  const code = teamQuery(asked.query, asked.from === 'env' ? ENV_TEAM_UNREADABLE : usage, t, cfg.competition);
  const adapter = adapterFor(ctx);
  const now = requestClock(adapter, ctx.now);
  const next = await getNextFixtureForTeam(adapter, code, now);
  return { answer: bundleApplies(cfg.competition) ? { cfg, code, next } : { cfg, code: askedAs(code), query: code, next }, now };
}

/**
 * What `next` says when it has no fixture to show (and no candidates): a
 * verdict first; then the span a whole read searched, or "none read" for one
 * that was not whole; then an outage (never "this team has no upcoming
 * fixture", which reads as eliminated), else "no upcoming fixture". `follow
 * --team` refuses a team with the same sentence.
 */
function nextEmptySentence(next: NextFixtureResult, code: string, label: string, cfg: CliConfig, t: Translator): string {
  // Core's sentences name the query it was given; here each names it as this answer does.
  const said = next.query === undefined ? next : { ...next, query: code };
  return (
    verdictNotice(said, cfg.lang) ??
    nextHorizonSentence(said, code, cfg.lang) ??
    nextNoneReadSentence(said, code, cfg.lang) ??
    (next.degraded ? t('live.degraded') : t('next.none', { team: label }))
  );
}

/**
 * Resolve CLAUDINHO_TEAM for the statusline, the hook and `vibe` to the CODE
 * their one pick prefers (`yoursFirst`: the picked team's match first, the
 * others kept). Same offline lookup as the commands
 * (`CLAUDINHO_TEAM=mexico` picks Mexico, as `MEX` does); an unknown 3-letter
 * value still passes through uppercased (the CLAUDINHO_COMPETITION escape
 * hatch), and anything else yields no code: no preference (see
 * {@link ambientPick}). Pure and offline (bundled roster only), so it's safe
 * on the no-network hot path.
 */
function resolveEnvTeam(raw: string | undefined, competition: string): string | undefined {
  if (!raw) return undefined;
  // Off the bundle the World Cup roster is not this competition's: only a bare
  // code is honoured (`ala` picks ALA, never New Zealand's NZL).
  if (bundleApplies(competition)) {
    const { team } = lookupTeam(raw);
    if (team) return team.code;
  }
  return /^[A-Za-z]{3}$/.test(raw) ? raw.toUpperCase() : undefined;
}

/**
 * Whose match the ambient surfaces (the statusline, the hook, `vibe`) prefer,
 * decided at the edge, offline. Three states of `CLAUDINHO_TEAM`:
 *   - absent (unset or empty): the saved pin (`cfg.pin`: the one the file
 *     holds for the SELECTED competition, the main team or an extra entry's),
 *     or no preference;
 *   - present and readable (a code, through {@link resolveEnvTeam}): that code;
 *   - present and unreadable here (a name off the bundle, which the hot path
 *     cannot resolve without a roster): NO preference, never the pin. The
 *     environment is the override; a value it states is not replaced by the
 *     saved team because this surface cannot read it.
 */
function ambientPick(cfg: CliConfig): AmbientPick {
  return ambientPreference(cfg).pick;
}

/**
 * {@link ambientPick}, and whether `CLAUDINHO_TEAM` was present but unreadable
 * here (the third state: no preference, never the pin), which `ambient --json`
 * states as `pickUnreadable`. The environment is read once, here.
 */
function ambientPreference(cfg: CliConfig): { pick: AmbientPick; unreadable: boolean } {
  const raw = process.env.CLAUDINHO_TEAM;
  if (raw) {
    const code = resolveEnvTeam(raw, cfg.competition);
    return code ? { pick: { code }, unreadable: false } : { pick: undefined, unreadable: true };
  }
  return { pick: cfg.pin ? { team: cfg.pin } : undefined, unreadable: false };
}

/**
 * The extra saved teams the ambient surfaces show beside the main competition
 * ({@link alsoInEffect}, the list `next` answers for), each with its own
 * competition's snapshot read once, here, and what that competition's written
 * facts say of it. With none in effect no other snapshot is opened. The same
 * reads answer what is shown and what is refreshed ({@link refreshFollowed}).
 */
function ambientAlso(cfg: CliConfig): AlsoTeam[] {
  return alsoInEffect(cfg).map(({ competition, team }) => ({
    competition,
    team,
    state: readCurrentState(cfg.source, competition),
    defaultCompetition: bundleApplies(competition),
    teamKind: teamKind(competition),
  }));
}

/**
 * THE refresher trigger of the statusline, the hook and `ambient --json`, after
 * each has printed: starts at most one detached refresher, for the followed
 * competition that `refreshTarget` names. The snapshots are the ones already
 * read for the output, so it opens none of them again when they read back. The
 * choice is among every team in effect whatever the surface shows (`also`:
 * `ambient --json` reads the extra ones' snapshots for it even when its reader
 * did not ask for them): two surfaces that chose from different sets would each
 * take the lock from the other's choice.
 */
function refreshFollowed(cfg: CliConfig, now: Date | undefined, state: CacheState | undefined, also: readonly AlsoTeam[]): void {
  startRefresh(now?.getTime() ?? Date.now(), [{ competition: cfg.competition, state }, ...also], cfg.source);
}

/**
 * The statusline line's two knobs from the environment, read at the edge for
 * `prompt` and `ambient` alike (one line): `CLAUDINHO_COMPACT` (`0`, `false`
 * or `no` adds the codes beside the flags) and `CLAUDINHO_MAX` (how many live
 * matches render before the rest collapse to "+N"; it never cuts an extra
 * team's match, see `yoursFirst`).
 */
function promptLineEnv(): { compact: boolean; max: number | undefined } {
  const compact = !['0', 'false', 'no'].includes(
    (process.env.CLAUDINHO_COMPACT ?? '').toLowerCase(),
  );
  const maxRaw = Number.parseInt(process.env.CLAUDINHO_MAX ?? '', 10);
  const max = Number.isFinite(maxRaw) && maxRaw > 0 ? maxRaw : undefined;
  return { compact, max };
}

/**
 * The schedule ahead an empty `today` or `live` points from (core
 * `ahead.ts`), asked only once the gate (`pointerWanted`) said so. The cache's
 * schedule slice when it is fresh: an index believed and intact (no stored
 * record left out when read back, `indexIntact`), from an answer that was
 * whole, written within the discovery TTL of the request's clock and on the
 * request's provider day (so it was read over the same span); then no request
 * at all. The slice covers only what the refresher kept (it drops fixtures
 * more than `RELEVANT_BACK_MS` before its write): that is the read's `from`,
 * and a pointer that needs earlier (`covers`, for a day: core `dayCovered`) is
 * not answered from it. Else one read of the schedule ahead through the
 * command's adapter, never while a backoff is in effect (`backoffInEffect`:
 * one another process wrote after this command armed its adapter included;
 * nothing is written); a throttle it meets is persisted like any other read's,
 * and under the adapter's cooldown it asks nothing. The slice is READ here,
 * never written: it is the refresher's.
 */
async function aheadFor(
  adapter: ProviderAdapter,
  cfg: CliConfig,
  now: Date,
  covers?: (ahead: AheadRead) => boolean,
): Promise<AheadRead | undefined> {
  const nowMs = now.getTime();
  const state = readCurrentState(cfg.source, cfg.competition);
  const slice = state?.schedule;
  if (slice !== undefined) {
    const view = scheduleView(slice, nowMs);
    const at = view.updatedAt !== undefined ? Date.parse(view.updatedAt) : Number.NaN;
    const age = nowMs - at;
    if (
      view.index !== undefined &&
      view.indexIntact &&
      view.complete &&
      age >= 0 &&
      age < DISCOVERY_TTL_MS &&
      scheduleSpan(adapter, new Date(at)).start === scheduleSpan(adapter, now).start
    ) {
      // A match seen in play still held is the slice's "in play" (the refresher's gate reads it alike).
      const ahead = aheadFromEntries(view.index, adapter, new Date(at), {
        inPlay: view.inPlayUntil !== undefined,
        floor: at - RELEVANT_BACK_MS,
      });
      if (covers === undefined || covers(ahead)) return ahead;
    }
  }
  if (backoffInEffect(state, cfg.source, cfg.competition, nowMs) !== undefined) return undefined;
  return readAhead(adapter, now);
}

/**
 * The command a pointer line names (core `todayCommand`): the day when it is
 * not today's, and the flags that chose this answer (`--competition` when the
 * flag chose it, `--tz` when the flag gave a valid zone), so it answers alike.
 */
function pointerCommand(cfg: CliConfig, date: string | undefined): string {
  const sel = cfg.selection;
  const competition = sel.kind === 'selected' && sel.chosenBy === 'flag' ? (sel.alias ?? sel.slug) : undefined;
  const tz = cfg.tzFromFlag && cfg.tz && isValidTimeZone(cfg.tz) ? cfg.tz : undefined;
  return todayCommand({ ...(date ? { date } : {}), ...(competition ? { competition } : {}), ...(tz ? { tz } : {}) });
}

/** `claudinho today [date]` */
export async function cmdToday(date: string | undefined, ctx: Ctx): Promise<void> {
  const { cfg, t } = ctx;
  precheck(cfg, t, date);
  const adapter = adapterFor(ctx);
  // The request's one clock: the default date and the market gate read it.
  const now = requestClock(adapter, ctx.now);
  // The day asked (a date, a day word or +N), counted in the viewer's zone.
  const { date: targetDate, today } = askedDay(date, now, cfg.tz, t);
  // The viewer's zone, the one the day is filed by below: the read judges
  // "nothing on this date" in it too.
  const day = await getMatchesForDate(adapter, targetDate, resolveTz(cfg.tz));
  const { matches, degraded, source } = day;
  const todays = fixturesByDate(targetDate, matches, cfg.tz);
  // An empty day that a whole read answered, off the bundle and with no
  // verdict standing: the next match day (or the horizon), from the schedule
  // ahead. The gate is asked before the read, and so is whether the span
  // could name anything after this day (a day far before it costs nothing).
  const zone = resolveTz(cfg.tz);
  const wanted = pointerWanted(day, cfg.competition, todays.length === 0) && nextDayReachable(adapter, targetDate, zone, now);
  const ahead = wanted ? await aheadFor(adapter, cfg, now, (a) => dayCovered(a, targetDate, zone)) : undefined;
  const pointer = ahead ? dayPointer(ahead, targetDate, today, zone, now) : undefined;
  const market = await reliableMarketSignals(ctx, todays, now);

  // `--json` keeps the overlay's provider in `source` and states the verdict;
  // the text names the provider only for a day it served something of.
  if (cfg.json) {
    emitJson({
      date: targetDate,
      degraded,
      source: source ?? null,
      // The day's rows the overlay held (a plain field, not a verdict), beside
      // `partial` only: a shown row not among them is the bundled schedule's.
      ...servedExtras(day, todays),
      matches: todays,
      marketComplete: market.complete,
      marketSignals: Object.fromEntries(market.signals),
      ...pointerExtras(pointer),
      ...verdictExtras(day),
      ...competitionKey(cfg),
    });
    return;
  }

  const c = painterFor(cfg);
  const flags = flagsEnabled();
  // "Today's matches" when the day is today in the viewer's zone, whatever was
  // typed; otherwise "Matches". The day by its weekday and its date.
  const title = targetDate === today ? t('today.title') : t('today.on');
  out();
  out(header(`${title} · ${weekdayShort(targetDate, cfg.lang)} ${targetDate}`, c));
  modeOut(cfg, c);
  out();
  if (todays.length === 0) {
    // A verdict (between editions) stands instead of the empty note. Where no
    // bundled schedule was merged, a failed read says the provider could not
    // be reached, and a read that was not whole says none was READ.
    out(
      c.dim(
        '  ' +
          (verdictNotice(day, cfg.lang) ??
            dateUnreached(day, targetDate, cfg.lang) ??
            dateNoneRead(day, targetDate, cfg.lang) ??
            t('today.none')),
      ),
    );
    if (pointer) {
      const command = 'nextDay' in pointer ? pointerCommand(cfg, pointer.nextDay.date === today ? undefined : pointer.nextDay.date) : undefined;
      for (const line of nextDayLines(pointer, { lang: cfg.lang, ...(command ? { command } : {}) })) out(c.dim('  ' + line));
    }
  } else {
    // The home, middle and away columns, measured once over the rows shown;
    // the flairs chosen once over them too, in print order (core
    // `matchFlairs`: the cries, and no phrase twice).
    const homeWidth = homeColumn(todays, flags);
    const midWidth = midColumn(todays);
    const awayWidth = awayColumn(todays, flags);
    const flairs = matchFlairs(todays, flairOpts(cfg, now));
    for (const [i, m] of todays.entries()) {
      out(matchLine(m, cfg, t, c, now, flags, homeWidth, midWidth, awayWidth, flairs[i]));
      const s = market.signals.get(m.id);
      if (s) out('    ' + c.dim(marketLine(s, m)));
    }
  }
  if (!market.complete) {
    out(c.dim('  Market data unavailable or incomplete — not all fixtures were checked.'));
  }
  out();
  // Live overlay failed → on the bundle these are static fixtures with no live
  // scores; off it there is no schedule to show, only the provider was missed.
  if (degraded) out(c.dim('  ' + t(day.skeleton ? 'feed.degraded' : 'live.degraded')));
  // The read was not whole: said after the list and before the attribution
  // (where `table` says it), with the count of shown rows it did not serve.
  // A day none of whose shown fixtures it served names no provider.
  const attribution = dayAttribution(day, todays, cfg.lang);
  for (const q of verdictQualifiers(day, cfg.lang)) out(c.dim('  ' + q));
  if (attribution.unserved) out(c.dim('  ' + attribution.unserved));
  const src = attribution.attributed ? dataSource(source, cfg.lang, c) : '';
  if (src) out(src);
  out(disclaimer(t, c));
  endScoreCommand(ctx, now);
}

/** `claudinho live` */
export async function cmdLive(ctx: Ctx): Promise<void> {
  const { cfg, t } = ctx;
  precheck(cfg, t);
  const adapter = adapterFor(ctx);
  // The request's one clock: the live window and the sign-off read it.
  const now = requestClock(adapter, ctx.now);
  const live = await getLiveMatches(adapter, now);
  const { matches, degraded, source } = live;
  // Nothing in play, by a whole read off the bundle with no verdict standing:
  // the next kickoff AHEAD (never a match now), or the horizon.
  const ahead = pointerWanted(live, cfg.competition, matches.length === 0) ? await aheadFor(adapter, cfg, now) : undefined;
  const pointer = ahead ? livePointer(ahead, now) : undefined;

  if (cfg.json) {
    emitJson({ degraded, source: source ?? null, matches, ...pointerExtras(pointer), ...verdictExtras(live), ...competitionKey(cfg) });
    return;
  }

  const c = painterFor(cfg);
  const flags = flagsEnabled();
  out();
  out(header(t('live.title'), c));
  modeOut(cfg, c);
  out();
  // Degraded ⇒ the live feed failed, NOT "nothing is on". Say so, so the empty
  // state can't be mistaken for "no matches in play right now".
  if (degraded) {
    out(c.dim('  ' + t('live.degraded')));
  } else if (matches.length === 0) {
    // A verdict (between editions) stands instead of the empty note; a read
    // that was not whole says none in play was READ, not that none is.
    out(c.dim('  ' + (verdictNotice(live, cfg.lang) ?? liveNoneRead(live, cfg.lang) ?? t('live.none'))));
    if (pointer) {
      const zone = resolveTz(cfg.tz);
      let command: string | undefined;
      if ('nextKickoff' in pointer) {
        const day = localDate(pointer.nextKickoff, zone);
        command = pointerCommand(cfg, day === localDate(now.toISOString(), zone) ? undefined : day);
      }
      const lines = nextKickoffLines(pointer, { lang: cfg.lang, tz: zone, now, ...(command ? { command } : {}) });
      for (const line of lines) out(c.dim('  ' + line));
    }
  } else {
    // The home, middle and away columns, measured once over the rows shown;
    // the flairs chosen once over them too, in print order (core
    // `matchFlairs`: the cries, and no phrase twice).
    const homeWidth = homeColumn(matches, flags);
    const midWidth = midColumn(matches);
    const awayWidth = awayColumn(matches, flags);
    const flairs = matchFlairs(matches, flairOpts(cfg, now));
    for (const [i, m] of matches.entries()) out(matchLine(m, cfg, t, c, now, flags, homeWidth, midWidth, awayWidth, flairs[i]));
  }
  out();
  // The read was not whole: said after the list and before the attribution,
  // where `table` says its tables are not all of them.
  for (const q of verdictQualifiers(live, cfg.lang)) out(c.dim('  ' + q));
  const src = dataSource(source, cfg.lang, c);
  if (src) out(src);
  out(disclaimer(t, c));
  endScoreCommand(ctx, now);
}

/** An answer of `next` as `--json` says it: the same keys, whichever form gives it. */
function nextData(answer: NextAnswer) {
  const { cfg, code, query, next } = answer;
  return {
    team: next.team ?? query ?? code,
    fixture: next.fixture ?? null,
    degraded: next.degraded,
    source: next.source ?? null,
    // The answer's own fields (not verdicts): the candidates of an ambiguous
    // name, the span a whole read searched, the season the read stated.
    ...(next.candidates ? { candidates: next.candidates } : {}),
    ...(next.horizon ? { horizon: next.horizon } : {}),
    ...(next.season ? { season: next.season } : {}),
    ...verdictExtras(next),
    ...competitionKey(cfg),
  };
}

/**
 * The rows of an answer of `next` under its mode line: what qualifies it, then
 * the match and its stage row, or the sentence of an answer with no fixture.
 */
function nextRows(answer: NextAnswer, t: Translator, c: Painter, now: Date): string[] {
  const { cfg, code, next } = answer;
  const { fixture } = next;
  // What qualifies the answer (the window was not whole) is said BEFORE it, on
  // a found fixture and on "none found" alike: absence from a window that was
  // not whole is not elimination.
  const rows = verdictQualifiers(next, cfg.lang).map((q) => c.dim('  ' + q));
  if (!fixture) {
    const notice = verdictNotice(next, cfg.lang);
    if (notice === undefined && next.candidates && next.candidates.length > 0) {
      // Two or more teams match: name them, pick none.
      rows.push(c.dim(`  ${ambiguousTeams(t, code, next.candidates)}`));
    } else {
      // Fail-closed honesty: a feed outage must read as "couldn't reach the
      // provider", never as "this team has no upcoming fixture" (= eliminated).
      // A whole read with nothing for the club says the span it searched; one
      // that was not whole says none was READ.
      rows.push(c.dim(`  ${nextEmptySentence(next, code, nextLabel(answer), cfg, t)}`));
    }
    return rows;
  }
  const flags = flagsEnabled();
  // One row: its columns are measured on it, like a list's. One match, so a
  // far or a passed kickoff says its date (core `kickoffLabel`, from the request's clock).
  rows.push(
    matchLine(fixture, cfg, t, c, now, flags, homeColumn([fixture], flags), midColumn([fixture]), awayColumn([fixture], flags), undefined, true),
  );
  // Localized (stageLabelI18n, like cmdBracket) — EN-only stageLabel here made
  // `next MEX --lang es` render "Round of 32" beside otherwise-Spanish copy.
  // A stage with nothing to say (an OTHER with no words) is no segment at all.
  const stage = fixture.stage !== 'GROUP' ? stageLabelI18n(cfg.lang, fixture) : '';
  // A match in play (off the bundle, `next` answers with it) has no countdown.
  // A scheduled one says its kickoff once, on the match line above: here the
  // stage and the countdown, and no countdown (so no row at all when there is no
  // stage either) once its live window has gone by (core `kickoffPassed`).
  const when = formatKickoff(fixture.kickoff, { tz: cfg.tz, locale: cfg.lang });
  const countdown = kickoffPassed(fixture, now) ? '' : countdownPhrase(cfg.lang, fixture.kickoff, now);
  const about = joinSegments(
    isLive(fixture.status) ? [stage, when] : fixture.status === 'SCHEDULED' ? [stage, countdown] : [stage, when, countdown],
  );
  if (about) rows.push('  ' + c.dim(about));
  return rows;
}

/** An answer of `next` as the text prints it, under the header naming `team` (absent: the header above it stands). */
interface NextBlock {
  readonly team?: string;
  readonly answer: NextAnswer;
}

/**
 * The text of `next`, about one team or several: each answer under its header
 * and its competition's mode line, as every answer with a header prints it;
 * then, once, the provider when an answer names one (core decides which do:
 * off the bundle every answer read from the provider, with a fixture or not; on
 * it only one whose fixture a live read served) and the disclaimer. How it
 * ends is the caller's.
 */
function printNext(blocks: readonly NextBlock[], { cfg, t }: Ctx, now: Date): void {
  const c = painterFor(cfg);
  for (const { team, answer } of blocks) {
    out();
    if (team !== undefined) out(header(t('next.label', { team }), c));
    modeOut(answer.cfg, c);
    out();
    for (const row of nextRows(answer, t, c, now)) out(row);
  }
  out();
  const src = dataSource(blocks.find((b) => b.answer.next.source)?.answer.next.source, cfg.lang, c);
  if (src) out(src);
  out(disclaimer(t, c));
}

/**
 * `claudinho next [team]`: the next fixture of one team, by
 * {@link teamAsked}'s precedence (the argument, `CLAUDINHO_TEAM`, the saved
 * pin), in the selected competition. With no argument, while the saved teams
 * are in effect (core `savedTeamsInEffect`) and the file holds extra ones, of
 * every saved team, each in its own competition ({@link nextAcross}).
 */
export async function cmdNext(team: string | undefined, ctx: Ctx): Promise<void> {
  const { cfg, t } = ctx;
  precheck(cfg, t);
  const also = team === undefined ? alsoInEffect(cfg) : [];
  if (also.length > 0) return nextAcross(ctx, also);
  const { answer, now } = await nextAsked(ctx, team, teamUsage('next', cfg));
  if (cfg.json) {
    emitJson(nextData(answer));
    return;
  }
  printNext([{ team: nextLabel(answer), answer }], ctx, now);
  // Found or not: once the bundled schedule is spent the World Cup's answer
  // holds no fixture, and that is where its sign-off explains why.
  endScoreCommand(ctx, now);
}

/** The invocation's config, for a saved team in its own competition: what every renderer reads of either. */
function savedTeamConfig(cfg: CliConfig, { competition, team }: FollowedTeam): CliConfig {
  return { ...cfg, selection: selectedCompetition(competition, 'saved'), competition, pin: team };
}

/**
 * The provider's id of a saved team: its own, or, for the World Cup's nation
 * (the one pin believed without an id), the one core holds for its code. Two
 * saved teams are one team when their ids are equal, and by nothing else: a
 * name or a code can be a club's or a youth side's too. At most one saved team
 * has none: a World Cup one whose code the bundle does not field.
 */
function savedTeamId({ team }: FollowedTeam): string | undefined {
  return team.id ?? worldCupTeamId(team.code);
}

/**
 * When an answer's match kicks off, for the order of the blocks: an answer
 * with no fixture after every one that has one.
 */
function nextKickoffMs({ next }: NextAnswer): number {
  return next.fixture ? Date.parse(next.fixture.kickoff) : Number.MAX_SAFE_INTEGER;
}

/**
 * `next` across the saved teams: the main competition's, when one is pinned
 * there, and the extra entries' (`also`, never empty), each answered in its
 * own competition exactly as `next` answers it alone.
 *
 * The reads: every adapter is built before any is asked (an injected one
 * missing is refused with nothing read), and ONE look at the backoffs of the
 * followed competitions, the main one's included even with no team pinned,
 * arms them all with the latest: one host. Then the teams are read at the same time, at
 * ONE clock (the one given, else the first adapter's read clock); an outage in
 * one is that answer's own `degraded`.
 *
 * The text: a block per team, the soonest kickoff first (a match in play
 * kicked off before every one ahead; the World Cup's `next` never answers with
 * one), equal ones and those with no fixture in the file's order, the main one
 * first. The header names the saved team, and is printed when it is not the
 * previous block's ({@link savedTeamId}). It ends with the star nudge alone: the World Cup's
 * sign-off would close an answer about other competitions too.
 *
 * `--json`: the main team's object as `next` gives it alone, and `also`, one
 * such object per extra entry in the FILE's order, whose `team` is always an
 * object (the World Cup's answer names its nation by code: the pin stands
 * there). With no team pinned in the main competition nothing was read for it:
 * its nulls and its `competition`, and no `degraded`.
 */
async function nextAcross(ctx: Ctx, also: readonly FollowedTeam[]): Promise<void> {
  const { cfg } = ctx;
  const main = cfg.pin ? [{ competition: cfg.competition, team: cfg.pin }] : [];
  const look = lookAtBackoff(cfg.source, [cfg.competition, ...also.map((e) => e.competition)], ctx.now ?? new Date());
  const asked = [...main, ...also].map((saved) => ({ saved, adapter: adapterServing(ctx, saved.competition, look) }));
  // There is a first one: `also` is never empty.
  const now = requestClock(asked[0]!.adapter, ctx.now);
  const answers = await Promise.all(
    asked.map(async ({ saved, adapter }) => ({
      saved,
      answer: await pinnedAnswer(adapter, savedTeamConfig(cfg, saved), saved.team, now),
    })),
  );

  if (cfg.json) {
    const mainAnswer = cfg.pin ? answers[0] : undefined;
    emitJson({
      ...(mainAnswer ? nextData(mainAnswer.answer) : { team: null, fixture: null, source: null, ...competitionKey(cfg) }),
      also: answers.slice(main.length).map(({ saved, answer }) => ({ ...nextData(answer), team: answer.next.team ?? saved.team })),
    });
    return;
  }

  // A stable sort: the answers are in the file's order, the main one first.
  const soonest = [...answers].sort((a, b) => nextKickoffMs(a.answer) - nextKickoffMs(b.answer));
  const blocks = soonest.map(({ saved, answer }, i): NextBlock => {
    const previous = soonest[i - 1];
    return previous && savedTeamId(saved) === savedTeamId(previous.saved) ? { answer } : { team: saved.team.name, answer };
  });
  printNext(blocks, ctx, now);
  maybeStarNudge(ctx);
}

/**
 * `claudinho team <name|code>` — resolve a nation name/code to its FIFA code
 * (offline). It reads the World Cup's roster whatever the selection, so it is
 * not a competition-answering command: no mode line, no `competition` key.
 * Under an EXPLICIT selection of another competition (the flag or the
 * environment) it is refused, saying where a team's name goes (`next`) and
 * how to reach the roster (`--competition world-cup`); a saved
 * choice, nothing chosen, and an explicit World Cup answer, the roster named.
 */
export function cmdTeam(query: string | undefined, ctx: Ctx): void {
  const { cfg, t } = ctx;
  // Needs no competition chosen: it reads the World Cup's roster.
  precheck(cfg, t, undefined, { competition: false });
  const selection = cfg.selection;
  if (
    selection.kind === 'selected' &&
    (selection.chosenBy === 'flag' || selection.chosenBy === 'env') &&
    !bundleApplies(selection.slug)
  ) {
    throw new InputError(t('team.worldCupOnly'));
  }
  const q = (query ?? '').trim();
  const { team, matches } = lookupTeam(q);

  if (cfg.json) {
    emitJson({ query: q, team: team ?? null, matches, count: matches.length });
    return;
  }

  const c = painterFor(cfg);
  const flags = flagsEnabled();
  const label = (tm: { code: string; name: string; flag?: string; group?: string }) => {
    // The flag and its space only when there is one: nothing in its place.
    const flag = flags && tm.flag ? `${tm.flag} ` : '';
    const grp = tm.group ? ` · ${t('team.group', { group: tm.group })}` : '';
    return `  ${flag}${c.bold(tm.name)}  ${c.dim(tm.code + grp)}`;
  };
  out();
  // Which roster answered: the World Cup's, whatever competition is selected
  // (core's sentence, the one MCP `get_team` prints too).
  out(c.dim(`  ${i18n(cfg.lang, 'team.roster')}`));
  if (!q) {
    out('  ' + c.dim(t('team.usage')));
  } else if (team) {
    out(label(team));
  } else if (matches.length > 0) {
    out('  ' + c.dim(t('team.ambiguous', { query: tilde(q) })));
    for (const m of matches) out(label(m));
  } else {
    out('  ' + c.dim(t('team.none', { query: tilde(q) })));
  }
  out();
  out(disclaimer(t, c));
  maybeStarNudge(ctx);
}

/** `claudinho table [group]` */
export async function cmdTable(group: string | undefined, ctx: Ctx): Promise<void> {
  const { cfg, t } = ctx;
  precheck(cfg, t);
  // A table KEY (a group letter, `A1`, `A-B`, `LEAGUE`, a written one); anything
  // that is not one is refused before a request is made.
  const key = tableKeyOrThrow(group, t);
  // Authoritative, cumulative standings from the provider. Fails closed to a
  // degraded bundled roster only for a declared compatible scope; open-scope
  // competitions stay empty rather than borrowing World Cup teams.
  const result = await getStandings(adapterFor(ctx), key);
  const { tables, degraded, source } = result;

  if (cfg.json) {
    // Preserve the prior JSON shape: { group, standings: StandingRow[] } per table.
    const json = tables.map(tableData);
    emitJson({
      degraded,
      source: source ?? null,
      tables: key ? (json[0] ?? null) : json,
      ...verdictExtras(result),
      ...competitionKey(cfg),
    });
    return;
  }

  const c = painterFor(cfg);
  const flags = flagsEnabled();
  if (tables.length === 0) {
    out();
    modeOut(cfg, c);
    // A degraded empty result means the provider was unavailable and no bundled
    // fallback belongs to this competition. Do not turn that into "no group".
    out(
      c.dim(
        '  ' +
          (verdictNotice(result, cfg.lang) ??
            (degraded
              ? t('table.unavailable')
              : key
                ? t('table.none', { group: key })
                : t('table.empty'))),
      ),
    );
    out();
    const src = dataSource(source, cfg.lang, c);
    if (src) out(src);
    out(disclaimer(t, c));
    return;
  }
  // One line for the answer, before the tables (each has its own title).
  out();
  modeOut(cfg, c);
  for (const { group: g, label, rows, partial } of tables) {
    out();
    // A lettered group keeps its localized title; any other table is the
    // provider's label and the key that selects it.
    out(header(label ? tableTitle({ group: g, label }) : t('table.title', { group: g }), c));
    const table = new Table({
      head: [
        t('col.team'),
        t('col.p'),
        t('col.w'),
        t('col.d'),
        t('col.l'),
        t('col.gd'),
        t('col.pts'),
      ],
      colAligns: ['left', 'right', 'right', 'right', 'right', 'right', 'right'],
      style: { head: cfg.color ? ['cyan'] : [], border: cfg.color ? ['gray'] : [] },
    });
    for (const r of rows) {
      table.push([
        tableTeamCell(r.team, flags),
        r.played,
        r.won,
        r.drawn,
        r.lost,
        r.goalDiff > 0 ? `+${r.goalDiff}` : `${r.goalDiff}`,
        cfg.color ? c.bold(`${r.points}`) : r.points,
      ]);
    }
    out(table.toString());
    // A table the provider served but we could not read in full says so (A01).
    if (partial) out(c.dim('  ' + t('table.partial', { n: String(partial.omitted) })));
  }
  out();
  // Degraded ⇒ rows are a static roster, not real results — say so, don't imply zeros are live.
  if (degraded) out(c.dim('  ' + t('table.degraded')));
  // Tables are missing: what is shown is not the whole competition. (After the
  // tables here, where it always was; the surfaces that learned a qualifier
  // later print it before the body.)
  for (const q of verdictQualifiers(result, cfg.lang)) out(c.dim('  ' + q));
  const src = dataSource(source, cfg.lang, c);
  if (src) out(src);
  out(disclaimer(t, c));
  maybeStarNudge(ctx);
}

/**
 * The table key an argument asks for (upper-cased), or undefined when none was
 * given. A string that is not a key at all is a usage error, like a date that
 * is not a date: it must not reach the provider or come back as "no group".
 */
function tableKeyOrThrow(raw: string | undefined, t: Ctx['t']): string | undefined {
  if (raw === undefined) return undefined;
  const key = tableKeyArg(raw);
  if (!key) throw new InputError(t('table.badKey', { key: humanLabel(tilde(raw), 24) }));
  return key;
}

const BRACKET_STAGES = new Set(['R32', 'R16', 'QF', 'SF', '3P', 'F']);

/** `claudinho bracket [stage]` */
export async function cmdBracket(
  stage: string | undefined,
  opts: { tree?: boolean },
  ctx: Ctx,
): Promise<void> {
  const { cfg, t } = ctx;
  precheck(cfg, t);
  const filter = stage?.toUpperCase();
  if (filter && !BRACKET_STAGES.has(filter)) {
    throw new InputError(i18n(cfg.lang, 'bracket.invalidStage'));
  }
  const bracket = await getBracket(
    adapterFor(ctx),
    filter ? { stage: filter as Stage, lang: cfg.lang } : { lang: cfg.lang },
  );
  const { view, degraded, standingsDegraded, source } = bracket;
  // A verdict that REPLACES the tree; one that qualifies it is printed beside it (below).
  const notice = verdictNotice(bracket, cfg.lang);
  if (notice !== undefined) {
    // No World Cup topology off the bundle: the notice, nothing else (A03).
    if (cfg.json) {
      emitJson({ degraded, standingsDegraded, source: null, view, ...verdictExtras(bracket), ...competitionKey(cfg) });
      return;
    }
    const c = painterFor(cfg);
    out();
    modeOut(cfg, c);
    out(c.dim(`  ${notice}`));
    out();
    out(disclaimer(t, c));
    return;
  }

  if (cfg.json) {
    emitJson({
      degraded,
      standingsDegraded,
      source: source ?? null,
      view,
      ...verdictExtras(bracket),
      ...competitionKey(cfg),
    });
    return;
  }

  const c = painterFor(cfg);
  const flags = flagsEnabled();
  const formatOpts = { flags, tz: cfg.tz, locale: cfg.lang, footer: false };
  let body: string;
  if (opts.tree) {
    const tree = formatBracketTree(view, {
      ...formatOpts,
      width: process.stdout.columns ?? 80,
    });
    body = tree ?? formatBracketList(view, formatOpts);
    if (!tree) {
      out();
      out(c.dim(`  ${i18n(cfg.lang, 'bracket.treeFallback')}`));
    }
  } else {
    body = formatBracketList(view, formatOpts);
  }

  out();
  out(header(
    filter
      ? i18n(cfg.lang, 'bracket.stageTitle', { stage: stageLabelI18n(cfg.lang, { stage: filter as Stage }) })
      : i18n(cfg.lang, 'bracket.title'),
    c,
  ));
  modeOut(cfg, c);
  // The window was not whole: said before the tree it qualifies, which is kept.
  for (const q of verdictQualifiers(bracket, cfg.lang)) out(c.dim(`  ${q}`));
  out(body);
  out();
  if (degraded) out(c.dim(`  ${i18n(cfg.lang, 'bracket.degraded')}`));
  else if (standingsDegraded) out(c.dim(`  ${i18n(cfg.lang, 'bracket.standingsDegraded')}`));
  const src = dataSource(source, cfg.lang, c);
  if (src) out(src);
  out(disclaimer(t, c));
  maybeStarNudge(ctx);
}

/** The status line of a selected competition from the snapshots handed in: what `prompt` prints and `doctor` shows. Reads no file. */
function statusLineOf(cfg: CliConfig, state: CacheState | undefined, also: readonly AlsoTeam[], now: Date | undefined): string {
  const { compact, max } = promptLineEnv();
  return renderPrompt(state, {
    // CLAUDINHO_TEAM by code (offline lookup — hot-path safe), else the saved pin.
    pick: ambientPick(cfg),
    also,
    compact,
    max,
    flags: flagsEnabled(),
    // The bundled schedule describes the bundled competition only — see the
    // sign-off gate in renderPrompt.
    defaultCompetition: bundleApplies(cfg.competition),
    // The competition's written kind: a nation's flag is generated, a club has none.
    teamKind: teamKind(cfg.competition),
    // The command's clock (a test's; the system's in production).
    now,
  });
}

/**
 * `claudinho prompt` — the HOT PATH. Reads the cache, prints one line, and (if
 * warranted) fires a detached refresher. Synchronous, no network, never throws.
 */
export function cmdPrompt(
  { cfg, now }: Ctx,
  io: { cursor?: CursorStatusLinePayload } = {},
): void {
  try {
    // The binary pre-drains stdin with a BOUNDED wait and passes the payload in
    // (see index.ts / readCursorPayloadBounded — a writerless open pipe must not
    // hang the statusline; PR #77's 62-min Windows CI hang was this). The sync
    // fallback remains for direct in-process callers (tests mock it).
    const payload = 'cursor' in io ? io.cursor : readCursorPayload();
    // Nothing chosen (the first run): the one command that chooses, instead
    // of a score; no cache read, no refresher, never an error.
    if (cfg.selection.kind === 'none') {
      out(renderPromptOutput(FIRST_RUN_LINE, payload));
      return;
    }
    // A selection that is no competition (an unknown CLAUDINHO_COMPETITION) is
    // contained here: the empty line, no cache read, no refresher, never an
    // error (the statusline must always succeed). (`follow` would not help:
    // the environment wins over a saved choice.)
    if (cfg.selection.kind !== 'selected') {
      out(renderPromptOutput('⚽ —', payload));
      return;
    }
    // Only trust a snapshot fetched for this invocation's source + competition.
    const state = readCurrentState(cfg.source, cfg.competition);
    const also = ambientAlso(cfg);
    const scoreLine = statusLineOf(cfg, state, also, now);
    out(renderPromptOutput(scoreLine, payload));
    // Spawn a background refresh for live scores OR stale knockout fixtures (the
    // latter keeps the next-match countdown live outside live windows), of the
    // one followed competition whose turn it is. Pass the already-read states so the
    // checks add no extra cache read. The no-cache
    // branch is lock-deduped like the others: a tick starts none while a
    // refresher holds the lock, and of several started before that, one takes it
    // and asks (and the refresher always writes a snapshot, so this branch does
    // not fire per-tick forever).
    // A snapshot that is written but cannot be READ (mode 000) looks like none
    // on every tick: that branch is paced by the scope's attempt record, one
    // minute doubling to thirty, until a snapshot reads back.
    refreshFollowed(cfg, now, state, also);
  } catch {
    // The statusline must always succeed; print nothing rather than error.
    out('');
  }
}

/**
 * `claudinho hook` — UserPromptSubmit hook. Prints live-score context (only
 * during matches) for Claude Code to inject; silent otherwise. Like the
 * statusline, it reads the cache only and triggers a background refresh, and
 * MUST never fail (a non-zero exit could block the user's prompt).
 */
export function cmdHook({ cfg, now }: Ctx): void {
  try {
    // A selection that is no competition, or nothing chosen: nothing (zero
    // tokens), no cache read, no refresher; never an error that could block
    // the prompt.
    if (cfg.selection.kind !== 'selected') return;
    // Only trust a snapshot fetched for this invocation's source + competition.
    const state = readCurrentState(cfg.source, cfg.competition);
    const also = ambientAlso(cfg);
    const ctx = renderHook(state, {
      // CLAUDINHO_TEAM by code (offline lookup — hot-path safe), else the saved pin.
      pick: ambientPick(cfg),
      also,
      flags: flagsEnabled(),
      // The bundled roster names World Cup nations only; on another competition
      // a club sharing a nation's code must not be renamed to that nation.
      defaultCompetition: bundleApplies(cfg.competition),
      // The competition's written kind: a nation's flag is generated, a club has none.
      teamKind: teamKind(cfg.competition),
      // The command's clock (a test's; the system's in production).
      now,
    });
    if (ctx) out(ctx);
    // Warm the same cache the statusline reads, for parity (the hook itself shows
    // only live scores). Spawn for live OR stale knockout fixtures; the no-cache
    // branch is lock-deduped (see cmdPrompt).
    refreshFollowed(cfg, now, state, also);
  } catch {
    // Never block the prompt — emit nothing on any error.
  }
}

/**
 * What `ambient` prints when it can say nothing else (a refused value, a failure): the contract's number, the
 * statusline's empty line and `empty`, the view's own word for it, as an object with no view.
 */
const AMBIENT_EMPTY = JSON.stringify({ api: AMBIENT_API, line: NOTHING_KNOWN_LINE, empty: true });

/**
 * Whether the reader of `ambient --json` asked for the extra saved teams:
 * `CLAUDINHO_AMBIENT_ALSO` is exactly `1` in its child's environment. A reader
 * written for one competition gets the object it always got, whatever the file
 * holds. A variable and not an option: a released CLI exits 1 on an option it
 * does not know and ignores a variable, so a reader asks without knowing which
 * CLI it has.
 */
const ambientAlsoAsked = (): boolean => process.env.CLAUDINHO_AMBIENT_ALSO === '1';

/**
 * `claudinho ambient --json` — the statusline and the hook as ONE JSON object
 * on one line, for a program that renders them itself (the Claude Code
 * plugin): core's `AmbientView`, read from the cache by the statusline's own
 * reader (`ambientView`), with the pick, the selection and the disclaimer. The
 * HOT PATH's rules, as `prompt`: synchronous, the cache only, no network, no
 * market read, `prompt`'s refresher trigger. It never reads stdin (a program
 * runs it with nothing to say), and it always exits 0: nothing chosen prints
 * the selection's twin and the first-run line, a value that is no competition
 * the one fallback object (`AMBIENT_EMPTY`: the empty line and `empty: true`,
 * no view; both with no cache read and no refresher), and a failure the same
 * fallback object, so a reader always gets one.
 */
export function cmdAmbient({ cfg, now }: Ctx, opts: { columns?: number } = {}): void {
  let printed = false;
  try {
    if (cfg.selection.kind === 'none') {
      // The selection's structured twin (core's), and the first-run line.
      out(
        JSON.stringify({
          api: AMBIENT_API,
          ...selectionExtras(cfg.selection),
          ...verdictExtras(selectionVerdict(cfg.selection)),
          line: FIRST_RUN_LINE,
        }),
      );
      return;
    }
    if (cfg.selection.kind !== 'selected') {
      out(AMBIENT_EMPTY);
      return;
    }
    const { compact, max } = promptLineEnv();
    const preference = ambientPreference(cfg);
    const lang = normalizeLang(cfg.lang);
    // Only trust a snapshot fetched for this invocation's source + competition.
    const state = readCurrentState(cfg.source, cfg.competition);
    // The extra teams a reader did not ask for are not shown, nor their snapshots opened before the object is printed.
    const asked = ambientAlsoAsked();
    const also = asked ? ambientAlso(cfg) : [];
    const read = ambientView(state, {
      pick: preference.pick,
      also,
      // The SAVED pin, for each record's `pinned` (whatever CLAUDINHO_TEAM picks).
      pin: cfg.pin,
      competition: cfg.competition,
      compact,
      max,
      flags: flagsEnabled(),
      defaultCompetition: bundleApplies(cfg.competition),
      teamKind: teamKind(cfg.competition),
      now,
      columns: opts.columns,
      // The line's own tokens in the CLI's resolved language (the statusline module reads no environment).
      lang,
    });
    const pick = preference.pick;
    // Who served the line: the snapshot that holds the match it names first (an extra team's, or the main one).
    const served = (read.also?.find((e) => e.competition.slug === read.lead?.competition) ?? read).source;
    const view: AmbientView = {
      api: AMBIENT_API,
      line: read.line,
      lineParts: read.lineParts,
      idle: read.idle,
      empty: read.empty,
      syncing: read.syncing,
      context: read.context,
      live: read.live,
      finished: read.finished,
      current: read.current,
      next: read.next,
      pick: pick === undefined ? null : 'code' in pick ? { code: pick.code } : pick.team,
      ...(preference.unreadable ? { pickUnreadable: true as const } : {}),
      // A selected competition: core's key is present (see `selectionExtras`).
      ...(selectionExtras(cfg.selection) as { competition: CompetitionKey }),
      // The language of the line and of the plugin's moment words (core's `moment.*` keys, templates).
      lang,
      words: momentWords(lang),
      degraded: read.degraded,
      source: read.source,
      updatedAt: read.updatedAt,
      staleAfter: read.staleAfter,
      disclaimer: DISCLAIMER,
      // The provider's sentence, English as every ambient string (never the reader's language): when the snapshot that
      // served the line names a provider and the line is neither the sign-off (`idle`) nor nothing known (`empty`); none otherwise.
      // `degraded` does not decide: a degraded snapshot still shows what an earlier read or discovery served.
      attribution:
        served !== null && !read.idle && !read.empty
          ? i18n('en', 'live.data', { source: liveSourceLabel(served) })
          : null,
      // Last, and only for a reader that asked, with extra teams in effect.
      ...(read.also ? { lead: read.lead ?? null, also: read.also } : {}),
    };
    out(JSON.stringify(view));
    printed = true;
    // The statusline's trigger (see cmdPrompt): the backoff notes consulted,
    // the no-cache branch lock-deduped and paced, and the same choice among
    // every followed competition, whoever asked.
    refreshFollowed(cfg, now, state, asked ? also : ambientAlso(cfg));
  } catch {
    // A reader always gets one object, and only one.
    if (!printed) out(AMBIENT_EMPTY);
  }
}

/** `claudinho _refresh` — internal cold-path cache refresher. */
export async function cmdRefresh({ cfg }: Ctx, opts: { beside?: string } = {}): Promise<void> {
  // Spawned with the slug its parent resolved; a selection that is no
  // competition refreshes nothing.
  if (cfg.selection.kind !== 'selected') return;
  // The other followed competitions, as the trigger wrote them: slugs, and no
  // more of them than a file can follow. Each names a snapshot and a note to look at.
  const beside = (opts.beside ?? '')
    .split(',', MAX_ALSO)
    .filter((value) => value.includes('.') && competitionValue(value) !== undefined);
  await runRefresh({ source: cfg.source, competition: cfg.competition, beside });
}

/** Opt-in Codex footer: Codex owns the versioned TOML edit and the user owns selection. */
export async function cmdInitCodex(opts: { print?: boolean; remove?: boolean }, { cfg }: Ctx): Promise<void> {
  const { initCodex } = await import('./codex/setup');
  const result = await initCodex(opts);
  printInitResult(result, cfg);
  // After an install, as `init claude` and `init cursor` do: with no competition chosen, say how to choose.
  if (!opts.print && !opts.remove) printInitChoose(cfg);
}

function printInitResult(res: InitResult, cfg: CliConfig): void {
  const c = painterFor(cfg);
  if (res.action === 'printed') {
    out(res.message);
    return;
  }
  const mark =
    res.action === 'written' ? c.green('✓') : res.action === 'already' ? c.cyan('•') : c.yellow('!');
  out(`${mark} ${res.message}`);
}

/** `claudinho init-statusline` — patch Claude Code settings.json. */
export function cmdInitStatusline(
  opts: { print?: boolean; command?: string },
  { cfg }: Ctx,
): void {
  const res = initStatusline({ print: opts.print, command: opts.command });
  printInitResult(res, cfg);
  if (!opts.print && res.action === 'written') printInitStarCta(cfg);
}

/** `claudinho init-hook` — wire the live-score UserPromptSubmit hook. */
export function cmdInitHook(opts: { print?: boolean; command?: string }, { cfg }: Ctx): void {
  const res = initHook({ print: opts.print, command: opts.command });
  printInitResult(res, cfg);
  if (!opts.print && res.action === 'written') printInitStarCta(cfg);
}

/** `claudinho init-cursor-statusline` — patch ~/.cursor/cli-config.json. */
export function cmdInitCursorStatusline(
  opts: { print?: boolean; command?: string },
  { cfg }: Ctx,
): void {
  const res = initCursorStatusline({ print: opts.print, command: opts.command });
  printInitResult(res, cfg);
  if (!opts.print && res.action === 'written') printInitStarCta(cfg);
}

/**
 * After an install with NO competition chosen: one line saying the statusline
 * reads `claudinho follow` until one is, and how to choose (the first run's
 * one sentence, core's).
 */
function printInitChoose(cfg: CliConfig): void {
  if (cfg.selection.kind !== 'none') return;
  out('');
  for (const line of refusalLines(cfg.selection, cfg.lang, process.stdout.columns)) out(line);
}

/**
 * MCP config for Cursor — a paste (Cursor has no `mcp add` CLI, unlike Claude
 * Code). Exported so a test can pin it to the same `npx -y @claudinho/mcp`
 * command as the plugin's root `mcp.json` (drift guard — see init.test.ts).
 */
export const CURSOR_MCP_SNIPPET = `{
  "mcpServers": {
    "claudinho": { "command": "npx", "args": ["-y", "@claudinho/mcp"] }
  }
}`;

/**
 * `claudinho init cursor` — one-step Cursor CLI setup: wire the statusline, then
 * surface the MCP config (a paste — Cursor has no `mcp add`) and the restart cue.
 * `--print` emits the raw snippets only (manual install, no file writes).
 */
export function cmdInitCursor(opts: { print?: boolean }, { cfg }: Ctx): void {
  if (opts.print) {
    out('# 1) Cursor CLI statusline  →  ~/.cursor/cli-config.json');
    printInitResult(initCursorStatusline({ print: true }), cfg);
    out('');
    out('# 2) MCP tools (optional)  →  ~/.cursor/mcp.json  (or project .cursor/mcp.json)');
    out(CURSOR_MCP_SNIPPET);
    return;
  }
  const res = initCursorStatusline();
  printInitResult(res, cfg);
  out('');
  out('Optional — live MCP tools in Cursor: add to ~/.cursor/mcp.json (or project .cursor/mcp.json):');
  out(CURSOR_MCP_SNIPPET);
  out('');
  out('Tip: export CLAUDINHO_CURSOR_META=auto for a model + context line below the score.');
  out('');
  out('→ Restart your agent session to see it.');
  printInitChoose(cfg);
  if (res.action === 'written') printInitStarCta(cfg);
}

/**
 * `claudinho init claude` — one-step Claude Code setup, parity with `init cursor`:
 * wire the statusline AND the live-score hook, then print the MCP add one-liner.
 * `--print` emits the raw snippets + the one-liner only (no file writes).
 */
export function cmdInitClaude(opts: { print?: boolean }, { cfg }: Ctx): void {
  if (opts.print) {
    out('# 1) Claude Code statusline  →  ~/.claude/settings.json');
    printInitResult(initStatusline({ print: true }), cfg);
    out('');
    out('# 2) Live-score hook  →  ~/.claude/settings.json');
    printInitResult(initHook({ print: true }), cfg);
    out('');
    out('# 3) MCP tools (run this):');
    out(CLAUDE_MCP_ONELINER);
    return;
  }
  const statusRes = initStatusline();
  const hookRes = initHook();
  printInitResult(statusRes, cfg);
  printInitResult(hookRes, cfg);
  out('');
  out('Next — add the MCP server:');
  out(`  ${CLAUDE_MCP_ONELINER}`);
  out('');
  out('→ Restart Claude Code to see it.');
  printInitChoose(cfg);
  if (statusRes.action === 'written' || hookRes.action === 'written') printInitStarCta(cfg);
}

/**
 * `claudinho init plugin` — remove the statusline and the hook `init claude`
 * wrote (exactly those commands; an edited one stays and is named), then say
 * how to install the plugin and the MCP tools. Needs no competition; Claude
 * Code's settings only.
 */
export function cmdInitPlugin({ cfg }: Ctx): void {
  printInitResult(initPlugin(), cfg);
}

/** `claudinho match <id>` */
export async function cmdMatch(id: string, ctx: Ctx): Promise<void> {
  const { cfg, t } = ctx;
  precheck(cfg, t);
  // ±1-day window fetch: the provider buckets scoreboard days in its own zone,
  // so fetching only the fixture's UTC date can miss its live/final state.
  // Off the bundled competition the id is looked for in the schedule ahead.
  const adapter = adapterFor(ctx);
  // The request's clock (the one given, else the adapter's read clock), read once: the read and the market's relevance.
  const now = requestClock(adapter, ctx.now);
  const found = await getMatchById(adapter, id, now);
  const { match, degraded, source: liveSource } = found;

  const market = match
    ? await reliableMarketSignalFor(ctx, match, now)
    : { signal: undefined, complete: true };

  // The answer as rows of parts, built ONCE: the text paints them, `--json`
  // carries them (`rows`) and their plain join (`lines`).
  const answer = matchAnswerRows(found, id, market, cfg, t, now);

  if (cfg.json) {
    // The body only (the leading blank, the footer and the star nudge left
    // out), the blank rows left trailing trimmed; its attribution line, with a
    // match or not (null where the text prints none: the answer names no
    // provider), and its disclaimer line, on every answer.
    const rows = [...answer.rows];
    while (rows.length && rowText(rows[rows.length - 1]!) === '') rows.pop();
    emitJson({
      degraded,
      match: match ?? null,
      source: liveSource ?? null,
      // The match, if the overlay held it (a plain field, not a verdict), beside `partial` only.
      ...servedExtras(found, match ? [match] : []),
      marketComplete: market.complete,
      marketSignal: market.signal ?? null,
      // The span a whole read searched for an id it did not hold (a plain field).
      ...(found.window ? { window: found.window } : {}),
      ...verdictExtras(found),
      lines: rows.map(rowText),
      rows,
      attribution: answer.attribution || null,
      disclaimer: answer.disclaimer,
      ...competitionKey(cfg),
    });
    return;
  }

  const c = painterFor(cfg);
  out();
  for (const row of answer.rows) out(paintRow(row, c));
  if (answer.attribution) out(c.dim(answer.attribution));
  out(c.dim(answer.disclaimer));
  if (match) maybeStarNudge(ctx);
}

/** A style a part of a `match <id>` row carries: the CLI paints it, the plugin's pane draws it. */
type MatchPartStyle = 'strong' | 'dim' | 'accent' | 'quote' | 'flair';
/** One part of a `match <id>` row: its text, and its style when it has one. */
interface MatchPart {
  readonly text: string;
  readonly style?: MatchPartStyle;
}
/** What a `match <id>` row is (an answer with no match: every row `text`). */
type MatchRowRole = 'qualifier' | 'title' | 'mode' | 'meta' | 'status' | 'flair' | 'market' | 'event' | 'note' | 'blank' | 'text';
/** One row of a `match <id>` answer: its role and its parts (a blank row has none). */
interface MatchRow {
  readonly role: MatchRowRole;
  readonly parts: readonly MatchPart[];
}

/** A row's plain text: its parts joined. */
function rowText(row: MatchRow): string {
  return row.parts.map((p) => p.text).join('');
}

/** A part painted by its style (strong bold, dim dim, accent and flair green, quote dim); plain when it has none. */
function paintPart(p: MatchPart, c: Painter): string {
  switch (p.style) {
    case 'strong':
      return c.bold(p.text);
    case 'dim':
    case 'quote':
      return c.dim(p.text);
    case 'accent':
    case 'flair':
      return c.green(p.text);
    default:
      return p.text;
  }
}

/** A row painted part by part, by the parts' styles alone. */
function paintRow(row: MatchRow, c: Painter): string {
  return row.parts.map((p) => paintPart(p, c)).join('');
}

/**
 * The rows of a `match <id>` answer as parts, unpainted: ONE builder for the
 * text (painted by {@link paintRow}) and `--json`'s `rows` and `lines`, so the
 * two cannot differ. `rows` is every row between the answer's leading blank
 * row and its footer; `attribution` the provider's line, on an answer with a
 * match and with none alike (`''` where the answer names no provider),
 * `disclaimer` the localized line.
 */
function matchAnswerRows(
  found: Awaited<ReturnType<typeof getMatchById>>,
  id: string,
  market: { signal: MarketSignal | undefined; complete: boolean },
  cfg: CliConfig,
  t: Translator,
  now: Date,
): { rows: MatchRow[]; attribution: string; disclaimer: string } {
  const { match, degraded, source: liveSource } = found;
  const rows: MatchRow[] = [];
  const row = (role: MatchRowRole, ...parts: MatchPart[]) => rows.push({ role, parts });
  const blank = (role: MatchRowRole = 'blank') => rows.push({ role, parts: [] });
  // The footer and the mode line through their one rule each, unpainted (the text paints them).
  const plain = painterFor({ ...cfg, color: false });
  const footer = { attribution: dataSource(liveSource, cfg.lang, plain), disclaimer: disclaimer(t, plain) };
  const mode: MatchPart = { text: modeRow(cfg, plain), style: 'dim' };
  // What qualifies the answer (a read that was not whole) is said before it.
  const qualifiers = verdictQualifiers(found, cfg.lang);
  if (!match) {
    // No header on an empty answer: the mode line comes first. Every row `text`.
    row('text', mode);
    for (const q of qualifiers) row('text', { text: '  ' + q, style: 'dim' });
    // An outage is never "no such match"; a verdict, then the span a whole
    // read searched (or "none read" for one that was not whole), then "no match found".
    row('text', {
      text:
        '  ' +
        (degraded
          ? t('live.degraded')
          : (verdictNotice(found, cfg.lang) ??
            matchWindowSentence(found, tilde(id), cfg.lang) ??
            matchNoneReadSentence(found, tilde(id), cfg.lang) ??
            t('match.none', { id: tilde(id) }))),
      style: 'dim',
    });
    blank('text');
    return { rows, ...footer };
  }
  for (const q of qualifiers) row('qualifier', { text: '  ' + q, style: 'dim' });
  // The day's rule over the one record shown: on a read that was not whole, a
  // record the window did not hold is the bundle's row, its live state unconfirmed.
  const attribution = dayAttribution(found, [match], cfg.lang);
  if (attribution.unserved) row('qualifier', { text: '  ' + attribution.unserved, style: 'dim' });
  // The title: the score strong, the side the SAVED pin names accented (core
  // `isPinnedSide`; `CLAUDINHO_TEAM` is a preference of the ambient surfaces, not a pin).
  const pin = cfg.pin;
  const side = (team: Match['home']): MatchPart => (pin !== undefined && isPinnedSide(team, pin) ? { text: team.name, style: 'accent' } : { text: team.name });
  row('title', side(match.home), { text: ' ' }, { text: scoreline(match), style: 'strong' }, { text: ' ' }, side(match.away));
  row('mode', mode);
  // The stage and the location, joined with the empty ones dropped: an OTHER
  // with no words, or a record with no venue, leaves no dangling separator.
  const where = joinSegments([stageLabelI18n(cfg.lang, match), matchLocation(match)]);
  if (where) row('meta', { text: '  ' }, { text: where, style: 'dim' });
  // The status (strong) and the kickoff behind its localized word; a match
  // not started has no status word, so the kickoff part alone.
  const word = statusWord(match, t);
  // One match: a far or a passed kickoff says its date (core `kickoffLabel`, from the request's clock).
  const kickoff: MatchPart = { text: `${t('match.kickoff')} ${kickoffLabel(match.kickoff, { tz: cfg.tz, locale: cfg.lang, now, passed: kickoffPassed(match, now) })}`, style: 'dim' };
  if (word) row('status', { text: '  ' }, { text: word, style: 'strong' }, { text: ' · ', style: 'dim' }, kickoff);
  else row('status', { text: '  ' }, kickoff);
  // The flair slot's one rule (core `matchFlair`): a team's rally cry
  // (`flair`), else the match's own phrase (`quote`).
  const flair = matchFlair(match, flairOpts(cfg, now));
  if (flair.text) row('flair', { text: '  ' }, { text: flair.text, style: flair.rally ? 'flair' : 'quote' });
  // The market block before the timeline, as MCP `get_match` orders them: the
  // block ends with its attribution and caveat, and the timeline is the detail
  // a cut may drop.
  if (market.signal) {
    blank();
    for (const mline of marketBlock(market.signal, match)) row('market', { text: '  ' }, { text: mline, style: 'dim' });
  }
  // The goals and cards the provider listed (core `timelineParts`, whose rows
  // MCP `get_match` prints too), the player strong; none, no rows and no sentence.
  const timeline = timelineParts(match, { lang: cfg.lang, flags: flagsEnabled() });
  if (timeline.length) {
    blank();
    for (const parts of timeline) row('event', ...parts);
  }
  // A note, so after the body (an uncut CLI text keeps its notes there).
  if (!market.complete) {
    blank();
    row('note', { text: '  Market data unavailable or incomplete — this match could not be checked.', style: 'dim' });
  }
  blank();
  // Live overlay failed → this is the static fixture with no live state. Say
  // so. Off the bundled competition there is no static fixture: it is the
  // provider's own earlier record, whose state could not be refreshed.
  if (degraded) row('note', { text: '  ' + t(found.earlierRecord ? 'feed.earlierRecord' : 'feed.degraded'), style: 'dim' });
  return { rows, ...footer };
}

// Market copy is English-only in v1 (the approved legal copy bank); the base
// FIFA/Anthropic disclaimer stays localized via t('disclaimer').
const MARKET_INFO = 'Prediction-market data is informational only.';

/**
 * Header for a market read. Includes the kickoff date — "South Korea (Jun 18)"
 * and "South Africa (today)" are one skim apart, and a dated header is what
 * stops a reader (or an agent) conflating a future fixture's read with the
 * match being played right now.
 */
function marketHeaderLine(m: Match, cfg: CliConfig): string {
  const when = formatDate(m.kickoff, { tz: cfg.tz, locale: cfg.lang });
  const flags = flagsEnabled();
  return `${homeCell(m, flags)} vs ${awayCell(m, flags)} · ${when}`;
}

/** Null-signal line, specific about finished matches (market reads are pre-match). */
function noSignalLine(m: Match, now: Date, competition: string): string {
  if (!marketsCoverCompetition(competition)) return MARKETS_SCOPE_NOTE;
  if (marketRelevant(m, now)) return 'No market signal for this match.';
  // "has finished" only when a live overlay confirmed it; a static fixture
  // whose window merely lapsed gets the honest, hedged variant.
  return isFinished(m.status)
    ? 'Match has finished — market signals are pre-match and in-play reads.'
    : 'Match appears to have finished — market signals are pre-match and in-play reads.';
}

function printMarketBlock(m: Match, sig: MarketSignal, c: Painter): void {
  for (const line of marketBlock(sig, m)) out('    ' + c.dim(line));
}

/**
 * `claudinho markets [target] [team]` — read-only prediction-market signals.
 *   markets              → today's signals
 *   markets today        → today's signals
 *   markets 2026-06-11   → that date's signals
 *   markets 760415       → one match's signal
 *   markets next MEX     → a team's next fixture
 * This dedicated surface is always opt-in, so it shows any cleanly-mapped signal
 * (with a stale caveat when applicable) rather than the strict default-on gate.
 */
export async function cmdMarkets(
  target: string | undefined,
  team: string | undefined,
  ctx: Ctx,
): Promise<void> {
  const { cfg, t } = ctx;

  // markets next <team> — prefers the team's IN-PLAY match when one is live:
  // mid-match, "what do markets say about MEX" means the match being played,
  // not next week's (whose thin market would gate to an empty answer).
  if (target === 'next') {
    precheck(cfg, t);
    const usage = teamUsage('markets next', cfg);
    const asked = teamAsked(team, cfg);
    if (!asked) throw new InputError(usage);
    // A saved pin is a team already resolved: its code is what a market read
    // selects by (the World Cup's nations, the sidecar's one competition);
    // off the World Cup the sidecar answers "not available" for it, as for any.
    const code = 'pin' in asked ? asked.pin.code : resolveTeamArg(asked.query, asked.from === 'env' ? ENV_TEAM_UNREADABLE : usage, t, cfg.competition);
    const adapter = adapterFor(ctx);
    // The request's clock (the one given, else the adapter's read clock), read
    // once: the pick, the relevance and the no-signal line.
    const now = requestClock(adapter, ctx.now);
    // Live-confirmed selection: handles extra time past the static window AND
    // early FTs inside it (the static fixture's status is forever SCHEDULED).
    const picked = await marketFixtureForTeam(adapter, code, now);
    const { match: fixture, degraded } = picked;
    const market =
      fixture && marketRelevant(fixture, now)
        ? await marketSignalsFor(ctx, [fixture], MARKETS_CMD_OPTS, now)
        : { signals: new Map<string, MarketSignal>(), complete: true };
    const sig = fixture ? market.signals.get(fixture.id) : undefined;
    const shown =
      market.complete && fixture && sig && marketDisplayable(fixture, sig) ? sig : undefined;
    if (cfg.json) {
      emitJson({
        team: code,
        matchId: fixture?.id ?? null,
        degraded,
        informationalOnly: true,
        complete: market.complete,
        signal: shown ?? null,
        // Review P2 on #129: a JSON consumer must tell "not available for this
        // competition" from a successful empty result; the text branch already did.
        ...verdictExtras(picked),
        ...competitionKey(cfg),
      });
      return;
    }
    const c = painterFor(cfg);
    out();
    // No header before the answer's own: the mode line comes first.
    if (!fixture) modeOut(cfg, c);
    // The fixture read was not whole (either of the two reads the pick was
    // made from): said before the answer, apart from the market's own
    // completeness, which is about the market requests.
    for (const q of verdictQualifiers(picked, cfg.lang)) out(c.dim('  ' + q));
    if (!fixture) {
      // Feed unavailable can't resolve a knockout tie — say so, vs "no fixture".
      out(
        c.dim(
          '  ' +
            (verdictNotice(picked, cfg.lang) ??
              (degraded ? t('live.degraded') : t('next.none', { team: code }))),
        ),
      );
    } else {
      out(header(marketHeaderLine(fixture, cfg), c));
      modeOut(cfg, c);
      out();
      if (shown) printMarketBlock(fixture, shown, c);
      else if (!market.complete) {
        out(c.dim('    Market data unavailable or incomplete — this match could not be checked.'));
      } else out(c.dim('    ' + noSignalLine(fixture, now, cfg.competition)));
    }
    out();
    out(disclaimer(t, c));
    out(c.dim(MARKET_INFO));
    return;
  }

  // markets <id>  (anything the day grammar does not read)
  if (target && !parseDayArg(target)) {
    precheck(cfg, t);
    // The market's scope is asked BEFORE any match lookup: off it nothing is
    // read for this competition, so no request is made to find the match.
    const scope = marketScopeVerdict(cfg.competition, 0);
    const outOfScope = verdictNotice(scope, cfg.lang);
    if (outOfScope !== undefined) {
      if (cfg.json) {
        emitJson({
          matchId: target,
          informationalOnly: true,
          complete: true,
          signal: null,
          ...verdictExtras(scope),
          ...competitionKey(cfg),
        });
        return;
      }
      const c = painterFor(cfg);
      out();
      modeOut(cfg, c);
      out(c.dim('  ' + outOfScope));
      out();
      out(disclaimer(t, c));
      out(c.dim(MARKET_INFO));
      return;
    }
    // Live overlay (±1-day window) so FT gates the resolved market correctly.
    const adapter = adapterFor(ctx);
    // The request's clock (the one given, else the adapter's read clock), read once: the read and the relevance.
    const now = requestClock(adapter, ctx.now);
    const found = await getMatchById(adapter, target, now);
    const { match } = found;
    const market =
      match && marketRelevant(match, now)
        ? await marketSignalsFor(ctx, [match], MARKETS_CMD_OPTS, now)
        : { signals: new Map<string, MarketSignal>(), complete: true };
    const sig = match ? market.signals.get(match.id) : undefined;
    const shown = market.complete && match && sig && marketDisplayable(match, sig) ? sig : undefined;
    if (cfg.json) {
      emitJson({
        matchId: target,
        informationalOnly: true,
        complete: market.complete,
        signal: shown ?? null,
        ...verdictExtras(found),
        ...competitionKey(cfg),
      });
      return;
    }
    const c = painterFor(cfg);
    out();
    // No header before the answer's own: the mode line comes first.
    if (!match) modeOut(cfg, c);
    // The fixture read was not whole: said before the answer (as `match` says
    // it), apart from the market's own completeness.
    for (const q of verdictQualifiers(found, cfg.lang)) out(c.dim('  ' + q));
    if (!match) {
      out(c.dim('  ' + (verdictNotice(found, cfg.lang) ?? t('match.none', { id: tilde(target) }))));
    } else {
      out(header(marketHeaderLine(match, cfg), c));
      modeOut(cfg, c);
      out();
      if (shown) printMarketBlock(match, shown, c);
      else if (!market.complete) {
        out(c.dim('    Market data unavailable or incomplete — this match could not be checked.'));
      } else out(c.dim('    ' + noSignalLine(match, now, cfg.competition)));
    }
    out();
    out(disclaimer(t, c));
    out(c.dim(MARKET_INFO));
    return;
  }

  // markets [today | <date>]
  const explicitDate = target && target !== 'today' ? target : undefined;
  precheck(cfg, t, explicitDate);
  const adapter = adapterFor(ctx);
  // The request's clock (the one given, else the adapter's read clock), read
  // once: the default date and the relevance.
  const now = requestClock(adapter, ctx.now);
  const { date } = askedDay(explicitDate, now, cfg.tz, t);
  const day = await getMatchesForDate(adapter, date, resolveTz(cfg.tz));
  const todays = fixturesByDate(date, day.matches, cfg.tz);
  const relevant = todays.filter((m) => marketRelevant(m, now));
  const { signals, complete } = await marketSignalsFor(ctx, relevant, MARKETS_CMD_OPTS, now);
  const rows = relevant
    .map((m) => ({ match: m, signal: signals.get(m.id) }))
    .filter(
      (r): r is { match: Match; signal: MarketSignal } =>
        !!r.signal && marketDisplayable(r.match, r.signal),
    );
  // The fixture read's verdict is part of the answer where markets are read
  // (off their scope the scope verdict is the whole answer, as before).
  const fixtureRead = marketsCoverCompetition(cfg.competition) ? day : {};

  if (cfg.json) {
    const marketSignals: Record<string, MarketSignal> = {};
    for (const r of rows) marketSignals[r.match.id] = r.signal;
    // `complete` distinguishes "checked everything, found none" from "could not
    // check". Without it a consumer of `--json` cannot tell an outage from a
    // quiet day, which is the same gap the text branch had. It describes the
    // market requests; the fixture read's own verdict rides beside it.
    emitJson({
      date,
      informationalOnly: true,
      complete,
      marketSignals,
      // Off the markets' scope, "none" means "not read for this competition".
      ...verdictExtras(marketScopeVerdict(cfg.competition, rows.length)),
      ...verdictExtras(fixtureRead),
      ...competitionKey(cfg),
    });
    return;
  }

  const c = painterFor(cfg);
  out();
  out(header(`Market signals · ${date}`, c));
  modeOut(cfg, c);
  out();
  // The fixture read was not whole: said before the answer, apart from the
  // market's own completeness.
  for (const q of verdictQualifiers(fixtureRead, cfg.lang)) out(c.dim('  ' + q));
  if (rows.length === 0) {
    out(
      c.dim(
        !marketsCoverCompetition(cfg.competition)
          ? `  ${MARKETS_SCOPE_NOTE}`
          : complete
            ? `  ${marketsNoneRead(day, date) ?? `No market signals available for ${date}.`}`
            : `  Market data unavailable or incomplete for ${date} — not all fixtures could be checked.`,
      ),
    );
  } else {
    for (const { match, signal } of rows) {
      out('  ' + c.bold(marketHeaderLine(match, cfg)));
      printMarketBlock(match, signal, c);
      out();
    }
    if (!complete) {
      out(c.dim(`  Market data unavailable or incomplete for ${date} — not all fixtures could be checked.`));
      out();
    }
  }
  out(disclaimer(t, c));
  out(c.dim(MARKET_INFO));
}

/**
 * `vibe` — a tiny easter egg. Prints a random matchday-coder one-liner signed
 * with the project's social tag. No network and no i18n (the Spanglish is the
 * joke); a best-effort COLD cache read (never the hot path) lets the line nod
 * to a live score, and the static schedule flavors opening/final day.
 * #VibingLaVidaLoca
 */
const VIBES = [
  'Shipping code, watching goals.',
  'Green tests, green pitch.',
  'Pelota al pie, manos al teclado.',
  'Refactoring through the group stage.',
  'Merge conflicts can wait — it’s matchday.',
  'One feed for the world, one vibe for the dev.',
  'Stoppage time and a clean stack trace.',
  'Coding into extra time.',
];
const VIBES_OPENER = [
  'Day one of the tournament. Save your work — it’s about to get loud.',
  'Opening day: fresh bracket, fresh branch.',
];
const VIBES_FINAL = [
  'Final day. One last build, one last whistle.',
  'Ship it before the trophy does.',
];

/**
 * The live-score segment for a vibe line, e.g. "🇰🇷 1–1 🇨🇿 69'" (a club's sides
 * by their codes: "ARS 2–1 CHE 50'"). The first match of the ambient surfaces'
 * one order (`yoursFirst`): the picked team's (CLAUDINHO_TEAM by code, else the
 * saved pin), else an extra saved team's, else the first live match; undefined
 * when nothing is live. Pure — exported for tests.
 */
export function vibeLiveSegment(live: readonly Match[], picked?: AmbientPick, also: readonly AlsoLive[] = [], flags = true): string | undefined {
  const pick = yoursFirst(live, picked, also).ordered[0]?.match;
  if (!pick) return undefined;
  const minute = pick.status === 'HT' ? 'HT' : pick.minute ? `${pick.minute}'` : 'LIVE';
  // A side's flag, or its code when it has none (a club) or flags are off, as the statusline's.
  const tok = (side: Match['home']) => (flags && side.flag) || side.code;
  return `${tok(pick.home)} ${scoreline(pick)} ${tok(pick.away)} ${minute}`;
}

/**
 * The vibe pool for a local date. The themed opener and final lines are the
 * BUNDLED competition's: they mix in only when it is the one selected
 * (`bundled`: `bundleApplies` on the selection) AND the date is its schedule's
 * first or last day; any other selection, or none, gets the everyday pool.
 */
export function vibePool(todayLocal: string, bundled: boolean, fixtures: Match[] = allFixtures()): string[] {
  if (!bundled) return VIBES;
  let first: string | undefined;
  let last: string | undefined;
  for (const m of fixtures) {
    const d = m.kickoff.slice(0, 10);
    if (!first || d < first) first = d;
    if (!last || d > last) last = d;
  }
  if (todayLocal === first) return [...VIBES, ...VIBES_OPENER];
  if (todayLocal === last) return [...VIBES, ...VIBES_FINAL];
  return VIBES;
}

/* ──────────────────────────── follow ──────────────────────────── */

/** No saved choice, as the edge would read one that is not there: for resolving a value as the flag would. */
const NO_SAVED: UserConfigRead = { kind: 'none', reason: 'absent' };

/** The CLI catalog's sentence for why there is no saved choice. */
const NO_SAVED_REASON: Readonly<Record<Extract<UserConfigRead, { kind: 'none' }>['reason'], string>> = {
  absent: 'follow.reason.absent',
  symlink: 'follow.reason.symlink',
  unreadable: 'follow.reason.unreadable',
  malformed: 'follow.reason.malformed',
  version: 'follow.reason.version',
  competition: 'follow.reason.competition',
};

/** The config a read of the file believed; undefined when it is no saved choice. */
function believedConfig(read: UserConfigRead): UserConfig | undefined {
  return read.kind === 'read' ? read.config : undefined;
}

/** The extra saved teams in effect for this invocation, in the file's order: what `next` with no team and the ambient surfaces add. */
function alsoInEffect(cfg: CliConfig): readonly FollowedTeam[] {
  return savedTeamsInEffect(cfg.selection, teamEnvOf().kind !== 'unset') ? (believedConfig(cfg.userConfig?.read ?? NO_SAVED)?.also ?? []) : [];
}

/** A pinned team as a person reads it. */
function pinLabel(pin: Pin): string {
  return `${pin.name} (${pin.code})`;
}

/**
 * The selection a saved value makes: the value resolved exactly as the flag
 * would, described as saved. Never asked with an empty value (`follow ""` is
 * refused before: an absent flag would let the environment decide).
 */
function savedSelection(value: string): CompetitionSelection {
  const asFlag = edgeSelection({ competition: value }, NO_SAVED);
  return asFlag.kind === 'selected' ? selectedCompetition(asFlag.slug, 'saved') : asFlag;
}

/** The competition an argument of `follow` names ({@link savedSelection}); a value it refuses throws the one refusal, whichever argument gave it. */
function competitionNamed({ cfg, t }: Ctx, value: string): SelectedCompetition {
  const choice = savedSelection(value);
  if (choice.kind !== 'selected') throw refusalError(choice, cfg.lang) ?? new InputError(t('follow.usage'));
  return choice;
}

/**
 * The team `follow <competition> --team <query>` pins (and `follow --also
 * <competition> --team <query>`, in ITS competition), resolved EXACTLY as
 * `next <query>` resolves it, so `follow` never pins what `next` would refuse:
 * on the bundled competition the nations' roster, offline (`{ code, name }`:
 * the bundle's nations carry no id; a name the roster does not resolve is
 * refused, an unknown 3-letter code included: a pin is a team); off it
 * `next`'s own reads (discovery, the roster where a table is asked for, and the
 * team lists when they do not settle the name; `resolveClub` over them), and the
 * pin is the club it resolved (`{ id, code, name }`). Ambiguous: the candidates, refused. Anything else
 * (unknown, an unread roster, an outage, between editions): the sentence
 * `next` would print, refused. A refusal writes nothing.
 */
async function pinFor(ctx: Ctx, competition: string, query: string): Promise<Pin> {
  const { cfg, t } = ctx;
  if (bundleApplies(competition)) {
    if (!readableTeam(query)) throw new InputError(t('follow.usage'));
    // Read as it was typed, every letter of it (`lookupTeam`).
    const { team, matches } = lookupTeam(query);
    if (team) return { code: team.code, name: team.name };
    if (matches.length > 1) throw new InputError(ambiguousTeams(t, query, matches));
    throw new InputError(t('team.none', { query: askedAs(query.trim()) }));
  }
  const label = typedTeam(query);
  if (!label) throw new InputError(t('follow.usage'));
  if (!isKnownSource(cfg.source)) {
    throw new InputError(t('err.source', { source: tilde(cfg.source), sources: KNOWN_SOURCES.join(', ') }));
  }
  const adapter = adapterServing(ctx, competition);
  // The request's clock (the one given, else the adapter's read clock): the
  // span the club is resolved against.
  const next = await getNextFixtureForTeam(adapter, label, requestClock(adapter, ctx.now));
  if (next.team) {
    const { id, code, name } = next.team;
    return id !== undefined ? { id, code, name } : { code, name };
  }
  if (next.candidates && next.candidates.length > 0) throw new InputError(ambiguousTeams(t, askedAs(label), next.candidates));
  throw new InputError(nextEmptySentence(next, askedAs(label), askedAs(label), cfg, t));
}

/**
 * The config file as every write of `follow` makes it: the main competition
 * (a slug), its team and the extra entries, all three stated by every caller,
 * so no write drops the entries by leaving them out. `team` and `also` are
 * absent when there is none.
 */
function choiceFile(competition: string, team: Pin | undefined, also: readonly FollowedTeam[]): UserConfig {
  return { version: 1, competition, ...(team ? { team } : {}), ...(also.length > 0 ? { also } : {}) };
}

/** Write the file, and report what the NEXT command follows. */
function saveChoice(ctx: Ctx, path: string, file: UserConfig, facts: Pick<FollowFacts, 'typed' | 'dropped'> = {}): void {
  // Written whole or not at all, never through a link, readable by its owner
  // alone (0600 on every write, an existing file's wider mode not kept).
  writeFileAtomic(path, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600, enforceMode: true, followSymlinks: false });
  // The environment while it is set, else the file just written.
  followReport(ctx, 'write', { effect: nextSelection({ kind: 'read', config: file }), saved: file, path, ...facts });
}

/**
 * `claudinho follow [competition] [--team <query>]`, `follow --also
 * <competition> --team <query>`, `follow --drop <competition>`, `follow
 * --list`, `follow off` — the one writer of the user's config file
 * (`{ version: 1, competition, team?, also? }`, built by {@link choiceFile}),
 * which every surface reads as the saved choice (after the flag and the
 * environment). Needs no competition chosen, and works under any ambient
 * value.
 *   follow <alias|slug> [--team <q>]  resolve the competition as the flag does
 *                                     (refused with the aliases; a raw slug saved
 *                                     as given, said to be experimental), the
 *                                     team as `next` does; write the file
 *                                     atomically, 0600 enforced; print the choice
 *                                     as the mode line shows it, and the path. A
 *                                     competition saved without `--team` saves no
 *                                     pin (a club's id is the same in every
 *                                     competition: a pin never carries over),
 *                                     unless it was an extra entry: then the team
 *                                     pinned in it there stays its team. The extra
 *                                     entries are kept, less that competition's own.
 *   follow --team <q>                 pin a team in the competition already saved;
 *                                     the extra entries are kept.
 *   follow --also <alias|slug> --team <q>
 *                                     add an extra entry, a team in another
 *                                     competition, beside the main one (at most
 *                                     `MAX_ALSO`); in a competition already extra,
 *                                     change its team, in its place.
 *   follow --drop <alias|slug>        remove an extra entry.
 *   follow                            the current choice and its source, or why
 *                                     there is none; the path.
 *   follow --list                     the supported competitions, the current one
 *                                     marked, and the extra ones while the saved
 *                                     teams are in effect.
 *   follow off                        remove the file (no error when there is none).
 * A refusal (an argument, a global option's unknown value, a competition, a
 * team, a place) writes nothing, the
 * file stays as it is, and only the team's own resolution, after every other
 * check, asks the provider.
 *
 * That resolution can take seconds, so a write that resolved a team reads the
 * file a SECOND time after it (`follow` alone does; every other command reads
 * it once, at the edge), asks the same refusals of that file, and changes
 * there only what it names: `--also` its one entry, `--team` alone the saved
 * competition's team (refused when another competition is saved by then, or
 * none), `follow <competition> --team` the main choice. Whatever else a
 * `follow` wrote meanwhile stays. A write that resolved none uses the file
 * this invocation read. It is no lock: two writes in the same instant can
 * still undo one another.
 */
export async function cmdFollow(
  target: string | undefined,
  opts: { team?: string; list?: boolean; also?: string; drop?: string },
  ctx: Ctx,
): Promise<void> {
  const { cfg, t } = ctx;
  const { team, also, drop } = opts;
  // An argument that does not belong is refused, nothing written: `--list`
  // with anything else, `off` with a team, `--also` with a competition or
  // `--drop`, `--drop` with a competition or a team, and an empty value (an
  // absent competition would let the environment's be saved).
  if (
    (opts.list && (target !== undefined || team !== undefined || also !== undefined || drop !== undefined)) ||
    (target === 'off' && team !== undefined) ||
    (also !== undefined && (target !== undefined || drop !== undefined || team === '')) ||
    (drop !== undefined && (target !== undefined || team !== undefined)) ||
    target === '' ||
    also === '' ||
    drop === ''
  ) {
    throw new InputError(t('follow.usage'));
  }
  const saved = cfg.userConfig ?? readSavedChoice();
  const config = believedConfig(saved.read);
  if (opts.list) return followList(ctx, saved.path, config);
  // A global option with a value it does not know may have taken a word of this
  // command (`--lang $LOCALE Concacaf Nations League`, the variable unset), and
  // the words left can name another competition: nothing is written.
  if (cfg.unknownOption && (target !== undefined || team !== undefined || also !== undefined || drop !== undefined)) {
    const { option, value } = cfg.unknownOption;
    throw new InputError(t('follow.unknownOption', { option, value: humanLabel(tilde(value), 40) }));
  }
  if (target === 'off') return followOff(ctx, saved);
  if (also !== undefined) return followAlso(ctx, config, also, team);
  if (drop !== undefined) return followDrop(ctx, saved.path, config, drop);
  if (target === undefined && team === undefined) {
    followReport(ctx, 'show', {
      effect: cfg.selection,
      saved: config ?? null,
      ...(saved.read.kind === 'none' ? { reason: saved.read.reason } : {}),
      path: saved.path,
    });
    return;
  }
  // With `--team` alone, the competition already saved.
  const value = target ?? config?.competition;
  if (value === undefined) throw new InputError(t('follow.teamUsage'));
  const { slug } = competitionNamed(ctx, value);
  const resolved = team !== undefined ? await pinFor(ctx, slug, team) : undefined;
  // After a resolution, the file as it is now: its extra entries are the ones
  // kept (none when it is no saved choice any more).
  const now = resolved ? readSavedChoice() : saved;
  const current = believedConfig(now.read);
  // `--team` alone names no competition: the team is for the one saved, so it
  // is pinned only while that one still is (a switch, or `off`, meanwhile stays).
  if (target === undefined) {
    if (!current) throw new InputError(t('follow.teamUsage'));
    if (savedSlug(current.competition) !== slug) throw new InputError(t('follow.mainChanged'));
  }
  const extras = current?.also ?? [];
  // The team named; with none, the one an extra entry pinned in this very competition.
  const pin = resolved ?? extras.find((e) => e.competition === slug)?.team;
  const file = choiceFile(slug, pin, extras.filter((e) => e.competition !== slug));
  saveChoice(ctx, now.path, file, target !== undefined ? { typed: target } : {});
}

/**
 * What `follow --also` may do to ONE file, asked of the file this invocation
 * read and again of the file it writes over. Refused, in this order: no main
 * competition saved; the main one itself; no team named; no free place (a
 * competition already extra needs none). Allowed: the team to resolve, and
 * the file with that team in it, the rest as it was: the entry's team changed
 * in its place, or a new entry after the others.
 */
function alsoIn(
  { t }: Ctx,
  config: UserConfig | undefined,
  named: SelectedCompetition,
  team: string | undefined,
): { readonly query: string; readonly withTeam: (pin: Pin) => UserConfig } {
  const alias = named.alias ?? named.slug;
  const main = config ? savedSlug(config.competition) : undefined;
  if (!config || main === undefined) throw new InputError(t('follow.alsoNoMain'));
  if (named.slug === main) throw new InputError(t('follow.alsoIsMain', { competition: named.name, alias }));
  if (team === undefined) throw new InputError(t('follow.alsoNeedsTeam', { alias }));
  const extras = config.also ?? [];
  const there = extras.some((e) => e.competition === named.slug);
  if (!there && extras.length >= MAX_ALSO) {
    const list = [main, ...extras.map((e) => e.competition)].map((slug) => competitionLabel(slug)).join(', ');
    throw new InputError(t('follow.alsoFull', { list }));
  }
  const withTeam = (pin: Pin): UserConfig => {
    const entry: FollowedTeam = { competition: named.slug, team: pin };
    return choiceFile(main, config.team, there ? extras.map((e) => (e.competition === entry.competition ? entry : e)) : [...extras, entry]);
  };
  return { query: team, withTeam };
}

/**
 * `follow --also <competition> --team <query>`: a team in another competition
 * beside the main choice, which stays as it is. The refusals ({@link alsoIn})
 * on the file this invocation read, then the team ({@link pinFor}, which may
 * ask the provider), then the same refusals on the file as it is now, and the
 * change made to that one.
 */
async function followAlso(ctx: Ctx, config: UserConfig | undefined, value: string, team: string | undefined): Promise<void> {
  const named = competitionNamed(ctx, value);
  const { query } = alsoIn(ctx, config, named, team);
  const pin = await pinFor(ctx, named.slug, query);
  const now = readSavedChoice();
  saveChoice(ctx, now.path, alsoIn(ctx, believedConfig(now.read), named, team).withTeam(pin));
}

/** `follow --drop <competition>`: the extra entry for it removed; the main competition, and one with no entry, are refused. */
function followDrop(ctx: Ctx, path: string, config: UserConfig | undefined, value: string): void {
  const { t } = ctx;
  const named = competitionNamed(ctx, value);
  const main = config ? savedSlug(config.competition) : undefined;
  if (named.slug === main) throw new InputError(t('follow.dropMain', { competition: named.name }));
  const extras = config?.also ?? [];
  const dropped = extras.find((e) => e.competition === named.slug);
  if (!config || main === undefined || !dropped) throw new InputError(t('follow.dropNone', { competition: named.name }));
  saveChoice(ctx, path, choiceFile(main, config.team, extras.filter((e) => e !== dropped)), { dropped });
}

/**
 * What the NEXT command follows after `follow` changed the file: the
 * environment while it is set (or its refusal), else what the file now says
 * (`read`: the choice written, or nothing after `off`). Never this command's
 * `--competition`: a flag decides the command it is given to, and no other.
 * The edge's own resolution, asked with no flag.
 */
function nextSelection(read: UserConfigRead): CompetitionSelection {
  return edgeSelection({}, read);
}

/**
 * The headline's competition after a write: the mode line, with the alias in
 * parentheses after the name (`Premier League (premier-league)`) when the
 * person typed the row by anything but its alias (`epl`, `Premier League`,
 * `eng.1`), so they learn it; the mode line alone for the alias itself, a raw
 * slug, or a competition the write did not decide (the environment's).
 */
function followingLine(effect: SelectedCompetition, typed: string | undefined, lang: string): string {
  const line = modeLine(effect, lang);
  if (typed === undefined || effect.alias === undefined || typed === effect.alias) return line;
  const named = competitionValue(typed);
  if (!named || !('row' in named) || named.row.slug !== effect.slug) return line;
  return `${effect.name} (${effect.alias})${line.slice(effect.name.length)}`;
}

/** What `follow` reports, in every form (alone, after a write, `--also` and `--drop` included, after `off`). */
interface FollowFacts {
  /**
   * The competition reported: `follow` alone, this command's selection (its
   * `--competition` included: the question asked); after a write or `off`,
   * what the NEXT command follows (`nextSelection`).
   */
  readonly effect: CompetitionSelection;
  /** The file as read, its extra entries included (after a write: as written; after `off`: none). */
  readonly saved: UserConfig | null;
  /** Why there is no saved choice, when there is none. */
  readonly reason?: Extract<UserConfigRead, { kind: 'none' }>['reason'];
  readonly path: string;
  /** After `off`: whether there was a file to remove. */
  readonly removed?: boolean;
  /** After `--drop`: the extra entry removed, said in place of the path's line. */
  readonly dropped?: FollowedTeam;
  /**
   * After a write: the competition as the person typed it. When it names the
   * reported competition's row by anything but its alias (a name, a short
   * form, the slug), the headline names the alias once, so they learn it.
   */
  readonly typed?: string;
}

/**
 * The ONE list of what `follow` says, printed as lines or as `--json` keys,
 * in the same order:
 *   - the competition reported (`competition`, through `selectionExtras`):
 *     `follow` alone, this command's selection; after a write or `off`, what
 *     the NEXT command follows. Null, with `noCompetition`, when nothing is
 *     chosen; null, with `refused`, when the value deciding it is refused;
 *   - its source when it is not the saved choice (`override`: `flag` or
 *     `env`, that meaning in every form: after a write under a flag alone it
 *     is absent, since the next command follows the saved choice);
 *   - the sources this command RAN under (`sources: { flag?, env?, team? }`:
 *     the flag's and the environment's resolved slugs, and `CLAUDINHO_TEAM`
 *     with a readable label, bounded as a label), whatever is reported: the
 *     flag decides this command alone, the environment outlives it; absent
 *     when none;
 *   - the values refused (`refused: { flag?, env?, team? }`, which mirrors
 *     `sources`: each the value as given, bounded as a label, under its
 *     source's name; each of the flag, the environment and the team sits in
 *     at most one of `sources` and `refused`). A refused competition is said
 *     in the text by its refusal's sentence: as the headline when it decides
 *     what is reported, else (the environment's, under a flag) on its own
 *     line after it. `CLAUDINHO_TEAM` set with nothing readable is `team: ''`
 *     (presence is the signal), and wider than a name its start, which the
 *     team-taking commands refuse, said by its own sentence;
 *   - the team in effect (`Team:`), right after the competition reported: the
 *     one the file pins in THAT competition (core `pinUnder`: the main team,
 *     or an extra entry's when its competition is reported), while no
 *     `CLAUDINHO_TEAM` overrides it;
 *   - the extra teams (`Also:`, one line per entry, each with its
 *     competition), only while the saved teams are in effect
 *     (core `savedTeamsInEffect`: the saved choice decided the competition
 *     reported and `CLAUDINHO_TEAM` is unset);
 *   - the saved choice (`saved`, the file whole in the JSON, its `team` and
 *     its `also` in it), its line when another competition (or a refused
 *     value) is reported;
 *   - the saved teams not in effect, after that line, never as if in effect:
 *     `Saved team:` for the main one, `Saved extra team:` for each extra one,
 *     with its competition. With `CLAUDINHO_TEAM` unset they are the ones the
 *     competition reported does not use (core `pinsElsewhere`; none is said
 *     twice: where the `Also:` lines are printed they are these); with it set,
 *     readable or not, every saved team, and its sentence says so;
 *   - the sentence TRUE of the next command (`overrideSentence`: a flag that
 *     ran, or was refused, decides this command alone; the environment, when
 *     set, decides the next one before the saved choice; with no believed
 *     saved choice, none is named), then the team override's, by
 *     `CLAUDINHO_TEAM`'s three states, in the tense the NEXT command allows
 *     (`nextSelection`: the environment while set, else the saved choice;
 *     never this command's flag). The team-taking commands (`next`,
 *     `markets next`; the others read no team) reach the team
 *     only once the competition is selected; otherwise they stop before it
 *     (`precheck`), and the sentence names what lifts the stop. The gate
 *     (`teamGate`), by the next selection's kind and the file:
 *       - `undefined` (selected): no gate, the team is reached ("while it
 *         is");
 *       - `'env'` (refused, a believed saved choice): the environment's
 *         refusal is met first (a refused selection comes only from
 *         `CLAUDINHO_COMPETITION`: the file's value is believed only when
 *         valid), and unsetting it falls through to the saved choice; the
 *         team is reached "once CLAUDINHO_COMPETITION names a competition or
 *         is unset";
 *       - `'envOrChoice'` (refused, no believed saved choice: no file, after
 *         `off`, a read reported as none): unsetting the variable alone
 *         leaves nothing chosen; the team is reached "once
 *         CLAUDINHO_COMPETITION names a competition, or is unset and a
 *         competition is chosen";
 *       - `'choice'` (none: no environment, no believed file): the team is
 *         reached "once a competition is chosen".
 *     By the team's states:
 *       - unset (or empty): nothing (the pin that applies, if one does, is
 *         the `Team:` line);
 *       - set and readable (in `sources.team`): selected, it wins over the
 *         saved team when one, the main or an extra entry's, APPLIES to the
 *         next command's competition (core `pinUnder`; `teamEnvWins`), else
 *         the team-taking commands take it as their team (`teamEnv`: no pin,
 *         or pins for other competitions, which would not have applied);
 *         `'env'`,
 *         `teamEnvAfterEnv`; `'envOrChoice'`, `teamEnvAfterEnvOrChoice`;
 *         `'choice'`, `teamEnvLater`;
 *       - set and refused (in `refused.team`): selected, the
 *         team-taking commands refuse it, whatever the pin
 *         (`teamEnvRefused`); `'env'`, `teamEnvRefusedAfterEnv`;
 *         `'envOrChoice'`, `teamEnvRefusedAfterEnvOrChoice`; `'choice'`,
 *         `teamEnvRefusedLater`.
 *     The JSON's `sources.team` and `refused.team` are facts about the value,
 *     the same in every tense. Under either set state every pin is a saved
 *     team (`Saved team:`, `Saved extra team:`, the file holds it), never the
 *     team in effect;
 *   - why there is no saved choice (`reason`);
 *   - the path, said as what was done with it (`path`, and `removed` after
 *     `off`); after `--drop`, in the path line's place, the team dropped and
 *     its competition (`dropped`, beside `saved` in the JSON, which keeps
 *     `path`).
 */
function followReport(ctx: Ctx, mode: 'show' | 'write' | 'off', facts: FollowFacts): void {
  const { cfg, t } = ctx;
  const { effect, saved, reason, path } = facts;
  // The sources this command ran under: its `--competition` (resolved or
  // refused), and the environment, which outlives it, in one of three states:
  // unset, set (resolved) or refused.
  const flag = cfg.selection.kind === 'selected' && cfg.selection.chosenBy === 'flag' ? cfg.selection : undefined;
  const flagRefused = cfg.selection.kind === 'refused' && cfg.selection.chosenBy === 'flag' ? cfg.selection : undefined;
  const env = edgeSelection({}, NO_SAVED);
  const envRefused = env.kind === 'refused' ? env : undefined;
  const envState = env.kind === 'selected' ? 'set' : envRefused ? 'refused' : 'none';
  // CLAUDINHO_TEAM in its three states (an empty one is unset): the team
  // override, which a saved pin never replaces, readable or not.
  const teamEnv = teamEnvOf();
  const sources = {
    ...(flag ? { flag: flag.slug } : {}),
    ...(env.kind === 'selected' ? { env: env.slug } : {}),
    ...(teamEnv.kind === 'set' ? { team: teamEnv.label } : {}),
  };
  // The reported competition's source, when it is not the saved choice.
  const override = effect.kind === 'selected' && (effect.chosenBy === 'flag' || effect.chosenBy === 'env') ? effect.chosenBy : undefined;
  // The refused values, under their sources' names (each as given, bounded).
  const refused = {
    ...(flagRefused ? { flag: humanLabel(flagRefused.value, 40) } : {}),
    ...(envRefused ? { env: humanLabel(envRefused.value, 40) } : {}),
    ...(teamEnv.kind === 'refused' ? { team: teamEnv.label } : {}),
  };
  if (cfg.json) {
    emitJson({
      competition: selectionExtras(effect).competition ?? null,
      ...verdictExtras(selectionVerdict(effect)),
      ...(override ? { override } : {}),
      ...(Object.keys(sources).length > 0 ? { sources } : {}),
      ...(Object.keys(refused).length > 0 ? { refused } : {}),
      saved,
      ...(facts.dropped ? { dropped: facts.dropped } : {}),
      ...(reason ? { reason } : {}),
      path,
      ...(facts.removed !== undefined ? { removed: facts.removed } : {}),
    });
    return;
  }
  const c = painterFor(cfg);
  // Two questions about the pins (core `pinUnder`), asked of two selections:
  //   - the `Team:` line's: which pin, if any, is the team in effect for the
  //     competition REPORTED (the headline's: `follow` alone, this command's,
  //     its flag included), with no CLAUDINHO_TEAM overriding it? The line
  //     says the pin belongs to the competition on the line above it;
  //   - the team sentence's: does a pin apply to the NEXT command's
  //     competition (`nextSelection`: no flag, so the environment while set,
  //     else the file; a refused environment has no competition, so no pin)?
  //     The sentence, like the competition sentence above it, is true of the
  //     next command, which this command's flag does not reach.
  // After a write and `off` the reported selection IS the next command's, and
  // the two agree; they differ only on `follow` alone under a flag.
  const config = saved ?? undefined;
  const reported = effect.kind === 'selected' ? effect.slug : undefined;
  const savedDecided = effect.kind === 'selected' && effect.chosenBy === 'saved';
  const pin = teamEnv.kind === 'unset' ? pinUnder(reported, config) : undefined;
  // The saved teams that are not that one; under CLAUDINHO_TEAM, every saved team.
  const others = pinsElsewhere(teamEnv.kind === 'unset' ? reported : undefined, config);
  const next = nextSelection(config ? { kind: 'read', config } : NO_SAVED);
  const pinNext = pinUnder(next.kind === 'selected' ? next.slug : undefined, config) !== undefined;
  out();
  if (effect.kind === 'selected') out(`  ${t('follow.following', { competition: followingLine(effect, facts.typed, cfg.lang) })}`);
  else for (const line of refusalLines(effect, cfg.lang, process.stdout.columns, '  ')) out(line);
  // The environment's refusal when it is not the headline (under a flag that
  // ran, or a refused one), on its own lines. A refused flag is always the
  // headline: nothing is written beside one.
  if (envRefused && !(effect.kind === 'refused' && effect.chosenBy === 'env')) {
    for (const line of refusalLines(envRefused, cfg.lang, process.stdout.columns, '  ')) out(c.dim(line));
  }
  if (pin) out(`  ${t('follow.team', { team: pinLabel(pin) })}`);
  // The extra teams beside it, only while the saved teams are in effect (the
  // main competition is then the one reported, so the others are the extra
  // entries, no more).
  const alsoFollowed = savedTeamsInEffect(effect, teamEnv.kind !== 'unset');
  if (alsoFollowed) {
    for (const e of others) out(`  ${t('follow.also', { team: pinLabel(e.team), competition: competitionLabel(e.competition) })}`);
  }
  // The saved choice, when something else is reported (an override, or a refused value).
  if (saved && !savedDecided) {
    const kept = savedSelection(saved.competition);
    // Its line when it is another competition than the one reported.
    if (kept.kind === 'selected' && !(effect.kind === 'selected' && effect.slug === kept.slug)) {
      out(c.dim(`  ${t('follow.saved', { competition: modeLine(kept, cfg.lang) })}`));
    }
  }
  // The saved teams not in effect: the main one, then the extra ones, each
  // with the competition it is pinned in.
  if (!alsoFollowed) {
    const main = config ? savedSlug(config.competition) : undefined;
    for (const e of others) {
      const team = pinLabel(e.team);
      const line = e.competition === main ? t('follow.savedTeam', { team }) : t('follow.savedAlso', { team, competition: competitionLabel(e.competition) });
      out(c.dim(`  ${line}`));
    }
  }
  // The sentence true of the next command, from the flag, the environment and
  // whether the file holds a believed choice.
  const sentence = overrideSentence(flag ? 'ran' : flagRefused ? 'refused' : undefined, envState, saved !== null);
  if (sentence) out(c.dim(`  ${t(sentence)}`));
  // The team override's, in its three states and the tense the next command
  // allows: unset, nothing; set and readable, over the saved team when a
  // pin applies to the next command's competition, else the team-taking
  // commands' team; set and refused (`TeamEnv`), refused by the team-taking
  // commands, whatever the pins. When the next selection is not selected,
  // those commands stop before the team, and the sentence names what lifts
  // the stop: a refused CLAUDINHO_COMPETITION (with no believed saved choice,
  // a competition chosen too), or nothing chosen.
  const teamGate: TeamGate =
    next.kind === 'selected' ? undefined : next.kind === 'refused' ? (saved !== null ? 'env' : 'envOrChoice') : 'choice';
  if (teamEnv.kind === 'refused') out(c.dim(`  ${t(TEAM_REFUSED_SENTENCE[teamGate ?? 'none'])}`));
  else if (teamEnv.kind === 'set') {
    out(c.dim(`  ${t(teamGate !== undefined ? TEAM_SET_SENTENCE[teamGate] : pinNext ? 'follow.teamEnvWins' : 'follow.teamEnv')}`));
  }
  if (reason && mode === 'show') out(c.dim(`  ${t(NO_SAVED_REASON[reason])}`));
  const { dropped } = facts;
  if (dropped) out(`  ${t('follow.dropped', { team: dropped.team.name, competition: competitionLabel(dropped.competition) })}`);
  else if (mode === 'write') out(c.dim(`  ${t('follow.path', { path })}`));
  else if (mode === 'off') out(`  ${t(facts.removed ? 'follow.removed' : 'follow.nothingToRemove', { path })}`);
  else out(c.dim(`  ${t('follow.file', { path })}`));
  out();
}

/** What lifts the next command's stop before the team (see `followReport`); `undefined`: no stop. */
type TeamGate = 'env' | 'envOrChoice' | 'choice' | undefined;
/** The readable team's sentence at each gate. */
const TEAM_SET_SENTENCE = {
  env: 'follow.teamEnvAfterEnv',
  envOrChoice: 'follow.teamEnvAfterEnvOrChoice',
  choice: 'follow.teamEnvLater',
} as const;
/** The unreadable team's sentence at each gate, and with no gate (`none`). */
const TEAM_REFUSED_SENTENCE = {
  env: 'follow.teamEnvRefusedAfterEnv',
  envOrChoice: 'follow.teamEnvRefusedAfterEnvOrChoice',
  choice: 'follow.teamEnvRefusedLater',
  none: 'follow.teamEnvRefused',
} as const;

/**
 * The sentence the overrides at work are said with, true of the NEXT command,
 * one per cell of the flag (ran, refused, absent) by the environment (unset,
 * set, refused) by the file (a believed saved choice, or none: no file, a
 * link, an unreadable or malformed one, after `off`). With a file:
 *   - flag ran, environment unset: `flagWins` (it decides this command; the
 *     saved choice the next one);
 *   - flag ran, environment set: `flagEnvWins` (without it the environment
 *     decides, then the saved choice);
 *   - flag ran, environment refused: `flagEnvRefused` (without it the
 *     environment is refused, and nothing is followed while it is set);
 *   - flag refused, environment unset: `flagRefused` (this command only;
 *     without it the saved choice decides);
 *   - flag refused, environment set: `flagRefusedEnv` (without it the
 *     environment decides, then the saved choice);
 *   - flag refused, environment refused: `flagRefusedEnvRefused` (without it
 *     the environment is refused too);
 *   - no flag, environment unset: none;
 *   - no flag, environment set: `envWins` (it wins over the saved choice
 *     while set);
 *   - no flag, environment refused: `envRefused` (nothing is followed while
 *     it is set; its refusal is the headline).
 * With none, no sentence names a saved choice:
 *   - flag ran, environment unset: `flagNone` (without it nothing is chosen);
 *   - flag ran, environment set: `flagEnv` (without it the environment
 *     decides);
 *   - flag ran, environment refused: `flagEnvRefused`, as with a file;
 *   - flag refused, environment unset: `flagRefusedNone` (without it nothing
 *     is chosen);
 *   - flag refused, environment set: `flagRefusedEnvOnly` (without it the
 *     environment decides);
 *   - flag refused, environment refused: `flagRefusedEnvRefused`, as with a
 *     file;
 *   - no flag, environment unset: none (the reason line says why);
 *   - no flag, environment set: `envDecides` (the next command follows it
 *     while it is set);
 *   - no flag, environment refused: `envRefused`, as with a file.
 */
function overrideSentence(flag: 'ran' | 'refused' | undefined, env: 'none' | 'set' | 'refused', file: boolean): string | undefined {
  if (flag === 'ran') {
    if (env === 'refused') return 'follow.flagEnvRefused';
    if (env === 'set') return file ? 'follow.flagEnvWins' : 'follow.flagEnv';
    return file ? 'follow.flagWins' : 'follow.flagNone';
  }
  if (flag === 'refused') {
    if (env === 'refused') return 'follow.flagRefusedEnvRefused';
    if (env === 'set') return file ? 'follow.flagRefusedEnv' : 'follow.flagRefusedEnvOnly';
    return file ? 'follow.flagRefused' : 'follow.flagRefusedNone';
  }
  if (env === 'refused') return 'follow.envRefused';
  if (env === 'set') return file ? 'follow.envWins' : 'follow.envDecides';
  return undefined;
}

/** `follow off`: the file removed (a link removed, never its target); nothing there is no error. */
function followOff(ctx: Ctx, saved: { path: string; read: UserConfigRead }): void {
  const { t } = ctx;
  const there = !(saved.read.kind === 'none' && saved.read.reason === 'absent');
  try {
    rmSync(saved.path, { force: true });
  } catch {
    throw new InputError(t('follow.cannotRemove', { path: saved.path }));
  }
  // What the next command follows now: the environment, if it is set; else nothing.
  followReport(ctx, 'off', {
    effect: nextSelection(NO_SAVED),
    saved: null,
    reason: 'absent',
    path: saved.path,
    removed: there,
  });
}

/**
 * `follow --list`: the supported competitions as `list_competitions` lists
 * them (core `listCompetitions`), one row each (alias · name · nations or
 * clubs · what it offers), the current one marked `›`, whichever way it was
 * chosen. While the saved teams are in effect (core `savedTeamsInEffect`), the
 * extra entries' rows are marked `+`, the title says what `+` is, and the
 * entries are `also` in the JSON. Otherwise nothing names them. A competition
 * the table does not hold has a row of its own after the table's (its slug,
 * said to be experimental): the current one first, then the extra entries'.
 */
function followList(ctx: Ctx, path: string, config: UserConfig | undefined): void {
  const { cfg, t } = ctx;
  const extras = savedTeamsInEffect(cfg.selection, teamEnvOf().kind !== 'unset') ? (config?.also ?? []) : [];
  const current = cfg.selection.kind === 'selected' ? cfg.selection.slug : undefined;
  const listed = listCompetitions(SUPPORTED, selectionExtras(cfg.selection).competition ?? null);
  if (cfg.json) {
    emitJson({ ...listed, ...(extras.length > 0 ? { also: extras } : {}), path });
    return;
  }
  const c = painterFor(cfg);
  // The rows of the competitions the table does not hold (raw slugs): the current one, then the extra entries',
  // whose competition is never the current one (the config reader drops such an entry).
  const outside = [
    ...(current === undefined ? [] : [{ mark: '›', slug: current }]),
    ...extras.map((e) => ({ mark: '+', slug: e.competition })),
  ].filter(({ slug }) => entryOf(slug) === undefined);
  const labels = [...listed.competitions.map((e) => e.alias), ...outside.map((o) => o.slug)];
  const width = Math.max(...labels.map((label) => label.length));
  out();
  out(c.dim(`  ${t(extras.length > 0 ? 'follow.list.titleAlso' : 'follow.list.title')}`));
  for (const e of listed.competitions) {
    const caps = capabilitiesOf(e.slug);
    const named = (want: string) =>
      (['scores', 'next', 'standings', 'bracket', 'markets'] as const).filter((k) => caps[k] === want);
    const parts = [named('offered').join(', ')];
    const notYet = named('not-offered-yet');
    const na = named('not-applicable');
    if (notYet.length) parts.push(t('follow.list.notYet', { list: notYet.join(', ') }));
    if (na.length) parts.push(t('follow.list.na', { list: na.join(', ') }));
    const mark = e.slug === current ? '›' : extras.some((x) => x.competition === e.slug) ? '+' : ' ';
    const teams = t(e.teams === 'nation' ? 'follow.list.nations' : 'follow.list.clubs');
    // The short forms a person may type, beside the name (`Premier League (epl, pl)`); nothing for a row with none.
    const short = entryOf(e.slug)?.shortForms ?? [];
    const name = short.length > 0 ? `${e.name} (${short.join(', ')})` : e.name;
    out(`  ${mark} ${e.alias.padEnd(width)} · ${name} · ${teams} · ${c.dim(parts.join('; '))}`);
  }
  // As the mode line names a saved one: the slug, then that it is experimental, never where the choice came from.
  for (const { mark, slug } of outside) {
    out(`  ${mark} ${slug.padEnd(width)}${modeLine(selectedCompetition(slug, 'saved'), cfg.lang).slice(slug.length)}`);
  }
  out();
}

/**
 * `claudinho doctor` — is Claudinho set up right here, and what to type when it
 * is not (`doctor.ts` holds the checks). It writes nothing: no request, no
 * refresher (the status line is rendered as `prompt` renders it, without its
 * trigger), no file changed. Needs no competition chosen. Returns whether
 * nothing that was set up is broken, which the program turns into the exit.
 */
export async function cmdDoctor({ cfg, t, now }: Ctx): Promise<boolean> {
  // Loaded only here: `prompt` never pays for it.
  const { doctorAbout, doctorChecks, doctorJson, doctorLines, doctorOk, doctorSummary, platformName } = await import('./doctor');
  warnInputs(cfg, t);
  // A refused flag is this command's own input; the environment's refusal is what doctor is for.
  const refusal = cfg.selection.kind === 'refused' && cfg.selection.chosenBy === 'flag' ? refusalError(cfg.selection, cfg.lang) : undefined;
  if (refusal) throw refusal;
  const at = now ?? new Date();
  const team = teamEnvOf().kind;
  const line = cfg.selection.kind === 'selected' ? statusLineOf(cfg, readCurrentState(cfg.source, cfg.competition), ambientAlso(cfg), at) : null;
  const asked = () => doctorChecks({ cfg, t, now: at, teamEnv: team, also: alsoInEffect(cfg), read: (cfg.userConfig ?? readSavedChoice()) });
  if (cfg.json) {
    const checks = await asked();
    const rows = [...checks.here, await checks.codex()];
    const ok = doctorOk(rows);
    emitJson({ ok, ...doctorAbout(), checks: rows.map((row) => doctorJson(row)), line, disclaimer: DISCLAIMER });
    return ok;
  }
  const print = (lines: readonly string[]): void => out(lines.join('\n'));
  const c = painterFor(cfg);
  const { version, node, platform } = doctorAbout();
  out();
  out(`  Claudinho ${version} · Node ${node} · ${platformName(platform)}`);
  out();
  // Codex answers in its own time: what is known is printed before it is asked.
  const checks = await asked();
  for (const row of checks.here) print(doctorLines(row, t, c, process.stdout.columns));
  const codex = await checks.codex();
  print(doctorLines(codex, t, c, process.stdout.columns));
  const rows = [...checks.here, codex];
  out();
  if (line !== null) {
    out(`  ${t('doctor.line')}: ${line}`);
    out();
  }
  out(`  ${doctorSummary(rows, cfg.selection.kind === 'none', t)}`);
  out();
  out(disclaimer(t, c));
  return doctorOk(rows);
}

/**
 * `claudinho star` — how to support the project. Pure copy + a link, no network.
 * The interactive commands also surface a one-line nudge occasionally (see
 * `maybeStarNudge`); this is the explicit, always-available version.
 */
export function cmdStar(ctx: Ctx): void {
  const { cfg } = ctx;
  if (cfg.json) {
    emitJson({ repo: REPO_URL, hashtag: '#VibingLaVidaLoca' });
    return;
  }
  const c = painterFor(cfg);
  out();
  out('  ' + c.bold('⭐ Star Claudinho on GitHub'));
  out('  ' + c.cyan(REPO_URL));
  out();
  out('  ' + c.dim('Built for devs & fans · #VibingLaVidaLoca ⚽'));
  out('  ' + c.dim(TAGLINE));
  out('  ' + disclaimer(ctx.t, c));
  out();
}

/**
 * A one-line, color-dimmed star nudge appended to interactive human commands on
 * every Nth TTY run. NEVER on the hot path (statusline/hook never call this), in
 * `--json`, when piped (not a TTY), or when CLAUDINHO_NO_STAR is set.
 */
function maybeStarNudge(ctx: Ctx): void {
  if (ctx.cfg.json || !process.stdout.isTTY || process.env.CLAUDINHO_NO_STAR) return;
  const n = bumpRunCount();
  if (n === undefined || !shouldNudge(n)) return;
  const c = painterFor(ctx.cfg);
  out();
  out(c.dim(`  ⭐ Enjoying Claudinho? Star it → ${REPO_URL}   (claudinho star)`));
}

/**
 * Tail for the three score commands (`today`/`live`/`next`, `next` about one
 * team: across the saved teams it ends with the nudge alone,
 * {@link nextAcross}). Once the bundled schedule is spent they'd print an
 * unexplained empty result, so sign off instead — and never alongside the
 * every-Nth nudge, so a run shows one CTA, not two.
 *
 * Gated on the BUNDLED competition: the bundled schedule describes the World
 * Cup, so with another competition selected its "windows elapsed"
 * answer says nothing about that feed, and appending a World Cup goodbye to a
 * live alternate competition would simply be wrong.
 *
 * `now` is the request's clock (the one its command read once), REQUIRED: a
 * request pinned to a June day is not told the edition is over by the wall clock.
 */
function endScoreCommand(ctx: Ctx, now: Date): void {
  const over = bundleApplies(ctx.cfg.competition) && isTournamentWindowOver(now.getTime());
  if (over) printTournamentSignOff(ctx);
  else maybeStarNudge(ctx);
}

/**
 * Post-tournament sign-off for the interactive score commands: it EXPLAINS why
 * the bundled schedule has nothing left (the 2026 edition is over) and points at
 * the switch (`claudinho follow --list`, then `claudinho follow <alias>`).
 *
 * When it prints, as it is: the BUNDLED competition is selected and every window
 * of its bundled schedule has elapsed (`isTournamentWindowOver` on the request's clock),
 * on the TEXT of `today`/`live`/`next` (never `--json`, `match`, `table`,
 * `bracket`, or `next` across the saved teams), a historical `today <date>`
 * with its results included. It is not the between-editions verdict
 * (`betweenEditions` is never stated on the bundle), and a provider's stated
 * season end does not move it: the clock is the bundled schedule's.
 *
 * Split by intent, so the CTA rule still holds:
 *  - the informational line is LOCALIZED and prints on any non-`--json` run
 *    (product state, not marketing — a piped run still deserves the explanation);
 *  - the ⭐ star block is a CTA, so it takes the standard gates (TTY, non-JSON,
 *    no CLAUDINHO_NO_STAR) exactly like `maybeStarNudge`.
 *
 * The hashtag stays EN as a fixed tag, and reuses `HASHTAG` so there's one
 * source for it. The statusline/hook
 * never call this — their sign-off is CTA-free by design.
 */
function printTournamentSignOff(ctx: Ctx): void {
  const { cfg, t } = ctx;
  if (cfg.json) return;
  const c = painterFor(cfg);
  out();
  out(`${t('signoff.complete')} ${HASHTAG}`);
  if (!process.stdout.isTTY || process.env.CLAUDINHO_NO_STAR) return;
  out();
  out(c.dim(`⭐ ${t('signoff.star')}`));
  out(c.cyan(REPO_URL));
}

/**
 * Star CTA after a successful interactive init — the highest-intent moment.
 * Same gates as `maybeStarNudge` (AGENTS.md: CTAs never in `--json`, piped
 * output, or with CLAUDINHO_NO_STAR set); callers additionally gate on a
 * `written` result so "already configured" / errors don't get a victory lap.
 */
function printInitStarCta(cfg: CliConfig): void {
  if (cfg.json || !process.stdout.isTTY || process.env.CLAUDINHO_NO_STAR) return;
  const c = painterFor(cfg);
  out('');
  out(c.dim(`⭐ If this keeps you in the flow during the match, star the repo → ${REPO_URL}`));
}

export function cmdVibe(ctx: Ctx): void {
  const { cfg } = ctx;
  const bundled = cfg.selection.kind === 'selected' && bundleApplies(cfg.competition);
  // One clock for the command: the day's pool and the cache read. Cache-only,
  // like `prompt`, so no adapter is built for its read clock.
  const now = ctx.now ?? new Date();
  const pool = vibePool(localDate(now.toISOString(), cfg.tz), bundled);
  const line = pool[Math.floor(Math.random() * pool.length)];
  let liveSeg: string | undefined;
  try {
    // A selection that is no competition: the line with no live segment, no cache read.
    if (cfg.selection.kind !== 'selected') throw new Error('no competition');
    const state = readCurrentState(cfg.source, cfg.competition);
    liveSeg = vibeLiveSegment(
      // Sealed with the competition's written kind, like the statusline's.
      liveMatchesFromCache(state, now.getTime(), teamKind(cfg.competition)).items,
      // The statusline's and the hook's pick (offline), and the extra saved teams' matches.
      ambientPick(cfg),
      alsoLive(ambientAlso(cfg), now.getTime()),
      flagsEnabled(),
    );
  } catch {
    // The easter egg stays harmless: any cache problem → plain vibe.
  }
  if (cfg.json) {
    emitJson({ vibe: line, tag: '#VibingLaVidaLoca', ...(liveSeg ? { live: liveSeg } : {}) });
    return;
  }
  const c = painterFor(cfg);
  out();
  out('  ⚽ ' + (liveSeg ? `${liveSeg} — ` : '') + c.bold(line ?? ''));
  out('  ' + c.cyan('#VibingLaVidaLoca'));
  out();
}
