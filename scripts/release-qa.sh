#!/usr/bin/env bash
#
# release-qa.sh — render EVERY user-facing surface against the live feed, across
# timezones + all four locales, for a human eyeball BEFORE tagging a release.
#
# Why this exists: the 0.8.0 -> 0.8.4 bracket sprawl was five releases because
# each gap (ambiguous dates, missing host-nation flags, a dropped tz on MCP
# get_bracket) was found by *using* the feature after it was already live. This
# makes the "test it on a real terminal first" pass exhaustive and reproducible
# instead of ad-hoc greps. Its job is to put every surface in front of you — the
# eyeball is still yours. A few tripwires at the end encode the specific bugs that
# shipped this cycle so they can't recur silently.
#
# Usage:
#   pnpm -r build && ./scripts/release-qa.sh        # test the artifact about to ship
#   CLI="claudinho" ./scripts/release-qa.sh         # test the global install instead
#   CLAUDINHO_COMPETITION=fifa.friendly ./scripts/release-qa.sh   # another competition
#
# The competition is the CLI's own: the caller's CLAUDINHO_COMPETITION when set
# (an alias or a slug), else the World Cup, FOLLOWED for the run in a config
# directory the script creates (and removes): the CLI has no default (nothing
# chosen is no competition), so the run chooses as a user does, and the mode
# line reads `World Cup`, saved, with no source. The environment still wins
# over that saved choice, as it does for a user. The script exports no
# competition, and what it decides about the competition (the drift tripwire's
# gate) is decided on the selection the built CLI RESOLVED, through
# scripts/release-qa-lib.mjs, whose rules a test runs offline.
#
# Then a short CLUB RENDER (0.11): the Premier League, followed in a SECOND
# config directory of its own (`claudinho follow premier-league` there), renders
# `today`, `live`, `next Arsenal` (its text and its `--json`, in English), `table`,
# `table LEAGUE` and `table LEAGUE --lang pt` (the Portuguese "Time" column), then `prompt`
# against a cache seeded in a temporary XDG_CACHE_HOME by the smoke's own helper
# (scripts/statusline-seed.mjs), stamped fresh so the statusline starts no
# refresher; a preload (scripts/spawn-count.mjs) counts the refreshers it would
# start, and starts none. The bracket is not asked there. A between-editions
# league is a VALID render (its sentence shown); an outage is reported as one,
# and proves no populated render. When the header says the ENVIRONMENT chose the
# competition (`env (…)`, read back from the CLI's --json, never from the
# variable), the run is one pass of that competition and the club render is
# skipped. Its checks count into the one final tally.
#
# Added work, counted per process (each command builds its own adapter; no read
# carries over between them), on a discovery span that touches two months:
# `today` 4 (a three-day window and the standings enrichment), `live` 4,
# `next Arsenal` twice at 3 each (two months of discovery, one table): its text
# and its `--json`, `table` 1, `table LEAGUE` 1, the Portuguese table 1:
# 17 GETs, plus a roster retry where an enrichment fails, and up to 4 more (two team
# lists, each time) should the table and the fixtures not hold Arsenal. Each request has the
# adapter's 6-second timeout and a window waits once for its parts, so the seven
# sequential commands (each at most two waits, but `next Arsenal` up to four:
# discovery, the table, its retry, the team lists) bound the network wait at
# about 110 seconds and the club render under two minutes in the worst case: an
# ESTIMATE from those stages, not a deadline the script enforces. The seeded
# `prompt` asks nothing.
#
# Exit code: non-zero if a tripwire FAILS (real regression). A degraded/unreachable
# feed downgrades tripwires to SKIP (exit 0); a feed that changes between the club
# answer's two requests fails that run when the text shows the change (run it again).

set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIST="$ROOT/packages/cli/dist/index.js"
CORE_DIST="$ROOT/packages/core/dist/index.js"
LANGS=(en es pt fr)
TEAM="${TEAM:-MEX}"
GROUP="${GROUP:-A}"

