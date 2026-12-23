/**
 * A snapshot a writer read back and CARRIES: what it keeps of it is written
 * again (both refresh lanes, and a command that writes a throttle). One record
 * per match id in each list of matches (`onePerId`), asked of the records as
 * they are in the FILE, before anything filters them (a partial knockout answer
 * keeps the ties still to be played), strips them (`events`) or serializes them
 * (a number JSON has no form for becomes `null`): any of the three can leave
 * ONE of two records that differ, or make the two equal, and the readers, which
 * named neither, would then name it.
 *
 * What the file still says of such a match is kept: a live list that lost one
 * is not whole (`liveComplete: false`, what its reader said of it), and a match
 * whose finished entries differ is still one that was in play (`playOnePerId`).
 *
 * Every record of the other lists is compared, past the 512 a hot-path reader examines (the
 * record of play is read, and carried, 64 entries a list):
 * an id that reader named from its first records alone goes too when a later
 * one differs. The schedule slice's index is not a list of matches: its one
 * reader (`scheduleView`) keeps the rule. A snapshot with one record per id,
 * which is what a refresher writes, is carried as it is.
 */
import type { Match } from '@claudinho/core';
import type { CachedLiveMatch, CacheState } from './cache';
import { onePerId } from './onePerId';
import { playOnePerId } from './play';

export function carriedState(state: CacheState, nowMs: number): CacheState {
  const out: CacheState = { ...state };
  const live = onePerId(state.live);
  out.live = live.records as CachedLiveMatch[];
  if (live.split) out.liveComplete = false;
  if (state.fixtures !== undefined) out.fixtures = onePerId(state.fixtures).records as Match[];
  if (Array.isArray(state.schedule?.fixtures)) out.schedule = { ...state.schedule, fixtures: onePerId(state.schedule.fixtures).records as Match[] };
  if (state.play !== undefined) out.play = playOnePerId(state.play, nowMs) as CacheState['play'];
  return out;
}
