# Releasing

The narration behind AGENTS.md "Releasing": what each job of the publish workflow does and the invariant it keeps, the
release-day checklist for npm and the `release` environment, the release steps with what each one checks, the tag
step's failure cases, the MCP Registry record and the lessons. AGENTS.md keeps the steps in short form and stays the
canonical guide; where the two disagree, AGENTS.md wins. Read this file before a release and before changing
`.github/workflows/publish.yml`.

The `.mcpb` bundle is retired (0.13.0): nothing builds or publishes one, and `scripts/check-pack.mjs` refuses a
`.mcpb` inside a package. Adding or changing an MCP tool is in AGENTS.md "Releasing".

Releases ship via `.github/workflows/publish.yml` on a `v*` tag, using npm **trusted
publishing** (OIDC) — **no `NPM_TOKEN`**. A trusted publisher is configured on npm for all
three packages (`@claudinho/core` · `cli` · `mcp`), all sent **with provenance**. The workflow does
not publish: it **stages** each version, and npm publishes it when the maintainer approves it there
with 2FA (npm's documentation: approving needs interactive authentication; an OIDC token can stage and
cannot approve).

The workflow has four jobs, so the npm credential never shares a job with the repository's code or
its dependencies. `build` (`contents: read`) checks the commit and the tag, installs, builds,
typechecks, tests, lints, packs the three tarballs (`pnpm pack`, which rewrites `workspace:` ranges)
and uploads them with `packages/mcp/server.json` as one artifact, their sha256 in its summary and its
output. `publish` (`id-token: write`, in the GitHub environment `release`) checks out nothing and
installs nothing: it downloads the artifact, refuses any file `build`'s sums do not list or do not
match, passes each tarball through a shape filter (the layout `pnpm pack` writes and nothing else),
reads its manifest with the same call `npm stage publish` makes, from the pacote inside the npm that
stages it (so what it checks is what npm reads), refuses a manifest that is not the tag's package
and version with `publishConfig` exactly `{"access":"public"}` and no `tag` key, and runs `npm stage publish <tarball>
--provenance --ignore-scripts` with the registry, global and scoped, on the command line, from an
empty directory of its own, for core, then cli, then mcp
(Node 24: `npm stage` needs npm 11.15.0 or later, newer than Node 22's). Its summary lists each
version it staged with the SHASUM npm shows. `release` (`contents: write`) asks the public registry for
the three versions until it serves them all, for up to an hour, then creates the GitHub Release. `mcp-registry` (`id-token: write`, outside the
environment) publishes `server.json` from the artifact. The invariant of the two jobs that hold the
credential: nothing `build` produced can change where they authenticate or publish, or run code in
them; it can only be the bytes that are published.

**Release-day checklist for npm and the `release` environment** (the maintainer's steps; numbered
"checklist step N" to keep them apart from the release steps below). Checklist steps 1 to 3 are done once, in
this order; the release works at every point between them, with GitHub's approval as well as npm's until
checklist step 3.

1. For each of `@claudinho/core`, `@claudinho/cli` and `@claudinho/mcp`: npmjs.com, the package's
   Settings → Trusted publishing. There is one GitHub Actions publisher: owner `arturogarrido`, repository
   `claudinho`, workflow `publish.yml`, environment `release`. Edit it: under "Allowed actions" untick
   `npm publish` (staging is always allowed) and leave `npm dist-tag` unticked. Save.
2. On the same page of each package, under "Publishing access", choose "Require two-factor
   authentication and disallow bypass 2fa tokens". Trusted publishers keep working under it (npm says
   so on the page). Delete any npm access token that is no longer used.
3. Only after checklist steps 1 and 2 on all three packages: GitHub, repository Settings → Environments →
   `release`. Keep the tag rule `v*` (under "Selected branches and tags", no branch) and remove the required
   reviewer. While any publisher still allows direct `npm publish`, the reviewer stays: a changed workflow
   under a `v*` tag could publish that package with no approval on npm. While the reviewer stays, "Prevent
   self-review" stays off: you push the tag, so with it on nobody could approve.
