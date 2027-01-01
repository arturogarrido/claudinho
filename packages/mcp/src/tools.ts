/**
 * Pure tool handlers — the business logic behind each MCP tool, decoupled from
 * the SDK so they can be unit-tested directly. Each returns a `{ text, data }`
 * pair: `text` is the human/LLM-readable summary, `data` is the structured
 * payload embedded as JSON for agents that want to parse it.
 */
import { homedir } from 'node:os';
import {
  asFlavorLevel,
  fixturesByDate,
  formatDate,
  formatBracketList,
  dateNoneRead,
  dateUnreached,
  dayAttribution,
  liveNoneRead,
  marketsNoneRead,
  matchNoneReadSentence,
  matchWindowSentence,
  nationArg,
  nextHorizonSentence,
  nextNoneReadSentence,
  tableData,
  marketDisplayable,
  servedExtras,
  type NextFixtureResult,
  tableKeyArg,
  verdictExtras,
  verdictNotice,
  verdictQualifiers,
  getBracket,
  getLiveMatches,
  cacheableKeys,
  getMarketSignals,
  resolvedValues,
  getMatchById,
  requestClock,
  getMatchesForDate,
  getNextFixtureForTeam,
  getStandings,
  isReliableMarketSignal,
  listCompetitions,
  isFinished,
  liveSourceLabel,
  localDate,
  lookupTeam,
  makeAdapter,
  makeMarketProvider,
  marketBlock,
  marketFixtureForTeam,
  marketRelevant,
  marketsCoverCompetition,
  marketScopeVerdict,
  MARKETS_SCOPE_NOTE,
  bundleApplies,
  marketSignalRendersFor,
  modeLine,
  type Match,
  type MarketProvider,
  type MarketSignal,
  type ProviderAdapter,
  resolveCompetition,
  type SelectedCompetition,
  selectionExtras,
  selectionRefusal,
  selectionVerdict,
  sealMarketSignal,
  configPath,
  nextFixtureForPin,
  type FollowedTeam,
  followedTeamsLabel,
  type Pin,
  pinsElsewhere,
  pinUnder,
  savedSlug,
  savedTeamsInEffect,
  selectedCompetition,
  readUserConfig,
  competitionLabel,
  SUPPORTED,
  humanLabel,
  resolveMarketSource,
  resolveTz,
  t,
  type Stage,
  statesPartial,
  teamKind,
  timelineRows,
  type VerdictSource,
  withFlag,
  dayPointer,
  livePointer,
  nextDayLines,
  nextDayReachable,
  nextKickoffLines,
  pointerExtras,
  pointerWanted,
  readAhead,
} from '@claudinho/core';
import {
  boundedRecords,
  capSignals,
  DISCLAIMER,
  headingLine,
  listTruncation,
  type FmtOpts,
  matchLine,
  matchRows,
  standingsTable,
  truncationNote,
} from './format';

export interface ToolResult {
  text: string;
  data: unknown;
  /**
   * The end of `text` that a cut at a length keeps (see `toContent`): the
   * attribution, when the answer names a provider, and the non-affiliation
   * disclaimer. Always a suffix of `text`. Required, so no tool can be written
   * without stating it: `disclaimed` returns it with the text it ends.
   *
   * Since the cut takes the end of the body first, the rule for every text a
   * cut can reach (a tool's): each sentence that QUALIFIES
   * the body is printed BEFORE it, and nothing follows the body but this
   * footer. First the verdict's qualifiers, then the sentence counting the
   * shown rows a read did not serve, then the rest (a degraded line, a market
   * notice, a list's truncation, a roster note, a bracket's note) in the order
   * they used to follow the body (`qualified`; the standings text keeps the
   * same order itself). A table's own partial line is
   * printed before that table.
   *
   * What a cut keeps of it is {@link cutFooter} when the result names one. The
   * rule, for a DATE's list (`get_today`) on a read that was not
   * whole: the cut keeps the disclaimer and DROPS the attribution line, because
   * the rows it drops may be every row the provider served (the attribution
   * was decided over the whole bounded list, not over what survives the cut).
   * A whole read keeps the whole footer, and so does a LIVE list: every row it
   * shows was served, so its line is true after any cut, and a provider is
   * attributed where it served. The structured `source` names the provider
   * either way.
   */
  footer: string;
  /** The footer a cut keeps, when it is not the whole footer (see {@link footer}). */
  cutFooter?: string;
}

export interface CommonOpts {
  tz?: string;
  lang?: string;
  source?: string;
  /**
   * The tool call's `competition` argument: an alias (`premier-league`) or an
   * ESPN slug (`eng.1`); wins over the server's `CLAUDINHO_COMPETITION`.
   */
  competition?: string;
  /** Commentary flair level: 'off' | 'subtle' | 'full' (default: full). */
  flavor?: string;
  /** Injected adapter (tests). Defaults to makeAdapter(source). */
  adapter?: ProviderAdapter;
  /** More injected adapters (tests), for the answer that reads several competitions: each serves its own. */
  adapters?: readonly ProviderAdapter[];
  /** Injected market provider (tests). Defaults to makeMarketProvider(). */
  marketProvider?: MarketProvider;
  /** Injected clock (tests) for time-dependent gates (live windows, relevance). */
  now?: Date;
}

/**
 * Server-lifetime adapters, keyed by source and competition (`source::slug`).
 * A stdio MCP session serves many tool calls, and constructing a fresh adapter
 * per call re-fetched the group map (a standings request) every time.
 * Freshness is bounded inside the adapter itself: the standings fetch is
 * shared for ~30s, then re-fetched, so a long-lived session never serves stale
 * tables. A `Map` keeps insertion order, which is the recency order here: a
 * hit is moved to the end, and past {@link KEPT_ADAPTERS_MAX} the first key is
 * evicted.
 */
const adapters = new Map<string, ProviderAdapter>();

/**
 * How many adapters the server keeps, at most: the supported set and room for
 * as many raw slugs again, derived from the table so a new row needs no edit
 * here; a client walking `list_competitions` never evicts a supported one,
 * while a client asking distinct raw slugs cannot grow the server without
 * limit. An evicted adapter loses no throttle window: the window is
 * remembered per source.
 */
export const KEPT_ADAPTERS_MAX = 2 * SUPPORTED.length;

/** How many adapters the server keeps now. A test seam: nothing in the server reads it. */
export function keptAdapterCount(): number {
  return adapters.size;
}

/**
 * The provider's throttle window, per SOURCE: the latest deadline (epoch ms)
 * any adapter of that source met. The window is the provider's answer to this
 * server, not to one competition, so every adapter of the source honours it.
 */
const sourceWindows = new Map<string, number>();

/** The cooldown seam an adapter may expose (the real one does; `ProviderAdapter` has neither method). */
type Throttleable = {
  onCooldown(listener: (untilMs: number) => void): () => void;
  armCooldown(untilMs: number): void;
};
function throttleable(adapter: ProviderAdapter): adapter is ProviderAdapter & Throttleable {
  const t = adapter as Partial<Throttleable>;
  return typeof t.onCooldown === 'function' && typeof t.armCooldown === 'function';
}

/**
 * Every adapter built for a source that may still be alive, kept or not, held
 * WEAKLY: the map above forgets an adapter for the NEXT request, but a tool
 * call that resolved it before the eviction still holds it and may still ask
 * the provider (an off-bundle match refreshing its day after its discovery).
 * A throttle arms every adapter this set still reaches; a ref whose adapter
 * was collected arms nothing and is dropped when the set is walked. The set
 * holds no adapter alive: the map stays the one bound on what is kept.
 */
const builtAdapters = new Map<string, Set<WeakRef<Throttleable>>>();

/** How many refs a source's set holds now (a dropped one is gone). A test seam: nothing in the server reads it. */
export function builtAdapterRefs(source = 'espn'): number {
  return builtAdapters.get(source)?.size ?? 0;
}

/** The adapters of a source still alive; a ref whose adapter was collected is dropped here. */
function aliveAdapters(source: string): Throttleable[] {
  const refs = builtAdapters.get(source);
  if (!refs) return [];
  const alive: Throttleable[] = [];
  for (const ref of refs) {
    const adapter = ref.deref();
    if (adapter === undefined) refs.delete(ref);
    else alive.push(adapter);
  }
  return alive;
}

/** The sources whose throttle is being broadcast right now (see {@link broadcast}). */
const broadcasting = new Set<string>();

/**
 * Arm every adapter of `source` still alive, but the one that met the
 * throttle, with the source's deadline: ONE walk per throttle. Arming an
 * adapter fires its own listener synchronously, which would walk the set again,
 * one level deeper per adapter it arms first: with thousands of adapters held
 * by requests in flight (the set is bounded by liveness, not by the map) that
 * recursion exhausted the stack after the deadline was remembered and left the
 * adapters past it unarmed, and it was quadratic. So the walk is NON-REENTRANT
 * per source: a listener fired from inside it has already recorded the deadline
 * (latest wins) and returns here without walking. An adapter whose arming
 * throws is passed over and the walk goes on to the next: the window is the
 * provider's, and one adapter's failure must not leave the rest asking inside
 * it. The guard is cleared in a `finally`: a guard left set would silence every
 * later throttle of the source.
 */
