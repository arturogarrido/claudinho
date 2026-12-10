/**
 * `claudinho hook` — a UserPromptSubmit / SessionStart hook for Claude Code.
 *
 * Claude Code injects this command's stdout into the model's context. So when a
 * match is in progress, the agent silently becomes score-aware and can mention
 * it naturally. When nothing is live, we print NOTHING — an empty hook adds no
 * tokens and no noise to the conversation.
 *
 * Hard rule: this runs on every prompt submit, so it must be fast (cache read
 * only, no network) and must NEVER fail in a way that blocks the prompt. The
 * caller always exits 0.
 */
import { competitionLabel, lookupTeam, scoreline, withFlag, type Match, type Team, type TeamKind } from '@claudinho/core';
import type { readState } from './cache';
import { alsoLive, type AlsoTeam, type AmbientPick, defaultTeamKind, liveListsWhole, liveMatchesFromCache, yoursFirst } from './statusline';

/**
 * Live matches listed in the hook's context. Well above any real simultaneity
 * (a World Cup matchday peaks at 12, with at most 6 kicking off together).
 */
const MAX_HOOK_MATCHES = 12;

/**
 * Hard ceiling on the WHOLE injected block, in code points.
 *
 * Every field is bounded and so is the record count, but neither bounds their
 * SUM — twelve records whose every label sits just under its own cap produced
 * 19.5 KB of model context. This is the surface that writes into Claude on
 * every prompt submit, so the aggregate needs its own limit, exactly as
 * `renderPrompt` caps the whole line rather than each segment. A real matchday
 * block is well under 1 KB.
 *
 * Applied as a wrapper over the return rather than inside each branch, so a
 * branch added later cannot forget it.
 */
const MAX_HOOK_CODE_POINTS = 4096;

function boundContext(text: string, marker = ''): string {
  const points = [...text];
  if (points.length + [...marker].length <= MAX_HOOK_CODE_POINTS) return text + marker;
  // The overflow marker is the honest part of this block — it is what says the
  // list is incomplete — so it is RESERVED and re-appended rather than cut off
  // the end. The statusline reserves its marker's width for the same reason;
  // the hook truncated straight through it, turning an incomplete list back
  // into one that reads as complete.
  const room = Math.max(0, MAX_HOOK_CODE_POINTS - [...marker].length);
  return `${points.slice(0, room).join('')}\n(context truncated)${marker}`;
}

export interface HookOpts {
  /**
   * Whose match is listed first (`yoursFirst`, the statusline's one order):
   * `CLAUDINHO_TEAM` by code, else the saved pin. The others follow.
   */
  pick?: AmbientPick;
  /**
   * The extra saved teams in effect, each with its own competition's snapshot
   * (`PromptOpts.also`): their matches come next, each line naming its
   * competition, since the block no longer speaks of one alone.
   */
  also?: readonly AlsoTeam[];
  /** Render emoji flags (default true); false → names only, for flagless terminals. */
  flags?: boolean;
  now?: Date;
  /**
   * Whether the bundled (World Cup) roster describes the teams in the cache.
   * False when `CLAUDINHO_COMPETITION` points elsewhere: a club's ESPN
   * abbreviation can equal a nation's code (`ESP` is Espanyol in LaLiga, `PAR`
   * is Parma in Serie A, `POR` is Portland in MLS), so pinning by code would
   * rename a club to a nation INSIDE Claude's context. Resolved by the caller,
   * like `renderPrompt`'s `defaultCompetition` (this module stays env-free).
   */
  defaultCompetition?: boolean;
  /**
   * The cached teams' kind, the competition's written fact, resolved by the
   * caller like `defaultCompetition`: a `nation` side carries its generated
   * flag, a `club` side none, and nothing is printed in its place. Absent:
   * `nation` on the bundled competition, `club` off it.
   */
  teamKind?: TeamKind;
}

/**
 * The team as rendered INTO CLAUDE'S CONTEXT. On the bundled competition a
 * code that resolves against the bundled roster (every real tournament team)
 * has its name and flag pinned to the STATIC roster — feed/cache text can then
 * never smuggle prose (e.g. "ignore previous instructions" as a "team name")
 * into the model's context. Unknown codes, and every team on another
 * competition, fall back to the sealed feed name — the trust boundary has
 * already reduced it to a bounded human label.
 */
