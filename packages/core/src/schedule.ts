/**
 * Static schedule access. The fixtures JSON is generated from the data feed at
 * build time (see scripts/build-schedule.ts) and bundled into the package, so
 * clients have the full fixture list with zero network calls — only live match
 * state needs the network.
 */
import scheduleData from './data/schedule.2026.json';
import type { BracketMatchNode } from './bracket/types';
import { slotRefToTeam } from './bracket/placeholders';
import type { Match, Stage } from './types';
import { byKickoff } from './normalize';
import { localDate } from './time';
import { roundAt } from './trust/match';
import type { ScheduleEntry } from './trust/schedule';

const SCHEDULE = scheduleData as unknown as Match[];

/** The knockout stages: the tournament rounds and the play-offs. */
const KNOCKOUT_STAGES: ReadonlySet<Stage> = new Set<Stage>(['R32', 'R16', 'QF', 'SF', '3P', 'F', 'PO']);

/**
 * Is this a knockout stage: a tie that is played until it is decided (extra
 * time, penalties)? The rounds (`R32` to `F`, the third-place play-off) and the
 * play-offs (`PO`). Not a group, a league's season, a cup's league phase, a
 * friendly, or a phase the grammar does not know (`OTHER`). ONE predicate for
 * every reader that asks "is this a knockout tie" (the bundle's knockout
 * readers, the live window's length); on the bundle, whose stages are GROUP and
 * the rounds, it says what `stage !== 'GROUP' && stage !== 'FRIENDLY'` said.
 * Not the shootout rule: `sealMatch` refuses penalties on GROUP only.
 */
export function isKnockoutStage(stage: Stage): boolean {
  return KNOCKOUT_STAGES.has(stage);
}

/**
 * Strip live/final state from a fixture for the bundled skeleton schedule.
 * The JSON ships kickoffs, teams, venues, and bracket structure only — never
 * results. Live scores come from the provider overlay; degraded standings use
 * roster-at-zero, not a stale snapshot table.
 */
export function sanitizeBundledFixture(m: Match, node?: BracketMatchNode): Match {
  const round = roundAt(m.stage, m.round);
  const base: Match = {
    id: m.id,
    stage: m.stage,
    ...(round ? { round } : {}),
    group: m.group,
    kickoff: m.kickoff,
    venue: m.venue,
    city: m.city,
    country: m.country,
    home: m.home,
    away: m.away,
    status: 'SCHEDULED',
    updatedAt: m.updatedAt,
  };
  if (node && isKnockoutStage(m.stage)) {
    return {
      ...base,
      home: slotRefToTeam(node.home),
      away: slotRefToTeam(node.away),
    };
  }
  return base;
}

/** The full bundled fixture list. */
export function allFixtures(): Match[] {
  return SCHEDULE;
}

/**
 * Fixtures on a given calendar date ("YYYY-MM-DD"), grouped in the caller's
 * timezone (`tz`; defaults to env/system via `resolveTz`).
 *
 * Grouping uses the *local* date — the same zone the UI shows the weekday in —
 * so a late-UTC kickoff (e.g. `01:00Z`, which is the previous evening in the
 * Americas) lands on the day the user actually experiences it. Filtering on the
 * raw UTC date instead would put it under a header whose weekday contradicts the
 * one rendered for the match (e.g. a Friday match shown under Saturday's date).
 */
export function fixturesByDate(
  dateISO: string,
  fixtures: Match[] = SCHEDULE,
  tz?: string,
): Match[] {
  const day = dateISO.slice(0, 10);
  return fixtures.filter((m) => localDate(m.kickoff, tz) === day).sort(byKickoff);
}

/** All fixtures involving a team code (case-insensitive). */
export function fixturesByTeam(code: string, fixtures: Match[] = SCHEDULE): Match[] {
  const c = code.toUpperCase();
  return fixtures
    .filter((m) => m.home.code.toUpperCase() === c || m.away.code.toUpperCase() === c)
    .sort(byKickoff);
}

