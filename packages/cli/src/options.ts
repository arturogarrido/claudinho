import { competitionValue } from '@claudinho/core';
import { InvalidArgumentError } from 'commander';

/**
 * `--columns <n>`'s argument parser: a positive integer, and anything else is
 * refused by the option parser as every wrong option is (its message and
 * exit, before the command runs; nothing on stdout).
 */
export function positiveInteger(value: string): number {
  const n = /^\d+$/.test(value) ? Number.parseInt(value, 10) : 0;
  if (!(n > 0)) throw new InvalidArgumentError('a positive integer');
  return n;
}

/**
 * A name typed as several words (`next Real Madrid`), as the one value its
 * quoted form gives: the words, a space between each two. No word at all is no
 * value; an empty one stays the empty value it was. An argument or an option
 * that holds a name is declared variadic and read through this: commander 12
 * hands a command the first word of a plain one and drops the rest in silence.
 */
export function joinWords(words: readonly string[] | undefined): string | undefined {
  return words === undefined || words.length === 0 ? undefined : words.join(' ');
}

/** `follow`'s options as the parser gives them: every one that holds a name, its words. */
export interface FollowWords {
  readonly team?: readonly string[];
  readonly also?: readonly string[];
  readonly drop?: readonly string[];
  readonly list?: boolean;
}

/**
 * `follow`'s competition and options, each name one value ({@link joinWords}).
 * `--team` takes every word after it, so in `follow --team Arsenal
 * premier-league` the competition arrives among the team's words: when no
 * competition is given in its own place (nor `--also`), the longest tail of
 * those words that names one (or is `off`, which `follow` refuses beside a
 * team) is it, and at least one word stays the team's.
 */
export function followWords(
  competition: readonly string[],
  opts: FollowWords,
): { target: string | undefined; opts: { team?: string; also?: string; drop?: string; list?: boolean } } {
  let target = joinWords(competition);
  let team = opts.team;
  if (target === undefined && opts.also === undefined && team !== undefined) {
    for (let at = 1; at < team.length; at++) {
      const tail = team.slice(at).join(' ');
      if (tail !== 'off' && competitionValue(tail) === undefined) continue;
      target = tail;
      team = team.slice(0, at);
      break;
    }
  }
  return {
    target,
    opts: {
      ...(team ? { team: joinWords(team) } : {}),
      ...(opts.also ? { also: joinWords(opts.also) } : {}),
      ...(opts.drop ? { drop: joinWords(opts.drop) } : {}),
      ...(opts.list ? { list: true } : {}),
    },
  };
}
