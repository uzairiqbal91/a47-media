---
title: "Landing a read-only fork PR to main together with local review fixes"
date: "2026-06-26"
category: workflow-issues
module: "git/github-pr-merge"
problem_type: workflow_issue
component: development_workflow
severity: medium
applies_when:
  - "A contributor's PR comes from a personal fork and you cannot push to the fork's head branch (local push denied, even when maintainerCanModify is true)"
  - "A code review produced fix commits that must land with the PR, in the same deploy, before merge"
  - "The base branch (main) has no branch protection requiring a PR or CI gate"
  - "You hold admin/push on origin (the canonical repo) but not on the fork remote"
tags:
  - git
  - github
  - fork-pr
  - pr-merge
  - read-only-fork
  - code-review
  - workflow
related_components:
  - tooling
---

# Landing a read-only fork PR to main together with local review fixes

## Context

When a contributor opens a PR from a fork, the canonical way to add changes before merge is to push extra commits to the PR's head branch, then click GitHub's Merge button. That requires push access to the fork's branch. GitHub usually reports `maintainerCanModify: true` on a fork PR, but that flag only authorises GitHub-**UI**/API operations on behalf of the maintainer — a local `git push` to the fork remote is a raw git operation over its own auth and is still denied if the fork owner hasn't granted you write access. The result: the Merge button would ship the *original* commits (here, with a known regression), and pushing the fixes is blocked.

This is exactly what happened landing PR #280 (from contributor `kenooimh`'s fork into `A47-AI/a47-newsroom-platform-andre`, base `main`). A multi-agent code review produced `fix(review): …` commits that could not be pushed to the fork branch. Options considered:

- **Merge via the GitHub button, then push fixes separately** — two production deploys, the first shipping the known regression for a transient window.
- **Push fixes to the fork branch** — blocked (read-only on our side; the fork remote 403s).
- **Open a fresh origin-owned PR** — abandons #280, duplicates history, more artifacts.
- **Local merge with the fix layered in** — selected.

The local-merge path works here because this is a private repo with no branch protection (confirmed: the branch-protection REST API returns 403 — the feature is unavailable at the current plan tier — so direct push to `main` is allowed). Pushing to `main` fires a Vercel production deploy.

## Guidance

When a fork PR's head branch is not pushable and review fixes must ship with it, integrate locally and push directly to `main`.

**Step 1 — Check out the fork PR head** (clean working tree first):

```bash
gh pr checkout 280   # creates a local branch tracking the fork's head commit
```

**Step 2 — Apply and commit the review fixes** as one isolated commit on that branch:

```bash
git add <files>
git commit -m "fix(review): <hardening summary>"
```

The fix commit is a **descendant** of the PR head, so the original head commit stays reachable from `main` after the merge — the condition GitHub uses to mark a PR Merged.

**Step 3 — Verify locally before merging.** This path bypasses the PR's CI, so the local gate is your only safety net:

```bash
npm run test:run   # or the project's test command
npx tsc --noEmit
npm run lint        # or the project's lint gate
```

Do not proceed if anything is red.

**Step 4 — Integrate into main and push:**

```bash
git fetch origin main
git checkout main
git merge --ff-only origin/main                       # bring local main current
git merge --no-ff <pr-branch> -m "Merge PR #280: <title> + review hardening"
git push origin main                                   # triggers the production deploy
```

`--no-ff` forces an explicit merge commit, so the PR head is reachable from `main` through it.

**Step 5 — Confirm the PR closed as Merged (not Closed):**

```bash
gh pr view 280 --json state,mergedAt,mergedBy   # expect state: MERGED
```

If it shows `CLOSED`, the head commit was not reachable — check that the fix commit was built on top of the original PR head, not on a rebase/squash that rewrote the SHAs.

## Why This Matters

