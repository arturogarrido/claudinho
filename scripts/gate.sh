#!/usr/bin/env bash
#
# gate.sh — CI's gating list, run locally, every step printing a verdict, and a
# commit only when every step printed ok, or, with --allow-offline-audit, when
# the audit alone was skipped offline (the commit line says so and the exit
# stays nonzero).
#
# Why this exists: a gate typed by hand as `a && b && c | tail` stops at the
# first failure (so the later checks say nothing), prints nothing when a step
# fails, and takes its status from the LAST command of a pipe: a failing step
# read through `tail` reports success. Here every step runs whatever the others
# did, prints `<name> ok (Ns)` or `<name> FAIL (Ns)` from the command's OWN exit
# status (saved before any tail of its log is printed), and a FAIL line carries
# the last 20 lines of that step's log under it.
#
# The steps, in CI's order (`--list` prints them; a test reads ci.yml and fails
# on a gating step that is neither one of these nor a named exclusion):
#   build             pnpm -r build
#   typecheck         pnpm -r typecheck
#   test              pnpm -r test
#   lint              pnpm lint
#   stdio-smoke       pnpm -F @claudinho/mcp smoke:stdio
#   pack              node scripts/check-pack.mjs
#   statusline-smoke  node scripts/smoke-statusline.mjs
#   codex-footer-smoke node scripts/codex-footer/smoke.mjs
#   audit             pnpm audit --prod
#   qa-syntax         bash -n scripts/release-qa.sh
#   diff-check        git diff --check <base>
# It does not run `pnpm release:qa` and asks no live feed (its one network
# request is the audit's, to the npm registry), and it does not replace CI's
# Node 22 floor, Windows and macOS jobs: the push watch (scripts/push-and-watch.sh)
# reads those on the pushed SHA.
#
# The audit step asks the registry. When it fails and its log carries a
# registry-unreachable signature (ENOTFOUND, ECONNREFUSED, ETIMEDOUT, EAI_AGAIN,
# "fetch failed", getaddrinfo) and no "N vulnerabilities found" line, its line
# is `audit SKIP (offline) (Ns)`: not a pass. Any other failure is FAIL.
#
# Usage:
#   scripts/gate.sh                          # every step
#   scripts/gate.sh --only build,test        # that subset, in the gate's order; never commits
#   scripts/gate.sh --list                   # <name><TAB><command> per step; runs nothing
#   scripts/gate.sh --base main              # the diff-check base (default origin/main)
#   scripts/gate.sh --commit <message-file> [--allow-offline-audit]
#
# --commit <message-file> commits what is STAGED, with no `git add`, only when
# every step printed ok, or, with --allow-offline-audit, when the audit alone was
# skipped offline (the commit line says so and the exit stays nonzero). The gate
# makes plain single-parent commits only. Before any step it refuses when a
# tracked file differs between the working tree and the index (`git diff
# --quiet`), when an untracked, not ignored file exists (the checks would read
# what no commit carries), when nothing is staged, and when a git operation is in
# progress: a merge, a cherry-pick or a revert (`git rev-parse --verify --quiet`
# answers MERGE_HEAD, CHERRY_PICK_HEAD or REVERT_HEAD), a rebase (the
# rebase-merge or rebase-apply directory at `git rev-parse --git-path`), a
# cherry-pick or revert sequence (the sequencer directory there, which a
# sequence of several commits keeps between them, also once CHERRY_PICK_HEAD or
# REVERT_HEAD is gone) or a bisect (BISECT_LOG there): finish it or abort it
# first. It records the index's tree (`git write-tree`) and HEAD (`git rev-parse
# --verify HEAD`), and after the steps asks the same questions again: a working
# tree, an untracked list or an index that changed during the gate, or an
# operation started during it, refuses the commit. A FAIL refuses whatever the
# flags; the audit's SKIP refuses unless --allow-offline-audit. --only with
# --commit is refused before any step.
# The commit is the tree recorded before the steps, never the index as it is at
# the end: `git commit-tree <tree> -p <HEAD> -F <message-file>`, then `git
# update-ref HEAD <new> <HEAD>`, which moves HEAD only if it is still the HEAD
# recorded before the steps (a HEAD moved during the gate fails the commit). It
# is not `git commit`: no commit hook runs, and the message file is taken
# verbatim (no comment stripping, no template, no editor). A failed commit-tree
# or update-ref is `commit FAIL` and exit 1.
#
# Environment:
#   GATE_LOG_DIR  the directory under which each run makes its own log directory
#                 (`mktemp -d`, run.XXXXXX, private to its owner), named in the
#                 summary (default $TMPDIR/claudinho-gate); a file beside it, an
#                 older run's log, is never read as this run's
#   GATE_ROOT     the repository root to run in (default: this script's parent
#                 directory); a test seam
#
# Exit code: 0 when every step printed ok (and the commit, when asked, was made);
# 1 on any FAIL or SKIP (a commit made with --allow-offline-audit included), or a
# refused or failed commit; 2 on a usage error or a log directory that cannot be
# made.

