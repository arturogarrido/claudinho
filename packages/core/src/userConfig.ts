/**
 * The user's config file: the competition they chose (the main one) and,
 * optionally, the team they pinned in it, and up to {@link MAX_ALSO} extra
 * entries, each a team pinned in another competition. ONE path rule and ONE
 * read, here in core, so the CLI and the MCP server read the same file the
 * same way. Written only by `claudinho follow` (the CLI); the MCP server reads
 * it and writes none.
 *
 * Core reads no environment: the edges hand in theirs (`process.env`,
 * `process.platform`, `os.homedir()`), like `resolveCompetition`'s sources.
 *
 * A read never guesses. A file that is absent, a symbolic link, unreadable,
 * malformed, of another version or naming no competition this product can
 * resolve is NO saved choice, and the read says which of those it was, for
 * `follow` to print. A pin that is not exactly a team is dropped, and the
 * competition stays; an extra entry that is not exactly a competition and its
 * team is dropped alone, and the rest of the file stays.
 */
import { join, posix, win32 } from 'node:path';
import type { CompetitionSelection } from './competition';
import { lookAtOwnFile } from './files';
import { BUNDLED_SLUG, competitionValue } from './supported';
import { TEAM_CODE_COLUMNS } from './trust/match';
import { isHumanLabel, humanLabel, MAX_LABEL_COLUMNS, opaqueId, TEAM_ID } from './trust/roles';

/**
 * A pinned team, the main competition's or an extra entry's, as `follow
 * --team` resolved it in its own competition: the provider's id (every club,
 * and required for one: a pin is believed without an id on the bundled
 * competition alone, whose nations the bundle names by code), and its code and
 * name as labels.
 */
export interface Pin {
  readonly id?: string;
  readonly code: string;
  readonly name: string;
}

/** A saved team and the competition it is pinned in, the competition as its SLUG. */
export interface FollowedTeam {
  readonly competition: string;
  readonly team: Pin;
}

/** How many extra entries the file holds at most, beside the main competition. */
export const MAX_ALSO = 2;

/** The config file, as believed. */
export interface UserConfig {
  readonly version: 1;
  /** The main competition: an alias, a slug in the table or a raw slug, AS WRITTEN: the resolver maps it. */
  readonly competition: string;
  /** The team pinned in the main competition. */
  readonly team?: Pin;
  /**
   * The extra entries, in the file's order: at most {@link MAX_ALSO}, each in
   * a competition of its own, none of them the main one. Absent when there is
   * none.
   */
  readonly also?: readonly FollowedTeam[];
}

/** Why there is no saved choice. */
export type NoConfigReason = 'absent' | 'symlink' | 'unreadable' | 'malformed' | 'version' | 'competition';

/** What one read of the config file found. */
export type UserConfigRead = { kind: 'read'; config: UserConfig } | { kind: 'none'; reason: NoConfigReason };

/**
 * The bound on the config file, in bytes. A real one, its extra entries
 * included, is under 1024; this holds every file `follow` can write, three
 * teams whose labels fill their bounds (columns and code points) with the
 * largest characters included, so a file written is never one refused.
 */
export const MAX_CONFIG_BYTES = 8192;

/** The environment a path rule reads: only the variables named below. */
type PathEnv = Readonly<Record<string, string | undefined>>;

/** An environment variable, an empty one being absent. */
function present(env: PathEnv, name: string): string | undefined {
  const v = env[name];
  return typeof v === 'string' && v !== '' ? v : undefined;
}

/**
 * A base directory from the environment (`XDG_CONFIG_HOME`, `XDG_CACHE_HOME`,
 * and on Windows `APPDATA`, `LOCALAPPDATA`), as the base-directory
 * specification defines one: an ABSOLUTE path (for the platform the rule is
 * asked for); a relative value is invalid and ignored, so the next rule
 * decides. The hot path must never resolve its config or its cache against
 * whatever directory the editor that runs it happens to be in.
 */
function baseDir(env: PathEnv, name: string, platform: string): string | undefined {
  const v = present(env, name);
  return v !== undefined && (platform === 'win32' ? win32 : posix).isAbsolute(v) ? v : undefined;
}

/**
 * Where the config file lives: `$XDG_CONFIG_HOME/claudinho/config.json` when
 * that is set to an absolute path (on every platform: tests and smokes set it;
 * a relative value is invalid and ignored, see {@link baseDir}); else on
 * Windows `%APPDATA%\claudinho\config.json` when `APPDATA` is set to an
 * absolute path (a relative one is ignored the same way); else
 * `<home>/.config/claudinho/config.json`. An empty variable is absent.
 */
