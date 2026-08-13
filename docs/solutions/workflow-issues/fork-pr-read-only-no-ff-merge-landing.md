---
title: "Landing a read-only fork PR to main together with local review fixes"
date: "2026-06-26"
last_updated: "2026-06-30"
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
  - "A cross-repository (isCrossRepository) review ran in pr-remote scope (no PR checkout), so you must integrate a fetched review ref rather than a checked-out branch"
  - "The PR's code depends on a DB migration that is hand-applied (decoupled from deploy), and pushing to main auto-deploys — so the schema dependency must be confirmed live before the push"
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

**Step 3 — Verify the *combined* tree locally before merging.** This path bypasses the PR's CI, so the local gate is your only safety net — and crucially it runs against the integrated `PR + fixes` tree, which neither the PR's CI nor the reviewer's pr-remote scope ever saw:

```bash
npm run test:run   # or the project's test command
npx tsc --noEmit
npm run lint        # or the project's lint gate
npm run build       # add this when pushing main auto-deploys to prod — tsc+tests don't catch every build-only break
```

Do not proceed if anything is red — **with one exception**: a failure that already exists on the target branch is not your regression. Prove it before discounting it: if `git diff origin/main HEAD -- <failing-test-file> <code-under-test>` is **empty**, the files are byte-identical to `origin/main` and the failure pre-dates your work (e.g. a stale test left red by an earlier commit). Don't block the merge on the target branch's own pre-existing redness; flag it separately. A failure in files your merge *did* touch is a real regression — fix it or revert.

**Step 3.5 — Verify any DB migration the PR's code DEPENDS ON is already applied to prod.** `tsc`/tests/build cannot catch this: a green build that `SELECT`s a column production doesn't have gets **HTTP 400** from PostgREST, and the read fails **wholesale** — no rows, no partial result, no `null` for the absent field. What the user sees depends on the route, and it is often not a 500: the handler in `src/app/api/story-studio/projects/[id]/route.ts:62` collapses any select error into `404 'Project not found'`, so the outage can arrive with nothing in the logs to chase. On this repo `story_*` migrations are hand-run in the Supabase SQL Editor (not auto-applied by deploy), so the migration file shipping in the PR does **not** prove the column exists in prod — and pushing to `main` deploys the dependent code immediately. Confirm the column/table/constraint is live *before* the push:

```sql
-- prod check for a column the PR's routes SELECT (e.g. PR #291 added these reads)
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_name = 'story_projects' AND column_name = 'sub_genre_guidance';
-- expect one row; an empty result means the migration is NOT applied → do NOT push
```

**The catalog query above is necessary but NOT sufficient.** PostgREST keeps its own schema cache, which can lag the Postgres catalog — `information_schema` can list the column while the REST layer still 400s. Settle it with an HTTP round-trip and read the **status code**, never the body (the body is empty either way, because RLS blocks anon reads):

```bash
curl -s -o /dev/null -w "HTTP %{http_code}\n" \
  "$NEXT_PUBLIC_SUPABASE_URL/rest/v1/story_projects?select=id,sub_genre_guidance&limit=1" \
  -H "apikey: $NEXT_PUBLIC_SUPABASE_ANON_KEY" \
  -H "Authorization: Bearer $NEXT_PUBLIC_SUPABASE_ANON_KEY"
# 200 = the schema cache has it → safe to push. 400 = it does not, whatever information_schema says.
```

If the migration isn't applied, apply it (or have the migration owner apply it) and re-check before pushing — never ship code whose first prod request hits a missing column. See [`../conventions/a-catalog-probe-does-not-prove-postgrest-can-read-the-column.md`](../conventions/a-catalog-probe-does-not-prove-postgrest-can-read-the-column.md).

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

### Variant — cross-repo (pr-remote) review: fix on `main`, not on a PR branch

When the review ran in **pr-remote scope** (`isCrossRepository: true`, working tree never switched to the PR head — you inspected via `git show <ref>:<path>`), there is no checked-out PR branch to layer fixes onto. Invert the order: **merge first, then fix on `main`.** The PR head still becomes reachable, so it still shows Merged.

```bash
# 1. fetch the PR head into a review ref (no checkout)
git fetch --no-tags origin pull/290/head:refs/review/pr-290-head

# 2. integrate it into main directly — no `gh pr checkout`
git checkout main && git merge --ff-only origin/main        # main current
git merge --no-ff refs/review/pr-290-head -m "Merge PR #290: <title>"

# 3. apply the review fixes ON main now (the merged tree is the working tree)
#    ...edit files...
git commit -am "fix(review): <summary>"      # separate, labeled commit

# 4. verify the combined tree (Step 3 gate), then push
git push origin HEAD:main                     # one-shot push of current HEAD to main
gh pr view 290 --json state,mergedAt          # → MERGED
```

Two gotchas seen on PR #290:

- **`git merge-base --is-ancestor origin/main <PRhead>` can return false even when the PR body claims "main is an ancestor"** — `main` had a later docs-only commit the PR didn't include. A `--no-ff` 3-way merge handles the divergence cleanly; don't expect a fast-forward. Inspect any conflict by hand — never "accept mine" wholesale.
- **`git push origin HEAD:main`** pushes your current HEAD to `main` in one shot (the merge commit + the `fix(review)` commit together). Keep the `--no-ff` merge commit so the PR head stays reachable (Merged, not Closed).

## Why This Matters