4. Each release: tag it (release step 3 below). When the `publish` job is green, open npmjs.com →
   Staged Packages. The summary of the newest attempt that ran `publish` has a row for each of the three: a SHASUM, which
   waits for you, or "already on npm", which does not. For each one that waits, compare the version, the tag
   (`latest`) and the SHASUM, and see that no person's login staged it (npm's record of a staged version
   names its actor). Then match its staging ID with the one the `publish` job's log prints after `staged with
   id`: this is the staging this run waits for, not one left by an earlier run. From your login,
   `npx -y npm@11.21.3 stage list @claudinho/core` lists the ID (`cli` and `mcp` alike). Keep the whole version:
   `npm stage` needs npm 11.15.0 or later, and `npm@11` can pick an older one that is installed. Then approve them with 2FA (they can be selected
   together). npm can keep the approval disabled while it validates a version: refresh the page. Then watch
   `release` and `mcp-registry`. Finish or abandon one release before you tag the next.

The same SHASUM is the same file, so what npm publishes is what the run staged. It does not say the code is
right, and a run that was itself tampered with prints its own sums.

What npm does with a staged version (measured on Dec 23, 2026, npm 11.21.3, on a throwaway version that
was rejected): the public registry answers 404 for the version and its tarball; staging the same version again is
refused with E409 and the words `Cannot stage previously published version`, though it was only staged;
once rejected, the same version can be staged again, so a rejection costs no version number. Not
documented by npm: how long a staged version waits.

**When the `publish` job fails**, it has staged none, some or all of the three: it stages them one at a time
(core, then cli, then mcp), stops at the first failure, undoes nothing, and npm can take a version and lose
its answer. No job can list or reject what is staged. So the recovery is the same for every error:

1. On npmjs.com, Staged Packages, reject EVERY version of this release, listed in the run's summary or not.
2. Fix the cause, if there is one:
   - `Cannot stage previously published version` (E409): the version was still staged; the rejection was the
     fix. If it comes back right after a rejection, wait a minute.
   - `You cannot publish over the previously published versions`: the version is on npm, and the job's
     own lookup (`npm view`) missed it. Nothing to fix.
   - `Cannot implicitly apply the "latest" tag`: npm serves a higher stable version, and refuses to move `latest`
     back. Cut a new version instead. (npm says so only because the job passes no `--tag`, and only when its
     own lookup answers and the higher version is neither deprecated nor a prerelease: never count on it to
     stop an old release.)
   - The version was published before and removed from npm (unpublished): npm never takes it again, whatever its
     message. Cut a new version instead.
   - Authentication: the publisher's owner, repository, workflow file or environment on npm is wrong, or
     the publisher is gone. One that was deleted and added again must "complete its first successful
     publish within 2 days" (npm's documentation; whether a staged version counts before it is approved is
     not documented): add it just before the release, and approve the same day.
3. "Re-run failed jobs". A version already on npm is skipped, and the rest is staged again.

**When the `release` job fails after its hour**, look for all three versions, not only those its error names, under
Staged Packages and on the public registry (the command below). The first of these that is true decides:

1. ANY of them is in neither place: it was rejected, or npm dropped it. Approve nothing, reject the others still
   staged, then "Re-run all jobs", which builds and stages again what is not on npm. One that was published and then
   removed from npm is never taken again: cut a new version instead.
2. ANY of them is still staged: approve it, then "Re-run failed jobs". The job waits again; `publish` is not run
   again.
3. The public registry serves all three: "Re-run failed jobs".

More than 7 days after the build, "Re-run failed jobs" makes the GitHub Release and then fails in `mcp-registry`,
whose artifact is gone: "Re-run all jobs" finishes it once the three are on npm (release step 3 below).

**To abandon a release that is staged**, reject the three versions, then cancel the run. A staged version left
behind keeps the tag `latest`: approved after a newer release, it could move `latest` back, so reject it, never
leave it. The workflow runs one release at a time: a second tag's run waits until the first run ends.
GitHub keeps one waiting run, so a third tag cancels the second's. Do not re-run that one: the third release is
the newer version, and it carries the second's changes. After a newer version is out, never approve or re-run
an older release: its GitHub Release would be marked "Latest" too.

**What the public registry serves** is asked of it directly, never of this machine's npm, whose configuration
or cache can answer in its place:
`r=$(curl -sSf https://registry.npmjs.org/@claudinho%2Fcore) && printf '%s' "$r" | jq -r '.versions | keys[]'`
(`cli` or `mcp` in place of `core`) prints the versions it serves for that package. A command that prints no list is
no answer either way.

If the `release` environment does not exist when a tag is pushed, GitHub creates it with no rules
("Running a workflow that references an environment that does not exist will create an environment with
the referenced name"): the job then stages from any ref the workflow runs on, still a `v*` tag alone, and
nothing goes public without npm's approval. Save the tag rule on it.

To cut a release:

1. Bump the version in the **three** `package.json` files (`packages/{cli,mcp,core}/package.json`).
   The cli `--version` and MCP `serverInfo.version` are injected from package.json at build time
   (tsup `define` → `process.env.CLAUDINHO_VERSION`), so there are no source constants to touch.
   **Also bump `packages/mcp/server.json`** (its `version` and its npm package pin) — the MCP
   Registry record carries its own; a vitest guard (`packages/mcp/test/server.test.ts`) fails if it drifts.
2. `pnpm -r build && pnpm -r typecheck && pnpm -r test && pnpm lint` (CI re-runs these). **For any
   user-facing change, also run `pnpm release:qa`** and eyeball every surface against the live feed
   before tagging (see AGENTS.md "Release readiness").
3. Commit, open the release PR and squash-merge it. Then tag the commit the merge made on `main`,
   never the release branch's own commit: the squash is a NEW commit, absent from a local clone until
   a fetch, and a bare `git tag vX.Y.Z` tags `HEAD`, which in the release worktree is the branch's
   commit. With `<n>` the release PR:

   ```bash
   git fetch origin +refs/heads/main:refs/remotes/origin/main &&
     sha=$(gh pr view <n> --json mergeCommit --jq .mergeCommit.oid) &&
     git merge-base --is-ancestor "$sha" refs/remotes/origin/main &&
     git tag vX.Y.Z "$sha" && git push origin refs/tags/vX.Y.Z:refs/tags/vX.Y.Z
   ```

   The fetch names its refspec, so it refreshes `origin/main` whatever the clone's
   `remote.origin.fetch` holds (a `--single-branch` clone's does not name `main`). The push names
   both sides of its refspec, so a `remote.origin.push` mapping in the clone's config cannot send
   the tag to another name or force it there, as it can a bare `git push origin vX.Y.Z`. Each
   command runs only when the one before it succeeded. When the chain stops before `git tag` (the
   fetch or `gh` failed, the PR is not merged, or `main` does not hold its merge commit), nothing is
   tagged: check that `gh pr view <n> --json state` says `MERGED`, then run the block again. When
   `git tag` or the push fails, stop: this step never deletes or moves a tag on `origin`; read the
   tags as "When the tag step stops at `git tag` or the push" below says, and do only what its case
   says. The workflow runs on a `v*` tag push alone (it has no manual trigger). Its `build` job first
   fails on a commit `main` does not contain (a tag on the branch's commit publishes nothing), then on
   a ref that is not a `refs/tags/v*` tag whose version every package carries, then gates (build,
   typecheck, test, lint) and packs. The `publish` job then stages all three via OIDC with
   `npm stage publish` of each tarball (versions already on npm are skipped; the first failure stops it,
   so cli and mcp are never staged without core); the maintainer approves them on npm (checklist step 4);
   the `release` job, once npm serves the three, creates the GitHub Release (`gh release create --generate-notes`); the
   `mcp-registry` job then publishes the tag's record to the official MCP Registry.
   A failed run is retried on the same tag with "Re-run failed jobs" (`gh run rerun <id> --failed`):
   a re-run job reads the artifact `build` uploaded and checks it against `build`'s sums (a check
   that fails stops the job; "Re-run all jobs" then rebuilds), the `publish` job skips a version npm
   already has and is refused one that is still staged (the E409 case above), the wait starts again, the Release step skips a Release that exists, and
   `mcp-registry` skips a version its plain lookup of the Registry finds (HTTP 200). The artifact is kept 7 days, and two jobs download it,
   `publish` and `mcp-registry` (`release` does not). After the 7 days a
   re-run of either that does not include `build` fails at the download ("Re-run failed jobs" re-runs the failed
   jobs and the jobs that depend on them: when `release` is among them it can create the GitHub Release
   before `mcp-registry` fails there). A re-run that includes `build` rebuilds the artifact: "Re-run all
   jobs", or a re-run of the `build` job, which re-runs every job that depends on it, `publish` included:
   reject what is still staged first. GitHub's limits (its documentation, "Re-running workflows and jobs"): a run can be
   re-run "up to 30 days after its initial run" and "a maximum of 50 times". The workflow starts on a
   tag push alone and a tag on `origin` is never moved, so a release that failed past either limit is the
   maintainer's to decide, not a step to retry.
4. Once all four jobs are green, update the maintainer's own machine and read each version back. None of
   it updates by default: an npm global install never updates itself, and Claude Code leaves plugin
   auto-update off by default for a third-party marketplace such as this one.
   - The CLI: `command -v claudinho` names the copy that runs. For npm's (the usual case),
     `npm i -g @claudinho/cli@latest`; for a copy another installer put there (pnpm or Volta, for
     example), that installer's update. Then `claudinho --version` prints the new version.
   - The plugin: `claude plugin marketplace update claudinho` (refreshes the marketplace's listing only),
     then `claude plugin update claudinho@claudinho`, then `claude plugin list` shows the version in
     `packages/plugin/.claude-plugin/plugin.json` on `main`. The marketplace follows the default branch,
     not the tag: users get `main`'s plugin, which is the tag's only while `main` carries no later
     plugin bump. The plugin's version is its own, not the npm version; a session already open keeps the
     old one until `/reload-plugins` or the next session.
   - The MCP server needs nothing when it runs as `npx -y @claudinho/mcp` and no other copy is
     installed: npx asks the registry for the newest version of a bare package name at each start of
     the server. A copy in the project the server starts in (`npm ls @claudinho/mcp` there) or a global
     one (`npm ls -g @claudinho/mcp`) is used as installed instead, the project's first: update every
     copy the two list (`npm i @claudinho/mcp@latest` in that project, `npm i -g @claudinho/mcp@latest`),
     read each back with the same `npm ls`, then restart the server.

**When the tag step stops at `git tag` or the push.** A failed `git tag` does not prove a tag
exists: it can fail without making one. Read three things first, in the clone the block ran in,
with `<n>` the release PR (the `^{}` is quoted: zsh with `EXTENDED_GLOB` set reads an unquoted one
as a glob and runs nothing):

```bash
gh pr view <n> --json mergeCommit --jq .mergeCommit.oid
git ls-remote origin refs/tags/vX.Y.Z 'refs/tags/vX.Y.Z^{}'
git show-ref --verify -d refs/tags/vX.Y.Z
```

The first prints the merge commit. The second reads the tag on `origin` and the third the local
one. Only a line whose name is exactly `refs/tags/vX.Y.Z` or `refs/tags/vX.Y.Z^{}` counts:
`git ls-remote` matches a name by its end, so a branch named `refs/heads/refs/tags/vX.Y.Z` prints
too, and it is not the tag. Counted that way, both print alike: no line when there is no such tag
(the third then fails with `not a valid ref`), one line for a lightweight tag (the object it
names), and two for an annotated one, whose target is the line ending `^{}` (the other names the
tag object: this repository's annotated `v0.1.0` prints `328ad4e` for the object and `748dfd6` for
its commit). A tag is "on the merge commit" when that line names it, and "elsewhere" when it names
anything else. When `gh` or `git ls-remote` fails, nothing is decided: read again once it answers.
Then the tag on `origin` decides first:

- **`origin` has the tag on the merge commit:** the release is tagged, and the step ends here;
  nothing is pushed or run again. The publish workflow runs on that tag (release step 4 waits for its
  four jobs). A local tag elsewhere would stop a later `git tag`: `git tag -d vX.Y.Z` removes it.
- **`origin` has the tag elsewhere** (an earlier bare `git tag` was pushed): stop; the step ends
  here. Moving a pushed tag is the maintainer's decision, never an agent's: the tag is public, and
  the workflow may already have staged from it (a commit on `main` passes its check), and an approval on
  npm may have published what it staged. Approve nothing from it meanwhile.
  Deleting the local tag does not get past it. In a clone that fetches tags (git's default) and
  holds the tag's commit (the release worktree holds the release branch's head), the block's fetch
  brings the tag back and `git tag` stops; in any other clone `git tag` succeeds and the push is
  rejected because the tag already exists on `origin`. What the maintainer reads before deciding:
  the publish run on the tag (`gh run list --workflow publish.yml --branch vX.Y.Z`); what is staged, on
  npmjs.com, Staged Packages (the public registry does not show it, and it would refuse the next tag's
  staging of the same version); which of `core`, `cli` and `mcp` the public registry serves at that version
  (the command under "What the public registry serves", above: each can be approved on its own); and the
  GitHub Release (`gh release view vX.Y.Z`).
- **`origin` has no tag, and the local tag is on the merge commit** (the push failed):
  `git push origin refs/tags/vX.Y.Z:refs/tags/vX.Y.Z`.
- **`origin` has no tag, and the local tag is elsewhere:** `git tag -d vX.Y.Z`, then run the block
  again.
- **Neither has the tag:** `git tag` failed without making one, and printed why: a signing setting
  (`tag.gpgSign`) whose signer failed or whose message was left empty, or a ref lock (`cannot lock
  ref`: another git process, or a stale lock file). Fix that cause, then run the block again.

After each of the last three actions, read the three again: an action that worked lands in the
first case. Each of those actions is taken once: when the reads land in the same case again after
it, stop and hand them to the maintainer.

**The MCP Registry record publishes automatically on every tag.** The `mcp-registry` job in
`publish.yml` runs after npm serves the versions and the Release exists, reads `server.json` from the
`build` job's artifact (it checks out nothing), waits until npm serves the version (`npm view`
to an 8-minute deadline, every probe bounded at 20 seconds, so the step ends by about 8m40s and the
publisher's retries are spent on Registry errors), authenticates with GitHub Actions OIDC
(`mcp-publisher login github-oidc` — no token, no device flow; the Registry JWT lives five minutes,
which is why one minted on a laptop always lapsed between releases), publishes
`packages/mcp/server.json`, and verifies the record. It skips a version its plain lookup finds (HTTP 200; records are immutable, and a duplicate is a
hard 400), so a re-run is safe. A version the Registry holds as deleted answers 404 to that lookup:
the job then goes on to its publish step, which the manual path below does not. `server.json` is bumped on
every release regardless (the vitest guard pins it to `package.json`), so nothing about the Registry is
manual any more. If the job ever fails (Registry outage), re-run it alone with
`gh run rerun <id> --failed` (inside the artifact's 7 days: release step 3 above has what a later re-run
needs). The manual path is the fallback, and a record is immutable once
published, so it is taken in this order, in one shell (bash or zsh), with this block first, after replacing the `0000000000` of its first line with the failed run's id
(from `gh run list --workflow publish.yml`). The version is READ from that run, never typed beside
it, so every step below is about the release that failed; the block has no comments, so it pastes
into an interactive zsh:

```bash
RUN=0000000000
V=$(gh run view "$RUN" --json headBranch --jq .headBranch)
V=${V#v}
URL=https://registry.modelcontextprotocol.io/v0/servers/io.github.arturogarrido%2Fclaudinho/versions/${V:?no tag read for that run}
ASK="$URL?include_deleted=true"
CHECK='.server.version==$v and (.server.packages[] | select(.identifier=="@claudinho/mcp") | .version)==$v and ._meta["io.modelcontextprotocol.registry/official"].status=="active"'
echo "$V"
```

It prints the version (a tag push's run names its tag as `headBranch`); go on only if that is the
release that failed.

1. Ask the Registry whether it already has the version (the job can publish and then fail its own
   read-back): `curl -s -o /dev/null -w '%{http_code}\n' "$ASK"` (the question includes a record the Registry
   holds as deleted, which the plain address hides behind a `404`). `200`: the Registry holds the
   version; publish nothing and go to step 5, whose check then says whether it is `active`. `404`:
   it holds none; go on. Any other answer says neither: ask again, and do not go on
   until it is one of the two.
2. Take the record from the commit the failed run ran on, never from a working tree, the index or a
   local tag (each can differ from what the run built). `${sha:?}` stops the command when the lookup
   gave nothing (with an empty commit, `git show` would read the index), and the file is written only
   when its temporary directory was made.

   ```bash
   sha=$(gh run view "$RUN" --json headSha --jq .headSha)
   d=$(mktemp -d) && f="$d/server.json" && git show "${sha:?no commit read for that run}:packages/mcp/server.json" > "$f"
   ```

   (Fetch the commit first if this clone does not hold it.)
3. Make the job's own check by hand on that file. This prints `io.github.arturogarrido/claudinho`,
   then the version twice (the record's, and its npm pin); anything else: stop.

   ```bash
   jq -r '.name, .version, (.packages[] | select(.registryType=="npm" and .identifier=="@claudinho/mcp") | .version)' "$f"
   ```
4. npm must already serve `@claudinho/mcp` at that version (the Registry fetches it). Then log in
   (device flow) and, only if the login succeeded, publish that file (a failed login leaves an older
   credential in place, and the publish would use it); the path is passed because `mcp-publisher` defaults to
   `./server.json` in the cwd.

   ```bash
   mcp-publisher login github && mcp-publisher publish "$f"
   ```
5. Verify the record as the job's last step does, after a publish and after a `200` alike. It prints
   `active` only when the request succeeded AND the record passes; anything else (no output: a wrong
   pin, a status that is not `active`, a failed or cut-short request)
   is not a finished release: stop and decide with the maintainer.

   ```bash
   r=$(curl -sSf "$URL") && printf '%s' "$r" | jq -e --arg v "$V" "$CHECK" >/dev/null && echo active
   ```

The `mcp-publisher`
binary is pinned by version + sha256 in the workflow; bump both together from the Registry's releases.

**Lessons (learned the hard way):**
- npm deprecated classic "Automation" tokens — use **trusted publishing**, not a token.
- A brand-new package can't have a trusted publisher pre-configured: its first version was published by
  hand, from the maintainer's own login, and its trusted publisher added afterwards.
- Account 2FA set to "Authorization and writes" forces an OTP that CI can't supply. Trusted publishing
  (OIDC) needs none to stage; the approval on npm is where the 2FA is given.
- The credential and the dependencies never share a job (a security review, Nov 10, 2026): when one
  job installed and ran every dev dependency while holding `id-token: write`, a compromised
  dependency arriving in a merged bump could have published any version of the three packages with
  valid provenance. `packages/core/test/publish-workflow.test.ts` refuses a job that holds
  `id-token: write` and checks out the repository, installs anything, or runs a file. The artifact
  is data to those jobs, never configuration: npm applies any config key a manifest's
  `publishConfig` holds, and takes the dist-tag from a manifest's `tag` key, so the publish job refuses a
  `publishConfig` other than `{"access":"public"}` and any `tag` key, passes the registry on the command line, and runs npm outside the artifact's
  directory. The manifest it checks is read by npm's own reader (`pacote.manifest`, the call `npm
  stage publish` makes for a tarball), after a filter that refuses any archive `pnpm pack` does not write:
  a second reader of the same bytes was bypassed twice in review (a config key, then a second
  `package.json` the first reader never saw). A compromised build-time dependency can still alter
  the tarball `build` makes; the split does not close that.
- An approval in GitHub is only as strong as the GitHub login: a token with the `repo` and `workflow`
  scopes, such as the one `gh` keeps, can push a tag and give that approval through the API. That is why the
  approval moved to npm, behind 2FA (Dec 23, 2026).
- Node 22's bundled npm (10.x) has no `npm stage` (11.15.0 or later); the `publish`
  job runs Node 24 and refuses an older npm rather than installing one beside the credential.