# Default to the built dist (tests exactly what ships); CLI=claudinho overrides.
cli() { if [ -n "${CLI:-}" ]; then $CLI "$@"; else node "$DIST" "$@"; fi; }
# The club render's config and cache directories: the club competition followed
# there, and every club command reads and writes the temporary cache, never the
# operator's (a throttle met during the run stays in that scope and goes with it).
club() { XDG_CONFIG_HOME="$QA_CLUB_CONFIG" XDG_CACHE_HOME="$QA_CLUB_CACHE" cli "$@"; }
# The competition decisions, offline-testable (see the header).
qa() { node "$ROOT/scripts/release-qa-lib.mjs" "$@"; }

# Every inline program below imports the built core by a path it is GIVEN (its
# first argument, after `--`), never by one spliced into its source: a checkout
# path that holds a quote would end the string there and break the program.

# A scheduled tie close to a date boundary keeps the date/tz tripwires useful
# after the live bracket is entirely FT (finished lines intentionally omit the
# kickoff). This exercises the built core artifact, not a test-only formatter.
synthetic_scheduled_bracket() {
  node --input-type=module -e "
import { pathToFileURL } from 'node:url';
const { formatBracketList } = await import(pathToFileURL(process.argv[1]).href);
const tz = process.argv[2];
const match = { id:'tz', stage:'R32', kickoff:'2026-06-29T23:30:00Z', venue:'X',
  home:{code:'MEX',name:'Mexico',flag:'🇲🇽'}, away:{code:'JPN',name:'Japan',flag:'🇯🇵'},
  status:'SCHEDULED', updatedAt:'2026-06-01T00:00:00Z' };
const view = { stages:[{ stage:'R32', label:'Round of 32', matches:[{
  match, kickoff:match.kickoff,
  home:{code:'MEX',label:'Mexico',flag:'🇲🇽',status:'confirmed'},
  away:{code:'JPN',label:'Japan',flag:'🇯🇵',status:'confirmed'}
}]}], degraded:false, standingsDegraded:false };
process.stdout.write(formatBracketList(view, { tz, locale:'en', footer:false }));
" -- "$CORE_DIST" "$1" 2>/dev/null
}

bold()    { printf '\033[1m%s\033[0m\n' "$1"; }
banner()  { printf '\n\033[1;36m━━━ %s ━━━\033[0m\n' "$1"; }
run()     { printf '\033[2m$ claudinho %s\033[0m\n' "$*"; cli "$@"; echo; }
crun()    { printf '\033[2m$ claudinho %s\033[0m\n' "$*"; club "$@"; echo; }

if [ -z "${CLI:-}" ] && [ ! -f "$DIST" ]; then
  echo "✗ build first:  pnpm -r build   (or run with CLI=claudinho)"; exit 1
fi

# The run's own config directory: the World Cup followed in it, as a user
# would (`claudinho follow world-cup`), never the developer's own choice.
QA_CONFIG="$(mktemp -d "${TMPDIR:-/tmp}/claudinho-release-qa.XXXXXX")"
QA_CLUB_CONFIG=""; QA_CLUB_CACHE=""
trap 'rm -rf "$QA_CONFIG" "${QA_CLUB_CONFIG:-}" "${QA_CLUB_CACHE:-}"' EXIT
export XDG_CONFIG_HOME="$QA_CONFIG"
if ! cli follow world-cup >/dev/null 2>&1; then
  # A CLI from before 0.11 has no `follow` (and answers its own default).
  printf '\033[33m⚠\033[0m could not follow the World Cup in %s (a CLI without `follow`?)\n' "$QA_CONFIG"
fi

# The competition as the built CLI resolved it (read back, never assumed: a
# failed follow must not print "saved (World Cup)").
bold "release-qa · competition=$(cli table Z --json 2>/dev/null | qa label) · $(cli --version 2>/dev/null)"
echo "Read every section below. Then run the release. Tripwires summarized at the end."

# ── 1. The knockout bracket (the surface that sprawled) ──────────────────────
banner "BRACKET — list + tree (en)"
run bracket
run bracket --tree