- **GitHub's Merged state is reachability-based, not button-based.** GitHub marks a PR Merged (purple) when its head commit becomes reachable from the base branch, however the push happened. A local `--no-ff` merge pushed to `origin/main` satisfies that — the PR shows Merged, attributed to the pusher, with full history preserved.
- **One deploy ships the correct final state.** Merge-then-fix opens a transient production window where the regression is live; layering the fix into the same merge closes that gap.
- **`maintainerCanModify: true` is a GitHub-API permission, not a git-remote permission.** The Merge button and web editor act through the GitHub API on your behalf; a local `git push <fork-remote>` authenticates directly against the fork and is a different code path the flag does not unlock.
- **It also sidesteps the Vercel fork-auth gate.** The merge commit is authored on origin, not on the fork, so the per-commit fork-auth gate does not re-fire (see Related) — no `--admin` workaround needed.
- **Direct push to `main` bypasses PR CI** — the local verification in Step 3 is the whole safety net.

## When to Apply

Use this only when ALL hold:

1. **The fork head branch is not pushable from your side** — you confirmed `git push <fork-remote> <branch>` fails with a permission error.
2. **The base branch has no branch protection** requiring a PR/CI before direct push. If protection is active the push is rejected — instead push the integrated branch to an origin-owned branch and open a PR (see fallback below).
3. **You hold push access to origin.**
4. **The fix commit is a descendant of the PR head** — don't rebase/squash the head first, or its SHAs become unreachable and GitHub shows the PR Closed, not Merged.
5. **You will run the full local gate** — CI does not run against `main` in this flow.

Do NOT use it when branch protection is on, when the fix is large/high-risk enough to warrant a formal review pass, or when you haven't verified locally.

**Fallback when `main` is protected** — keep CI and review, at the cost of #280 showing Closed rather than Merged:

```bash
# after gh pr checkout + the fix commit
git push origin HEAD:refs/heads/integrate/pr-280-with-fixes
gh pr create --base main --head integrate/pr-280-with-fixes \
  --title "Merge PR #280 + review fixes" --body "Integrates fork PR #280 with review hardening. Closes #280."
```

Note: pushing to `main` here triggers an immediate Vercel production deploy — time it and watch the deployment dashboard.

## Examples

**PR #280 (kenooimh fork → A47-AI, Story Studio audit fixes), review fixes could not be pushed to the fork:**

```bash
# 1. check out the fork PR head (clean tree)
gh pr checkout 280

# 2. apply + commit the review fixes
git add src/lib/story-studio/archive-storage.ts src/app/api/story-studio/projects/[id]/route.ts ...
git commit -m "fix(review): harden Story Studio archive-on-delete, reference cascade, and migration hygiene"

# 3. verify locally (CI is bypassed on this path)
npx vitest run __tests__/lib/story-studio __tests__/components/story-studio && npx tsc --noEmit

# 4. integrate into main and push
git fetch origin main
git checkout main
git merge --ff-only origin/main
git merge --no-ff feat/story-studio-audit-fixes \
  -m "Merge PR #280: Story Studio post-merge audit fixes + review hardening"
git push origin main

# 5. confirm Merged
gh pr view 280 --json state,mergedAt,mergedBy
# → { "state": "MERGED", "mergedAt": "2026-06-23T20:15:49Z", "mergedBy": { "login": "andreteow" } }
```

Both the original 12 PR commits and the `fix(review):` commit landed in the single merge commit, one deploy, with #280 shown as Merged.

## Related

- [`integration-issues/fork-based-pr-merge-workflow-and-conflict-resolution.md`](../integration-issues/fork-based-pr-merge-workflow-and-conflict-resolution.md) — the **sibling strategy** for the *writable* fork: resolve conflicts locally and push back **to the fork remote**. Use that when you have write access to the fork; use this doc when the fork is read-only. (That doc's push-to-fork step is now partially stale for the `kenooimh` fork, which 403s — see the project memory note `git-push-setup`.)
- [`integration-issues/vercel-fork-auth-gate-per-commit-sha.md`](../integration-issues/vercel-fork-auth-gate-per-commit-sha.md) — the Vercel fork-auth gate is per-commit-SHA; this no-ff-to-main landing avoids it entirely (the merge commit is authored on origin), so the `gh pr merge --squash --admin` workaround isn't needed for this flow.
- [`code-review/merge-conflict-accept-mine-silent-feature-reversion.md`](../code-review/merge-conflict-accept-mine-silent-feature-reversion.md) — the `--no-ff` merge here is the safe alternative to the wholesale "accept mine" anti-pattern that doc documents.
- Shipped landing PR #280 (merge `01bc5200`, review-fix commit `287aff48`).