function broadcast(source: string, met: Throttleable, deadline: number): void {
  if (broadcasting.has(source)) return;
  broadcasting.add(source);
  try {
    for (const other of aliveAdapters(source)) {
      if (other === met) continue;
      try {
        other.armCooldown(deadline);
      } catch {
        // Passed over: the rest of the source's adapters are still armed.
      }
    }
  } finally {
    broadcasting.delete(source);
  }
}

/**
 * Build and keep the adapter for a source and competition, joined to its
 * source's ONE throttle window: built inside a remembered window it is armed
 * at construction (the remembered deadline is compared with the adapter's
 * clock: a past one arms nothing; the deadline is remembered per source
 * because every adapter that met it may since have been collected), and a
 * throttle it meets is remembered for the source and arms every other adapter
 * of the source still alive, kept or evicted (`builtAdapters`), in ONE
 * non-reentrant walk ({@link broadcast}): arming an adapter fires its own
 * listener, which records the deadline and returns while the walk runs. An
 * adapter with neither method (a fake) is kept as it is: feature-detected,
 * never an error, and never in the set.
 */
function keepAdapter(source: string, competition: string, key: string): ProviderAdapter {
  const adapter = makeAdapter(source, { competition });
  if (throttleable(adapter)) {
    const until = sourceWindows.get(source);
    const nowMs = typeof adapter.now === 'function' ? adapter.now() : Date.now();
    if (until !== undefined && until > nowMs) adapter.armCooldown(until);
    adapter.onCooldown((untilMs) => {
      const deadline = Math.max(sourceWindows.get(source) ?? untilMs, untilMs);
      sourceWindows.set(source, deadline);
      broadcast(source, adapter, deadline);
    });
    // Drop the refs whose adapters were collected, then add this one.
    aliveAdapters(source);
    const refs = builtAdapters.get(source) ?? new Set<WeakRef<Throttleable>>();
    builtAdapters.set(source, refs);
    refs.add(new WeakRef(adapter));
  }
  adapters.set(key, adapter);
  while (adapters.size > KEPT_ADAPTERS_MAX) {
    const oldest = adapters.keys().next().value;
    if (oldest === undefined) break;
    adapters.delete(oldest);
  }
  return adapter;
}

/** The adapter already resolved for a request, keyed by that request's args object. */
const perRequest = new WeakMap<object, ProviderAdapter>();

/** A request's choice: the competition it is for (or none chosen), and the team a team-taking tool defaults to. */
interface RequestChoice {
  readonly selection: SelectedCompetition | { readonly kind: 'none' };
  /** The server's `CLAUDINHO_TEAM` (an empty one is absent): a query, before the pin. */
  readonly envTeam?: string;
  /** The user's saved team in the request's competition, the main one or an extra entry's (whoever chose the competition). */
  readonly pin?: Pin;
  /** When no saved team applies, the ones that are OTHER competitions', each with its slug: named by the no-team error, never applied. */
  readonly elsewhere: readonly FollowedTeam[];
  /** The extra teams IN EFFECT for this request (core `savedTeamsInEffect`), in the file's order: what `get_next_fixture` with no team adds. */
  readonly also: readonly FollowedTeam[];
  /** The teams a request naming neither a team nor a competition is about, the main one first, whatever THIS one names: `list_competitions`' `followed`. */
  readonly followed: readonly FollowedTeam[];
}

/** The choice already resolved for a request, keyed by that request's args object. */
const perRequestChoice = new WeakMap<object, RequestChoice>();

/**
 * THE SERVER'S EDGE: the competition a request is for, from its `competition`
 * argument, then the server's `CLAUDINHO_COMPETITION`, then the user's saved
 * choice (the config file `claudinho follow` writes, read through core's one
 * no-follow bounded reader; core reads no environment and no file: the edge
 * hands them in); with none of the three, NOTHING is chosen, and the tool
 * answers the `noCompetition` verdict ({@link said}).
 *
 * This is the one place the server decides the competition, and it decides
 * ONCE per request (the file read once with it): the answer is remembered
 * against the request's args, so every helper a tool calls gets the same
 * selection, and the same pin, however many times it asks. A value that is
 * not an alias, its name or a short form, or a slug is a TOOL ERROR naming the
 * value, the nearest alias when one is near, and the aliases, thrown here, before any adapter is built or any request made. The
 * selection and the pin are the request's, never a shared adapter's; an
 * adapter injected for a test must serve it (see {@link resolveAdapter}).
 */
function choiceOf(args: CommonOpts): RequestChoice {
  const known = perRequestChoice.get(args);
  if (known) return known;
  const saved = readUserConfig(configPath(process.env, process.platform, homedir()));
  const config = saved.kind === 'read' ? saved.config : undefined;
  const selection = resolveCompetition(args.competition, process.env.CLAUDINHO_COMPETITION, config?.competition);
  if (selection.kind === 'refused') throw new Error(selectionRefusal(selection, args.lang));
  // A pin belongs to its competition, not to the source that chose it: it
  // applies to a request for the competition the file pins it in, the main
  // one or an extra entry's, however that request chose it (core `pinUnder`,
  // the CLI's rule too).
  const pin = pinUnder(selection.kind === 'selected' ? selection.slug : undefined, config);
  // The server's team, read here with its competition, once.
  const envTeam = process.env.CLAUDINHO_TEAM || undefined;
  // The saved teams that do not apply here, for the error to name truthfully.
  const elsewhere = pin ? [] : pinsElsewhere(selection.kind === 'selected' ? selection.slug : undefined, config);
  // The same request with no `competition` argument: the saved choice decides
  // it unless the server's does (an argument that decided says nothing of it).
  const main = args.competition && !process.env.CLAUDINHO_COMPETITION && config ? savedSlug(config.competition) : undefined;
  const bare = main !== undefined ? selectedCompetition(main, 'saved') : selection;
  const choice: RequestChoice = {
    selection,
    ...(envTeam !== undefined ? { envTeam } : {}),
    ...(pin ? { pin } : {}),
    elsewhere,
    also: savedTeamsInEffect(selection, envTeam !== undefined) ? (config?.also ?? []) : [],
    followed: savedTeamsInEffect(bare, envTeam !== undefined) ? pinsElsewhere(undefined, config) : [],
  };
  perRequestChoice.set(args, choice);
  return choice;
}

/** The request's selection (see {@link choiceOf}): a competition, or none chosen. A refused value throws. */
export function selectionOf(args: CommonOpts): SelectedCompetition | { readonly kind: 'none' } {
  return choiceOf(args).selection;
}

/** The request's competition, for a reader that can only run with one (a tool's answer, after `said`). */
function selectedOf(args: CommonOpts): SelectedCompetition {
  const selection = selectionOf(args);
  // An invariant, not an answer: `said` answers a request with none chosen
  // (the `noCompetition` verdict) before any answer runs.
  if (selection.kind !== 'selected') throw new Error('invariant: a competition-reading answer ran with no competition chosen');
  return selection;
}

/**
 * The adapter for a request: the injected one (tests), else the
 * server-lifetime adapter for its source and its selection's competition.
 * The selection is resolved first, so a refused value never builds one. An
 * injected adapter that serves another competition than the request selected
 * is refused here, before it is returned and so before any read: the selection
 * says what the answer is for and the adapter reads it, and the two must never
 * disagree (the body would be one competition's under another's name).
 */
export function resolveAdapter(args: CommonOpts): ProviderAdapter {
  const { slug: competition } = selectedOf(args);
  const injected = [...(args.adapter ? [args.adapter] : []), ...(args.adapters ?? [])];
  if (injected.length > 0) {
    const serves = injected.find((a) => a.competition === competition);
    if (!serves) {
      throw new Error(`The injected adapter serves ${injected.map((a) => a.competition).join(', ')}; the request selected ${competition}.`);
    }
    return serves;
  }
  const resolved = perRequest.get(args);
  if (resolved) return resolved;
  const source = args.source ?? 'espn';
  // Keyed by source AND competition: an adapter serves exactly one
  // competition, so a cache keyed by source alone would pin the first
  // competition seen for the whole session. The throttle window is the
  // SOURCE's, shared by every adapter of it still alive (`keepAdapter`): an
  // evicted adapter a running tool call still holds is armed too, since
  // eviction forgets an adapter for the next request, not for the one in
  // flight. The CLI keeps a per-scope note on disk instead, a different design
  // for one process per command.
  const key = `${source}::${competition}`;
  let adapter = adapters.get(key);
  if (adapter) {
    // Most recently used: moved to the end of the eviction order.
    adapters.delete(key);
    adapters.set(key, adapter);
  } else {
    adapter = keepAdapter(source, competition, key);
  }
  perRequest.set(args, adapter);
  return adapter;
}