banner "BRACKET — all four locales (team names stay EN by design; labels/dates localize)"
for L in "${LANGS[@]}"; do run bracket --lang "$L"; done

banner "BRACKET — timezone threading (date must land in the CALLER's zone, not server-local)"
run bracket --tz UTC
run bracket --tz Asia/Tokyo

# ── 3. Day / score / standings surfaces ──────────────────────────────────────
banner "TODAY / LIVE (en + es spot-check)"
run today
run today --lang es
run live

banner "NEXT ($TEAM) / TABLE ($GROUP) / all tables"
run next "$TEAM"
run table "$GROUP"
run table

# ── 4. Statusline (reads the local micro-cache; may be quiet off-match) ───────
banner "STATUSLINE (prompt) / DOCTOR (reads this machine's editors)"
run prompt
run doctor

# ── 4b. The club render (see the header): after the bundle pass, unless the
# environment chose the competition. Decided from the same question the header
# asks, never from the variable.
CLUB_GATE="$(cli table Z --json 2>/dev/null | qa club)"
CLUB_FOLLOW=""; CLUB_NEXT_TEXT=""; CLUB_NEXT_JSON=""; CLUB_PT=""; CLUB_PROMPT=""; CLUB_SPAWNS=""
if [ "$CLUB_GATE" = "run" ]; then
  QA_CLUB_CONFIG="$(mktemp -d "${TMPDIR:-/tmp}/claudinho-release-qa-club.XXXXXX")"
  QA_CLUB_CACHE="$(mktemp -d "${TMPDIR:-/tmp}/claudinho-release-qa-cache.XXXXXX")"
  club follow premier-league >/dev/null 2>&1
  CLUB_FOLLOW="$(club follow --json 2>/dev/null)"
  banner "$(qa club-header <<<"$CLUB_FOLLOW")"
  crun today
  crun live
  # The club's `next`, its text and its JSON, read in English (the language its
  # validator asks core for; the flag wins over the operator's CLAUDINHO_LANG and
  # LANG): two requests, each made once and judged once.
  CLUB_NEXT_TEXT="$(club next Arsenal --lang en 2>/dev/null)"
  CLUB_NEXT_JSON="$(club next Arsenal --lang en --json 2>/dev/null)"
  printf '\033[2m$ claudinho next Arsenal --lang en   (and its --json, judged below)\033[0m\n'
  printf '%s\n\n' "$CLUB_NEXT_TEXT"
  crun table
  crun table LEAGUE
  printf '\033[2m$ claudinho table LEAGUE --lang pt\033[0m\n'
  CLUB_PT="$(club table LEAGUE --lang pt 2>/dev/null)"
  printf '%s\n\n' "$CLUB_PT"
  # The smoke's own seed, in a cache directory of its own; the preload counts the
  # refreshers `prompt` would start (and starts none).
  node "$ROOT/scripts/statusline-seed.mjs" club "$QA_CLUB_CACHE" eng.1 >/dev/null
  SPAWN_COUNT_URL="$(node -e 'process.stdout.write(require("node:url").pathToFileURL(process.argv[1]).href)' "$ROOT/scripts/spawn-count.mjs")"
  printf '\033[2m$ claudinho prompt   (a cache seeded with a live club match)\033[0m\n'
  CLUB_PROMPT="$(XDG_CACHE_HOME="$QA_CLUB_CACHE" QA_SPAWN_LOG="$QA_CLUB_CACHE/spawns.log" \
    NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--import=$SPAWN_COUNT_URL" club prompt </dev/null 2>/dev/null)"
  printf '%s\n' "$CLUB_PROMPT"
  if [ -f "$QA_CLUB_CACHE/spawns.log" ]; then
    CLUB_SPAWNS="$(wc -l <"$QA_CLUB_CACHE/spawns.log" | tr -d ' ')"
  else
    CLUB_SPAWNS=0
  fi
else
  banner "CLUB RENDER: skipped (${CLUB_GATE#skip:})"
fi

