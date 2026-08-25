---
title: "Fork-Based PR Merge with Conflict Resolution — PR #35 video-automation"
date: 2026-02-23
category: integration-issues
tags:
  - git
  - merge-conflicts
  - fork-workflow
  - github-pr
  - multi-agent-review
  - video-automation
modules:
  - src/lib/ai/index.ts
  - src/components/wizard/Step7GenerateContent.tsx
severity: medium
status: resolved
last_updated: 2026-06-26
---

# Fork-Based PR Merge with Conflict Resolution

## Problem Statement

PR #35 (`integrate/video-automation`) was a 41-file, 5,538-addition PR from a contributor's fork (`kenooimh/a47-newsroom-platform-andre`) that needed merge conflict resolution and merging into main. After resolving 3 conflict regions across 2 files, pushing to `origin` did not update the PR — GitHub still showed the PR as CONFLICTING. The PR was tracking the fork's branch, not a branch on the upstream repository.

## Root Cause

When a pull request originates from a forked repository, the PR's head branch lives on the fork owner's remote, not on `origin`. GitHub evaluates mergeability against the fork's branch state exclusively.

Pushing conflict-resolved code to `origin` creates or updates a branch on the upstream repository (andreteow's), but has zero effect on the PR itself because the PR points at the fork owner's branch (kenooimh's). The push succeeds without error, which makes the problem invisible until you check the PR on GitHub.

The fix requires adding the fork's repository as a named remote, then pushing the conflict-resolved branch to that remote. Only once the fork's branch reflects the resolved state will GitHub recompute the merge status.

## Investigation Steps

### 1. Checkout PR and merge main

```bash
gh pr checkout 35
git merge main
# CONFLICT in src/lib/ai/index.ts
# CONFLICT in src/components/wizard/Step7GenerateContent.tsx
```

### 2. Resolve conflicts

**`src/lib/ai/index.ts`** (line 39) — PR added video storyboard exports, main added help prompt exports. Both were additive, no logical conflict:

```typescript
// Keep BOTH exports
export { buildVideoStoryboardPrompt, GENERATE_VIDEO_STORYBOARD } from './video-storyboard-prompt'
export { FAQ_CHATBOT_SYSTEM_PROMPT } from './help-prompts'
```

**`src/components/wizard/Step7GenerateContent.tsx`** (2 conflict regions) — PR added video processing handler and video UI states (polling spinner, ready player, failed state). Kept all video additions and updated surrounding conditionals.

### 3. Verify and commit

```bash
grep -rn "<<<<<<" src/ --include="*.ts" --include="*.tsx"  # No results
npm run build  # SUCCESS
git add src/lib/ai/index.ts src/components/wizard/Step7GenerateContent.tsx
git commit -m "merge: resolve conflicts with main for video automation integration"
```

### 4. Push to origin — WRONG (the gotcha)

```bash
git push origin integrate/video-automation
# Pushed successfully, BUT GitHub PR still showed CONFLICTING!
```

### 5. Discover fork origin

```bash
gh pr view 35 --json headRepository,headRepositoryOwner
# { "headRepository": "a47-newsroom-platform-andre", "headRepositoryOwner": "kenooimh" }
```

The PR head is on `kenooimh`'s fork, not `andreteow/origin`.

### 6. Add fork remote and push there

```bash
git remote add fork-kenooimh https://github.com/kenooimh/a47-newsroom-platform-andre.git
git push fork-kenooimh integrate/video-automation
```

### 7. Merge

```bash
# Wait ~5 seconds for GitHub to recompute merge state
gh pr merge 35 --merge
# SUCCESS — merged at commit d83ef14
```

### 8. Update local

```bash
git checkout main && git pull origin main
```

## Key Insight

`git push origin <branch>` succeeding is NOT confirmation that the PR was updated. When a PR comes from a fork, `origin` and the PR's head remote are two different repositories. The diagnostic command is:

```bash
gh pr view <number> --json headRepository,headRepositoryOwner
```

If `headRepositoryOwner` does not match your GitHub username, you are dealing with a fork-originated PR and must push to the fork's remote.

## Prevention Strategies

### Always inspect PR metadata first

Before touching any files, check whether the PR is fork-based:

```bash
gh pr view <number> --json headRepositoryOwner,headRefName | \
  jq '{fork_owner: .headRepositoryOwner.login, branch: .headRefName}'
```

### Use `gh pr checkout` instead of manual checkout

`gh pr checkout <number>` automatically handles remote tracking for fork-based PRs and sets up the correct upstream reference.

### Establish a pre-push confirmation step

Before typing `git push`, ask: "Is this a fork PR or a branch PR?" For fork PRs, push explicitly to the fork remote:

```bash
git push <contributor-remote> HEAD:<headRefName>
```

> **Caveat — this strategy needs WRITE access to the fork remote.** `git push <fork-remote>` fails (403) when the fork is read-only on your side, even if GitHub reports `maintainerCanModify: true` (that flag authorises GitHub-UI/API operations, not a raw `git push`). The `kenooimh` fork is read-only for us (see the project memory note `git-push-setup`), so the push-to-fork step here does **not** apply to it. This doc and [`../workflow-issues/fork-pr-read-only-no-ff-merge-landing.md`](../workflow-issues/fork-pr-read-only-no-ff-merge-landing.md) are two sibling strategies for the same problem class: use **this** doc when the fork is writable; use the read-only-fork doc (checkout PR → commit fixes locally → `git merge --no-ff` into main → push origin/main) when it is not.

### Quick-reference commands

```bash
# Full PR diagnostic
gh pr view <number> --json number,headRefName,headRepositoryOwner,headRepository

# Add fork remote
git remote add <contributor-username> https://github.com/<contributor>/<repo>.git

# Push to fork
git push <contributor-username> HEAD:<pr-branch-name>

# Verify push reached PR (SHAs should match)
gh pr view <number> --json commits --jq '.commits[-1].oid'
git rev-parse HEAD

# List all open PRs with origin
gh pr list --json number,title,headRepositoryOwner \
  --jq '.[] | "\(.number) \(.headRepositoryOwner.login) \(.title)"'
```

## Related

- PR #35: feat(video): integrate video automation pipeline
- PR #23, #21: Other fork-based PRs from `S-W-Leong` with upstream merge patterns
- `docs/solutions/security-issues/video-studio-monolith-security-refactor.md` — Related video pipeline work
- `docs/solutions/integration-issues/wizard-backend-schema-mismatch-and-execution-flow.md` — Backend integration patterns
- [`../workflow-issues/fork-pr-read-only-no-ff-merge-landing.md`](../workflow-issues/fork-pr-read-only-no-ff-merge-landing.md) — sibling strategy for when the fork is **read-only** (land via local `--no-ff` merge to main instead of pushing to the fork)