/** The competition a request READS: its adapter's (the selection's, unless a test injected one). */
function competitionOf(args: CommonOpts): string {
  return resolveAdapter(args).competition;
}

/**
 * A competition-answering tool's result, said for its selection: the mode line
 * FIRST in its text (core `modeLine`; a tool's argument reads "from the
 * request") and the `competition` key in its data (core `selectionExtras`).
 * The selection is resolved BEFORE the answer is computed: a refused value is
 * a tool error with no adapter built and no request made.
 *
 * With NOTHING chosen, the answer is not computed at all: no adapter is built
 * and nothing is read. The tool answers the `noCompetition` verdict (the first
 * replacing one): its text the one sentence (core `verdictNotice`) and the
 * disclaimer, its data the tool's OWN empty healthy shape (`refusal`, written
 * beside each answer, so no shape is guessed here) plus `competition: null`
 * and `noCompetition: true` (core `selectionExtras`, `verdictExtras`).
 */
async function said<A extends CommonOpts>(
  args: A,
  answer: (args: A) => Promise<ToolResult>,
  refusal: (args: A, sentence: string) => Record<string, unknown>,
): Promise<ToolResult> {
  const selection = selectionOf(args);
  if (selection.kind !== 'selected') {
    const verdict = selectionVerdict(selection);
    const sentence = verdictNotice(verdict, args.lang) ?? '';
    return {
      ...disclaimed(sentence, undefined, args.lang),
      data: { ...refusal(args, sentence), ...selectionExtras(selection), ...verdictExtras(verdict) },
    };
  }
  const r = await answer(args);
  return {
    ...r,
    text: `${modeLine(selection, args.lang, 'request')}\n${r.text}`,
    data: { ...(r.data as Record<string, unknown>), ...selectionExtras(selection) },
  };
}

function resolveMarketProvider(args: CommonOpts): MarketProvider {
  return args.marketProvider ?? makeMarketProvider(undefined, competitionOf(args));
}

/**
 * Header for a market read, dated. The date is agent UX: "South Korea (Jun 18)"
 * is the one token that stops a model conflating a future fixture's read (or
 * its null) with the match being played right now — they skim like we do.
 */
function marketHeader(m: Match, args: CommonOpts): string {
  const when = formatDate(m.kickoff, { tz: args.tz, locale: args.lang });
  return `${withFlag(m.home.name, m.home.flag, 'home')} vs ${withFlag(m.away.name, m.away.flag, 'away')} (${when})`;
}

function marketText(m: Match, sig: MarketSignal, args: CommonOpts): string {
  return `${marketHeader(m, args)}\n${marketBlock(sig, m).join('\n')}`;
}


/** Null/suppressed-signal text, specific about WHY when the match is finished. */
function noSignalText(m: Match, args: CommonOpts, now: Date): string {
  if (!marketsCoverCompetition(competitionOf(args))) {
    return `${marketHeader(m, args)} — ${MARKETS_SCOPE_NOTE}`;
  }
  if (marketRelevant(m, now)) return `No reliable market signal for ${marketHeader(m, args)}.`;
  // "has finished" only when a live overlay confirmed it; a static fixture
  // whose window merely lapsed gets the honest, hedged variant.
  const verb = isFinished(m.status) ? 'has finished' : 'appears to have finished';
  return `${marketHeader(m, args)} ${verb} — market signals are pre-match and in-play reads.`;
}

/** Structured, link-free market payload. `url` is always null in v1. */
function marketData(sig: MarketSignal) {
  return {
    matchId: sig.matchId,
    source: sig.source,
    asOf: sig.asOf,
    fetchedAt: sig.fetchedAt,
    market: { id: sig.sourceMarketId ?? null, url: null },
    outcomes: sig.outcomes,
    favorite: sig.favorite ?? null,
    liquidity: sig.liquidity ?? null,
    stale: sig.stale,
    ambiguous: sig.ambiguous,
    informationalOnly: true,
  };
}

/** Default-on; off when CLAUDINHO_MARKETS=off (mirrors the CLI opt-out). */
function marketsEnabled(): boolean {
  return (process.env.CLAUDINHO_MARKETS ?? '').toLowerCase() !== 'off';
}

// In-process positive/negative cache — the MCP server is long-running, so this
// avoids re-fetching the same matches (incl. the many with no market) on every
// get_today/get_match. Injected providers (tests) bypass it.
interface MarketMemEntry {
  at: number;
  signal: MarketSignal | null;
}
interface MarketSignalsResult {
  readonly signals: Map<string, MarketSignal>;
  readonly complete: boolean;
}
type MarketProviderFactory = (source: string | undefined, competition: string) => MarketProvider;
const marketMem = new Map<string, MarketMemEntry>();
const MEM_POSITIVE_TTL = 10 * 60_000;
const MEM_NEGATIVE_TTL = 3 * 60_000;
// Default-on surfaces must never block; the dedicated tool may wait longer.
const DEFAULT_ON_MARKET_OPTS = { deadlineMs: 2000, timeoutMs: 2500 };
const MARKETS_TOOL_OPTS = { deadlineMs: 12000, timeoutMs: 6000 };

function memKey(competition: string, id: string): string {
  return `polymarket:${competition}:${id}`;
}

/**
 * Market signals with an in-process cache + fetch deadline so optional
 * enrichment never slows get_today/get_match. Injected providers bypass it.
 *
 * `now` is the tool's request clock, REQUIRED: the provider stamps a signal's
 * staleness by the clock it is handed (`options.now`), so it is handed on every
 * branch (the injected provider, a free one, the Polymarket miss), and a memory
 * hit is re-sealed against it. The memory cache's TTL is its own (the wall
 * clock, not the request's).
 */
export async function cachedMarketSignals(
  args: CommonOpts,
  matches: readonly Match[],
  now: Date,
  providerFactory: MarketProviderFactory = makeMarketProvider,
): Promise<MarketSignalsResult> {
  const clock = { now };
  if (args.marketProvider) {
    const batch = await getMarketSignals(args.marketProvider, matches, clock);
    return { signals: resolvedValues(batch), complete: batch.complete };
  }
  const source = resolveMarketSource();
  const competition = competitionOf(args);
  if (source !== 'polymarket') {
    const batch = await getMarketSignals(providerFactory(source, competition), matches, {
      ...DEFAULT_ON_MARKET_OPTS,
      ...clock,
    });
    return { signals: resolvedValues(batch), complete: batch.complete };
  }
  // The memory cache's own clock (its TTL), not the request's.
  const memNow = Date.now();
  const result = new Map<string, MarketSignal>();
  const miss: Match[] = [];
  for (const m of matches) {
    const e = marketMem.get(memKey(competition, m.id));
    const ttl = e?.signal ? MEM_POSITIVE_TTL : MEM_NEGATIVE_TTL;
    const fresh = e && memNow - e.at <= ttl;
    // A cached signal is keyed by match id, but the FIXTURE behind that id can
    // change — a knockout slot degrading back to a placeholder — so a hit has to
    // be re-checked against the match in hand. The CLI has done this since
    // 0.8.12 (`marketSignalRendersFor`); MCP accepted on the id alone, so a
    // changed pairing both hid the market line and suppressed the refetch that
    // would have produced a real one, for the full ten-minute TTL.
    if (!fresh) {
      miss.push(m);
      continue;
    }
    if (!e.signal) continue; // a remembered negative within its TTL
    // A hit is handed back RE-SEALED against this request's clock (core's one
    // seal), never with the flag the writing request stamped: its staleness is
    // derived from its `asOf` as THIS request sees it. A hit whose re-seal is
    // not valid is a miss (refetched), never served.
    const resealed = sealMarketSignal(e.signal, { now });
    if (resealed.kind === 'valid' && marketSignalRendersFor(m, resealed.value)) {
      result.set(m.id, resealed.value);
    } else {
      miss.push(m);
    }
  }
  let complete = true;
  if (miss.length > 0) {
    const batch = await getMarketSignals(providerFactory('polymarket', competition), miss, {
      ...DEFAULT_ON_MARKET_OPTS,
      ...clock,
    });
    const fetched = resolvedValues(batch);
    complete = batch.complete;
    // Cache only ids whose verdict may be remembered (see `isCacheable`): a
    // conclusion drawn from a payload we READ, including a stable ambiguity.
    // A shape we could not read and a deadline that expired are retried.
    for (const id of cacheableKeys(batch)) {
      marketMem.set(memKey(competition, id), { at: memNow, signal: fetched.get(id) ?? null });
    }
    for (const [id, s] of fetched) result.set(id, s);
  }
  return { signals: result, complete };
}

