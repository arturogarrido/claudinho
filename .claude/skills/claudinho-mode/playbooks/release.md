# Playbook: release

The version bump, the gate, the live pass, and the watch of the publish. The tag and the
approval on npm are the maintainer's. An agent pushes the tag only when the maintainer told it to, for that release
(step 9), and never approves or publishes on npm.

## Steps

0. The release branch and its own worktree, never the main checkout: `git worktree add -b <branch> <path> main`;
   every later step runs in `<path>`. Then `pnpm install --frozen-lockfile` in `<path>`, before anything is built,
   tested or gated there (a worktree git just made has no `node_modules`).
1. The batch: what is on main since the last tag, which of it is user-facing and which MCP-affecting (a tool's shape
   or description). A hotfix is live data correctness only (AGENTS.md "Release cadence").
2. The version bump on the release branch, in the three `package.json` files (`packages/cli/package.json`,
   `packages/mcp/package.json`, `packages/core/package.json`) and `packages/mcp/server.json` (AGENTS.md
   "Releasing"); the guard `server.test.ts` fails on a drift.
3. Run the gate below and read it step by step.
4. `pnpm release:qa` after the build, read whole: every section, both timezones, the four locales, the club pass, the
   tripwires. A SKIP is not a pass; a feed outage is reported as one.
5. For an MCP-affecting release: the base and head `tools/list` compared (CONTRIBUTING.md "Comparing MCP tool
   contracts").
6. Commit with the trailer. The first push is a plain `git push -u origin <branch>`; then
   `gh pr create --base main --head <branch> --title "<subject>" --body-file <file>` (the body ends with the
   trailers of the agents whose commits the branch carries and the generated-with line the coding client asks for);
   then the push line below, which pushes nothing (the remote already has the head) and reads CI per job on it.
7. Before the merge is recommended: the review its tier requires (AGENTS.md "Reviewing PRs"). A release PR is T1
   (its version bumps change package contents), and T2 when it also changes `.github/workflows/publish.yml` or the
   tag step. The rounds (`.claude/skills/claudinho-mode/playbooks/review-round.md`, then
   `.claude/skills/claudinho-mode/playbooks/confirmation-round.md`) as the tier asks, at most 3, and the review
   ledger's merge check passing, with the confirmed SHA held.
8. The merge is the maintainer's: `gh pr view <n> --json headRefOid` read against the held SHA (a different head
   goes back to the confirmation round), then `gh pr merge <n> --squash --match-head-commit <held sha>`.
9. The tag is the maintainer's, on the commit step 8's squash made on `main`, never on the release branch's head
   (a bare `git tag vX.Y.Z` tags `HEAD`, the branch's commit in this worktree; the squash commit is absent here
   until a fetch), pushed by them, or by the agent when they told it to push the tag, as AGENTS.md "Releasing" step 3 gives it:

   ```bash
   git fetch origin +refs/heads/main:refs/remotes/origin/main &&
     sha=$(gh pr view <n> --json mergeCommit --jq .mergeCommit.oid) &&
     git merge-base --is-ancestor "$sha" refs/remotes/origin/main &&
     git tag vX.Y.Z "$sha" && git push origin refs/tags/vX.Y.Z:refs/tags/vX.Y.Z
   ```

   The fetch names its refspec, so it refreshes `origin/main` whatever the clone's `remote.origin.fetch` holds. The
   push names both sides of its refspec, so a `remote.origin.push` mapping cannot send the tag to another name or
   force it there. Each command runs only when the one before it succeeded. When the chain stops before `git tag`
   (the fetch or `gh` failed, the PR is not merged, or `main` does not hold its merge commit), nothing is tagged:
   check that `gh pr view <n> --json state` says `MERGED`, then run the block again. When `git tag` or the push
   fails, stop: this step never deletes or moves a tag on `origin`; read the tags as `guides/releasing.md` gives it
   under "When the tag step stops at `git tag` or the push" (three reads, then one case of five), and do only what
   its case says. `publish.yml` runs on a `v*` tag push alone; it first fails on a commit `main` does not contain (a
   tag on the branch's head publishes nothing), then on a ref that is not a `refs/tags/v*` tag, then on a version
   tag that is not every package's version, all before the install, then gates on build, typecheck, test and lint,
   all in its `build` job. A failed run is retried on the same
   tag with `gh run rerun <id> --failed`; when `publish` failed, only after the maintainer rejected every staged version
   of the release on npm (the guide's "When the `publish` job fails"). The build's artifact is kept 7 days: after them a re-run that does not
   include `build` fails at the download, and `gh run rerun <id>` (all jobs) rebuilds it. GitHub re-runs a run for 30
   days after it first ran and at most 50 times; past either, stop and ask the maintainer. Then watch the publish workflow on the tag
   (`.github/workflows/publish.yml`): its four jobs, `build`, `publish` (it stages the three versions on
   npm), `release` (it waits up to an hour for the maintainer to approve them on npmjs.com, Staged Packages, with
   2FA) and `mcp-registry`, the run found with
   `gh run list --workflow publish.yml` and read per job with `gh run view <id> --json jobs`; the npm versions with
   their provenance, the GitHub Release and the Registry record checked afterwards. The `release` environment and npm's
   trusted publishers are set as `guides/releasing.md` gives them, in its release-day checklist (steps 1 to 3 once, in
   their order; step 4 is the approval). When `publish` is green, tell the maintainer to approve what the run's
   summary lists with a SHASUM (nothing, when it says so). The approval is the maintainer's alone: an agent never gives it.
10. The maintainer's machine on the new version: `guides/releasing.md` step 4, as written there (the CLI with the
    installer that owns the `claudinho` that runs, the plugin with its read-back on `main`'s version and a reload,
    the MCP server's installed copies if any), each installed version read back with the command step 4 names. None
    of it updates by default.

## Gate

```
bash scripts/gate.sh
```

Every step's verdict read on the bumped tree; the gate does not run `pnpm release:qa` (step 4) and does not replace
CI's Node 22 floor, Windows and macOS jobs (the push watch).

## Push

```
bash scripts/push-and-watch.sh <branch>
```

The release branch's first push is a plain `git push -u origin <branch>` (CI runs on pull requests and on main
alone: before the pull request there is no run, and the watch would poll for one until its deadline), then
`gh pr create --base main --head <branch> --title "<subject>" --body-file <file>`, then this line, which reads the
head's CI per job; every later push is this line.

## Evidence

- The gate's log directory, the `pnpm release:qa` output with its counts, the `tools/list` comparison, the publish
  run's per-job result, the npm, Release and Registry checks, the held SHA and the merge commit, and the CLI and
  plugin versions read back on the maintainer's machine.
- The release commit ends with `Co-Authored-By: <Agent> (<Model>) <agent-no-reply-email>`, the model actually in use.
- Kept privately, by role: the release log entry in the private procedure.

## Reply

A status ends Running, Blocked on you (the tag, the approval on npm) or Done. The run ends with a
numbered "What I need from you": per item the context, the options, the recommendation and the default.

## Ask

- Merge the release PR at the confirmed head, then push the tag on the merge commit `main` carries, or tell the agent
  to (step 9); then approve the three versions on npm.
- Anything `pnpm release:qa` showed that the maintainer should eyeball before the tag.
