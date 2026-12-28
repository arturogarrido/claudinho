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

/** `follow`'s options that hold a name, written with `=` (`--team=Real`). */
const NAME_OPTION = /^(--(?:team|also|drop))=(.*)$/s;

/**
 * The arguments as typed, made ready for the parser (`index.ts` parses these).
 * A lone `#` ends them: an interactive zsh, macOS's shell as it ships, hands a
 * pasted line's `# comment` to the command, and its words are nobody's name.
 * `--team=Real Madrid` becomes `--team Real Madrid`: the parser gives an
 * option written with `=` that one word, and the next ones to the command.
 */
export function typedArgs(argv: readonly string[]): string[] {
  const comment = argv.indexOf('#');
  return (comment < 0 ? argv : argv.slice(0, comment)).flatMap((arg) => {
    const [, option, value] = NAME_OPTION.exec(arg) ?? [];
    return option !== undefined && value !== undefined ? [option, value] : [arg];
  });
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

/** The slug of the competition these words name, or `off`, which `follow` refuses beside a team. */
function competitionIn(words: readonly string[]): string | undefined {
  const typed = words.join(' ');
  if (typed === 'off') return typed;
  const named = competitionValue(typed);
  return named && ('row' in named ? named.row.slug : named.raw);
}

/**
 * Where the competition starts among the words after `--team`, or -1 (0: they
 * all name one, so none is typed beside the team's). When the
 * last word names one by itself it is that one (`Athletic Club world-cup` is
 * the World Cup, never the Club World Cup), in its longest spelling (`Copa
 * Libertadores`); else the longest tail that names one (`Serie A`).
 */
function competitionAt(words: readonly string[]): number {
  const last = competitionIn(words.slice(-1));
  return words.findIndex((_, at) => {
    const named = competitionIn(words.slice(at));
    return named !== undefined && (last === undefined || named === last);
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