/** Strict-gated market payloads plus whether every relevant match was checked. */
async function reliableMarketData(
  args: CommonOpts,
  matches: readonly Match[],
  /** The tool's request clock (`requestClock`), read once by the tool. */
  now: Date,
): Promise<{
  data: Record<string, ReturnType<typeof marketData>> | undefined;
  complete: boolean;
}> {
  if (!marketsEnabled()) return { data: undefined, complete: true };
  // Market reads are pre-match/in-play artifacts — never fetch/show for
  // finished matches (a resolved "favorite" reads as a bug, not information).
  const relevant = matches.filter((m) => marketRelevant(m, now));
  if (relevant.length === 0) return { data: undefined, complete: true };
  const result = await cachedMarketSignals(args, relevant, now);
  const out: Record<string, ReturnType<typeof marketData>> = {};
  for (const m of relevant) {
    const s = result.signals.get(m.id);
    if (s && isReliableMarketSignal(s, { now }) && marketSignalRendersFor(m, s)) {
      out[m.id] = marketData(s);
    }
  }
  return {
    data: Object.keys(out).length > 0 ? out : undefined,
    complete: result.complete,
  };
}

/**
 * Flavor from the call arg, else the server env, else the default (full); the
 * team kind of the competition the adapter serves (a rally cry's kind); the
 * request's pin (its saved team, when it applies to the request's
 * competition), which decides between two cries on every line.
 */
function fmtOpts(args: CommonOpts, competition: string, now: Date): FmtOpts {
  const pin = choiceOf(args).pin;
  return {
    // The tool's clock, read once where the tool reads it: a line's countdown is relative to it.
    now,
    tz: args.tz,
    locale: args.lang,
    flavor: asFlavorLevel(args.flavor ?? process.env.CLAUDINHO_FLAVOR),
    teamKind: teamKind(competition),
    ...(pin ? { pin } : {}),
  };
}

/**
 * A tool's text: the body, then its footer (the attribution, when the result
 * names a provider, and the disclaimer). The footer is returned on its own too,
 * so a text cut at a length keeps it (`toContent`).
 */
function disclaimed(
  body: string,
  source?: string,
  lang?: string,
  /** A date's read, for its list: on one that was not whole a cut drops the attribution (see `ToolResult.footer`). Never a live list's. */
  read?: VerdictSource,
): { text: string; footer: string; cutFooter?: string } {
  const live = source
    ? `\n${t(lang, 'live.data', { source: liveSourceLabel(source) })}`
    : '';
  const footer = `${live}\n\n${DISCLAIMER}`;
  const cut = live && read && statesPartial(read) ? { cutFooter: `\n\n${DISCLAIMER}` } : {};
  return { text: `${body}${footer}`, footer, ...cut };
}

/**
 * A tool's text with the sentences that QUALIFY it said FIRST, the body kept
 * (the rule on `ToolResult.footer`). First, because a tool's text is cut at a
 * fixed length from the end: a sentence at the tail would be the first thing
 * a long answer lost. In this order: the verdict's (core `verdictQualifiers`:
 * the read was not whole), then `also`, in the order given: the sentence core
 * built beside the verdict's (a day's count of shown rows the read did not
 * serve) first, then the tool's own notes (a degraded line, a market notice,
 * the list's truncation), in the order they used to follow the body. An absent
 * one is skipped. Nothing is added when there is none; a result that states a
 * replacement states no qualifier (it stands instead of the body).
 */
function qualified(body: string, result: VerdictSource, lang?: string, ...also: Array<string | undefined>): string {
  const qualifiers = [...verdictQualifiers(result, lang), ...also.filter((s): s is string => !!s)];
  return qualifiers.length > 0 ? `${qualifiers.join('\n')}\n\n${body}` : body;
}

/** today: fixtures for a date (default: today), with live overlay. */
export function toolGetToday(args: { date?: string } & CommonOpts): Promise<ToolResult> {
  return said(args, todayAnswer, (a) => ({
    date: a.date ?? localDate((a.now ?? new Date()).toISOString(), a.tz),
    degraded: false,
    source: null,
    count: 0,
    truncated: false,
    matches: [],
  }));
}
async function todayAnswer(
  args: { date?: string } & CommonOpts,
): Promise<ToolResult> {
  const adapter = resolveAdapter(args);
  // The request's clock (the one given, else the adapter's read clock), read
  // once: the day asked by default, the market relevance, the lines' countdown.
  const now = requestClock(adapter, args.now);
  const date = args.date ?? localDate(now.toISOString(), args.tz);
  // The viewer's zone, the one the day is filed by below: the read judges
  // "nothing on this date" in it too.
  const day = await getMatchesForDate(adapter, date, resolveTz(args.tz));
  const { matches, degraded, source } = day;
  const todays = fixturesByDate(date, matches, args.tz);
  // ONE bounded view: what the text lists, what `data` carries, and what the
  // day's attribution is decided over.
  const shownToday = boundedRecords(todays);
  const opts = fmtOpts(args, adapter.competition, now);
  // A verdict (between editions) stands instead of the empty line. Where no
  // bundled schedule was merged, a failed read says the provider could not be
  // reached, and a read that was not whole says none was READ. Every one of
  // them, and the outage lines below, is core's catalog in the request's
  // language (the CLI's sentences).
  const empty =
    verdictNotice(day, args.lang) ??
    dateUnreached(day, date, args.lang) ??
    dateNoneRead(day, date, args.lang) ??
    t(args.lang, 'today.none');
  // An empty day that a whole read answered, off the bundle and with no
  // verdict standing: the next match day (or the horizon), from the schedule
  // ahead, read only once the gate said so (never under a cooldown). Body
  // text right after the empty sentence, with no shell command in it.
  const zone = resolveTz(args.tz);
  const wanted = pointerWanted(day, adapter.competition, todays.length === 0) && nextDayReachable(adapter, date, zone, now);
  const ahead = wanted ? await readAhead(adapter, now) : undefined;
  const pointer = ahead ? dayPointer(ahead, date, localDate(now.toISOString(), zone), zone, now) : undefined;
  const emptyBody = pointer ? [empty, ...nextDayLines(pointer, { lang: args.lang })].join('\n') : empty;
  const text = `${headingLine(args.lang, t(args.lang, 'today.onDate', { date }))}\n${matchRows(todays, emptyBody, opts)}`;
  // Degraded ⇒ the live overlay failed: on the bundle these are static fixtures
  // with no live scores; off it there is no schedule to show.
  const degradedLine = degraded ? `(${t(args.lang, day.skeleton ? 'feed.degraded' : 'live.degraded')})` : undefined;
  const market = await reliableMarketData(args, todays, now);
  const marketLine = market.complete
    ? undefined
    : '(Market data unavailable or incomplete — not all fixtures were checked.)';
  // On a read that was not whole: the verdict first (kept by a cut), with the
  // count of shown rows it did not serve; the footer names the provider only
  // for a day it served something of. `data.source` keeps the provider. Then
  // the list's own notes, before the rows too (in the order they used to
  // follow them: the truncation, the outage, the markets).
  const attribution = dayAttribution(day, shownToday.items, args.lang);
  return {
    ...disclaimed(
      qualified(text, day, args.lang, attribution.unserved, listTruncation(todays), degradedLine, marketLine),
      attribution.attributed ? source : undefined,
      args.lang,
      day,
    ),
    data: {
      date,
      degraded,
      source: source ?? null,
      // The shown (bounded) rows the overlay held (a plain field, not a
      // verdict), beside `partial` only: a shown row not among them is the
      // bundled schedule's.
      ...servedExtras(day, shownToday.items),
      // ONE bounded view, so `count`, `matches` and the signal set cannot
      // disagree about the same payload. `count` is the TRUE total; bounding
      // only the TEXT would leave structuredContent unbounded, and that is
      // model context too — a repeated-record payload measured ~5 MB there.
      count: shownToday.total,
      truncated: shownToday.truncated,
      matches: shownToday.items,
      marketComplete: market.complete,
      // Capped in step with `matches`: a signal keyed to a match that is no
      // longer in the payload is dead weight in model context.
      ...(market.data ? { marketSignals: capSignals(market.data, shownToday.items) } : {}),
      ...pointerExtras(pointer),
      ...verdictExtras(day),
    },
  };
}