- **GitHub's Merged state is reachability-based, not button-based.** GitHub marks a PR Merged (purple) when its head commit becomes reachable from the base branch, however the push happened. A local `--no-ff` merge pushed to `origin/main` satisfies that — the PR shows Merged, attributed to the pusher, with full history preserved.
- **One deploy ships the correct final state.** Merge-then-fix opens a transient production window where the regression is live; layering the fix into the same merge closes that gap.
- **`maintainerCanModify: true` is a GitHub-API permission, not a git-remote permission.** The Merge button and web editor act through the GitHub API on your behalf; a local `git push <fork-remote>` authenticates directly against the fork and is a different code path the flag does not unlock.
- **It also sidesteps the Vercel fork-auth gate.** The merge commit is authored on origin, not on the fork, so the per-commit fork-auth gate does not re-fire (see Related) — no `--admin` workaround needed.
- **Direct push to `main` bypasses PR CI** — the local verification in Step 3 is the whole safety net.
- **An auto-deploy `main` makes the migration-applied check (Step 3.5) part of that net.** Migrations here are hand-run in Supabase, decoupled from the code deploy, so a code-green PR can still take prod down the instant a route reads a column that was never added. CI never checks this; the human landing the PR is the only gate. Verify the schema dependency is live before the push — and verify it through PostgREST, not the catalog. Don't wait for the errors: they arrive as a PostgREST 400 and may reach the user as a 404, so there may be no 500 to notice.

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

**PR #290 (kenooimh fork → A47-AI, HappyHorse 1.1 + Story Studio reliability), reviewed in pr-remote scope — fix-on-`main` variant:**

```bash
# review ran without checkout (cross-repo) — inspect via the fetched ref:
git fetch --no-tags origin pull/290/head:refs/review/pr-290-head
git show 'refs/review/pr-290-head:src/lib/story-studio/model-routing.ts'   # quote paths with [id] brackets

# integrate, then fix on main:
git checkout main && git merge --ff-only origin/main
git merge --no-ff refs/review/pr-290-head -m "Merge PR #290: HappyHorse 1.1 + Story Studio brief gate, ..."
# ...apply 6 review fixes to the merged tree...
git commit -am "fix(review): address PR #290 review findings (narration, motion-board, storyboard)"

# verify combined tree (2 mission-control tests were red — but `git diff origin/main HEAD -- <those files>`
# was empty, so pre-existing on main, not our regression); tsc + vitest + next build otherwise green:
npx tsc --noEmit && npm run test:run && npm run build

git push origin HEAD:main
gh pr view 290 --json state,mergedAt   # → { "state": "MERGED", "mergedAt": "2026-06-29T10:03:34Z" }
```

The fixes were applied **after** the merge (no PR branch existed locally), and `git push origin HEAD:main` shipped the merge commit + the `fix(review)` commit together; #290 showed Merged.

**PR #291 (kenooimh fork → A47-AI, Story Studio seam routing + custom drama types), reviewed in pr-remote scope — fix-on-a-review-branch variant + migration check:**

```bash
git fetch --no-tags origin pull/291/head:refs/review/pr-291-head
# merge-base == current main HEAD, so the PR branches cleanly off main.

# verified the combined tree from a local branch at the PR head (Step 3):
git checkout -b review/pr-291 refs/review/pr-291-head
npx tsc --noEmit            # 0 errors
npx vitest run __tests__/lib/story-studio   # 103/103 pass
# full suite: only mission-control/page-filter.test.ts red — `git diff` vs main empty → pre-existing (3rd PR to hit it)

# applied the one review fix (dead DramaSubgenre imports left by a sub_genre cast widening to string),
git commit -m "fix(review): drop unused DramaSubgenre type imports (PR #291)"

# Step 3.5 — the PR's 7 routes SELECT a NEW column; confirmed it's applied in prod BEFORE pushing:
#   SELECT ... WHERE table_name='story_projects' AND column_name='sub_genre_guidance';  → one row ✓

git checkout main && git merge --no-ff review/pr-291 -m "Merge PR #291: Story Studio seam routing ..."
git push origin main
gh pr view 291 --json state,mergedAt   # → { "state": "MERGED", "mergedAt": "2026-06-30T12:03:31Z" }
```

Same outcome as #290; the only added gate was the prod-schema check (Step 3.5) because the PR's routes read a hand-applied column. Note the project has **no eslint and `noUnusedLocals` is off**, so the unused-import finding was a cleanup nit, not a build break — `tsc` stayed green with or without the fix.

## Related

- [`integration-issues/fork-based-pr-merge-workflow-and-conflict-resolution.md`](../integration-issues/fork-based-pr-merge-workflow-and-conflict-resolution.md) — the **sibling strategy** for the *writable* fork: resolve conflicts locally and push back **to the fork remote**. Use that when you have write access to the fork; use this doc when the fork is read-only. (That doc's push-to-fork step is now partially stale for the `kenooimh` fork, which 403s — see the project memory note `git-push-setup`.)
- [`integration-issues/vercel-fork-auth-gate-per-commit-sha.md`](../integration-issues/vercel-fork-auth-gate-per-commit-sha.md) — the Vercel fork-auth gate is per-commit-SHA; this no-ff-to-main landing avoids it entirely (the merge commit is authored on origin), so the `gh pr merge --squash --admin` workaround isn't needed for this flow.
- [`code-review/merge-conflict-accept-mine-silent-feature-reversion.md`](../code-review/merge-conflict-accept-mine-silent-feature-reversion.md) — the `--no-ff` merge here is the safe alternative to the wholesale "accept mine" anti-pattern that doc documents.
- Shipped landing PR #280 (merge `01bc5200`, review-fix commit `287aff48`).
- Shipped landing PR #290 (merge `77deed91`, review-fix commit `b55ff6f3`) — the pr-remote fix-on-`main` variant above.
- Shipped landing PR #291 (merge `280e372a`, review-fix commit `fd10df96`) — pr-remote review, fixed on a local review branch, added the prod-schema dependency check (Step 3.5) before the auto-deploy push.
