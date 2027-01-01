/**
 * Team roster + a fuzzy name/code resolver.
 *
 * The bundled schedule's GROUP-stage fixtures carry every real nation (knockout
 * slots are resultless placeholders), so the 48-team roster is derived from them.
 * `lookupTeam` turns a free-text name or code ("Mexico", "mex", "DR Congo",
 * "Türkiye") into the FIFA 3-letter code the rest of the API needs. Pure and
 * OFFLINE — no network, no live state. That is the World Cup's roster only.
 *
 * Off the bundled competition a club is resolved by `resolveClub` against the
 * competition's own roster (`rosterFor`: its standings, which a read makes),
 * with the schedule ahead as positive evidence, and, for a name they do not settle,
 * the provider's team lists (`teamLists`); identity there is the provider's
 * id, never the code.
 */
import { isPlaceholderSide } from './bracket/placeholders';
import { standingsShapeOf } from './kinds';
import { fetchMeta } from './adapters/meta';
import type { ProviderAdapter } from './adapters/types';
import { getStandings, type NextFixtureResult, type ScheduleAheadResult } from './live';
import { humanLabel, typedTeam, widerThanATeam } from './trust/roles';
import { allFixtures } from './schedule';
import type { Match, Team } from './types';

/** A roster team plus its group letter (A–L). */
export interface TeamInfo extends Team {
  group?: string;
}

/** Lowercase, strip diacritics + non-letters — for tolerant name/code matching. */
function norm(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '') // strip diacritics (Türkiye → turkiye)
    .replace(/[^a-z]/g, ''); // strip spaces/punctuation (Congo DR → congodr)
}

/**
 * A club's name as it is told from another's: {@link norm}, but the digits and every letter stay (`Schalke 04`,
 * `東京`). Two real names can differ in nothing else, so this is what an exact name is, and `norm` a tolerant one.
 */
function wholeName(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}\p{M}]/gu, '');
}

/**
 * The 48-team roster from the bundled group-stage fixtures, sorted by name.
 * Placeholder/knockout slots (non-3-letter code or 🏳️) are skipped.
 */