export function configPath(env: PathEnv, platform: string, home: string): string {
  const xdg = baseDir(env, 'XDG_CONFIG_HOME', platform);
  if (xdg) return join(xdg, 'claudinho', 'config.json');
  const appData = platform === 'win32' ? baseDir(env, 'APPDATA', platform) : undefined;
  if (appData) return join(appData, 'claudinho', 'config.json');
  return join(home, '.config', 'claudinho', 'config.json');
}

/**
 * Where the CLI's cache lives, by the same rule: `$XDG_CACHE_HOME/claudinho`
 * when set to an absolute path (a relative value is invalid and ignored, see
 * {@link baseDir}); else on Windows `%LOCALAPPDATA%\claudinho` when set to an
 * absolute path (a relative one is ignored the same way); else
 * `<home>/.cache/claudinho`. (A Windows install that used `~/.cache` moves
 * once: it is a cache, refilled by one cold refresh, and the throttle note
 * lives beside the snapshot, so it moves with it.)
 */
export function cacheDirFor(env: PathEnv, platform: string, home: string): string {
  const xdg = baseDir(env, 'XDG_CACHE_HOME', platform);
  if (xdg) return join(xdg, 'claudinho');
  const local = platform === 'win32' ? baseDir(env, 'LOCALAPPDATA', platform) : undefined;
  if (local) return join(local, 'claudinho');
  return join(home, '.cache', 'claudinho');
}

const NONE = (reason: NoConfigReason): UserConfigRead => ({ kind: 'none', reason });

/**
 * A pinned team, believed only as `{ id?, code, name }`: `id`, when the key is
 * there, matching the team-id grammar exactly (`espn:359`, as `sealTeam` keeps
 * one); `code` and `name` human labels as typed (refused, never repaired: a
 * control or invisible character, an emoji, a tail past the bound), the code
 * upper-cased first, as `teamCode` cases a feed's (so a hand-written `mex` is
 * the `MEX` the hot path and the commands both compare by). The bounds
 * are a TEAM's, the same two constants `sealTeam` applies (`code` at most
 * `TEAM_CODE_COLUMNS`, `name` at most `MAX_LABEL_COLUMNS`), because the writer
 * (`follow --team`) copies a resolved team's labels as they are: any tighter,
 * and a club `next` resolves would be written and then read back as no pin.
 * An id-less pin is the bundled competition's alone (`bundled`: the
 * competition THIS pin is in, the main one or an extra entry's): its nations
 * carry no id, while every club a feed resolves has one, so off it a pin
 * without an id is not a team `follow` wrote. On it the pin is its code and
 * name alone: `follow` writes no id there, so a well-formed one written by hand
 * is not read (it could name another team than the code does). Anything else,
 * a malformed id on either included, is no pin.
 */
function believedPin(raw: unknown, bundled: boolean): Pin | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const t = raw as Record<string, unknown>;
  // Cased before it is bounded, as `teamCode` does (casing can grow a string).
  const upper = typeof t.code === 'string' ? t.code.toUpperCase() : t.code;
  if (!isHumanLabel(upper, TEAM_CODE_COLUMNS) || !isHumanLabel(t.name, MAX_LABEL_COLUMNS)) return undefined;
  const id = Object.hasOwn(t, 'id') ? opaqueId(t.id, TEAM_ID) : undefined;
  if (Object.hasOwn(t, 'id') && id === undefined) return undefined;
  if (id === undefined && !bundled) return undefined;
  const code = humanLabel(upper, TEAM_CODE_COLUMNS);
  const name = humanLabel(t.name, MAX_LABEL_COLUMNS);
  return bundled || id === undefined ? { code, name } : { id, code, name };
}

/**
 * The extra entries (`also`), believed one by one in the file's order: a plain
 * object whose `competition` names one by the main competition's grammar (kept
 * as its slug, a raw slug included), that is not the main competition's
 * (`main`, a slug) nor an earlier kept entry's, and whose `team` is a pin in
 * THAT competition ({@link believedPin}). Anything else is dropped alone and
 * takes no place; the walk stops at {@link MAX_ALSO} kept. A value that is no
 * list holds none.
 */
function believedAlso(raw: unknown, main: string | undefined): FollowedTeam[] {
  const kept: FollowedTeam[] = [];
  if (!Array.isArray(raw)) return kept;
  for (const entry of raw as unknown[]) {
    if (kept.length >= MAX_ALSO) break;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const e = entry as Record<string, unknown>;
    const competition = typeof e.competition === 'string' ? savedSlug(e.competition) : undefined;
    if (competition === undefined || competition === main || kept.some((k) => k.competition === competition)) continue;
    const team = believedPin(e.team, competition === BUNDLED_SLUG);
    if (team) kept.push({ competition, team });
  }
  return kept;
}

