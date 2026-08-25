---
title: "PR #197 closed — rebase silently dropped CLAUDE.md rules + untracked files never committed"
type: build_error
status: solved
date: 2026-04-19
component: git workflow / PR process
tags: [rebase, claude-md, build-failure, pr-process, multi-session]
---

# PR #197 Rebase — Dropped Rules + Missing Files

## Problem

PR #197 (`feat/a47-internal-templates`) was closed by Andre because:
1. Build failed — duplicate `VALID_TABS` declaration in `templates/page.tsx`
2. Internal template files (`InternalTemplatesSection.tsx`, `InternalTemplateCard.tsx`, `a47-internal-templates.ts`) were missing from the PR
3. CLAUDE.md lost upstream rules (LinkedIn no-PKCE, 8 Seedance 2.0 entries, Rebase verification rule, T2V model row)

## Root Causes

### 1. Files created by another session, never committed
Another Claude Code session created the internal template files locally. Our session staged only the files WE changed (`git add <specific files>`). The untracked files existed locally but were never in any commit. `VideoTemplateCatalog.tsx` imported `InternalTemplatesSection` — so the build would fail on a clean checkout.

**Prevention:** After staging, always run `git status --short | grep "^??"` and cross-check against imports in committed code.

⚠ **That check catches one of the two ways another session's work reaches you, not both.** It sees their *untracked files*. It cannot see their *committed* work arriving through your branch's base — if a peer session moved `HEAD` before you ran `git checkout -b`, their commit is already an ancestor of yours and `git status` is clean. The complementary check is a diffstat comparison after the merge (files landed vs. files you authored), and the prevention is naming the base: `git checkout -b <name> origin/main`. See [`git checkout -b` branches from live HEAD](../workflow-issues/git-checkout-b-branches-from-live-head-not-the-session-banner.md).

### 2. Rebase silently replaced CLAUDE.md
Our branch had a CLAUDE.md with only our additions. Upstream's main had additional rules from merged PRs (Seedance 2.0, LinkedIn, etc.). During rebase, git saw no conflict (different sections of the file), but our version was missing the new upstream content. The rebase "succeeded" but the merged file lost upstream rules.

**Prevention:** After rebase, always run `git diff upstream/main -- CLAUDE.md | grep "^-" | head -20` to check for dropped lines.

### 3. No build check before push
We pushed without running `npm run build`. The duplicate `VALID_TABS` (from both sessions modifying the same file) would have been caught immediately.

**Prevention:** Always run `npm run build` before pushing.

## Fix Applied

1. Added the 3 missing files to git (`git add`)
2. Restored CLAUDE.md from upstream, then re-applied only our new sections (table naming, internal templates, licensed assets)
3. Removed duplicate `VALID_TABS` declaration
4. Removed personal data from CLAUDE.md (hardcoded UUID, `/Users/kenooimh/` paths)

## Pre-Push Checklist (Adopted)

```bash
# 1. Check untracked files imported by committed code
git status --short | grep "^??"

# 2. After rebase — verify CLAUDE.md not reverted
git diff upstream/main -- CLAUDE.md | grep "^-" | head -20

# 3. Run the build
npm run build

# 4. Verify PR diff
git diff upstream/main --stat
```

## Key Lesson

Multiple Claude Code sessions editing the same repo creates a risk of untracked files and rebase content loss. The CLAUDE.md file is especially vulnerable because every session adds to it. Always start CLAUDE.md edits from `upstream/main` version and add incrementally — never replace.