set -u

STEPS="build typecheck test lint stdio-smoke pack statusline-smoke codex-footer-smoke audit qa-syntax diff-check"
BASE="origin/main"
ONLY=""
ONLY_GIVEN=0
LIST=0
COMMIT=0
COMMIT_MSG=""
ALLOW_OFFLINE_AUDIT=0

usage() {
  sed -n '/^# Usage:/,/^# --commit/p' "$0" | sed -e '$d' -e 's/^# \{0,1\}//'
}
usage_error() {
  echo "gate: $1" >&2
  usage >&2
  exit 2
}

while [ $# -gt 0 ]; do
  case "$1" in
    --list) LIST=1 ;;
    --only)
      [ $# -ge 2 ] || usage_error "--only needs a comma-separated list of steps"
      ONLY=$2; ONLY_GIVEN=1; shift ;;
    --only=*) ONLY=${1#--only=}; ONLY_GIVEN=1 ;;
    --base)
      [ $# -ge 2 ] || usage_error "--base needs a ref"
      BASE=$2; shift ;;
    --base=*) BASE=${1#--base=} ;;
    --commit)
      [ $# -ge 2 ] || usage_error "--commit needs a message file"
      COMMIT=1; COMMIT_MSG=$2; shift ;;
    --commit=*) COMMIT=1; COMMIT_MSG=${1#--commit=} ;;
    --allow-offline-audit) ALLOW_OFFLINE_AUDIT=1 ;;
    -h|--help) usage; exit 0 ;;
    *) usage_error "unknown argument: $1" ;;
  esac
  shift
done

# The base is spliced into the diff-check command that --list prints and the
# step runs, so it is held to a ref's characters.
case "$BASE" in
  ''|-*|*[!A-Za-z0-9._/@^~-]*) usage_error "--base: not a ref this script accepts: '$BASE'" ;;
esac

# The one table of commands: what --list prints is exactly what a step runs.
step_command() {
  case "$1" in
    build) echo "pnpm -r build" ;;
    typecheck) echo "pnpm -r typecheck" ;;
    test) echo "pnpm -r test" ;;
    lint) echo "pnpm lint" ;;
    stdio-smoke) echo "pnpm -F @claudinho/mcp smoke:stdio" ;;
    pack) echo "node scripts/check-pack.mjs" ;;
    statusline-smoke) echo "node scripts/smoke-statusline.mjs" ;;
    codex-footer-smoke) echo "node scripts/codex-footer/smoke.mjs" ;;
    audit) echo "pnpm audit --prod" ;;
    qa-syntax) echo "bash -n scripts/release-qa.sh" ;;
    diff-check) echo "git diff --check $BASE" ;;
  esac
}

if [ "$LIST" -eq 1 ]; then
  for name in $STEPS; do printf '%s\t%s\n' "$name" "$(step_command "$name")"; done
  exit 0
