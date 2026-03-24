---
title: "Feature Branch Rebase with CLAUDE.md Conflict & Cross-Fork PR"
category: code-review
tags: [rebase, merge-conflict, stash-management, selective-staging, pr-creation, cross-fork, claude-md, git-workflow]
module: Git Workflow
date: 2026-03-11
severity: medium
symptom: "Feature branch diverged from upstream/main by ~25 commits. CLAUDE.md modified by both sides. Working directory mixed AI Videos changes with unrelated worker/brainstorm files."
root_cause: "Long-running feature branch created before upstream merged Google OAuth, social media, RAG, and notifications features. CLAUDE.md conflict from upstream condensing 'Recently Completed' section while feature branch expanded entries. Working directory pollution from parallel tasks required two-stash management."
files_modified:
  - CLAUDE.md
  - src/app/api/ai-videos/[id]/route.ts
  - src/app/api/ai-videos/route.ts
  - src/app/dashboard/ai-videos/page.tsx
  - src/components/ai-videos/VideoPreview.tsx
  - src/lib/ai/ai-video-models.ts
  - src/lib/ai/ai-video-providers.ts
  - supabase/migrations/20260310_ai_videos_storage_policies.sql
related:
  - docs/solutions/code-review/merge-conflict-accept-mine-silent-feature-reversion.md
  - docs/solutions/architecture-decisions/claude-md-restructuring-25k-to-5k.md
---

# Feature Branch Rebase with CLAUDE.md Conflict & Cross-Fork PR

## Problem Summary

After building the AI Video Generator page on `feat/ai-video-generator-page`, the branch needed to be merged back to upstream (`andreteow/a47-newsroom-platform-andre`). During the ~3 days of feature work, upstream received ~25 new commits (Google OAuth, social media posting, RAG features, notifications). The working directory also contained unrelated changes (worker fixes, brainstorms, handover docs) that needed to be excluded from the PR.

Key challenges:
1. **CLAUDE.md merge conflict** — upstream condensed the "Recently Completed" section (commit `58822f4`), while the feature branch expanded entries and added a new AI Videos entry
2. **Selective staging** — 15 AI Videos files needed to be committed; 4 unrelated modified files and 7 unrelated untracked files needed to be excluded
3. **Two-stash management** — AI Videos changes and unrelated changes had to be stashed separately, then restored in the right order after rebase

## Solution

### Step 1 — Stash in Two Batches

Separate AI Videos changes from unrelated changes:

```bash
# Batch 1: AI Videos files (the ones we want in the PR)
git stash push -m "P1/P2 fixes + CLAUDE.md updates" -- \
  CLAUDE.md \
  src/app/api/ai-videos/[id]/route.ts \
  src/app/api/ai-videos/route.ts \
  src/app/dashboard/ai-videos/page.tsx \
  src/components/ai-videos/AiVideoStudio.tsx \
  # ... other AI Videos files

# Batch 2: Everything else (worker files, brainstorms, etc.)
git stash push -m "unrelated changes"
```

**Why two batches**: Isolates the conflict-prone file (`CLAUDE.md`) with its related changes. The unrelated stash typically applies cleanly after rebase.

### Step 2 — Rebase on Upstream

```bash
git fetch upstream main
git rebase upstream/main
# Successfully rebased 3 commits with no code conflicts
```

### Step 3 — Restore AI Videos Stash (Triggers Conflict)

```bash
git stash pop stash@{1}   # The AI Videos stash (second in the list)
# CONFLICT (content): Merge conflict in CLAUDE.md
# All other files applied cleanly
```

### Step 4 — Resolve CLAUDE.md Conflict

The conflict was in the "Recently Completed" section:

- **Upstream** (`<<<<<<< Updated upstream`): Condensed entries with `(older entries in [docs/HISTORY.md])` header
- **Ours** (`>>>>>>> Stashed changes`): Verbose entries + new AI Video Generator entry

**Resolution**: Keep upstream's condensed format, add AI Videos entry in the same condensed style:

```markdown
**Recently Completed** (older entries in [docs/HISTORY.md](docs/HISTORY.md)):
- AI Video Generator page (`/dashboard/ai-videos`): Full-stack text-to-video generation
  with Seedance 1.5 (BytePlus) and Wan 2.6 (DashScope). P1/P2 code review fixes applied.
  Documented in `docs/solutions/security-issues/video-generator-code-review-p1-p2-fixes.md`.
  (Mar 10, 2026)
- [existing upstream entries unchanged...]
```

**Key principle**: Respect upstream's intentional design choice to condense entries. New entries should follow the same brevity pattern.

### Step 5 — Mark Resolved and Restore Unrelated Stash