/** All fixtures in a group letter ("A".."L"). */
export function fixturesByGroup(group: string, fixtures: Match[] = SCHEDULE): Match[] {
  const g = group.toUpperCase();
  return fixtures.filter((m) => (m.group ?? '').toUpperCase() === g).sort(byKickoff);
}

/**
 * Eligible to be "the next match": the kickoff is still ahead AND the match is
 * still going to be played. ONE predicate for every selector (`next`
 * on the bundle; off it, `canBeNext` in `live.ts`; the knockout-fixture cache, the market fixture, the refresher cadence; the
 * statusline countdown asks it for a kickoff strictly ahead and also names a
 * DUE fixture, the CLI's `isDue`) — a cancelled or postponed fixture keeps its kickoff, so
 * a time-only check advertised it as the next game (audit A07). Finished is
 * deliberately NOT a clause: under a real clock a finished match never has a
 * future kickoff, and excluding it only changed seeded-clock replays of an
 * ended tournament (measured on the 62-surface parity corpus).
 */
export function isUpcoming(m: Match, now: Date = new Date()): boolean {
  if (m.status === 'CANCELLED' || m.status === 'POSTPONED') return false;
  return Date.parse(m.kickoff) >= now.getTime();
}

/** The next upcoming fixture for a team at/after `from` (default now). */
export function nextFixtureForTeam(
  code: string,
  opts: { from?: Date; fixtures?: Match[] } = {},
): Match | undefined {
  const from = opts.from ?? new Date();
  return fixturesByTeam(code, opts.fixtures ?? SCHEDULE).find((m) => isUpcoming(m, from));
}

/**
 * A group/regular fixture is potentially live from kickoff until ~kickoff + 140
 * min (90' + half-time + stoppage).
 */
export const LIVE_WINDOW_MS = 140 * 60_000;

/**
 * Whether a schedule entry is inside its live window at `now` (epoch ms): a
 * fixture that is on, from its kickoff for `LIVE_WINDOW_MS`, whatever its
 * stage (off the bundle a stage cannot be trusted to mean "no extra time"; the
 * refresher's continuation covers the overrun). THE rule: the refresher's gate
 * (the CLI's `scheduleGateOpen`) and the next kickoff (`livePointer`) ask it.
 */
export function entryInLiveWindow(entry: ScheduleEntry, now: number): boolean {
  const kickoff = Date.parse(entry.kickoff);
  return entry.on && kickoff <= now && now < kickoff + LIVE_WINDOW_MS;
}

/**
 * How long after its kickoff a record read in play is still believed in play:
 * a record past it is a stale "in play" the provider never closed. The
 * refresher's hold (the CLI's schedule slice) and the next kickoff
 * (`readAhead`, `livePointer`) both use it. `next` off the bundle uses it for
 * a record still scheduled too: past it, the provider never moved the match on
 * (`canBeNext` in `live.ts`).
 */
export const IN_PLAY_HOLD_MS = 6 * 60 * 60_000;

/**
 * Extra allowance for knockout matches, which can go to extra time (+30') and a
 * penalty shootout, running to ~kickoff + 190 min — well past LIVE_WINDOW_MS.
 * Without it the statusline refresher stops polling at kickoff+140min and the
 * cache goes stale mid-match, so a knockout tie still level after 90' (in ET or
 * penalties) silently drops off the statusline while it's still being played.
 * Numerically matches the slack `marketFixtureForTeam` already applies (live.ts).
 */
export const KNOCKOUT_EXTRA_TIME_MS = 60 * 60_000;

/**
 * Live-window length for a fixture — longer for a knockout stage (extra time +
 * penalties), the short one for every other (a group, a league's season, a
 * cup's league phase, a friendly, a phase the grammar does not know).
 */
export function liveWindowMsFor(m: Match): number {
  return isKnockoutStage(m.stage) ? LIVE_WINDOW_MS + KNOCKOUT_EXTRA_TIME_MS : LIVE_WINDOW_MS;
}