# ── 5. Tripwires — the specific bugs that shipped this cycle ──────────────────
banner "TRIPWIRES"
PASS=0; FAIL=0; SKIP=0
# The tripwires read English: their guards look for "Round of 32", the month
# abbreviations and the English disclaimer, so these renders pass --lang en (the
# flag wins over the operator's CLAUDINHO_LANG and LANG, which would otherwise
# localize the bracket and skip four tripwires as a degraded feed). The UTC and
# Asia/Tokyo renders differ only by --tz, so their comparison keeps its meaning.
BR_EN="$(cli bracket --lang en 2>/dev/null)"
BR_UTC="$(cli bracket --lang en --tz UTC 2>/dev/null)"
BR_TYO="$(cli bracket --lang en --tz Asia/Tokyo 2>/dev/null)"
TD_EN="$(cli today --lang en 2>/dev/null)"

check() { # name ; pass-condition already evaluated into $1=ok/no
  if [ "$1" = "ok" ]; then printf '  \033[32m✓ PASS\033[0m  %s\n' "$2"; PASS=$((PASS+1))
  else printf '  \033[31m✗ FAIL\033[0m  %s\n' "$2"; FAIL=$((FAIL+1)); fi
}

# If the feed is degraded/unreachable, the bracket loses its R32 structure — skip
# tripwires rather than fail a release on a transient network issue (fail-closed,
# never cache a transient error as a real result).
if ! grep -q "Round of 32" <<<"$BR_EN" || grep -qi "degraded\|feed.*down\|unreachable" <<<"$BR_EN"; then
  printf '  \033[33m⚠ SKIP\033[0m  feed degraded/unreachable — eyeball the sections above manually\n'
  SKIP=4
else
  DATE_EN="$BR_EN"; DATE_UTC="$BR_UTC"; DATE_TYO="$BR_TYO"; DATE_CHECKS=1
  # Once every tie is FT, the live output has no scheduled kickoff to exercise.
  # Fall back to one deterministic scheduled tie through the artifact about to
  # ship. CLI override mode cannot make that claim about the global install.
  if ! grep -q " vs " <<<"$BR_EN"; then
    if [ -z "${CLI:-}" ] && [ -f "$CORE_DIST" ]; then
      DATE_EN="$(synthetic_scheduled_bracket UTC)"
      DATE_UTC="$DATE_EN"
      DATE_TYO="$(synthetic_scheduled_bracket Asia/Tokyo)"
    else
      printf '  \033[33m⚠ SKIP\033[0m  bracket calendar-date check (no scheduled live tie; local core artifact unavailable)\n'
      printf '  \033[33m⚠ SKIP\033[0m  bracket timezone check (no scheduled live tie; local core artifact unavailable)\n'
      SKIP=$((SKIP+2))
      DATE_CHECKS=0
    fi
  fi
  # T1: bracket kickoffs show a CALENDAR DATE (month), not a bare weekday (0.8.4)
  # A render that printed nothing FAILS its check: it shows no month, and it is
  # no other time zone's render.
  if [ "$DATE_CHECKS" = 1 ]; then
    grep -qE "(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)" <<<"$DATE_EN" \
      && check ok  "bracket kickoffs show a calendar month (unambiguous over the 3-week span)" \
      || check no  "bracket kickoffs show a calendar month (unambiguous over the 3-week span)"
    # T2: tz is actually threaded into the rendered date/time (0.8.4 MCP miss)
    [ -n "$DATE_UTC" ] && [ -n "$DATE_TYO" ] && [ "$DATE_UTC" != "$DATE_TYO" ] \
      && check ok  "bracket output differs UTC vs Asia/Tokyo (tz threaded into rendering)" \
      || check no  "bracket output differs UTC vs Asia/Tokyo (tz threaded into rendering)"
  fi
  # T3/T4: the non-affiliation disclaimer is non-optional on every text answer (legal)
  grep -qi "not affiliated with FIFA" <<<"$BR_EN" \
    && check ok  "bracket carries the non-affiliation disclaimer" \
    || check no  "bracket carries the non-affiliation disclaimer"
  grep -qi "not affiliated with FIFA" <<<"$TD_EN" \
    && check ok  "today carries the non-affiliation disclaimer" \
    || check no  "today carries the non-affiliation disclaimer"
