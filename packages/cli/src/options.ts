import { competitionValue } from '@claudinho/core';
import { InvalidArgumentError } from 'commander';
import { tilde } from './home';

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
 * A global option's value, as typed. One that starts as an option does (`--`,
 * or a dash and a letter) is the next option, taken because this one's value
 * is missing (`--lang $LOCALE --team=Mexico`, the variable unset): refused as
 * {@link positiveInteger} refuses, so `follow` never saves a choice without the
 * team that was typed. A zone may start with a dash (`--tz -08:00`).
 */
export function givenValue(value: string): string {
  if (/^-[-a-z]/i.test(value)) throw new InvalidArgumentError('The value is missing.');
  return value;
}

/** The parser's errors that repeat what was typed: the words before it, it, and the rest (a reason, a suggestion). */
const REPEATS = /^(error: (?:unknown (?:option|command)|option '[^']*' argument) ')(.*)('[^']*)$/s;

/** An error of the option parser as it is printed: what was typed is repeated without the home folder in it. */
export function parserError(message: string): string {
  return message.replace(REPEATS, (_, before: string, typed: string, after: string) => `${before}${tilde(typed)}${after}`);
}

/**
 * The arguments the parser reads (`index.ts`). A lone `#` ends them: an
 * interactive zsh, macOS's shell as it ships, hands a pasted line's `# comment`
 * to the command, and its words are nobody's name.
 */
export function typedArgs(argv: readonly string[]): string[] {
  const comment = argv.indexOf('#');
  return comment < 0 ? [...argv] : argv.slice(0, comment);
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

/**
 * {@link joinWords} for a value `follow` SAVES: a blank word among the others
 * (an unset shell variable) makes it the empty value, which `follow` refuses,
 * so nothing is saved from a name with a hole in it.
 */
function savedName(words: readonly string[] | undefined): string | undefined {
  return words?.some((w) => w.trim() === '') ? '' : joinWords(words);
}

/**
 * Where the competition starts among the words after `--team`: the longest tail
 * of them that names one (`Serie A`, `premier-league`), or `off`, which `follow`
 * refuses beside a team. -1 when no tail does, 0 when they all name one, which
 * leaves no team beside it.
 */
function competitionAt(words: readonly string[]): number {
  return words.findIndex((_, at) => {
    const tail = words.slice(at).join(' ');
    return tail === 'off' || competitionValue(tail) !== undefined;
  });
}

/** `follow`'s options as the parser gives them: every one that holds a name, its words. */
export interface FollowWords {
  readonly team?: readonly string[];
  readonly also?: readonly string[];
  readonly drop?: readonly string[];
  readonly list?: boolean;
}

/**
 * `follow`'s competition and options, each name one value ({@link savedName}).
 * `--team` takes every word after it, so in `follow --team Arsenal
 * premier-league` the competition arrives among the team's words: it is looked
 * for there ({@link competitionAt}) only when none is given in its own place,
 * nor by `--also`.
 */
export function followWords(
  competition: readonly string[],
  opts: FollowWords,
): { target: string | undefined; opts: { team?: string; also?: string; drop?: string; list?: boolean } } {
  const { team, also, drop, list } = opts;
  const at = competition.length === 0 && also === undefined && team ? competitionAt(team) : -1;
  return {
    target: savedName(at > 0 ? team?.slice(at) : competition),
    opts: {
      ...(team ? { team: savedName(at > 0 ? team.slice(0, at) : team) } : {}),
      ...(also ? { also: savedName(also) } : {}),
      ...(drop ? { drop: savedName(drop) } : {}),
      ...(list ? { list: true } : {}),
    },
  };
}
