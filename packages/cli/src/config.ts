import { homedir } from 'node:os';
import {
  asFlavorLevel,
  type CompetitionSelection,
  configPath,
  type FlavorLevel,
  isFlavorLevel,
  isKnownSource,
  isLang,
  isValidTimeZone,
  type Pin,
  pinUnder,
  readUserConfig,
  resolveCompetition,
  type UserConfigRead,
} from '@claudinho/core';

/** Resolved global options, derived from flags + env + system defaults. */
export interface CliConfig {
  lang: string;
  tz: string | undefined;
  /**
   * True when `--tz` gave the zone (not `CLAUDINHO_TZ`): a command a surface
   * prints for the reader to run (the next match day's `claudinho today ...`)
   * repeats the flag, so it answers in the same zone. Optional so a config
   * built by hand may omit it.
   */
  tzFromFlag?: boolean;
  json: boolean;
  color: boolean;
  source: string;
  /**
   * The competition this invocation is for (a provider slug, e.g. `fifa.world`,
   * `eng.1`), or `''` when the selection was refused or nothing is chosen (no
   * competition: every command stops before it is read). Resolved HERE,
   * once — this is the CLI's edge — and read from the config by every
   * command, the statusline, the hook and the refresher. Nothing below asks
   * the environment, or the config file, again.
   */
  competition: string;
  /**
   * What the edge resolved, and from where (`--competition`, the environment,
   * the saved choice), the value it REFUSED, or `none` (nothing chosen): what
   * the mode line says, what `--json`'s `competition` key carries, and what
   * every interactive command refuses before a request (an ambient one
   * contains it).
   */
  selection: CompetitionSelection;
  /**
   * The team the user pinned in the selected competition, set ONLY when the
   * file pins one there (core `pinUnder`): the main team (`claudinho follow
   * <alias> --team <name>`) when that competition IS the file's main one (an
   * alias and its slug are one), an extra entry's (`follow --also`) when it is
   * the entry's, whoever chose it: the file, the flag or the environment. A
   * pin belongs to its competition, not to the source that chose it; under
   * another competition it does not apply. Absent on a config built by hand.
   */
  pin?: Pin;
  /**
   * The config file as this invocation read it (once, here): where it is and
   * what the read found, for `follow` to report, and for `next` with no team
   * and the ambient surfaces to add the extra saved teams. Absent on a config
   * built by hand.
   */
  userConfig?: { readonly path: string; readonly read: UserConfigRead };
  /** Commentary flair intensity (default: full). */
  flavor: FlavorLevel;
  /**
   * Prediction-market signals in default views (today/match). On unless
   * `--no-markets` or CLAUDINHO_MARKETS=off. Optional so test fixtures may omit
   * it (undefined is treated as on); resolveConfig always sets a boolean.
   */
  markets?: boolean;
  /** The user explicitly requested a `--lang` we don't support (for warnings). */
  langRequestedUnsupported?: string;
  /**
   * The first global option given a value it does not know, for `follow` to
   * refuse to write beside it. Never the environment's.
   */
  unknownOption?: { readonly option: string; readonly value: string };
}

export interface RawGlobalOpts {
  lang?: string;
  tz?: string;
  json?: boolean;
  color?: boolean;
  source?: string;
  /** `--competition <alias|slug>` (or a name or short form): an explicit competition (wins over `CLAUDINHO_COMPETITION`). */
  competition?: string;
  flavor?: string;
  /** false when --no-markets is passed (commander negatable option). */
  markets?: boolean;
}

function pickLang(explicit?: string): string {
  const candidates = [
    explicit,
    process.env.CLAUDINHO_LANG,
    process.env.LANG?.split('.')[0]?.split('_')[0],
  ];
  for (const c of candidates) {
    // Core's one predicate: the MCP server's `CLAUDINHO_LANG` asks it too.
    if (isLang(c)) return c;
  }
  return 'en';
}

/** Honor NO_COLOR and non-TTY output by default. */
function pickColor(explicit?: boolean): boolean {
  if (explicit === false) return false;
  if (process.env.NO_COLOR) return false;
  if (!process.stdout.isTTY) return false;
  return true;
}