fi

# T5 — DETERMINISTIC, feed-independent: a knockout decided on penalties renders the
# shootout score "1(3)–1(4)". Run on a synthetic finished tie through core's
# bracket list (`formatBracketList`, which prints its score through `scoreline`)
# so this regression class is proven even when the live feed degrades to SKIP above
# — the exact gap that hid the live penalty render in one review env. (v0.8.10)
# NOTE: this renders the LOCAL repo core formatter (what's about to ship via the
# normal `pnpm -r build && pnpm release:qa` path). In `CLI=claudinho` mode you're
# testing an already-published global, whose bundled formatter we can't import —
# so SKIP rather than claim a PASS that doesn't reflect the global install.
if [ -n "${CLI:-}" ]; then
  printf '  \033[33m⚠ SKIP\033[0m  penalty render check (CLI override tests a global install; tripwire renders the local core formatter)\n'
  SKIP=$((SKIP+1))
elif [ -f "$CORE_DIST" ]; then
  PENS="$(node --input-type=module -e "
import { pathToFileURL } from 'node:url';
const { formatBracketList } = await import(pathToFileURL(process.argv[1]).href);
// A finished R32 tie, 1-1, decided by a penalty shootout, 3-4.
const match = { id:'pk', stage:'R32', kickoff:'2026-06-30T18:00:00Z', venue:'X',
  home:{code:'GER',name:'Germany',flag:'🇩🇪'}, away:{code:'PAR',name:'Paraguay',flag:'🇵🇾'},
  status:'FT', score:{home:1,away:1}, shootout:{home:3,away:4}, updatedAt:'2026-06-30T21:00:00Z' };
const view = { stages:[{ stage:'R32', label:'Round of 32', matches:[{
  match, kickoff:match.kickoff,
  home:{code:'GER',label:'Germany',flag:'🇩🇪',status:'confirmed'},
  away:{code:'PAR',label:'Paraguay',flag:'🇵🇾',status:'confirmed'}
}]}], degraded:false, standingsDegraded:false };
process.stdout.write(formatBracketList(view, { locale:'en', footer:false }));
" -- "$CORE_DIST" 2>/dev/null)"
  grep -q "1(3)–1(4)" <<<"$PENS" \
    && check ok  "penalty shootout renders 1(3)–1(4) (deterministic, feed-independent)" \
    || check no  "penalty shootout renders 1(3)–1(4) (deterministic, feed-independent)"
else
  printf '  \033[33m⚠ SKIP\033[0m  penalty render check (core dist not built — run pnpm -r build)\n'
  SKIP=$((SKIP+1))
fi

# T6 — DETERMINISTIC, feed-independent: the market gate must NOT render a cached
# signal against a degraded knockout placeholder. Market signals are cached by
# match id but display labels come from the CURRENT fixture, so when the feed
# degrades and a KO slot falls back to the bundle's 🏳️ placeholder (same id), a
# cached MEX/ECU signal could print "Group A Winner 43% · …". `marketSignalRendersFor`
# (matchId + mapsCleanly) is the chokepoint; assert it suppresses the mismatch
# and still passes the resolved fixture (positive control). (v0.8.12 review P1.)
if [ -n "${CLI:-}" ]; then
  printf '  \033[33m⚠ SKIP\033[0m  market-gate degraded check (CLI override tests a global install; tripwire imports the local core)\n'
  SKIP=$((SKIP+1))
elif [ -f "$CORE_DIST" ]; then
  GATE="$(node --input-type=module -e "
import { pathToFileURL } from 'node:url';
const { marketSignalRendersFor, buildMarketSignal, normalizeOutcomes } = await import(pathToFileURL(process.argv[1]).href);
const resolved = { id:'760901', stage:'R32', kickoff:'2026-06-30T18:00Z', venue:'X',
  home:{code:'MEX',name:'Mexico',flag:'🇲🇽'}, away:{code:'ECU',name:'Ecuador',flag:'🇪🇨'},
  status:'SCHEDULED', updatedAt:'2026-06-30T00:00Z' };