/** live: in-progress matches right now. */
export function toolGetLive(args: CommonOpts = {}): Promise<ToolResult> {
  return said(args, liveAnswer, () => ({ degraded: false, source: null, count: 0, truncated: false, matches: [] }));
}
async function liveAnswer(args: CommonOpts): Promise<ToolResult> {
  const adapter = resolveAdapter(args);
  // The request's clock (the one given, else the adapter's read clock), read once: the live read and the lines.
  const now = requestClock(adapter, args.now);
  const live = await getLiveMatches(adapter, now);
  const { matches, degraded, source } = live;
  const opts = fmtOpts(args, adapter.competition, now);
  // Nothing in play, by a whole read off the bundle with no verdict standing:
  // the next kickoff AHEAD (never a match now), or the horizon, read only once
  // the gate said so; body text after the empty sentence, no shell command.
  const ahead = pointerWanted(live, adapter.competition, matches.length === 0) ? await readAhead(adapter, now) : undefined;
  const pointer = ahead ? livePointer(ahead, now) : undefined;
  const pointerText = pointer ? nextKickoffLines(pointer, { lang: args.lang, tz: resolveTz(args.tz), now }) : [];
  // Degraded ⇒ the live feed failed, NOT "nothing is on". Distinguish them so the
  // agent doesn't tell the user no matches are live when the provider is unreachable.
  // A verdict (between editions) stands instead of the empty line; a read that
  // was not whole says none in play was READ. The read's own verdict is said
  // first (kept by a cut).
  const text = degraded
    ? t(args.lang, 'live.degraded')
    : `${headingLine(args.lang, t(args.lang, 'live.title'))}\n${matchRows(matches, [verdictNotice(live, args.lang) ?? liveNoneRead(live, args.lang) ?? t(args.lang, 'live.none'), ...pointerText].join('\n'), opts)}`;
  const shownLive = boundedRecords(matches);
  return {
    // Every row a live list shows was served: a cut keeps its attribution
    // (`ToolResult.footer`). The list's truncation is said before its rows.
    ...disclaimed(qualified(text, live, args.lang, degraded ? undefined : listTruncation(matches)), source, args.lang),
    data: {
      degraded,
      source: source ?? null,
      count: shownLive.total,
      truncated: shownLive.truncated,
      matches: shownLive.items,
      ...pointerExtras(pointer),
      ...verdictExtras(live),
    },
  };
}

/** match: a single fixture by id, with live overlay for that day. */
export function toolGetMatch(args: { id: string } & CommonOpts): Promise<ToolResult> {
  return said(args, matchAnswer, () => ({ match: null, source: null }));
}
async function matchAnswer(
  args: { id: string } & CommonOpts,
): Promise<ToolResult> {
  // ±1-day window fetch: the provider buckets scoreboard days in its own zone
  // (ESPN: US/Eastern), so fetching only the fixture's UTC date can miss its
  // live/final state and silently render the match as still scheduled.
  const adapter = resolveAdapter(args);
  // The request's clock (the one given, else the adapter's read clock, as
  // `getMatchById` would take it), read once: the match's read and its span,
  // its market relevance and its line's countdown.
  const now = requestClock(adapter, args.now);
  const found = await getMatchById(adapter, args.id, now);
  const { match, degraded, source: liveSource } = found;
  if (!match) {
    // A verdict first; then the span a whole read searched; an outage is
    // never "no such match". What qualifies the answer (a read that was not
    // whole) is said before it. An id absent from a schedule the provider
    // served credits it (core decides: `MatchByIdResult.source`).
    const msg =
      verdictNotice(found, args.lang) ??
      matchWindowSentence(found, args.id, args.lang) ??
      matchNoneReadSentence(found, args.id, args.lang) ??
      t(args.lang, degraded ? 'match.unreachable' : 'match.none', { id: args.id });
    return {
      ...disclaimed(qualified(msg, found, args.lang), liveSource, args.lang),
      // "Not available for this competition" is not "no such id": the verdict
      // the text states is in the structured answer too, and so is an outage.
      data: {
        match: null,
        degraded,
        source: liveSource ?? null,
        ...(found.window ? { window: found.window } : {}),
        ...verdictExtras(found),
      },
    };
  }
  const opts = fmtOpts(args, adapter.competition, now);
  let marketSignal: MarketSignal | undefined;
  let marketComplete = true;
  if (marketsEnabled() && marketRelevant(match, now)) {
    const market = await cachedMarketSignals(args, [match], now);
    marketComplete = market.complete;
    const s = market.signals.get(match.id);
    if (s && isReliableMarketSignal(s, { now }) && marketSignalRendersFor(match, s)) marketSignal = s;
  }
  // The day's rule over the one record shown: on a read that was not whole, a
  // record the window did not hold is the bundle's row, its live state unconfirmed.
  const attribution = dayAttribution(found, [match], args.lang);
  // The match line, then the market block (when a reliable signal), then the
  // goals and cards (core `timelineRows`, the rows the CLI's `match` prints).
  // The text is cut from its end: the market block's last lines are its
  // attribution and its "informational only" caveat, so it comes before the
  // timeline, the optional detail a cut may drop.
  const text = [
    // One match: a far kickoff says its date.
    matchLine(match, { ...opts, farDate: true }),
    ...(marketSignal ? marketBlock(marketSignal, match) : []),
    ...timelineRows(match, { lang: args.lang, flags: true }),
  ].join('\n');
  // Degraded ⇒ the live overlay failed; this is the static fixture, no live
  // state. Off the bundled competition there is no static fixture: it is the
  // provider's own earlier record, whose state could not be refreshed.
  const degradedLine = degraded
    ? `(${t(args.lang, found.earlierRecord ? 'feed.earlierRecord' : 'feed.degraded')})`
    : undefined;
  const marketLine = marketComplete
    ? undefined
    : '(Market data unavailable or incomplete — this match was not checked.)';
  return {
    // Every sentence that qualifies the match before it (`qualified`): the
    // verdict, the unserved count, then the outage and the markets.
    ...disclaimed(qualified(text, found, args.lang, attribution.unserved, degradedLine, marketLine), liveSource, args.lang),
    data: {
      degraded,
      source: liveSource ?? null,
      // The match, if the overlay held it (a plain field, not a verdict), beside `partial` only.
      ...servedExtras(found, [match]),
      match,
      marketComplete,
      marketSignal: marketSignal ? marketData(marketSignal) : null,
      ...verdictExtras(found),
    },
  };
}

/** standings: one group table, or all of them. */
export function toolGetStandings(args: { group?: string } & CommonOpts): Promise<ToolResult> {
  // The empty healthy shape: one key's table is `null`, every table `[]`.
  return said(args, standingsAnswer, (a) => ({ degraded: false, source: null, tables: a.group ? null : [] }));
}
async function standingsAnswer(
  args: { group?: string } & CommonOpts,
): Promise<ToolResult> {
  // Authoritative cumulative standings from the provider. A degraded bundled
  // roster is valid only for a declared compatible scope; open-scope outages
  // stay empty rather than borrowing World Cup teams.
  const result = await getStandings(resolveAdapter(args), args.group);
  const { tables, degraded, source } = result;

  // Preserve the structured shape: { group, standings: StandingRow[] }.
  const boundedTables = boundedRecords(tables);
  const shaped = boundedTables.items.map(tableData);

  if (shaped.length === 0) {
    const g = args.group?.toUpperCase();
    const msg =
      verdictNotice(result, args.lang) ??
      (degraded
        ? t(args.lang, 'standings.unavailable')
        : g
          ? t(args.lang, 'standings.none', { group: g })
          : t(args.lang, 'standings.empty'));
    return {
      ...disclaimed(msg, source, args.lang),
      data: { degraded, source: source ?? null, tables: args.group ? null : [], ...verdictExtras(result) },
    };
  }

  // Tables are missing: what is shown is not the whole competition. Said
  // FIRST: a tool's text is cut at a fixed length from the end, and a verdict
  // at the tail would be the first thing a long answer lost. (The footer is
  // kept by the cut: `toContent`.) In parentheses, as it always was here.
  const qualifiers = verdictQualifiers(result, args.lang);
  const text = shaped
    .map((tb) => {
      const block = standingsTable(tb, tb.standings);
      // A table the provider served but we could not read in full says so
      // (A01), BEFORE its table for the same reason: one league table of forty
      // rows can be longer than the cut.
      return tb.partial
        ? `(${t(args.lang, 'standings.partial', { n: String(tb.partial.omitted) })})\n${block}`
        : block;
    })
    .join('\n\n');
  // Before the tables too, after the verdict, in the order they used to
  // follow them: the list's truncation (stated, not silent — the same rule the
  // match lists follow; its own line here, not the tail of the last table),
  // then the roster note.
  const before = [
    ...qualifiers.map((q) => `(${q})`),
    ...(boundedTables.truncated ? [truncationNote(boundedTables)] : []),
    ...(degraded ? ['(Live standings unavailable — showing the group roster.)'] : []),
  ];
  return {
    ...disclaimed(before.length > 0 ? `${before.join('\n')}\n\n${text}` : text, source, args.lang),
    data: {
      degraded,
      source: source ?? null,
      tables: args.group ? (shaped[0] ?? null) : shaped,
      ...verdictExtras(result),
    },
  };
}