```bash
git add CLAUDE.md                  # Mark conflict as resolved
git stash pop stash@{0}            # Restore unrelated changes — applies cleanly
git stash drop stash@{0}           # Drop the P1/P2 stash (kept due to conflict)
```

**Important**: When `git stash pop` encounters a conflict, the stash is NOT auto-dropped. You must manually `git stash drop` after resolving.

### Step 6 — Selective Staging

Stage only AI Videos files. The stash pop already staged most files; add untracked ones:

```bash
git add \
  src/components/ai-videos/VideoPreview.tsx \
  supabase/migrations/20260310_ai_videos_storage_policies.sql \
  docs/solutions/integration-issues/byteplus-seedance-polling-broken-response-path-and-ssrf-allowlist.md \
  docs/solutions/security-issues/video-generator-code-review-p1-p2-fixes.md

# Verify: 15 files staged, unrelated files remain unstaged
git diff --cached --stat   # Should show only AI Videos files
git diff --stat            # Should show unrelated files (worker, brainstorms)
```

### Step 7 — Commit, Push, and Create PR

```bash
# Commit with conventional format
git commit -m "fix(ai-videos): apply P1/P2 code review fixes and redesign form UX"

# Push with --force-with-lease (required after rebase, safer than --force)
git push -u origin feat/ai-video-generator-page --force-with-lease

# Create cross-fork PR targeting upstream
gh pr create \
  --repo andreteow/a47-newsroom-platform-andre \
  --base main \
  --head kenooimh:feat/ai-video-generator-page \
  --title "feat: AI Video Generator page with Seedance 1.5 + Wan 2.6 T2V" \
  --body "..."
```

**Result**: PR #100 created at `https://github.com/andreteow/a47-newsroom-platform-andre/pull/100`

## Key Decisions

| Decision | Rationale |
|----------|-----------|
| Two-batch stashing | Isolates conflict-prone CLAUDE.md from clean unrelated changes |
| Restore AI Videos stash first | Triggers conflict while context is fresh; unrelated stash applies cleanly after |
| Adopt upstream's condensed CLAUDE.md format | Upstream intentionally migrated to shorter entries; respect the design choice |
| `--force-with-lease` (not `--force`) | Verifies remote hasn't changed since last fetch — prevents overwriting concurrent pushes |
| Selective staging (not `git add .`) | Keeps PR focused on single feature; unrelated files remain for separate commits |

## Common Pitfalls

```bash
# ❌ Stash pop after conflict doesn't auto-drop
git stash pop     # Conflict! Stash still exists
git stash pop     # WRONG — pops the SAME stash again

# ✅ Manually drop after resolving
git add CLAUDE.md
git stash drop stash@{0}   # Now it's safe

# ❌ git add . includes unrelated files
git add .         # Stages worker backups, brainstorms, handover docs

# ✅ Stage specific files or use stash-based staging
git add src/components/ai-videos/VideoPreview.tsx

# ❌ --force after rebase (unsafe)
git push --force  # Could overwrite concurrent pushes

# ✅ --force-with-lease (safe)
git push --force-with-lease  # Checks remote hasn't changed
```

## Prevention Strategies

### 1. Sync Upstream Frequently

Rebase every 3-5 days during feature development to avoid large divergence:

```bash
git fetch upstream main
git rebase upstream/main
# Small conflicts are easier than 25-commit rebases
```

### 2. Keep Working Directory Clean

Commit feature changes frequently. Don't accumulate unrelated files:

```bash
# Good: commit as you go
git add src/components/ai-videos/VideoCard.tsx
git commit -m "feat(ai-videos): add video card component"

# Bad: accumulate everything, sort it out at PR time
# (leads to two-stash situations)
```

### 3. CLAUDE.md Topic File Pattern

Instead of modifying CLAUDE.md directly, add feature-specific entries to topic files. This prevents conflicts when multiple branches modify CLAUDE.md. See `docs/solutions/architecture-decisions/claude-md-restructuring-25k-to-5k.md`.

### 4. Pre-Rebase Checklist

Before rebasing any feature branch:

- [ ] `git status` — inventory all changes
- [ ] Identify which files belong to the feature vs. unrelated work
- [ ] Stash with descriptive messages
- [ ] `git fetch upstream main` — sync upstream
- [ ] `git log --oneline upstream/main ^HEAD` — see how many commits behind

## Verification

After completing the workflow:

```bash
# Verify clean commit history
git log --oneline -5

# Verify PR targets correct repo
gh pr view 100 --json baseRepository

# Verify only feature files in PR diff
git diff upstream/main...HEAD --stat

# Verify no conflict markers in committed files
grep -r "<<<<<<" src/ CLAUDE.md
```