const sig = buildMarketSignal({ match: resolved, source:'fake', asOf:'2026-06-30T11:55Z',
  outcomes: normalizeOutcomes([{kind:'home',teamCode:'MEX',label:'Mexico',probability:0.45},
    {kind:'draw',label:'Draw',probability:0.32},{kind:'away',teamCode:'ECU',label:'Ecuador',probability:0.23}]),
  now: new Date('2026-06-30T11:55Z') });
const placeholder = { ...resolved, home:{code:'2A',name:'Group A 2nd Place',flag:'🏳️'},
  away:{code:'2B',name:'Group B 2nd Place',flag:'🏳️'} };
const ok = marketSignalRendersFor(resolved, sig) === true && marketSignalRendersFor(placeholder, sig) === false;
process.stdout.write(ok ? 'GATE-OK' : 'GATE-LEAK');
" -- "$CORE_DIST" 2>/dev/null)"
  [ "$GATE" = "GATE-OK" ] \
    && check ok  "market gate suppresses a cached signal on a degraded placeholder (deterministic)" \
    || check no  "market gate suppresses a cached signal on a degraded placeholder (deterministic)"
else
  printf '  \033[33m⚠ SKIP\033[0m  market-gate degraded check (core dist not built — run pnpm -r build)\n'
  SKIP=$((SKIP+1))
fi

# T7 — DETERMINISTIC, feed-independent: a fixture whose Polymarket token differs
# from its FIFA code (e.g. DR Congo COD→cdr) must still resolve — Polymarket uses
# its own abbreviations in BOTH the event slug and each outcome market's slug. The
# provider gets a fake feed serving the event ONLY at the aliased slug with a `cdr`
# away leg, so a signal proves the POLYMARKET_TOKEN alias drives both the slug
# derivation and pickMarket (regression for the missing-market bug). (v0.8.17)
if [ -n "${CLI:-}" ]; then
  printf '  \033[33m⚠ SKIP\033[0m  market alias check (CLI override tests a global install; tripwire imports the local core)\n'
  SKIP=$((SKIP+1))
elif [ -f "$CORE_DIST" ]; then
  ALIAS="$(node --input-type=module -e "
import { pathToFileURL } from 'node:url';
const { PolymarketProvider } = await import(pathToFileURL(process.argv[1]).href);
const mkt = (slug, title, yes) => ({ id:slug, slug, groupItemTitle:title, sportsMarketType:'moneyline',
  outcomes:JSON.stringify(['Yes','No']), outcomePrices:JSON.stringify([String(yes),String(1-yes)]),
  active:true, closed:false, updatedAt:'2026-07-01T11:55Z' });
const ev = { id:'ev', slug:'fifwc-eng-cdr-2026-07-01', title:'England vs. DR Congo',
  startTime:'2026-07-01T16:00:00Z', active:true, closed:false, seriesSlug:'soccer-fifwc',
  sport:{sport:'fifwc'}, updatedAt:'2026-07-01T11:55Z',
  markets:[ mkt('x-eng','England',0.76), mkt('x-draw','Draw (England vs. DR Congo)',0.18), mkt('x-cdr','DR Congo',0.05) ] };
const fetchImpl = async (url) => ({ ok:true, status:200, statusText:'OK',
  json: async () => (decodeURIComponent(new URL(String(url)).pathname.split('/events/slug/')[1] ?? '')==='fifwc-eng-cdr-2026-07-01' ? ev : null) });
const p = new PolymarketProvider({ fetchImpl, now:new Date('2026-07-01T12:00Z') });
const sig = await p.findSignal({ id:'760495', stage:'R32', kickoff:'2026-07-01T16:00Z', venue:'X',
  home:{code:'ENG',name:'England',flag:'🏴'}, away:{code:'COD',name:'DR Congo',flag:'🇨🇩'},
  status:'SCHEDULED', updatedAt:'2026-07-01T00:00Z' });