/**
 * Read the config file at `path`, once: through the one bounded reader, NOT
 * following a symbolic link (`lookAtOwnFile`: a link is `symlink`, whatever it
 * points at), bounded at {@link MAX_CONFIG_BYTES} (a directory, a device, a
 * file past the bound or one without permission is `unreadable`), never
 * waiting. Then parsed: bytes that are not JSON, or a root that is not an
 * object, are `malformed`; a `version` that is not 1 (or none) is `version`; a
 * `competition` that is no alias, no slug in the table and no well-formed raw
 * slug (the resolver's grammar) is `competition`. The `team` is believed only
 * as a team (see {@link believedPin}: without an id only when the competition
 * resolves to the bundled one, an alias through the table); otherwise it is
 * dropped and the competition kept. Then the extra entries (`also`, see
 * {@link believedAlso}): a bad one costs neither the file nor the main team.
 * Any other key is ignored. Never throws.
 */
export function readUserConfig(path: string): UserConfigRead {
  const file = lookAtOwnFile(path, MAX_CONFIG_BYTES);
  if (file.kind === 'absent') return NONE('absent');
  if (file.kind === 'symlink') return NONE('symlink');
  if (file.kind !== 'read') return NONE('unreadable');
  let parsed: unknown;
  try {
    // A byte-order mark a Windows editor may have written is not the file.
    parsed = JSON.parse(file.bytes.toString('utf8').replace(/^\uFEFF/, ''));
  } catch {
    return NONE('malformed');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return NONE('malformed');
  const root = parsed as Record<string, unknown>;
  if (root.version !== 1) return NONE('version');
  const competition = root.competition;
  // The resolver's grammar, asked of the value as written (an alias stays an alias).
  if (typeof competition !== 'string' || competitionValue(competition) === undefined) return NONE('competition');
  const main = savedSlug(competition);
  const team = Object.hasOwn(root, 'team') ? believedPin(root.team, main === BUNDLED_SLUG) : undefined;
  const also = believedAlso(root.also, main);
  const config: UserConfig = { version: 1, competition, ...(team ? { team } : {}), ...(also.length > 0 ? { also } : {}) };
  return { kind: 'read', config };
}

/**
 * The slug a saved competition value names (`competitionValue`: an alias, its
 * name or a short form maps through the table, a slug is itself, a raw slug is
 * itself), or undefined for a value the resolver's grammar refuses.
 */
export function savedSlug(value: string): string | undefined {
  const named = competitionValue(value);
  return named === undefined ? undefined : 'row' in named ? named.row.slug : named.raw;
}

/**
 * The saved pin that applies to a request for `selected` (the slug the edge
 * resolved, undefined when nothing or a refused value was): the main team when
 * the file's main competition IS that competition (an alias and its slug are
 * one; with no team pinned in it, none, never an entry's), else the team of
 * the extra entry for that competition, else none; whatever chose the
 * competition: the flag, the environment or the file itself. A pin belongs to
 * its competition, not to the source that chose it; another competition does
 * not apply it (a club's id is the same in every competition, so a pin never
 * carries over by accident). The ONE rule both edges ask.
 */
export function pinUnder(selected: string | undefined, config: UserConfig | undefined): Pin | undefined {
  if (selected === undefined || !config) return undefined;
  if (savedSlug(config.competition) === selected) return config.team;
  return config.also?.find((e) => e.competition === selected)?.team;
}

/**
 * The saved teams that do NOT apply to a request for `selected` (every one
 * when nothing is selected, or a refused value was), the main one first, then
 * the extra entries in the file's order, each with its competition's slug: the
 * rest of what {@link pinUnder} answers, for a surface to name, never to
 * apply.
 */
export function pinsElsewhere(selected: string | undefined, config: UserConfig | undefined): FollowedTeam[] {
  if (!config) return [];
  const main = savedSlug(config.competition);
  const saved: FollowedTeam[] = [
    ...(config.team && main !== undefined ? [{ competition: main, team: config.team }] : []),
    ...(config.also ?? []),
  ];
  return saved.filter((f) => f.competition !== selected);
}

/**
 * Whether the saved teams are IN EFFECT together, the extra ones beside the
 * main one: the saved choice decided the competition `selection` is for, and
 * no team is set in the environment (`CLAUDINHO_TEAM`, readable or not: it
 * overrides every saved team). The ONE rule both edges ask, before they answer
 * for, show or name the extra teams; under anything else those are only saved.
 */
export function savedTeamsInEffect(selection: CompetitionSelection, teamSet: boolean): boolean {
  return selection.kind === 'selected' && selection.chosenBy === 'saved' && !teamSet;
}
