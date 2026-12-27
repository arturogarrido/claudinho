/**
 * The clock of a now-relative rendering is a REQUIRED parameter: a call that
 * hands none does not compile. Type-checked by `pnpm typecheck` (this folder is
 * in the package's tsconfig), never run by vitest (not a `*.test.ts`): an
 * `@ts-expect-error` whose error disappears (the parameter made optional again)
 * is itself the error.
 */
import { matchFlair, matchFlairs } from '../src/flavor';
import { marketRelevant } from '../src/markets/normalize';
import { countdown, countdownPhrase, kickoffLabel, resolveDayArg } from '../src/time';
import type { Match } from '../src/types';

export function refused(): void {
  // @ts-expect-error the clock is required: a countdown without one would read the wall clock
  countdown('2026-10-10T11:30:00.000Z');
  // @ts-expect-error the clock is required: a countdown phrase without one would read the wall clock
  countdownPhrase('en', '2026-10-10T11:30:00.000Z');
  // @ts-expect-error the clock is required: a kickoff's far date without one would count days from the wall clock
  kickoffLabel('2026-10-10T11:30:00.000Z', { tz: 'UTC', locale: 'en' });
  // @ts-expect-error the clock is required: a relative day without one would be counted from the wall clock
  resolveDayArg({ offset: 1 }, undefined, 'UTC');
}

export function refusedGate(m: Match): boolean {
  // @ts-expect-error the clock is required: a market relevance gate without one would judge by the wall clock
  return marketRelevant(m);
}

export function refusedFlair(m: Match): void {
  // @ts-expect-error the clock is required: a phrase chosen without one would announce a match long gone
  matchFlair(m, { level: 'full' });
  // @ts-expect-error the clock is required: the phrases of a list too
  matchFlairs([m]);
  // @ts-expect-error the clock is required: options without one are refused for a list on its own
  matchFlairs([m], { level: 'full' });
}
