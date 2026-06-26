---
title: "Vercel Fork-Auth Gate is Per-Commit SHA, Not Per-PR"
date: 2026-04-23
category: integration-issues
tags:
  - vercel
  - ci-cd
  - github-fork
  - pr-workflow
  - deployment
  - external-contributor
affected_components:
  - Vercel deployment CI check
  - External contributor PR workflow
severity: medium
root_cause_type: platform-safety-gate
last_updated: 2026-06-26
---

# Vercel Fork-Auth Gate is Per-Commit SHA, Not Per-PR

## Problem

External contributor (non-team-member) opens a PR from their GitHub fork. A team member clicks the Vercel "Authorize deployment" link and the preview build runs successfully. Reviewer then pushes a small follow-up commit to the same PR branch — and the Vercel check is immediately back to `"Authorization required to deploy"`, blocking merge until re-authorized.

## Symptoms

- `gh pr checks <PR>` shows `Vercel | fail | Authorization required to deploy.`
- The URL in the check is a fresh `https://vercel.com/git/authorize?...&headInfo.sha=<new-sha>` link pinned to the new commit SHA
- Previous authorization is still valid for the prior SHA — history doesn't un-deploy — but the new SHA must be authorized independently
- PR `mergeStateStatus` is `UNSTABLE` even though the only failing check is the authorization gate
- This happens every time a new commit is pushed to a fork branch, including tiny fixes like typos or review follow-ups

## Root Cause

Vercel's first-time-contributor safety gate is keyed to the **commit SHA** that triggered the check run, not to the PR number or the contributor's GitHub account. Each new commit on an external fork branch produces a new check run with a new authorize URL. Authorizing a SHA tells Vercel "this specific code is safe to deploy", which (reasonably) does not transfer to subsequent commits the contributor pushes.

Observed in practice on PR #208: pushed three commits from a fork — each required independent authorization. The prior authorization for SHA A did not apply to SHA B or C.

```
Push b01fa1d0 (initial)   → Vercel fail → team clicks authorize for b01fa1d0  → preview builds
Push c7239f2d (review fix) → Vercel fail → team clicks authorize for c7239f2d → preview builds
Push 7d11a603 (new scope)  → Vercel fail → team clicks authorize for 7d11a603 → preview builds
```

## Solution / Workarounds

Three options, pick based on how much trust is already established:

### 1. Re-authorize each new commit (safest, default)

Team member clicks the new authorize link every push. Annoying for iterative review cycles but preserves the safety gate. Use when the contributor is unknown or the PR touches sensitive paths.

### 2. `gh pr merge <PR> --squash --admin` to bypass

If code review is complete and the only failing check is the fork-auth gate, merge with admin override:

```bash
gh pr merge 208 --squash --admin
```

Because `--admin` requires the caller to have admin rights on the repo, this preserves the policy intent (only trusted maintainers can skip the gate) while unblocking the merge. Appropriate when:

- Code review is done and the reviewer has verified the diff locally
- The branch is `MERGEABLE` with the only failing check being Vercel auth
- You've already authorized at least one preview build in the PR's history to validate the build pipeline works

**Do not use `--admin`** to bypass actual build failures or pending required checks that reflect real quality gates.

### 3. Add the contributor to the Vercel team

If a contributor is going to push frequently, add them to the Vercel team so their pushes stop triggering the gate. One-time setup, long-term payoff. Scope: team-level decision, not something to do without discussion.

### 4. Land via a local `--no-ff` merge to main (avoids the gate entirely)

When you're merging the PR anyway and can land it locally (fork read-only, base branch unprotected), check out the PR, commit any review fixes, then merge the PR branch into `main` with `git merge --no-ff` and `git push origin main`. The deploy then fires from a **merge commit authored on origin**, not on the fork, so the per-SHA fork-auth gate never applies and no `--admin` override is needed. See [`../workflow-issues/fork-pr-read-only-no-ff-merge-landing.md`](../workflow-issues/fork-pr-read-only-no-ff-merge-landing.md). (Trade-off: this bypasses the PR's CI, so verify locally first — that doc covers the guardrails.)

## How to Tell It's Just the Fork-Auth Gate (vs. a Real Failure)

```bash
gh pr checks <PR>
```

- URL starts with `https://vercel.com/git/authorize?...` → it's the auth gate. Code wasn't deployed.
- URL is a deployment page (`https://vercel.com/<team>/<project>/<deployment-id>`) with "fail" state → it's a real build failure. Do not `--admin` merge.

## Prevention

1. **Batch review fixes into fewer commits** before pinging a maintainer for re-auth — amortizes the manual authorize click.
2. **Before merging, confirm the failing check is the auth URL, not a real Vercel build failure.** The URL pattern is the tell.
3. **For known-good contributors, add them to the Vercel team** — a single one-off permission action removes the friction for all subsequent PRs.
4. **Reviewers pushing fixes directly to a fork branch** (via `fork-<contributor>` remote) should expect this gate to fire on their push too, even though they're maintainers — it's keyed to the fork repo, not to who's pushing.

## Key Insight

Vercel's preview-deploy authorization is a per-SHA trust attestation, not a per-PR or per-contributor one. The naming ("Authorize deployment") suggests a one-time flip; the actual behaviour is closer to "sign this specific commit's build." Knowing this shifts your expectations for fork-PR review cycles and stops you from assuming the CI is broken when it's just waiting for the next attestation.

## Related Documentation

- `docs/solutions/integration-issues/fork-based-pr-merge-workflow-and-conflict-resolution.md` — general fork PR workflow patterns
- `docs/solutions/integration-issues/openrouter-gpt-image-2-timeout-and-db-migration.md` — PR #208 where this gotcha surfaced during review
- [`../workflow-issues/fork-pr-read-only-no-ff-merge-landing.md`](../workflow-issues/fork-pr-read-only-no-ff-merge-landing.md) — landing a read-only fork PR via local `--no-ff` merge, which sidesteps this gate (option 4 above)