const BRACKET_STAGES = new Set(['R32', 'R16', 'QF', 'SF', '3P', 'F']);

/** bracket: knockout tree with hybrid slot resolution. */
export function toolGetBracket(args: { stage?: string } & CommonOpts): Promise<ToolResult> {
  return said(args, bracketAnswer, () => ({ view: null }));
}
async function bracketAnswer(
  args: { stage?: string } & CommonOpts,
): Promise<ToolResult> {
  const filter = args.stage?.toUpperCase();
  if (filter && !BRACKET_STAGES.has(filter)) {
    return {
      ...disclaimed(
        t(args.lang, 'bracket.unknownStage', { stage: args.stage ?? '' }),
        undefined,
        args.lang,
      ),
      data: { view: null },
    };
  }
  const bracket = await getBracket(
    resolveAdapter(args),
    filter ? { stage: filter as Stage, lang: args.lang } : { lang: args.lang },
  );
  const { view, degraded, standingsDegraded, source } = bracket;
  // A verdict that REPLACES the tree; one that qualifies it is said before it (below).
  const notice = verdictNotice(bracket, args.lang);
  if (notice) {
    // No World Cup topology off the bundle (A03). The marker is a declared
    // top-level key, like every other tool's (and still rides inside `view`,
    // where 0.10.1 put it before the schema could carry it).
    return {
      ...disclaimed(notice, undefined, args.lang),
      data: { degraded, standingsDegraded, source: null, view, ...verdictExtras(bracket) },
    };
  }
  const text = formatBracketList(view, { footer: false, locale: args.lang, tz: args.tz });
  // The tree is structure only, or its group slots wait on standings: said
  // before the tree, after the verdict (`qualified`).
  const note = degraded
    ? `(${t(args.lang, 'bracket.degraded')})`
    : standingsDegraded
      ? `(${t(args.lang, 'bracket.standingsDegraded')})`
      : undefined;
  return {
    ...disclaimed(qualified(text, bracket, args.lang, note), source, args.lang),
    data: { degraded, standingsDegraded, source: source ?? null, view, ...verdictExtras(bracket) },
  };
}

/**
 * Text body for the `standings://{group}` resource. Shares the `get_standings`
 * path so it carries the SAME provider attribution + disclaimer — a resource that
 * served live ESPN data must still say `Live data: ESPN` (provider-attribution
 * constraint). Pure given an adapter and the selection, so it's unit-testable.
 *
 * Like a tool's text it begins with the mode line (core `modeLine`, English: a
 * resource takes no language), on every branch: a table, a competition that has
 * none, no such table, an outage, and a key that is not one. The caller resolves the selection before
 * it builds the adapter.
 */
export async function standingsResourceText(
  group: string,
  adapter: ProviderAdapter,
  selection: SelectedCompetition,
): Promise<string> {
  const named = (text: string) => `${modeLine(selection, undefined)}\n${text}`;
  // A resource URI is typed by anyone: what is not a table key is refused
  // here, before a request, with the grammar a key has.
  const g = tableKeyArg(group);
  if (!g) {
    return named(
      disclaimed(
        'Not a table. Use standings://A for a group, or a key such as standings://A1, standings://A-B, standings://LEAGUE or standings://EAST.',
        undefined,
      ).text,
    );
  }
  const result = await getStandings(adapter, g);
  const { tables, degraded, source } = result;
  const tb = tables[0];
  let text = tb
    ? standingsTable(tb, tb.rows)
    : (verdictNotice(result) ?? (degraded ? 'Live standings unavailable.' : `No group ${g}.`));
  // Before the table, as in `get_standings`: a reader meets what qualifies the
  // rows before the rows.
  if (tb?.partial) text = `(${t(undefined, 'standings.partial', { n: String(tb.partial.omitted) })})\n${text}`;
  if (degraded && tb) text += '\n\n(Live standings unavailable — showing the group roster.)';
  return named(disclaimed(text, source).text);
}

/**
 * The `standings://{group}` resource with nothing chosen: the `noCompetition`
 * verdict's sentence and the disclaimer, nothing read (English: a resource
 * takes no language).
 */
export function noCompetitionText(selection: { readonly kind: 'none' }): string {
  return disclaimed(verdictNotice(selectionVerdict(selection)) ?? '').text;
}

/** next_fixture: a team's next match, live-resolved across the knockout phase. */
/**
 * "Did you mean" for a name that matched more than one team, in the
 * request's language: core's catalog, the CLI's question (`team.ambiguous`)
 * and the candidates (`get_team`, English by its rule, says it in English).
 */
function ambiguousText(lang: string | undefined, query: string, teams: readonly { name: string; code: string }[]): string {
  return t(lang, 'team.ambiguousList', {
    question: t(lang, 'team.ambiguous', { query }),
    teams: teams.map((team) => `${team.name} (${team.code})`).join(', '),
  });
}

/**
 * What a `next` answer names: the club it resolved to, the query as asked,
 * or the nation's code (the World Cup).
 */
function nextTeamLabel(next: NextFixtureResult, fallback: string): string {
  return next.team?.name ?? next.query ?? fallback;
}

/** What `get_next_fixture` with no `team` says when there is no team to default to, and none pinned anywhere. */
const NO_TEAM =
  'No team given and none pinned: pass `team`, or the user runs `claudinho follow <alias> --team <name>`.';

/**
 * Why `get_next_fixture` has no team, TRUE in each state: the teams pinned for
 * other competitions are named as such, each with its competition (it is not
 * "none pinned"); otherwise none is pinned at all.
 */
function noTeamError(choice: RequestChoice): Error {
  const [first] = choice.elsewhere;
  if (first) {
    const pinned =
      choice.elsewhere.length === 1
        ? `the pinned team is ${competitionLabel(first.competition)}'s (${first.team.name}), not this competition's`
        : `the pinned teams, ${followedTeamsLabel(choice.elsewhere)}, are not this competition's`;
    return new Error(`No team given, and ${pinned}: pass \`team\`, or the user runs \`claudinho follow <alias> --team <name>\`.`);
  }
  return new Error(NO_TEAM);
}

/** The server's CLAUDINHO_TEAM, set with nothing readable in it: named as such. */
const ENV_TEAM_UNREADABLE =
  "The server's CLAUDINHO_TEAM names no team: pass `team`, or set CLAUDINHO_TEAM to a team's name or code.";

/**
 * The team `get_next_fixture` is about, by the CLI's precedence: the argument,
 * then the server's `CLAUDINHO_TEAM` (both a query, resolved alike), then the
 * user's saved pin (a team already resolved). None of the three: undefined.
 */
function nextAsked(
  args: { team?: string } & CommonOpts,
): { query: string; from: 'argument' | 'env' } | { pin: Pin } | undefined {
  if (args.team !== undefined) return { query: args.team, from: 'argument' };
  const choice = choiceOf(args);
  if (choice.envTeam !== undefined) return { query: choice.envTeam, from: 'env' };
  return choice.pin ? { pin: choice.pin } : undefined;
}

export async function toolGetNextFixture(args: { team?: string } & CommonOpts): Promise<ToolResult> {
  if (args.team === undefined) {
    const { also } = choiceOf(args);
    if (also.length > 0) return nextAcross(args, also);
  }
  return nextFor(args);
}

/**
 * `get_next_fixture` with neither a team nor a competition, while extra teams
 * are in effect: every followed team in one answer, each answered in its own
 * competition exactly as a request for that team alone (its own args object,
 * its choice written down here: the file is read once). The rule and the
 * structured form are `claudinho next`'s.
 *
 * The reads: every adapter is resolved before any is asked, then the teams are
 * read at the same time, at ONE clock (the request's, else the first
 * adapter's); a throttle one of them meets arms the others ({@link keepAdapter}).
 * An outage is that answer's own `degraded`, and so is anything else an EXTRA
 * team's read throws: a user who follows one more team never loses the main
 * team's answer to it. What the main team's read throws is the tool's error.
 *
 * The text: a block per team, its mode line first, the soonest kickoff first,
 * those with no fixture last, equal ones in the file's order; then, once, the
 * provider when an answer names one, with a fixture or not, and the disclaimer.
 *
 * The data: the main team's as it is answered alone, and `also`, one such
 * object per extra team in the FILE's order, whose `team` is always an object
 * (the World Cup's answer names its nation by code: the saved team stands
 * there). With no team pinned in the main competition nothing is read for it:
 * `team` is empty, as where no team was asked.
 */