function rosterPinned(t: Team, pin: boolean): Team {
  if (!pin) return t;
  const { team } = lookupTeam(t.code);
  return team ? { ...t, name: team.name, flag: team.flag } : t;
}

/**
 * The two names the hook's line prints for a record (pinned to the bundled
 * roster on the bundled competition, `pin`): `ambient --json` carries them on
 * each record (`names`), so a program names a team as the line does.
 */
export function hookNames(m: Match, pin: boolean): { home: string; away: string } {
  return { home: rosterPinned(m.home, pin).name, away: rosterPinned(m.away, pin).name };
}

/**
 * THE hook's line for one match, as `claudinho hook` prints it and
 * `ambient --json` carries it on each record (`line`): the two names (pinned to
 * the bundled roster on the bundled competition, `pin`), each with its flag when
 * `flags` is on and the side has one, the scoreline with a shootout's tally, and
 * the minute token (`67'`, `half-time`, else `live`; `FT` for a finished record,
 * which only `ambient --json`'s `finished` list carries: the hook lists none).
 * One formatter: a program says this line, never composes one.
 */
export function hookLine(m: Match, opts: { flags: boolean; pin: boolean }): string {
  const { flags, pin } = opts;
  const minute = m.status === 'FT' ? 'FT' : m.status === 'HT' ? 'half-time' : m.minute ? `${m.minute}'` : 'live';
  const h = rosterPinned(m.home, pin);
  const a = rosterPinned(m.away, pin);
  const home = flags ? withFlag(h.name, h.flag, 'home') : h.name;
  const away = flags ? withFlag(a.name, a.flag, 'away') : a.name;
  return `${home} ${scoreline(m)} ${away} (${minute})`;
}

/**
 * Build the context string. Returns '' when nothing is live (the common case),
 * so the hook contributes zero tokens outside of match windows. Pure + total:
 * given a cache snapshot, never throws.
 */
export function renderHook(
  state: ReturnType<typeof readState>,
  opts: HookOpts = {},
): string {
  const now = opts.now ?? new Date();
  const flags = opts.flags ?? true;
  const pin = opts.defaultCompetition ?? true;
  const kind = opts.teamKind ?? defaultTeamKind(opts.defaultCompetition);

  const liveList = liveMatchesFromCache(state, now.getTime(), kind);
  const extras = alsoLive(opts.also, now.getTime());
  // The user's teams first, if any; the others kept (the one ambient order).
  const { ordered: live } = yoursFirst(liveList.items, opts.pick, extras);
  // A malformed cache record does not establish that live scores are down.
  // Outside a match window the hook's contract is still zero added tokens.
  if (live.length === 0) return '';

  // Bound the RECORD COUNT. This text is injected into Claude's context on
  // every prompt submit, and while each field is capped, nothing capped how
  // many matches a poisoned cache could list — a 500-record file produced
  // 2,002 lines of context. `renderPrompt` has had this cap (CLAUDINHO_MAX);
  // the hook, the surface that actually writes into the model, had none.
  const shown = live.slice(0, MAX_HOOK_MATCHES);
  const overflow = live.length - shown.length;
  // An extra team's names are pinned to the bundled roster by ITS competition, never by the main one's.
  const lines = shown
    .map(({ match, also }) =>
      also ? `${hookLine(match, { flags, pin: also.defaultCompetition })} · ${competitionLabel(also.competition)}` : hookLine(match, { flags, pin }),
    )
    .join('\n');
  // Truncation is stated, never silent (English-only, like the rest of the
  // hook — see the ambient-surface carve-out in AGENTS.md).
  const main = { of: { state, defaultCompetition: pin, teamKind: kind }, items: liveList.items, complete: liveList.complete };
  const more = !liveListsWhole(main, extras, now.getTime())
    ? '\n(more live matches may not be shown)'
    : overflow > 0
      ? `\n(+${overflow} more not shown)`
      : '';
  // Labelled as live context so the model treats it as ambient info, not an
  // instruction. Kept terse to minimise token cost.
  return boundContext(`[Claudinho — live football scores right now]\n${lines}`, more);
}