fi

if [ "$ONLY_GIVEN" -eq 1 ]; then
  [ -n "$ONLY" ] || usage_error "--only needs at least one step"
  old_ifs=$IFS; IFS=,
  for name in $ONLY; do
    case " $STEPS " in
      *" $name "*) ;;
      *) IFS=$old_ifs; usage_error "--only: unknown step '$name' (steps: $STEPS)" ;;
    esac
  done
  IFS=$old_ifs
fi

# Refusals before any step: nothing below has run yet.
refuse_early() {
  echo "commit REFUSED ($1)"
  echo "gate: refused before any step; nothing ran"
  exit 1
}

if [ "$COMMIT" -eq 1 ] && [ "$ONLY_GIVEN" -eq 1 ]; then
  refuse_early "--only never commits"
fi

if [ "$COMMIT" -eq 1 ]; then
  # The message file is named relative to where the gate was called from.
  case "$COMMIT_MSG" in
    /*) ;;
    *) COMMIT_MSG="$PWD/$COMMIT_MSG" ;;
  esac
  [ -f "$COMMIT_MSG" ] && [ -s "$COMMIT_MSG" ] || refuse_early "no commit message in $COMMIT_MSG"
fi

ROOT="${GATE_ROOT:-}"
if [ -z "$ROOT" ]; then
  ROOT="$(cd "$(dirname "$0")/.." && pwd)" || { echo "gate: cannot find the repository root" >&2; exit 2; }
fi
cd "$ROOT" || { echo "gate: cannot enter $ROOT" >&2; exit 2; }

tmp_base=${TMPDIR:-/tmp}
LOG_BASE="${GATE_LOG_DIR:-${tmp_base%/}/claudinho-gate}"
mkdir -p "$LOG_BASE" || { echo "gate: cannot create the log directory $LOG_BASE" >&2; exit 2; }

# The working tree's three answers. Each function prints its answer and returns
# nonzero when git itself failed (an answer the gate cannot read is no answer).
unstaged_answer() {
  git diff --quiet
  local rc=$?
  case $rc in
    0) echo "none" ;;
    1) echo "changed" ;;
    *) echo "git diff --quiet failed (exit $rc)"; return 1 ;;
  esac
}
untracked_answer() {
  local out rc line list="" count=0
  out=$(git status --porcelain --untracked-files=normal)
  rc=$?
  if [ $rc -ne 0 ]; then echo "git status --porcelain failed (exit $rc)"; return 1; fi
  while IFS= read -r line; do
    case "$line" in
      '?? '*)
        count=$((count + 1))
        if [ $count -le 5 ]; then list="${list:+$list, }${line:3}"; fi ;;
    esac
  done <<EOF
$out
EOF
  if [ $count -gt 5 ]; then list="$list and $((count - 5)) more"; fi
  echo "$list"
}
tree_answer() {
  local out rc
  out=$(git write-tree)
  rc=$?
  if [ $rc -ne 0 ] || [ -z "$out" ]; then echo "git write-tree failed (exit $rc)"; return 1; fi
  echo "$out"
}

# The git operation in progress, by name (merge, cherry-pick, revert, rebase,
# cherry-pick or revert sequence, bisect), or nothing when none is: the commit
# below is a plain single-parent commit-tree, which would drop a merge's second
# parent and step outside a rebase's, a cherry-pick's, a revert's, a sequence's
# or a bisect's run. A sequence (`git cherry-pick A B C`, `git revert A B`)
# keeps its sequencer directory between its commits, also once CHERRY_PICK_HEAD or
# REVERT_HEAD is gone.
operation_answer() {
  local ref op rc dir path
  for ref in MERGE_HEAD:merge CHERRY_PICK_HEAD:cherry-pick REVERT_HEAD:revert; do
    op=${ref#*:}; ref=${ref%%:*}
    git rev-parse --verify --quiet "$ref" >/dev/null
    rc=$?
    case $rc in
      0) echo "$op"; return 0 ;;
      1) ;;
      *) echo "git rev-parse --verify --quiet $ref failed (exit $rc)"; return 1 ;;
    esac
  done
  for dir in rebase-merge rebase-apply sequencer BISECT_LOG; do
    path=$(git rev-parse --git-path "$dir")
    rc=$?
    if [ $rc -ne 0 ] || [ -z "$path" ]; then echo "git rev-parse --git-path $dir failed (exit $rc)"; return 1; fi
    case $dir in
      BISECT_LOG) if [ -e "$path" ]; then echo "bisect"; return 0; fi ;;
      sequencer) if [ -d "$path" ]; then echo "cherry-pick or revert sequence"; return 0; fi ;;
      *) if [ -d "$path" ]; then echo "rebase"; return 0; fi ;;
    esac
  done
  echo ""
}

TREE_BEFORE=""
HEAD0=""
if [ "$COMMIT" -eq 1 ]; then
  answer=$(unstaged_answer) || refuse_early "$answer"
  [ "$answer" = "none" ] || refuse_early "unstaged changes: git diff --quiet reports a tracked file that differs from the index; stage it or stash it"
  answer=$(untracked_answer) || refuse_early "$answer"
  [ -z "$answer" ] || refuse_early "untracked files: $answer"
  git diff --cached --quiet
  rc=$?
  case $rc in
    0) refuse_early "nothing staged: git diff --cached --quiet reports no change to commit" ;;
    1) ;;
    *) refuse_early "git diff --cached --quiet failed (exit $rc)" ;;
  esac
  answer=$(operation_answer) || refuse_early "$answer"
  [ -z "$answer" ] || refuse_early "a $answer is in progress: finish it or abort it first; the gate makes plain commits only"
  TREE_BEFORE=$(tree_answer) || refuse_early "$TREE_BEFORE"
  # The parent of the commit, read now: the commit moves HEAD only from here.
  HEAD0=$(git rev-parse --verify --quiet HEAD) || HEAD0=""
  [ -n "$HEAD0" ] || refuse_early "no HEAD commit to build on"
fi

# This run's own log directory, made fresh (mode 0700 by mktemp): a log another
# run wrote, or an older one beside it, is never read as this run's.
LOG_DIR=$(mktemp -d "${LOG_BASE%/}/run.XXXXXX") || LOG_DIR=""
[ -n "$LOG_DIR" ] && [ -d "$LOG_DIR" ] || { echo "gate: cannot create a log directory under $LOG_BASE" >&2; exit 2; }

# A failed audit is offline only by a named signature, and never when the
# registry answered with findings.
audit_offline() {
  grep -E -q 'ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|fetch failed|getaddrinfo' "$1" &&
    ! grep -E -q '[0-9]+ vulnerabilit(y|ies) found' "$1"
}

N_OK=0
N_FAIL=0
N_SKIP=0
FAILED=""
SKIPPED=""
GATE_START=$SECONDS

for name in $STEPS; do
  if [ "$ONLY_GIVEN" -eq 1 ]; then
    case ",$ONLY," in
      *",$name,"*) ;;
      *) continue ;;
    esac
  fi
  cmd=$(step_command "$name")
  log="$LOG_DIR/$name.log"
  started=$SECONDS
  # The status is the command's own, saved here, before anything prints its log.
  ( eval "$cmd" ) >"$log" 2>&1 </dev/null
  rc=$?
  took=$((SECONDS - started))
  if [ $rc -eq 0 ]; then
    N_OK=$((N_OK + 1))
    printf '%s ok (%ss)\n' "$name" "$took"
    continue
  fi
  if [ "$name" = "audit" ] && audit_offline "$log"; then
    N_SKIP=$((N_SKIP + 1))
    SKIPPED="${SKIPPED:+$SKIPPED, }$name"
    printf '%s SKIP (offline) (%ss)\n' "$name" "$took"
  else
    N_FAIL=$((N_FAIL + 1))
    FAILED="${FAILED:+$FAILED, }$name"
    printf '%s FAIL (%ss)\n' "$name" "$took"
  fi
  echo "    exit $rc: $cmd; the last 20 lines of $log:"
  tail -n 20 "$log" | sed 's/^/    | /'
done

COMMIT_STATE="not asked"
if [ "$COMMIT" -eq 1 ]; then
  reason=""
  if [ $N_FAIL -gt 0 ]; then
    echo "commit REFUSED ($N_FAIL step(s) FAIL: $FAILED)"
    COMMIT_STATE="refused"
  else
    # The same questions as before the steps: what the steps saw is what would
    # be committed only if none of the answers moved.
    answer=$(unstaged_answer)
    if [ $? -ne 0 ]; then reason="$answer"
    elif [ "$answer" != "none" ]; then reason="git diff --quiet now reports a tracked file that differs from the index"
    fi
    if [ -z "$reason" ]; then
      answer=$(untracked_answer)
      if [ $? -ne 0 ]; then reason="$answer"
      elif [ -n "$answer" ]; then reason="untracked files: $answer"
      fi
    fi
    if [ -z "$reason" ]; then
      answer=$(tree_answer)
      if [ $? -ne 0 ]; then reason="$answer"
      elif [ "$answer" != "$TREE_BEFORE" ]; then reason="git write-tree was $TREE_BEFORE, now $answer"
      fi
    fi
    if [ -z "$reason" ]; then
      answer=$(operation_answer)
      if [ $? -ne 0 ]; then reason="$answer"
      elif [ -n "$answer" ]; then reason="a $answer is in progress"
      fi
    fi
    if [ -n "$reason" ]; then
      echo "commit REFUSED (the tree changed during the gate: $reason)"
      COMMIT_STATE="refused"
    elif [ $N_SKIP -gt 0 ] && [ "$ALLOW_OFFLINE_AUDIT" -ne 1 ]; then
      echo "commit REFUSED (audit skipped offline; --allow-offline-audit to commit anyway)"
      COMMIT_STATE="refused"
    else
      # The commit is the tree the steps validated, on the HEAD recorded before
      # them: an index staged after the comparison cannot reach it, and a HEAD
      # moved during the gate refuses the compare-and-swap.
      new=$(git commit-tree "$TREE_BEFORE" -p "$HEAD0" -F "$COMMIT_MSG")
      rc=$?
      if [ $rc -ne 0 ] || [ -z "$new" ]; then
        echo "commit FAIL (git commit-tree exit $rc)"
        COMMIT_STATE="failed"
      else
        git update-ref -m "gate: commit" HEAD "$new" "$HEAD0"
        rc=$?
        if [ $rc -ne 0 ]; then
          echo "commit FAIL (git update-ref exit $rc: HEAD is no longer $HEAD0, or the ref could not be written)"
          COMMIT_STATE="failed"
        else
          if [ $N_SKIP -gt 0 ]; then
            echo "commit ok (--allow-offline-audit: the audit step was skipped offline, not verified)"
            COMMIT_STATE="made with --allow-offline-audit"
          else
            echo "commit ok"
            COMMIT_STATE="made"
          fi
          echo "committed $new (tree $TREE_BEFORE, parent $HEAD0)"
        fi
      fi
    fi
  fi
fi

TOTAL=$((SECONDS - GATE_START))
summary="gate: $N_OK ok, $N_FAIL FAIL${FAILED:+ ($FAILED)}, $N_SKIP SKIP${SKIPPED:+ ($SKIPPED)} in ${TOTAL}s; logs in $LOG_DIR"
if [ "$COMMIT" -eq 1 ]; then summary="$summary; commit $COMMIT_STATE"; fi
echo "$summary"

if [ $N_FAIL -gt 0 ] || [ $N_SKIP -gt 0 ]; then exit 1; fi
case "$COMMIT_STATE" in
  refused|failed) exit 1 ;;
esac
exit 0