async function nextAcross(args: CommonOpts, also: readonly FollowedTeam[]): Promise<ToolResult> {
  const { selection, pin } = choiceOf(args);
  const main = pin && selection.kind === 'selected' ? [{ competition: selection.slug, team: pin }] : [];
  const asked = [...main, ...also].map(({ competition, team }) => {
    const own: { team?: string } & CommonOpts = { ...args };
    perRequestChoice.set(own, { selection: selectedCompetition(competition, 'saved'), pin: team, elsewhere: [], also: [], followed: [] });
    return { team, own, adapter: resolveAdapter(own) };
  });
  // There is a first one: `also` is never empty.
  const now = requestClock(asked[0]!.adapter, args.now);
  const answers = await Promise.all(
    asked.map(async ({ team, own }, i) => {
      own.now = now;
      const read = nextFor(own);
      const r = await (i < main.length ? read : read.catch(() => nextUnread(own, team)));
      const data = r.data as { team: unknown; fixture: Match | null; source: string | null };
      return { team, block: r.text.slice(0, r.text.length - r.footer.length), data };
    }),
  );
  const kickoff = ({ data }: (typeof answers)[number]) => (data.fixture ? Date.parse(data.fixture.kickoff) : Number.MAX_SAFE_INTEGER);
  // A stable sort: the answers are in the file's order, the main one first.
  const soonest = [...answers].sort((a, b) => kickoff(a) - kickoff(b));
  const source = answers.find(({ data }) => data.source)?.data.source ?? undefined;
  return {
    ...disclaimed(soonest.map(({ block }) => block).join('\n\n'), source, args.lang),
    data: {
      ...(main.length > 0 ? answers[0]!.data : { team: '', fixture: null, degraded: false, source: null, ...selectionExtras(selection) }),
      also: answers.slice(main.length).map(({ team, data }) => ({ ...data, team: typeof data.team === 'object' ? data.team : team })),
    },
  };
}

/** The answer for a followed team whose read threw: an outage's, said for its competition. */
function nextUnread(own: CommonOpts, team: Pin): Promise<ToolResult> {
  return said(
    own,
    async () => ({
      ...disclaimed(`${headingLine(own.lang, t(own.lang, 'next.label', { team: team.name }))}\n${t(own.lang, 'next.unreachable', { team: team.name })}`),
      data: { team, fixture: null, degraded: true, source: null },
    }),
    () => ({}),
  );
}

/** The next fixture of ONE team, in the request's competition. */
function nextFor(args: { team?: string } & CommonOpts): Promise<ToolResult> {
  return said(args, nextAnswer, (a) => {
    // The team as asked, bounded: the argument, the server's, or the pin's label.
    const asked = nextAsked(a);
    return {
      team: asked === undefined ? '' : 'query' in asked ? humanLabel(asked.query, 40) : asked.pin.name,
      fixture: null,
      degraded: false,
      source: null,
    };
  });
}
async function nextAnswer(
  args: { team?: string } & CommonOpts,
): Promise<ToolResult> {
  // The argument, then the server's CLAUDINHO_TEAM (a query, as an argument
  // is), then the user's saved pin: a team already resolved when it was saved
  // (by its id; by code for the World Cup's nations), never resolved again;
  // only for a request for its competition, however that was chosen (another
  // competition does not apply it). None: a tool error.
  const teamAsked = nextAsked(args);
  if (teamAsked === undefined) throw noTeamError(choiceOf(args));
  // The server's CLAUDINHO_TEAM with nothing readable in it names no team (it
  // is not schema-checked, unlike the argument): said so, before any read.
  if ('from' in teamAsked && teamAsked.from === 'env' && !humanLabel(teamAsked.query, 40)) throw new Error(ENV_TEAM_UNREADABLE);
  const pin = 'pin' in teamAsked ? teamAsked.pin : undefined;
  const adapter = resolveAdapter(args);
  // The World Cup: a nation's code, or a name resolved against the bundled
  // roster (`nationArg`); a name that is no single nation is answered without
  // a request (the candidates, or no such team). Off the bundled competition
  // the query goes through as asked: core resolves the club against the
  // competition's roster and the schedule ahead. Never the RAW argument: a
  // direct call bypasses the input schema, and what is carried into the text
  // is the bounded label.
  const query = pin
    ? bundleApplies(adapter.competition)
      ? pin.code
      : pin.name
    : humanLabel('query' in teamAsked ? teamAsked.query : '', 40);
  // An argument with nothing readable in it (a direct call, past the schema) names no team.
  if (!query) throw new Error(NO_TEAM);
  const asked = pin
    ? { code: query }
    : bundleApplies(adapter.competition)
      ? nationArg(query)
      : { code: query };
  const code = 'code' in asked ? asked.code : query;
  // Overlay the live knockout window so a confirmed R32+ tie resolves: the
  // bundled knockout slots are placeholders, so a static lookup goes blind once
  // a team's group games pass (it would answer "no upcoming fixture" even after
  // ESPN confirmed the tie). Fails closed to the static result on a feed outage.
  // The request's clock (the one given, else the adapter's read clock), read
  // once: the read and the line's countdown.
  const now = requestClock(adapter, args.now);
  const next = pin
    ? await nextFixtureForPin(adapter, pin, now)
    : 'code' in asked
      ? await getNextFixtureForTeam(adapter, code, now)
      : asked.answer;
  const { fixture, degraded, source } = next;
  const label = nextTeamLabel(next, code);
  // Who the answer is about, found or not: "Next up for Mexico:" (core's
  // catalog, in the request's language), then the fixture or the sentence.
  const heading = headingLine(args.lang, t(args.lang, 'next.label', { team: label }));
  // The answer's own fields beside the verdicts: who it is about, the
  // candidates of an ambiguous name, the span a whole read searched, the season.
  const about = {
    team: next.team ?? next.query ?? code,
    ...(next.candidates ? { candidates: next.candidates } : {}),
    ...(next.horizon ? { horizon: next.horizon } : {}),
    ...(next.season ? { season: next.season } : {}),
  };
  if (!fixture) {
    const msg =
      verdictNotice(next, args.lang) ??
      nextHorizonSentence(next, code, args.lang) ??
      nextNoneReadSentence(next, code, args.lang) ??
      (next.candidates ? ambiguousText(args.lang, next.query ?? code, next.candidates) : undefined) ??
      t(args.lang, degraded ? 'next.unreachable' : 'next.none', { team: label });
    return {
      // "None found" from a window that was not whole says so: it is not elimination.
      // The provider it was read from is named, as `data.source` names it.
      ...disclaimed(qualified(`${heading}\n${msg}`, next, args.lang), source, args.lang),
      data: { ...about, fixture: null, degraded, source: source ?? null, ...verdictExtras(next) },
    };
  }
  const opts = fmtOpts(args, adapter.competition, now);
  return {
    // `source` in data mirrors the text's "Live data: …" attribution (parity
    // with CLI `next --json`); null for a static group fixture (no live source).
    ...disclaimed(qualified(`${heading}\n${matchLine(fixture, { ...opts, farDate: true })}`, next, args.lang), source, args.lang),
    data: { ...about, fixture, degraded, source: source ?? null, ...verdictExtras(next) },
  };
}

/**
 * team: resolve a nation name or code to its FIFA code, flag, and group. Pure and
 * OFFLINE (bundled roster) — the name→code resolver agents call before the tools
 * that need a 3-letter code. Returns the confident match plus any candidates.
 */
export function toolGetTeam(args: { query: string }): ToolResult {
  const { team, matches } = lookupTeam(args.query ?? '');
  const data = { query: args.query ?? '', team: team ?? null, matches, count: matches.length };
  let text: string;
  if (team) {
    text = `${team.code} — ${withFlag(team.name, team.flag, 'home')}${team.group ? ` · Group ${team.group}` : ''}`;
  } else if (matches.length > 0) {
    text = `"${args.query}" is ambiguous. Did you mean: ${matches
      .map((t) => `${t.name} (${t.code})`)
      .join(', ')}?`;
  } else {
    text = `No team found for "${args.query}". Use a nation name or 3-letter code (e.g. Mexico, MEX).`;
  }
  // Which roster answered: the World Cup's, whatever competition is selected
  // (get_team takes no competition and its data carries none). Core's
  // sentence, the one CLI `team` prints too; English, like this tool's text.
  return { ...disclaimed(`${t('en', 'team.roster')}\n${text}`), data };
}

/**
 * list_competitions: the supported table, offline. Every row with its alias,
 * name, teams, kind and capabilities, and the request's selection as
 * `current` (null when nothing is chosen: no argument, no server environment,
 * no saved choice), and `followed`, the saved teams a request that names
 * neither a team nor a competition answers for (none when the server's
 * environment decides). No edition state: whether an edition is
 * in season is a fact of a read (`betweenEditions`), not of the table.
 */