const away = sig && sig.outcomes.find((o) => o.kind==='away');
process.stdout.write(sig && away && away.teamCode==='COD' ? 'ALIAS-OK' : 'ALIAS-MISS');
" -- "$CORE_DIST" 2>/dev/null)"
  [ "$ALIAS" = "ALIAS-OK" ] \
    && check ok  "market resolves a Polymarket team-code alias (COD→cdr, deterministic)" \
    || check no  "market resolves a Polymarket team-code alias (COD→cdr, deterministic)"
else
  printf '  \033[33m⚠ SKIP\033[0m  market alias check (core dist not built — run pnpm -r build)\n'
  SKIP=$((SKIP+1))
fi

# T8 — bundle↔live drift: every fixture ESPN serves in a ±1-day window must exist
# in the bundled schedule under the SAME id, with a kickoff within 12h. The live
# overlay is id-keyed, so an ESPN renumber/reschedule silently divorces static
# from live (missed overlays, stale kickoff/venue) with no crash — regenerate the
# schedule if this trips. SKIPs when the feed is unreachable/empty (a network
# blip must never block a release) or when the competition the CLI RESOLVED is
# not the bundled one (the bundle is the World Cup's; an alias such as
# `world-cup`, or nothing set, is the World Cup). A competition the script could
# not resolve, and a verdict it cannot read, FAIL: a broken check never reports
# itself as a quiet day.
if [ -n "${CLI:-}" ]; then
  printf '  \033[33m⚠ SKIP\033[0m  bundle↔live drift check (CLI override tests a global install; tripwire imports the local core)\n'
  SKIP=$((SKIP+1))
elif [ ! -f "$CORE_DIST" ]; then
  printf '  \033[33m⚠ SKIP\033[0m  bundle↔live drift check (core dist not built — run pnpm -r build)\n'
  SKIP=$((SKIP+1))
else
  # The selection the built CLI resolved: `table Z --json` carries
  # `competition.slug` on every competition (on the World Cup it answers with no
  # request: there is no group Z), and a refused value prints nothing.
  RESOLVED="$(cli table Z --json 2>/dev/null | qa slug)"
  GATE="$(qa gate "$RESOLVED")"
  case "$GATE" in
    run)
      DRIFT="$(node --input-type=module -e "
import { pathToFileURL } from 'node:url';
const { allFixtures, makeAdapter } = await import(pathToFileURL(process.argv[1]).href);
const bundled = new Map(allFixtures().map((f) => [f.id, f]));
// The competition the CLI resolved, which the gate found to be the bundled one.
const adapter = makeAdapter('espn', { competition: process.argv[2] });
const day = (d) => d.toISOString().slice(0, 10);
const now = Date.now();
try {
  const served = [];
  for (const off of [-1, 0, 1]) {
    served.push(...(await adapter.fetchByDate(day(new Date(now + off * 864e5)))));
  }
  if (!served.length) { process.stdout.write('DRIFT-SKIP'); process.exit(0); }
  const missing = served.filter((m) => !bundled.has(m.id)).map((m) => 'missing:' + m.id);
  const shifted = served.filter((m) => {
    const b = bundled.get(m.id);
    return b && Math.abs(Date.parse(b.kickoff) - Date.parse(m.kickoff)) > 12 * 3600e3;
  }).map((m) => 'shifted:' + m.id);
  process.stdout.write(missing.length || shifted.length
    ? 'DRIFT-FAIL ' + [...missing, ...shifted].join(',')
    : 'DRIFT-OK ' + served.length);
} catch { process.stdout.write('DRIFT-SKIP'); }
" -- "$CORE_DIST" "$RESOLVED" 2>/dev/null)"
      VERDICT="$(printf '%s' "$DRIFT" | qa verdict)"
      case "$VERDICT" in
        ok:*)
          check ok "bundle↔live: every live-served fixture id is in the bundle, kickoff within 12h (${VERDICT#ok:} fixtures)" ;;
        fail:*)
          check no "bundle↔live drift: ${VERDICT#fail:} — regenerate the schedule (pnpm -F @claudinho/core gen:schedule)" ;;
        skip:*)
          printf '  \033[33m⚠ SKIP\033[0m  bundle↔live drift check (%s)\n' "${VERDICT#skip:}"
          SKIP=$((SKIP+1)) ;;
        *)
          # No verdict at all: the check itself did not run (an import or call
          # that threw before the fetch). That is a broken tripwire, not a quiet
          # feed — it used to fall through to SKIP, which is how a stale call in
          # this very script went unnoticed.
          check no "bundle↔live drift check did not run (script error; run its node block by hand to see it)" ;;
      esac ;;
    skip:*)
      printf '  \033[33m⚠ SKIP\033[0m  bundle↔live drift check (%s)\n' "${GATE#skip:}"
      SKIP=$((SKIP+1)) ;;
    fail:*)
      check no "bundle↔live drift check: ${GATE#fail:}" ;;
    *)
      check no "bundle↔live drift check: the competition gate gave no answer" ;;
  esac