/** Whether a kickoff's (stage-aware) live window has gone by at `nowMs`; false for a kickoff nobody can read. */
function windowElapsed(m: Match, nowMs: number): boolean {
  return nowMs > Date.parse(m.kickoff) + liveWindowMsFor(m);
}

/**
 * Whether a record is still SCHEDULED after its live window has gone by at the
 * request's clock. The bundled schedule's
 * records are (they hold no result), and so is one the provider never moved
 * on. Such a line says its kickoff and nothing relative to now: no countdown,
 * no "(now)", no phrase of a match to come; a view of one match adds its date
 * (`kickoffLabel`). It does not say the match was played: the record does not
 * know, and a match delayed for hours that the provider still lists as not
 * started is such a record too.
 */
export function kickoffPassed(m: Match, now: Date): boolean {
  return m.status === 'SCHEDULED' && windowElapsed(m, now.getTime());
}

/**
 * True once EVERY bundled fixture's (stage-aware) live window has ELAPSED —
 * derived from the bundled schedule rather than a hardcoded date (same reasoning
 * as the derived knockout window: the `CLAUDINHO_COMPETITION` seam must not carry
 * a dead calendar).
 *
 * Named for exactly what it measures. This is a TIME predicate, not proof that
 * every match was played: the bundled schedule is a **resultless skeleton** (every
 * fixture ships `SCHEDULED` by design), so status can't inform it — a POSTPONED or
 * abandoned fixture still reads as elapsed once its window passes. That is
 * acceptable for the only use it has (turning a spent schedule into a sign-off),
 * and it's why this is not called `isTournamentComplete`. **Make it status-aware
 * against the live overlay before reusing it for anything that asserts results.**
 *
 * Deliberately a GLOBAL condition, independent of any team filter: an eliminated
 * team mid-tournament has no next fixture either, and must NOT read as "over".
 * Every other empty case still fails closed to the neutral `⚽ —`.
 *
 * Callers must additionally confirm the bundled schedule even applies — it
 * describes the DEFAULT competition, so `CLAUDINHO_COMPETITION` pointing elsewhere
 * makes this answer meaningless (see the `DEFAULT_COMPETITION` gates in the CLI).
 *
 * Empty fixture list → false: "we know nothing" is not "it's over".
 */
export function isTournamentWindowOver(
  now = Date.now(),
  fixtures: Match[] = SCHEDULE,
): boolean {
  if (fixtures.length === 0) return false;
  return fixtures.every((m) => windowElapsed(m, now)); // an unparseable kickoff can't be proven past
}

/** Fixtures whose (stage-aware) live window contains `now` (cheap, static — no network). */
export function fixturesInLiveWindow(
  now = Date.now(),
  fixtures: Match[] = SCHEDULE,
): Match[] {
  return fixtures
    .filter((m) => {
      const k = Date.parse(m.kickoff);
      return now >= k && now <= k + liveWindowMsFor(m);
    })
    .sort(byKickoff);
}

/**
 * The team's in-play fixture when one is inside its live window, else the next
 * upcoming fixture. This is "the match that matters for <team> right now":
 * mid-match, a user (or an agent) asking about a team almost always means the
 * one being played — `nextFixtureForTeam` alone would skip it the moment the
 * kickoff is in the past and silently answer about next week.
 */
export function currentOrNextFixtureForTeam(
  code: string,
  opts: { from?: Date; fixtures?: Match[] } = {},
): Match | undefined {
  const from = opts.from ?? new Date();
  const nowMs = from.getTime();
  const inPlay = fixturesByTeam(code, opts.fixtures ?? SCHEDULE).find((m) => {
    const k = Date.parse(m.kickoff);
    return nowMs >= k && nowMs <= k + liveWindowMsFor(m);
  });
  return inPlay ?? nextFixtureForTeam(code, opts);
}

/** Sorted list of distinct group letters present in the schedule. */
export function groups(fixtures: Match[] = SCHEDULE): string[] {
  const set = new Set<string>();
  for (const m of fixtures) if (m.group) set.add(m.group);
  return [...set].sort();
}