export function toolListCompetitions(args: { competition?: string; lang?: string } = {}): ToolResult {
  const { selection, followed } = choiceOf(args);
  const data = {
    ...listCompetitions(SUPPORTED, selectionExtras(selection).competition ?? null),
    followed: followed.map(({ competition: slug, team }) => {
      const { alias, name, experimental } = selectedCompetition(slug, 'saved');
      return { competition: { slug, ...(alias !== undefined ? { alias } : {}), name, ...(experimental ? { experimental: true as const } : {}) }, team };
    }),
  };
  const rows = data.competitions.map((c) => {
    const caps = [c.capabilities.scores, c.capabilities.next, c.capabilities.standings, c.capabilities.bracket, c.capabilities.markets];
    return `${c.alias} · ${c.name} · ${c.teams} · ${caps.join('/')}`;
  });
  const text = [
    'Competitions (alias · name · teams · scores/next/standings/bracket/markets):',
    ...rows,
    '',
    ...(data.followed.length > 0
      ? [`Following: ${data.followed.map((f) => `${f.team.name} · ${f.competition.alias ?? f.competition.slug}`).join(', ')}`]
      : []),
    // With none chosen, the verdict's sentence says how to choose.
    `Current: ${selection.kind === 'selected' ? modeLine(selection, args.lang, 'request') : (verdictNotice(selectionVerdict(selection), args.lang) ?? '')}`,
  ].join('\n');
  return { ...disclaimed(text), data };
}

/**
 * market_signal: read-only prediction-market signals for a single match (by id), a
 * team's next fixture, or all of a date's matches (default: today). Returns
 * market-implied percentages with attribution; never links, never advice.
 */
export function toolGetMarketSignal(
  args: { matchId?: string; team?: string; date?: string } & CommonOpts,
): Promise<ToolResult> {
  return said(args, marketAnswer, () => ({ informationalOnly: true, signal: null }));
}
async function marketAnswer(
  args: { matchId?: string; team?: string; date?: string } & CommonOpts,
): Promise<ToolResult> {
  const provider = resolveMarketProvider(args);

  // Most specific: a single match by id — with live overlay so FT gates the
  // resolved market correctly (the static fixture's status never changes).
  if (args.matchId) {
    // The market's scope is asked BEFORE any match lookup: off it nothing is
    // read for this competition, so no request is made to find the match.
    const scope = marketScopeVerdict(competitionOf(args), 0);
    const outOfScope = verdictNotice(scope, args.lang);
    if (outOfScope !== undefined) {
      return {
        ...disclaimed(outOfScope),
        data: {
          matchId: args.matchId,
          informationalOnly: true,
          complete: true,
          signal: null,
          ...verdictExtras(scope),
        },
      };
    }
    const adapter = resolveAdapter(args);
    // The request's clock (the one given, else the adapter's read clock), read once: the read and the relevance.
    const now = requestClock(adapter, args.now);
    const found = await getMatchById(adapter, args.matchId, now);
    const { match } = found;
    const relevant = match ? marketRelevant(match, now) : false;
    const batch =
      match && relevant
        ? await getMarketSignals(provider, [match], { ...MARKETS_TOOL_OPTS, now })
        : { results: new Map(), complete: true };
    const sig = match ? resolvedValues(batch).get(match.id) : undefined;
    const shown = batch.complete && match && sig && marketDisplayable(match, sig) ? sig : undefined;
    const text = !match
      ? (verdictNotice(found, args.lang) ?? `No match found with id ${args.matchId}.`)
      : !batch.complete
        ? `Market data unavailable or incomplete for ${marketHeader(match, args)} — this match could not be checked.`
      : shown
        ? marketText(match, shown, args)
        : noSignalText(match, args, now);
    return {
      // The fixture read was not whole: said first, apart from `complete`
      // (the market requests' own completeness).
      ...disclaimed(qualified(text, found, args.lang)),
      data: {
        matchId: args.matchId,
        informationalOnly: true,
        complete: batch.complete,
        signal: shown ? marketData(shown) : null,
        ...verdictExtras(found),
      },
    };
  }

  // A team's current-or-next fixture. Mid-match, a team query means the match
  // being played — `nextFixtureForTeam` alone would skip it the moment kickoff
  // passed and silently answer about a future fixture's (often gated) market.
  if (args.team) {
    const code = args.team.toUpperCase();
    // Live-confirmed selection: handles extra time past the static window AND
    // early FTs inside it (the static fixture's status is forever SCHEDULED).
    const adapter = resolveAdapter(args);
    // The request's clock (the one given, else the adapter's read clock), read once: the pick and the relevance.
    const now = requestClock(adapter, args.now);
    const picked = await marketFixtureForTeam(adapter, code, now);
    const { match: fixture, degraded } = picked;
    const relevant = fixture ? marketRelevant(fixture, now) : false;
    const batch =
      fixture && relevant
        ? await getMarketSignals(provider, [fixture], { ...MARKETS_TOOL_OPTS, now })
        : { results: new Map(), complete: true };
    const sig = fixture ? resolvedValues(batch).get(fixture.id) : undefined;
    const shown =
      batch.complete && fixture && sig && marketDisplayable(fixture, sig) ? sig : undefined;
    const text = !fixture
      ? (verdictNotice(picked, args.lang) ??
        (degraded
          ? `Live feed unavailable — can't resolve ${code}'s next fixture right now.`
          : `No upcoming fixture found for ${code}.`))
      : !batch.complete
        ? `Market data unavailable or incomplete for ${marketHeader(fixture, args)} — this match could not be checked.`
      : shown
        ? marketText(fixture, shown, args)
        : noSignalText(fixture, args, now);
    return {
      // Either read the pick was made from was not whole: said first, apart
      // from `complete` (the market requests' own completeness).
      ...disclaimed(qualified(text, picked, args.lang)),
      data: {
        team: code,
        matchId: fixture?.id ?? null,
        degraded,
        informationalOnly: true,
        complete: batch.complete,
        signal: shown ? marketData(shown) : null,
        ...verdictExtras(picked),
      },
    };
  }

  // A date's matches (default: today). The request's clock (the one given,
  // else the adapter's read clock), read once: the day and the relevance.
  const adapter = resolveAdapter(args);
  const now = requestClock(adapter, args.now);
  const date = args.date ?? localDate(now.toISOString(), args.tz);
  const day = await getMatchesForDate(adapter, date, resolveTz(args.tz));
  // The fixture read's verdict is part of the answer where markets are read
  // (off their scope the scope verdict is the whole answer, as before).
  const fixtureRead = marketsCoverCompetition(competitionOf(args)) ? day : {};
  const todays = fixturesByDate(date, day.matches, args.tz).filter((m) => marketRelevant(m, now));
  const batch = await getMarketSignals(provider, todays, { ...MARKETS_TOOL_OPTS, now });
  const signals = resolvedValues(batch);
  const all = todays
    .map((m) => ({ match: m, signal: signals.get(m.id) }))
    .filter(
      (r): r is { match: Match; signal: MarketSignal } =>
        !!r.signal && marketDisplayable(r.match, r.signal),
    );
  // Bounded: this branch serialized one object per fixture into model context.
  const shown = boundedRecords(all);
  const text = shown.shown
    ? `Market signals on ${date}:\n${shown.items
        .map(({ match, signal }) => marketText(match, signal, args))
        .join('\n\n')}`
    : // An empty result and an INCOMPLETE one are different answers. The batch
      // knows which it was — a provider outage or an expired deadline leaves it
      // `complete: false` — and collapsing to `resolvedValues` threw that away,
      // so "we could not reach the market data" rendered as the confident
      // "there is none", which is the failure this project refuses everywhere
      // else.
      // A fixture read that was not whole: none among the fixtures READ.
      !marketsCoverCompetition(competitionOf(args))
        ? `${MARKETS_SCOPE_NOTE} (${date})`
        : batch.complete
          ? (marketsNoneRead(day, date) ?? `No reliable market signals on ${date}.`)
          : `Market data unavailable or incomplete for ${date} — not all fixtures could be checked.`;
  // Before the signals, after the fixture read's verdict (`qualified`), in the
  // order they used to have: the list's truncation (it was on the title line),
  // then the notice that the batch did not finish.
  const truncated = shown.truncated ? truncationNote(shown) : undefined;
  const incomplete =
    shown.shown > 0 && !batch.complete
      ? `Market data unavailable or incomplete for ${date} — not all fixtures could be checked.`
      : undefined;
  return {
    ...disclaimed(qualified(text, fixtureRead, args.lang, truncated, incomplete)),
    data: {
      date,
      informationalOnly: true,
      // Self-describing: the prose says it was truncated, and so does the
      // structured payload — a consumer reading only `data` could not otherwise
      // tell 40 signals from all of them.
      count: shown.total,
      truncated: shown.truncated,
      // Stated, so a consumer reading only `data` can tell "none" from
      // "we could not check them all".
      complete: batch.complete,
      signals: shown.items.map(({ signal }) => marketData(signal)),
      // Off the markets' scope, "none" means "not read for this competition".
      ...verdictExtras(marketScopeVerdict(competitionOf(args), shown.shown)),
      ...verdictExtras(fixtureRead),
    },
  };
}
