/**
 * Whose answer a payload is. Each ESPN answer states its league, and an answer
 * is read only when that league IS the competition asked: another league's, and
 * one that does not say, are envelopes nobody can read (measured Dec 30, 2026:
 * 140 answers of 20 competitions, empty days and months included, all state it).
 *
 *   - a scoreboard and a team list hold exactly ONE league, whose `slug` is the
 *     competition's;
 *   - a standings document states no slug. Its root `uid` is `s:600~l:<n>`
 *     (soccer, league n), and n is a written fact of the competition
 *     (`LEAGUE_NUMBER`). For a slug with no written number the most that can be
 *     shown is that n is a league's and no written competition's.
 *
 * A name that is no slug (`custom`: an adapter told only a base URL whose path
 * ends in none) is no competition: no answer is its own, whatever league it names.
 *
 * The league an event or a child table repeats in its own `uid` is not read:
 * the answer's is what the request is compared with.
 */
import { LEAGUE_NUMBER } from '../kinds';
import { isSlug } from '../supported';

/** The one element of a list that holds exactly one; nothing for any other value. */
export function onlyOne(list: unknown): Record<string, unknown> | undefined {
  if (!Array.isArray(list) || list.length !== 1) return undefined;
  const one: unknown = list[0];
  return one !== null && typeof one === 'object' ? (one as Record<string, unknown>) : undefined;
}

/** The one league of a `leagues` list, when it is `competition`'s; nothing for any other value. */
export function ownLeague(leagues: unknown, competition: string): Record<string, unknown> | undefined {
  const league = onlyOne(leagues);
  return isSlug(competition) && league?.slug === competition ? league : undefined;
}

const WRITTEN_NUMBERS: ReadonlySet<number> = new Set(Object.values(LEAGUE_NUMBER));
/** A league's `uid`, whole: soccer is sport 600. */
const LEAGUE_UID = /^s:600~l:([1-9][0-9]{0,14})$/;

/** Whether a standings document's root `uid` is `competition`'s, as far as it can be shown (see above). */
export function isStandingsUidOf(uid: unknown, competition: string): boolean {
  if (typeof uid !== 'string') return false;
  if (Object.hasOwn(LEAGUE_NUMBER, competition)) return uid === `s:600~l:${LEAGUE_NUMBER[competition]}`;
  if (!isSlug(competition)) return false;
  const stated = LEAGUE_UID.exec(uid)?.[1];
  return stated !== undefined && !WRITTEN_NUMBERS.has(Number(stated));
}
