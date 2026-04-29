---
title: "PR #215 review — CLAUDE.md scope creep from fork drift + bundle-squash when author unavailable"
date: 2026-04-30
category: integration-issues
problem_type: code_review
component: pr-workflow
severity: medium
status: resolved
symptoms:
  - "Fork PR re-expands deliberately-trimmed shared docs (CLAUDE.md) by ~75 net lines"
  - "Duplicate sections introduced (same H3 heading appears twice)"
  - "PR shows merge conflict in CLAUDE.md only (mergeable: CONFLICTING, mergeStateStatus: DIRTY)"
  - "Cannot push fix to fork PR branch when author is unavailable"
tags:
  - code-review
  - pr-workflow
  - fork-pr
  - merge-conflict
  - claude-md
  - shared-docs
  - scope-creep
  - bundle-squash
  - github-cli
related_files:
  - CLAUDE.md
  - .github/
related_solutions:
  - docs/solutions/integration-issues/fork-based-pr-merge-workflow-and-conflict-resolution.md
related_prs:
  - 215
  - 53879de1
---

# PR #215 review — CLAUDE.md scope creep from fork drift + bundle-squash when author unavailable

## Problem Statement

Two distinct issues surfaced reviewing and landing PR #215 (`feat(handbook)` from `kenooimh:feat/handbook-page`, a fork PR):

1. **Scope creep in shared docs.** The PR's only commit modified `CLAUDE.md` with +86/-11 lines. Of those, only ~10 lines related to the handbook feature. The rest re-expanded sections that had been deliberately trimmed earlier on `main` (commit `53879de1 claude.md docs update (no code changes)`) — verbose AI Videos bullets, AE Template Catalog block, Branding & Meta subsection, and a duplicated "A47 Internal Templates" section appearing twice with different "updated Apr 28" / "updated Apr 29" dates.
2. **Merge conflict + author unavailable.** When trying to land the PR via `gh pr merge 215 --squash`, GitHub reported `mergeStateStatus: DIRTY` / `mergeable: CONFLICTING`. The conflict was in `CLAUDE.md` only (since `main` had moved past the merge-base). Normally the fix would be to push a follow-up commit to the PR branch — but the PR branch lives on `kenooimh`'s fork (no write access), and Ken was unavailable to apply the patch himself.

## Root Cause

### 1. Fork branches don't auto-rebase against main

The PR branch (`feat/handbook-page`) was branched from a relatively old merge-base (`9b336f43`). Between branch creation and PR review, `main` received commit `53879de1` which trimmed CLAUDE.md from a verbose to a condensed form. The fork branch was not rebased onto post-trim main, so its `CLAUDE.md` still contained the pre-trim verbose content. When the author edited CLAUDE.md to add the handbook section, they edited the pre-trim version — so the diff against current main shows both:

- The intended addition (new "Video Template Handbook" section, ~10 lines), AND
- An "un-trim" of every section that had been condensed on main (~75 lines).

This is invisible to the author at edit time — their working file looks fine. It only shows up in the diff against current main.

### 2. Closing this gap requires reviewer vigilance, not tooling

There is no automated check that flags "this PR re-introduces lines that were deleted in a recent commit on main." `git diff` and GitHub's PR review UI both show the changes correctly, but they look like normal additions unless the reviewer recognizes them as previously-trimmed content.

### 3. Fork PRs without "allow maintainer edits" are unwritable from upstream

By default, fork PRs allow maintainers to push to the head branch — but only if the fork author opts in (`Allow edits and access to secrets by maintainers` checkbox). When that's off, only the author can push to the PR branch. If the author is unavailable, you can't apply review-required fixes in-place.

## Solution

### Part A — Detect CLAUDE.md scope creep during review

When reviewing a fork-based PR that touches shared docs, run:

```bash
# Compare PR's CLAUDE.md changes against the merge-base AND against main
git fetch origin
MERGE_BASE=$(git merge-base origin/main HEAD)
git diff "$MERGE_BASE" -- CLAUDE.md  # what the PR explicitly changed
git diff main -- CLAUDE.md           # what the PR changes vs current main

# If the second diff is significantly larger, main has moved.
# Check for "un-trims" by inspecting recent main history on the file:
git log main --oneline -10 -- CLAUDE.md
git show <recent-trim-commit> -- CLAUDE.md | head -100
```

Visual signals of scope creep:

- **Diff size mismatch**: PR description claims a small docs change, but `+ lines` count is much higher than expected.
- **Duplicate H3 headings**: same section name appears twice (e.g., "A47 Internal Downloadable Templates (updated Apr 28)" *and* "(updated Apr 29)").
- **Sections you remember trimming reappear verbatim** in the `+` block.

If detected, ask the author to restrict the file to the intended changes. Provide the trimmed final state (use the merge-base of `main` plus the intentional additions).

### Part B — Bundle-squash when fork author is unavailable

When `gh pr merge` fails with a conflict on a fork PR and the author can't help, bundle the PR's content + your fix into a single squash commit locally:

```bash
# 1. Branch off current main
git checkout main && git pull
git checkout -b merge-pr-<N>

# 2. Squash-merge the fork branch (fetched as a remote)
git remote add fork-<author> https://github.com/<author>/<repo>.git  # if not already added
git fetch fork-<author>
git merge --squash fork-<author>/<branch>
# CONFLICT (content): Merge conflict in <file>

# 3. Resolve conflicts using your prepared trimmed version
#    (e.g., a separate branch holding the intended final state)
git checkout origin/followup/pr-<N>-trim -- <file>
# OR resolve manually, then verify no markers remain:
grep -rn "<<<<<<" .  # should be empty

# 4. Verify the working tree
npx tsc --noEmit  # or relevant build check

# 5. Commit with attribution + "Closes #N" so GitHub auto-closes the PR
git commit -m "$(cat <<'EOF'
feat(<scope>): <description> (#<N>)

<PR description>

<Fix follow-up summary>

Closes #<N>.
Co-Authored-By: <fork-author> <email>
EOF
)"

# 6. Fast-forward main and push directly
git checkout main
git merge --ff-only merge-pr-<N>
git push origin main

# 7. Cleanup
gh pr close <N> --comment "Squash-merged into main as <sha> with <fix description>"
git branch -D merge-pr-<N>
```

### Cosmetic cost: PR badge shows CLOSED, not MERGED

GitHub only marks a PR as `MERGED` if the commit landed via GitHub's merge button. Direct-push lands the content but leaves the PR `CLOSED`. The "Closes #N" trailer auto-closes the PR but doesn't promote the badge. This is purely a UI artifact — the code is in main, the PR shows the linked commit, and review history is preserved. Mention the landing SHA in the close comment so the trail is discoverable.

## Investigation Steps Tried

### 1. Initial `gh pr merge` attempt

```bash
gh pr merge 215 --squash --delete-branch
# GraphQL: Pull Request has merge conflicts (mergePullRequest)

gh pr view 215 --json mergeable,mergeStateStatus
# {"mergeStateStatus":"DIRTY","mergeable":"CONFLICTING"}
```

### 2. Pushing a fix to a new branch on `origin` (failed approach)

Initial attempt: push the trim commit to `origin` as `followup/pr-215-claudemd-trim`. This created a usable branch, but it didn't help directly — the open PR still pointed at kenooimh's branch and was still conflicting. Useful as a *carrier* for the desired final state of CLAUDE.md, but not a merge mechanism.

### 3. Asking author to cherry-pick (blocked)

Standard fork-PR fix would be: ask author to `git cherry-pick <sha>` onto their branch and re-push. Author was unavailable. Waiting was not an option.

### 4. Bundle-squash (worked)

Squash-merged the fork branch onto a fresh branch off current main locally, used `git checkout origin/followup/...-trim -- CLAUDE.md` to resolve the conflict with the prepared trimmed version, committed with "Closes #215", fast-forwarded main, pushed. Total time: ~3 minutes after deciding on the approach.

## Prevention

### Fork PR review checklist (shared docs)

Before approving a fork PR that touches `CLAUDE.md`, `README.md`, `docs/ARCHITECTURE.md`, or any other shared canonical doc:

1. **Run `git diff main -- <doc>`** and read every `-` and `+` line. The PR description and code-only files don't tell you whether the docs diff is in scope.
2. **Check `git log main --oneline -10 -- <doc>`** for recent trim/refactor commits. If main has moved on the doc since the merge-base, the PR may be re-introducing trimmed content.
3. **Search for duplicate H2/H3 headings** in the PR's version of the doc:
   ```bash
   git show HEAD:CLAUDE.md | grep -E "^### " | sort | uniq -d
   ```
4. **If creep is detected**, ask the author to rebase onto current main (not just merge) so they see the conflicts on the doc and resolve them intentionally — or provide them a clean target version of the file.

### "Allow maintainer edits" should be on by default for fork PRs

When fork PRs are routine for the repo, consider documenting in `CONTRIBUTING.md` that fork authors should leave "Allow edits and access to secrets by maintainers" enabled when opening the PR. This unblocks reviewers from applying small fixes without requiring author availability.

### When trimming shared docs, leave a marker

When deliberately trimming a shared doc (like commit `53879de1 claude.md docs update`), call out the trim explicitly in the commit body so reviewers of subsequent fork PRs can grep for it:

```
docs(claude-md): trim AI Videos verbose section to safety-critical bullets only

Moves verbose detail to docs/AI-VIDEOS.md. Subsequent PRs that re-add
trimmed content here are likely fork-drift — verify against the intended
trimmed scope.
```

## Verification

After the bundle-squash landed:

```bash
# Final state
$ git log --oneline main -3
ff606b30 feat(handbook): auth-gated video template handbook with build-time GitHub doc fetch (#215)
d4a65529 docs(solutions): PR #214 review followup ...
a85317de feat(ai-videos): add HappyHorse 1.0 video models ...

# CLAUDE.md diff vs pre-merge
$ git diff a85317de..ff606b30 -- CLAUDE.md --stat
 CLAUDE.md | 11 ++++++++++-
 1 file changed, 10 insertions(+), 1 deletion(-)

# PR auto-closed via "Closes #215"
$ gh pr view 215 --json state
{"state":"CLOSED"}

# tsc clean
$ npx tsc --noEmit
(no output)
```

Net CLAUDE.md change vs pre-merge main: **+10/-1 lines** (down from PR's original +86/-11). Two changes only: handbook URL added to Key URLs list, new "Video Template Handbook (Apr 29, 2026)" section.

## Cross-References

- **PR #215**: https://github.com/andreteow/a47-newsroom-platform-andre/pull/215 (closed)
- **Squash commit**: `ff606b30`
- **Trim commit referenced**: `53879de1` ("claude.md docs update (no code changes)")
- **Related solution**: `docs/solutions/integration-issues/fork-based-pr-merge-workflow-and-conflict-resolution.md` — earlier fork-PR merge-conflict resolution; this doc adds the "author unavailable" recovery path and the shared-docs scope-creep detection pattern.