export function allTeams(fixtures: Match[] = allFixtures()): TeamInfo[] {
  const seen = new Map<string, TeamInfo>();
  for (const m of fixtures) {
    if (m.stage !== 'GROUP') continue;
    for (const t of [m.home, m.away]) {
      if (!/^[A-Z]{3}$/.test(t.code) || isPlaceholderSide(t)) continue;
      if (!seen.has(t.code)) seen.set(t.code, { ...t, group: m.group ?? undefined });
    }
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The provider's id of each nation of the bundled World Cup, by its code. The
 * bundle's teams carry none, and the id is the same in every competition, so it
 * is what says that a nation saved in another one is the same team. Measured:
 * the recorded tables, to which `world-cup-team-ids.test.ts` holds it.
 */
const WORLD_CUP_TEAM_IDS: ReadonlyMap<string, string> = new Map([
  ['ALG', 'espn:624'], ['ARG', 'espn:202'], ['AUS', 'espn:628'], ['AUT', 'espn:474'],
  ['BEL', 'espn:459'], ['BIH', 'espn:452'], ['BRA', 'espn:205'], ['CAN', 'espn:206'],
  ['CIV', 'espn:4789'], ['COD', 'espn:2850'], ['COL', 'espn:208'], ['CPV', 'espn:2597'],
  ['CRO', 'espn:477'], ['CUW', 'espn:11678'], ['CZE', 'espn:450'], ['ECU', 'espn:209'],
  ['EGY', 'espn:2620'], ['ENG', 'espn:448'], ['ESP', 'espn:164'], ['FRA', 'espn:478'],
  ['GER', 'espn:481'], ['GHA', 'espn:4469'], ['HAI', 'espn:2654'], ['IRN', 'espn:469'],
  ['IRQ', 'espn:4375'], ['JOR', 'espn:2917'], ['JPN', 'espn:627'], ['KOR', 'espn:451'],
  ['KSA', 'espn:655'], ['MAR', 'espn:2869'], ['MEX', 'espn:203'], ['NED', 'espn:449'],
  ['NOR', 'espn:464'], ['NZL', 'espn:2666'], ['PAN', 'espn:2659'], ['PAR', 'espn:210'],
  ['POR', 'espn:482'], ['QAT', 'espn:4398'], ['RSA', 'espn:467'], ['SCO', 'espn:580'],
  ['SEN', 'espn:654'], ['SUI', 'espn:475'], ['SWE', 'espn:466'], ['TUN', 'espn:659'],
  ['TUR', 'espn:465'], ['URU', 'espn:212'], ['USA', 'espn:660'], ['UZB', 'espn:2570'],
]);

/** The provider's id of the bundled World Cup's nation with this code, as a feed's `Team.id` spells it. */
export function worldCupTeamId(code: string): string | undefined {
  return WORLD_CUP_TEAM_IDS.get(code);
}

/**
 * Common name variants → FIFA code, for aliases fuzzy matching alone misses
 * (a different word, word order, or exonym). Keyed by the NORMALIZED query.
 */
const TEAM_ALIASES: Record<string, string> = {
  turkey: 'TUR',
  holland: 'NED',
  korea: 'KOR',
  skorea: 'KOR',
  korearepublic: 'KOR',
  republicofkorea: 'KOR',
  czechrepublic: 'CZE',
  congo: 'COD',
  drcongo: 'COD',
  drc: 'COD',
  democraticrepublicofcongo: 'COD',
  democraticrepublicofthecongo: 'COD',
  cotedivoire: 'CIV',
  caboverde: 'CPV',
  bosnia: 'BIH',
  bosniaandherzegovina: 'BIH',
  us: 'USA',
  america: 'USA',
  unitedstatesofamerica: 'USA',
};

export interface TeamLookup {
  query: string;
  /** The single confident match, or null when the query is ambiguous or unknown. */
  team: TeamInfo | null;
  /** All candidate teams, best-first (1+ whenever anything matched). */
  matches: TeamInfo[];
}

/**
 * Resolve a free-text team name or code to a roster team. Precedence: exact code,
 * exact name, alias, then prefix/substring fuzzy on the name (fuzzy only for
 * queries of 3+ letters, so a 1–2 char query can't substring-match noise). A
 * unique fuzzy hit resolves; multiple hits return as candidates with `team: null`.
 * What is wider than a team's own name can be names none (`widerThanATeam`);
 * of anything else every letter is read, as it was typed.
 */
export function lookupTeam(query: string, fixtures: Match[] = allFixtures()): TeamLookup {
  const roster = allTeams(fixtures);
  const q = widerThanATeam(query) ? '' : norm(query);
  if (!q) return { query, team: null, matches: [] };

  const byCode = roster.find((t) => norm(t.code) === q);
  if (byCode) return { query, team: byCode, matches: [byCode] };

  const byName = roster.find((t) => norm(t.name) === q);
  if (byName) return { query, team: byName, matches: [byName] };

  const aliasCode = TEAM_ALIASES[q];
  if (aliasCode) {
    const t = roster.find((r) => r.code === aliasCode);
    if (t) return { query, team: t, matches: [t] };
  }

  if (q.length < 3) return { query, team: null, matches: [] };
  const prefix = roster.filter((t) => norm(t.name).startsWith(q));
  const substr = roster.filter((t) => norm(t.name).includes(q) && !prefix.includes(t));
  const matches = [...prefix, ...substr];
  return { query, team: matches.length === 1 ? matches[0]! : null, matches };
}

/**
 * A competition's roster and what the reads it came from can PROVE. Off the
 * bundled competition there is no static roster: the clubs are whoever the
 * provider's tables hold (`rosterFor`) and, when they and the fixtures ahead do
 * not settle a name, whoever its team lists hold too (`teamLists`, joined
 * by `next`: `listsWhole` is then stated).
 */
export interface Roster {
  /**
   * The tables' teams, one per id (a row with no id is kept, once per code and
   * name), then the lists' teams when they were read, a team they name
   * differently a second time, under that name.
   */
  teams: Team[];
  /**
   * True only when the roster can prove a name is NOT in the competition: a
   * table was asked for, the read was not degraded, no table is missing from
   * it, none is partial, every row's team carries an id, and the team lists,
   * when they were read, were read whole. Anything less is "not known", never
   * "no such team": the club behind a refused row cannot be ruled out, and a
   * row with no id cannot be resolved by identity. Of an EMPTY roster it says
   * only that the read was whole: {@link resolveClub} takes no proof from it.
   */
  complete: boolean;
  /**
   * Whether a table exists to be asked for: false for a competition written
   * down as having none (`STANDINGS_SHAPE` `none`), whose empty document is a
   * complete inventory of nobody. The bundle's groups count as asked.
   */
  tableAsked: boolean;
  /**
   * Whether every team list asked for was read whole; absent when none was
   * asked for. False: a club may be missing from `teams`, so one hit by code
   * or by a part of a name is not known to be the only one.
   */
  listsWhole?: boolean;
}

/**
 * The roster of the adapter's competition, from ONE standings read (all
 * tables), without the team lists (`listsWhole` absent). Not asked at all for
 * a competition with no table. The adapter shares its standings read for a
 * short while, so a command whose fixture read already enriched from the standings asks once (a failed read is retried).
 */
export async function rosterFor(adapter: ProviderAdapter): Promise<Roster> {
  const tableAsked = standingsShapeOf(adapter.competition) !== 'none';
  if (!tableAsked) return { teams: [], complete: false, tableAsked };
  const read = await getStandings(adapter);
  const teams: Team[] = [];
  let everyRowHasId = true;
  for (const table of read.tables) {
    for (const row of table.rows) {
      const team = row.team;
      if (team.id === undefined) {
        everyRowHasId = false;
        if (!teams.some((t) => t.id === undefined && t.code === team.code && t.name === team.name)) teams.push(team);
      } else if (!teams.some((t) => t.id === team.id)) {
        teams.push(team);
      }
    }
  }
  const complete =
    !read.degraded &&
    read.incomplete !== true &&
    read.tables.every((table) => table.partial === undefined) &&
    everyRowHasId;
  return { teams, complete, tableAsked };
}

/** Two copies of one team that say the same: the same id (or neither has one), code and name. */
function sameLabels(a: Team, b: Team): boolean {
  return a.id === b.id && a.code === b.code && a.name === b.name;
}

/** The provider's team lists of a competition, as one (see {@link teamLists}). */
export interface TeamLists {
  /** The lists' teams, the default list's first; a team two lists name differently is here under both names. */
  teams: Team[];
  /** True only when every list asked for was read whole. */
  complete: boolean;
}

/**
 * The teams the provider lists for the adapter's competition: its default list
 * and, when the schedule ahead stated a season, the list of the LATEST one. A
 * cup's default list can still be the previous edition's while its next one is
 * drawn, and the schedule read is what says a later season exists. Both are
 * asked by what they are, never labelled: an answer does not prove its season.
 *
 * One or two requests, sent together and both settled (a throttle on one is
 * retained by the adapter whatever the other did). A list that failed leaves
 * the other's teams, not `complete`. An adapter with no such read has read
 * none, which proves nothing.
 */
export async function teamLists(
  adapter: ProviderAdapter,
  ahead: Pick<ScheduleAheadResult, 'seasons'>,
): Promise<TeamLists> {
  if (!adapter.fetchTeams) return { teams: [], complete: false };
  const years = (ahead.seasons ?? []).map((season) => season.year);
  const asks = years.length > 0 ? [undefined, Math.max(...years)] : [undefined];
  const settled = await Promise.allSettled(
    asks.map((season) => (adapter.fetchTeams as NonNullable<typeof adapter.fetchTeams>)(season)),
  );
  const teams: Team[] = [];
  let complete = true;
  for (const read of settled) {
    if (read.status === 'rejected') {
      complete = false;
      continue;
    }
    // Absent is not true: an adapter that says nothing has not said it is whole.
    if (fetchMeta(read.value)?.complete !== true) complete = false;
    for (const team of read.value) {
      // Identity needs an id; a list's team without one is a record left out.
      if (team.id === undefined) complete = false;
      else if (!teams.some((t) => sameLabels(t, team))) teams.push(team);
    }
  }
  return { teams, complete };
}

/** What a club query resolves to (see {@link resolveClub}). */
export type ClubResolution =
  | { outcome: 'resolved'; team: Team }
  | {
      outcome: 'ambiguous';
      candidates: Team[];
      /** The same teams, when another may fit too: found by a code or a part of a name, over a roster not known whole. */
      unproven?: Team[];
    }
  | { outcome: 'unknown' }
  | {
      outcome: 'unresolved';
      /**
       * The teams the query DID match that carry no id (they cannot be
       * resolved by identity). Empty when it matched nothing.
       */
      idless: Team[];
      /**
       * What the query matched, only by its code, a part of its name or its
       * name without the digits, with no proof that nothing else fits. Absent when it
       * matched nothing, or matched an exact name whose team has no id.
       */
      unproven?: Team[];
    };

/**
 * Resolve a club's name or code against a competition's roster, with the
 * schedule ahead as POSITIVE evidence: a club found there is known, absence
 * from the span (yesterday to 14 days ahead) proves nothing. One function for the CLI and MCP.
 *
 * The candidates are `Team`s, never `allTeams` (which keeps three-letter codes
 * only and one team per code: a real club is `O&M`, and two Libertadores clubs
 * are both `CAR`). A club the table and the lists name differently is matched
 * under each of its names and codes, and is ONE hit by its id, answered as the
 * copy that matched: a name dropped before the match would be another club's to
 * win.
 * A fixture adds a club, and never renames one whose id is known: a side can
 * carry the wrong club's id. A team with no id is a candidate only while no team with an id has its code and name
 * (`sameTeam` as written: the same code and name are the same team), and it can
 * never be the answer: identity needs an id. Precedence as {@link lookupTeam}, with no alias table for clubs:
 * exact code (any case), exact name (`wholeName`: case, accents, spaces and
 * punctuation aside), then the name by prefix or substring of its letters a to
 * z, for a query of 3+ of them. A fuzzy hit whose name does not hold the query
 * with its digits (`Norte 1907` for a club called `Norte`) may be another
 * club's full name, so it is a hit only once the team lists were read whole. One hit with an id resolves (one hit
 * by CODE or by a FUZZY name only when what proves it unique was read whole
 * and names somebody: the table, and any team list that was asked for; in a
 * competition with no table, the lists. It is `unproven` otherwise; an exact
 * name resolves anyway); two
 * or more are `ambiguous` (never a silent pick); none is `unknown` only when
 * the roster can prove it (`complete`, with somebody in it), and
 * `unresolved` otherwise.
 *
 * `matched` is for a second look over a roster that holds more: the FIXTURES'
 * teams the first look matched and could not prove (those of its `unproven`
 * that are not the table's). Each stays a candidate
 * under the name it matched, whatever the roster calls its id (but a name the
 * roster gives another club: that side carries the wrong club's id): a roster that
 * spells a club another way would lose the hit, and the answer would be that
 * it has no match, or another club that matches. Its club is answered as this
 * copy, the fixtures' own code and name, which a fixture that names it with no
 * id is found by. It proves nothing itself (it is not somebody the roster
 * names).
 */
export function resolveClub(query: string, roster: Roster, schedule: readonly Match[], matched: readonly Team[] = []): ClubResolution {
  const candidates: Team[] = [];
  const add = (team: Team) => {
    if (!candidates.some((c) => sameLabels(c, team))) candidates.push(team);
  };
  for (const team of roster.teams) add(team);
  // But not under a name the roster gives another club: its side carries the wrong club's id.
  const others = (m: Team) => roster.teams.filter((t) => m.id !== undefined && t.id !== undefined && t.id !== m.id);
  const kept = matched.filter((m) => !others(m).some((t) => wholeName(t.name) === wholeName(m.name)));
  for (const team of kept) add(team);
  // A fixture only adds a club: it never renames one whose id is known, since a side can carry the wrong club's id.
  for (const side of schedule.flatMap((m) => [m.home, m.away])) {
    if (side.id === undefined || !candidates.some((c) => c.id === side.id)) add(side);
  }
  // A team with no id stands only where no team WITH an id has its code and name.
  const pool = candidates.filter(
    (c) => c.id !== undefined || !candidates.some((o) => o.id !== undefined && o.code === c.code && o.name === c.name),
  );

  const raw = query.trim();
  const q = norm(raw);
  const byCode = raw ? pool.filter((t) => t.code.toLowerCase() === raw.toLowerCase()) : [];
  const whole = wholeName(raw);
  const byName = whole ? pool.filter((t) => wholeName(t.name) === whole) : [];
  // Which pass found the hits: an exact code, an exact name, or the fuzzy pass.
  const byExactName = byCode.length === 0 && byName.length > 0;
  let hits = byCode.length > 0 ? byCode : byName;
  if (hits.length === 0 && q.length >= 3) {
    const prefix = pool.filter((t) => norm(t.name).startsWith(q));
    const substr = pool.filter((t) => norm(t.name).includes(q) && !prefix.includes(t));
    hits = [...prefix, ...substr];
  }
  // One hit per club: the first of its copies that matched, or the first look's.
  hits = hits
    .filter((t, i) => t.id === undefined || hits.findIndex((o) => o.id === t.id) === i)
    .map((t) => kept.find((m) => m.id !== undefined && m.id === t.id) ?? t);
  // Agreeing only without its digits or its other letters, a name may be another club's whole one, which the lists hold.
  if (!byExactName && byCode.length === 0 && roster.listsWhole !== true && hits.some((t) => !wholeName(t.name).includes(whole))) {
    return { outcome: 'unresolved', idless: hits.filter((t) => t.id === undefined), unproven: hits };
  }
  // A code is shared by real clubs (two Libertadores clubs are both `CAR`),
  // and a fuzzy name by clubs whose names share a word, so ONE hit by code or
  // by a fuzzy name proves it unique only against a roster that was read
  // whole: with a table asked for and not read whole, the other club may be
  // the row that was refused, or a club with no match in the span. Not
  // knowing is not a pick. An EXACT name is specific enough to answer. The
  // same holds of a team list that was asked for and not read whole. With no
  // table the lists are the roster: until they were read whole, the schedule
  // alone holds the hit, and it proves nothing about who is not in it.
  // A roster with NOBODY in it, however whole (a season whose table and list
  // are not served yet), proves nothing either way: not that a hit is the only
  // one, nor that a name is no team's.
  const somebody = roster.teams.length > 0;
  const complete = roster.complete && somebody;
  // (`complete` already asks the lists, when they were read: see `Roster`.)
  const unique = roster.tableAsked ? complete : roster.listsWhole === true && somebody;
  const proven = byExactName || unique;
  // Two or more are a question whatever is unread; a third club, or the one whose exact code it is, can be in the lists.
  if (hits.length > 1) return { outcome: 'ambiguous', candidates: hits, ...(proven ? {} : { unproven: hits }) };
  const hit = hits[0];
  if (hit && !proven) {
    return { outcome: 'unresolved', idless: hit.id === undefined ? [hit] : [], unproven: hits };
  }
  if (hit?.id !== undefined) return { outcome: 'resolved', team: hit };
  if (hit) return { outcome: 'unresolved', idless: [hit] };
  return complete ? { outcome: 'unknown' } : { outcome: 'unresolved', idless: [] };
}

/**
 * The World Cup's team argument where a surface also takes club names (the MCP
 * tools): a 3-letter token is a code, uppercased, as it always was (an unknown
 * code still passes through: the escape hatch for other feeds); a NAME
 * resolves against the bundled roster. A name that resolves to no single
 * nation is answered here, with no request: two or more nations are the
 * `candidates`, none is `unknownTeam` (the bundled roster is the competition's
 * whole roster). The same answer for every tool that takes a team.
 */
export function nationArg(query: string): { code: string } | { answer: NextFixtureResult } {
  const raw = query.trim();
  if (/^[A-Za-z]{3}$/.test(raw)) return { code: raw.toUpperCase() };
  const { team, matches } = lookupTeam(raw);
  if (team) return { code: team.code };
  // Not read whole, it is said as the start of something: what is left of it can be a nation's whole name.
  const shown = humanLabel(raw);
  const named = typedTeam(raw) || (shown && `${shown}\u2026`);
  return matches.length > 1
    ? { answer: { degraded: false, ...(named ? { query: named } : {}), candidates: matches } }
    : { answer: { degraded: false, ...(named ? { query: named } : {}), unknownTeam: true, rosterEvidence: 'bundle' } };
}