fi

# C1-C4 — the club render (section 4b): what the club config followed, the
# club's `next` (a render, a VALID between-editions render, or an outage reported
# as one: its JSON says what it answered, its text must say so, each read once)
# and its disclaimer, the Portuguese "Time" column, and the seeded prompt (the
# seeded club match rendered, no refresher started). Counted into the same tally;
# skipped as one when the club render was.
case "$CLUB_GATE" in
  run)
    V="$(qa club-followed <<<"$CLUB_FOLLOW")"
    [ "$V" = "ok" ] \
      && check ok  "club render: the second config directory follows the Premier League" \
      || check no  "club render: ${V#fail:}"
    V="$(qa next "$CLUB_NEXT_TEXT" <<<"$CLUB_NEXT_JSON")"
    case "$V" in
      ok:*)      check ok "club render: next Arsenal rendered (${V#ok:})" ;;
      between:*) check ok "club render: between editions is a valid render (${V#between:})" ;;
      outage:*)  printf '  \033[33m⚠ SKIP\033[0m  club render: outage (%s); a populated answer is not proven\n' "${V#outage:}"
                 SKIP=$((SKIP+1)) ;;
      *)         check no "club render: ${V#*:}" ;;
    esac
    V="$(qa next-disclaimer <<<"$CLUB_NEXT_TEXT")"
    [ "$V" = "ok" ] \
      && check ok  "club render: next Arsenal carries the one disclaimer" \
      || check no  "club render: ${V#fail:}"
    V="$(qa pt-table <<<"$CLUB_PT")"
    case "$V" in
      ok:*)   check ok "club render: the Portuguese table's team column says Time" ;;
      skip:*) printf '  \033[33m⚠ SKIP\033[0m  club render: the Portuguese column (%s)\n' "${V#skip:}"
              SKIP=$((SKIP+1)) ;;
      *)      check no "club render: the Portuguese table (${V#*:})" ;;
    esac
    V="$(qa prompt "$CLUB_SPAWNS" <<<"$CLUB_PROMPT")"
    case "$V" in
      ok:*) check ok "club render: the seeded prompt renders the club match and starts no refresher (${V#ok:})" ;;
      *)    check no "club render: the seeded prompt (${V#*:})" ;;
    esac ;;
  skip:*)
    printf '  \033[33m⚠ SKIP\033[0m  club render (%s)\n' "${CLUB_GATE#skip:}"
    SKIP=$((SKIP+1)) ;;
  *) check no "club render: the gate gave no answer" ;;
esac

echo
bold "tripwires: $PASS passed · $FAIL failed · $SKIP skipped"
echo "NOTE: this covers CLI rendering. MCP arg-threading (tz/lang on get_bracket"
echo "et al.) is guarded by packages/mcp/test/tools.test.ts — keep that green too."
[ "$FAIL" -eq 0 ]
