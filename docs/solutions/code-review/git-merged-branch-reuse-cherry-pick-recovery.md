---
title: "Git Merged Branch Reuse — Cherry-Pick Conflicts and Clean PR Recovery"
date: 2026-03-11
category: code-review
severity: medium
tags:
  - git
  - fork-sync
  - cherry-pick
  - merge-conflicts
  - upstream-sync
  - branch-management
components:
  - Git repository
  - GitHub fork workflow
  - Branch management
symptoms:
  - "Cherry-pick creates heavy conflicts (4 files) after upstream code review restructured same files"
  - "Already-merged branch continues accumulating unmerged commits and WIP changes"
  - "git stash pop conflicts with updated upstream base"
  - "PR diff shows old merged commits alongside new work"
root_cause: "Continued committing on an already-merged feature branch, then upstream diverged with structural refactors to the same files, making cherry-picks unresolvable."
resolution: "Skip conflicting cherry-picks, create new branch from updated main, apply only stashed WIP fixes, resolve minimal conflicts, create clean PR."
time_to_resolve: "~20 minutes"
related_issues:
  - "PR #100 (merged AI video generator page)"
  - "PR #103 (upstream podcast-to-audio-wizard merge, restructured conflicting files)"
  - "PR #104 (clean PR created from recovery)"
prevention_available: true
---

## Problem

After merging feature branch `feat/ai-video-generator-page` via PR #100, the developer continued adding work on the same branch:
- 2 additional commits pushed after merge
- Uncommitted WIP changes accumulated (7 modified files + 9 untracked)

When attempting to create a new PR:
1. **Stale merge issue**: PR from the old branch would show already-merged commits in the diff
2. **Cherry-pick failures**: Porting the 2 new commits onto a fresh branch from updated `main` caused **4 file conflicts** (`route.ts`, `AiVideoStudio.tsx`, `VideoPreview.tsx`, `ai-video-providers.ts`)
3. **Stash pop conflict**: After aborting the cherry-pick, applying the stashed WIP caused 1 additional conflict in `ai-videos/route.ts`

## Investigation

1. **Fetched upstream**: `git fetch upstream` — discovered 9 new commits (PR #103)
2. **Compared branches**: `git log --left-right upstream/main...feat/ai-video-generator-page` — found 2 commits ahead, 8 behind
3. **Stashed WIP**: `git stash push -m "WIP: ai-videos + n8n + worker fixes" --include-untracked`
4. **Synced main**: `git checkout main && git pull upstream main && git push origin main`
5. **Created fresh branch**: `git checkout -b fix/ai-videos-n8n-worker-improvements`
6. **Cherry-pick attempt**: `git cherry-pick 31b04e2` — **FAILED** with 4 conflicts
7. **Investigated conflicts**: Determined upstream's code review (commit `10f0ac4`) had restructured imports, error handling patterns, and component hierarchies in the same files
8. **Aborted cherry-pick**: `git cherry-pick --abort`
9. **Applied stash**: `git stash pop` — 1 conflict in `route.ts`
10. **Resolved manually**: Kept upstream's refactored structure, added only the `console.error` line from the stash

## Root Cause

**Multi-layered git state misalignment:**

1. **Branch reuse after merge**: Continuing to commit on a branch after it was merged creates "zombie commits" — commits that appear in your branch but whose changes are already in `main`. New PRs from this branch show old merged commits in the diff.

2. **Significant upstream divergence**: PR #103 was large enough (9 commits, 42 files, +2640/-850 lines) to restructure files that the 2 new commits also modified. Cherry-pick couldn't resolve structural changes — git sees conflicts at the line level, not semantic level.

3. **Cascading conflicts**: Once cherry-pick failed and was aborted, the stashed WIP (based on the old structure) also conflicted with upstream's current code.

## Solution

```bash
# 1. Stash all uncommitted work (preserve WIP)
git stash push -m "describe changes here" --include-untracked

# 2. Sync fork with upstream main
git checkout main
git pull upstream main
git push origin main

# 3. Create new branch from updated main
git checkout -b fix/descriptive-name

# 4. Skip cherry-picks if upstream diverged significantly
#    Instead, apply stash directly:
git stash pop

# 5. Resolve any conflicts (typically fewer than cherry-pick)
#    For each conflicted file:
git status                        # see which files conflict
#    Edit file: keep upstream structure, add only your logic
git add <resolved-file>

# 6. Commit and push
git commit -m "fix: description of changes"
git push -u origin fix/descriptive-name

# 7. Create PR against upstream
gh pr create --repo upstream/repo --head you:branch --base main
```

**If you need to see what the old commits changed** (to re-implement):
```bash
git show <old-commit-sha> -- path/to/file.ts
```

## Key Insight

**Never reuse a branch after its PR is merged to main.**

Once upstream accepts your PR, that branch is done. Any further commits create divergence that compounds over time. The recovery path is always the same: fresh branch from updated main.

**Cherry-pick decision rule**: Use cherry-pick only for isolated, non-structural patches (single-line bug fix, config change). If upstream has restructured the same files, **re-implement on the fresh base** — it's faster (15-30 min) than resolving structural conflicts (1+ hours) and produces cleaner code aligned with current patterns.

## Prevention

- **Delete branch after merge**: `git branch -d <branch>` locally + enable "delete branch on merge" in GitHub repo settings
- **Sync before new work**: Always `git fetch upstream && git checkout -b new-branch upstream/main` before starting. This avoids divergence, and it is also the structural defence against branching off a `HEAD` you did not verify — naming the base means a concurrent session moving `HEAD` cannot change what you get. See [`git checkout -b` branches from live HEAD](../workflow-issues/git-checkout-b-branches-from-live-head-not-the-session-banner.md).
- **One-branch rule**: One active feature branch at a time. If you need to pivot, stash + create new branch. ⚠ This assumes you control how many branches are live in the checkout — which stopped being true once concurrent agent sessions began sharing one directory. Read it as "one active branch *of yours*", and never as an assurance that `HEAD` is where you left it.
- **Sync cadence**: Pull upstream every 3-5 days to prevent large divergence
- **Use `git stash apply` not `pop`**: Keep the stash until you've verified the code works on the new base

### Cherry-Pick vs Re-Implement Decision Tree

| Scenario | Action | Reason |
|----------|--------|--------|
| Single isolated commit, no upstream changes to same files | Cherry-pick | Clean, preserves authorship |
| Upstream restructured same files | Re-implement | Conflicts indicate design changed |
| Multi-commit feature with interdependencies | Cherry-pick range | Safer than manual reimplementation |
| Small fix (<50 lines) | Re-implement | Faster to write fresh on new base |
| Commits have WIP/messy history | Re-implement | Clean diff, better review |

## Cross-References

- [merge-conflict-accept-mine-silent-feature-reversion.md](merge-conflict-accept-mine-silent-feature-reversion.md) — Post-merge verification checklist, CODEOWNERS pattern
- [rebase-selective-staging-cross-fork-pr-workflow.md](rebase-selective-staging-cross-fork-pr-workflow.md) — Two-stash technique, cross-fork PR creation
- [fork-based-pr-merge-workflow-and-conflict-resolution.md](../integration-issues/fork-based-pr-merge-workflow-and-conflict-resolution.md) — Fork remote handling, PR metadata diagnostics