/** Prediction-market signals default on; off via --no-markets or CLAUDINHO_MARKETS=off. */
function pickMarkets(explicit?: boolean): boolean {
  if (explicit === false) return false; // --no-markets
  if ((process.env.CLAUDINHO_MARKETS ?? '').toLowerCase() === 'off') return false;
  return true;
}

/**
 * The user's config file, read ONCE per invocation, here at the edge: its path
 * (core `configPath`, from this process's environment and home) and core's
 * one no-follow bounded read of it (`readUserConfig`). `follow` alone reads it
 * a second time, when it resolved a team: that can take seconds, and it makes
 * its change to the file as it is then, so what it does not name stays as a
 * `follow` wrote it meanwhile (`cmdFollow`). Never throws, never waits; the
 * file is never written here (only `follow` writes it).
 */
export function readSavedChoice(): { path: string; read: UserConfigRead } {
  const path = configPath(process.env, process.platform, homedir());
  return { path, read: readUserConfig(path) };
}

/**
 * THE CLI'S EDGE for the competition: the flag, then the environment (core
 * reads none; the edge hands it in), then the saved choice (the config file's
 * `competition`, as read by {@link readSavedChoice}); nothing chosen is
 * `none`. A saved value the reader refused is no saved choice: the next source
 * down is nothing (never a guess). `follow` asks it too, with its target as the
 * flag and no saved choice, so a value it saves resolves exactly as the flag
 * would have.
 */
export function edgeSelection(opts: { competition?: string }, saved: UserConfigRead): CompetitionSelection {
  const config = saved.kind === 'read' ? saved.config : undefined;
  return resolveCompetition(opts.competition, process.env.CLAUDINHO_COMPETITION, config?.competition);
}

/**
 * The first option of the command line whose value it does not know. A value
 * lost in the shell (`--lang $LOCALE`, unset) leaves the option with the next
 * word of the command, and an unknown value is the one sign of that. An empty
 * value is none given, as everywhere.
 */
function unknownOption(opts: RawGlobalOpts, selection: CompetitionSelection): CliConfig['unknownOption'] {
  const given: ReadonlyArray<readonly [string, string | undefined, (value: string) => boolean]> = [
    ['--lang', opts.lang, isLang],
    ['--tz', opts.tz, isValidTimeZone],
    ['--source', opts.source, isKnownSource],
    ['--flavor', opts.flavor, isFlavorLevel],
    ['--competition', opts.competition, () => selection.kind === 'selected'],
  ];
  for (const [option, value, knows] of given) {
    if (value && !knows(value)) return { option, value };
  }
  return undefined;
}

export function resolveConfig(opts: RawGlobalOpts, saved = readSavedChoice()): CliConfig {
  // Flag an explicit --lang we can't honor, so the command can warn (mirrors tz).
  const langRequestedUnsupported =
    opts.lang && !isLang(opts.lang) ? opts.lang : undefined;
  // The ONE place the CLI decides the competition (see `edgeSelection`).
  const selection = edgeSelection(opts, saved.read);
  const unknown = unknownOption(opts, selection);
  // A pin belongs to its competition (core `pinUnder`, MCP's rule too): it
  // applies whenever the selected competition is the one the file pins it in,
  // the main one or an extra entry's, whoever chose it.
  const team = pinUnder(selection.kind === 'selected' ? selection.slug : undefined, saved.read.kind === 'read' ? saved.read.config : undefined);
  const pin = team ? { pin: team } : {};
  return {
    lang: pickLang(opts.lang),
    tz: opts.tz ?? process.env.CLAUDINHO_TZ ?? undefined,
    ...(opts.tz !== undefined && opts.tz !== '' ? { tzFromFlag: true } : {}),
    json: opts.json ?? false,
    color: pickColor(opts.color),
    source: opts.source ?? process.env.CLAUDINHO_SOURCE ?? 'espn',
    competition: selection.kind === 'selected' ? selection.slug : '',
    selection,
    ...pin,
    userConfig: saved,
    flavor: asFlavorLevel(opts.flavor ?? process.env.CLAUDINHO_FLAVOR),
    markets: pickMarkets(opts.markets),
    langRequestedUnsupported,
    ...(unknown ? { unknownOption: unknown } : {}),
  };
}
