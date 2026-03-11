---
title: "Merge Conflict 'Accept Mine' Silently Reverted 12 Features Across Carousel, Webhooks, Vision API"
date_solved: 2026-03-07
severity: high
category: code-review
tags:
  - merge-conflict
  - regression
  - git-history-recovery
  - team-collaboration
  - carousel-editor
  - webhook-integration
  - vision-api
  - font-loading
components_affected:
  - src/app/globals.css
  - src/components/history/FinalContentDisplay.tsx
  - src/components/history/FinalContentVersionedDisplay.tsx
  - src/components/wizard/right-panels/ContentOutputView.tsx
  - src/components/wizard/Step7GenerateContent.tsx
  - src/app/api/webhook/n8n-callback/route.ts
  - src/app/api/webhook/n8n-images/route.ts
  - src/types/database.ts
  - src/lib/ai/openrouter.ts
  - src/lib/ai/carousel-prompts.ts
  - src/components/carousel/SeedreamImageField.tsx
  - src/app/api/runs/[id]/content/route.ts
root_cause_type: improper-merge-conflict-resolution
time_to_resolve: "~2 hours (identification + selective git history recovery)"
related_docs:
  - docs/solutions/integration-issues/fork-based-pr-merge-workflow-and-conflict-resolution.md
  - docs/solutions/build-errors/remotion-deployment-stale-source-overwrite.md
  - docs/solutions/database-issues/supabase-table-name-mismatch-content-runs-vs-runs.md
  - docs/solutions/code-review/clip-acquirer-multi-agent-review.md
---

# Merge Conflict "Accept Mine" Silently Reverted 12 Features

## Problem

Commit `a8d56e0` (PR #87, "facebook integrated on frontend" by AdeelAnwar7) merged into main and silently overwrote 76 files (+7,769/-3,273 lines). The developer resolved all merge conflicts by "accept mine", discarding features written by another team member (Ken).

### User-Facing Symptoms

1. **Carousel editor fonts wrong** — Saira SemiCondensed and Montserrat not loading, falling back to generic sans-serif
2. **"Edit Carousel" button missing** — removed from content display, no way to reach `/dashboard/carousel/[runId]/edit`
3. **n8n webhook callbacks failing** — missing `callbackSecret` in payload, auth changed from lenient to strict (rejecting n8n)
4. **Vision API calls broken** — `callOpenRouterVision` function deleted, RAG document analysis route throws import error
5. **Carousel layer overrides not working** — `SlideLayerOverride` TypeScript interface deleted

## Investigation

### Step 1: Initial Symptom — Fonts
User reported carousel fonts rendering incorrectly. Screenshot showed editor using fallback fonts instead of Saira SemiCondensed and Montserrat.

### Step 2: Git History Trace
Searched git history and found commit `a8d56e0` removed all 7 `@font-face` declarations from `globals.css`.

### Step 3: Scope Assessment
```bash
git diff HEAD~1 HEAD --stat
# 76 files changed, 7769 insertions(+), 3273 deletions(-)
```
This massive diff was a clear indicator of a bad merge resolution — far larger than a typical feature commit.

### Step 4: Per-File Regression Detection
Systematically checked each critical file:
```bash
git diff HEAD~1 HEAD -- src/app/globals.css
git diff HEAD~1 HEAD -- src/components/history/FinalContentDisplay.tsx
git diff HEAD~1 HEAD -- src/lib/ai/openrouter.ts
git diff HEAD~1 HEAD -- src/app/api/webhook/n8n-callback/route.ts
```
Each diff revealed significant removals of previously working code.

### Step 5: Recovery Using Git History
Used `git show` to extract pre-merge versions for comparison:
```bash
git show HEAD~1:src/lib/ai/openrouter.ts
```

## Root Cause

**Merge conflict resolution error in a fork-based workflow:**

1. Adeel branched from main **before** Ken's carousel/webhook features were merged
2. Adeel pulled latest main into his branch — git flagged conflicts in 76 files
3. Adeel used "Accept Mine" on **all** conflicts — silently discarding Ken's changes
4. Andre merged PR #87 without reviewing the diff scope or checking for unexpected deletions
5. Ken pulled upstream and discovered his features were gone

**Why it slipped through:** No branch protection rules, no required reviewers, no CI checks. The commit appeared clean in git (no conflict markers) because "accept mine" produces a valid merge — it just loses the other side's work.

## Solution

Restored 12 files (+331/-12 lines) from git history using `git show HEAD~1:<file>` as reference:

### 1. globals.css — Font Declarations
Restored 7 `@font-face` declarations (4 Saira SemiCondensed weights + 3 Montserrat weights):
```css
/* Carousel editor fonts — self-hosted from VPS to match ComfyUI rendering */
@font-face {
  font-family: 'Saira SemiCondensed Carousel';
  font-weight: 500;
  font-style: normal;
  font-display: swap;
  src: url('/fonts/carousel/SairaSemiCondensed-Medium.ttf') format('truetype');
}
/* ... 6 more @font-face declarations */
```

### 2. FinalContentDisplay.tsx — Edit Carousel Button
Restored imports, `runId` prop, and Link button:
```tsx
import Link from 'next/link'
import { Pencil } from 'lucide-react'

// In component props:
runId?: string

// After thumbnail strip:
{runId && (
  <Link
    href={`/dashboard/carousel/${runId}/edit`}
    className="mt-4 w-full max-w-md px-6 py-3 bg-primary text-white rounded-xl ..."
  >
    <Pencil className="w-5 h-5" />
    Edit Carousel
  </Link>
)}
```

### 3. Prop Threading (3 files)
Passed `runId` through the component chain:
- `FinalContentVersionedDisplay.tsx` → `runId={runId}` on FinalContentDisplay
- `ContentOutputView.tsx` → `runId={runId || undefined}` on FinalContentDisplay
- `Step7GenerateContent.tsx` → `runId={wizardData.runId || undefined}` on FinalContentDisplay

### 4. n8n-callback/route.ts — Webhook Auth + sourceImageUrls
Restored lenient auth (skip if secret not configured — needed for local dev):
```typescript
// Before (strict — breaks n8n callbacks):
if (!expectedSecret || authHeader !== `Bearer ${expectedSecret}`) {

// After (lenient — skip check when secret not configured):
if (expectedSecret && authHeader !== `Bearer ${expectedSecret}`) {
```

Restored `sourceImageUrls` injection into `carousel_copy.slides[i].content.image_url`.

### 5. n8n-images/route.ts — callbackSecret + Awaited Fetch
Restored `callbackSecret` in payload and changed fire-and-forget back to awaited:
```typescript
const callbackSecret = process.env.N8N_CALLBACK_SECRET || ''

// Await the fetch so Vercel doesn't kill the function before n8n receives it
const n8nResponse = await fetch(N8N_GRAPHIC_WEBHOOK_URL, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ ...payload, callbackUrl, callbackSecret }),
})
```

### 6. database.ts — SlideLayerOverride Interface
Restored deleted TypeScript interface and `layer_overrides` property:
```typescript
export interface SlideLayerOverride {
  x?: number; y?: number; width?: number; height?: number;
  fontSize?: number; opacity?: number; hidden?: boolean;
  isCustom?: boolean; contentKey?: string; fontFamily?: string;
  fontWeight?: string; color?: string;
  textAlign?: 'left' | 'center' | 'right'; lineHeight?: number;
}

export interface CarouselSlideCopy {
  // ... existing fields ...
  layer_overrides?: Record<string, SlideLayerOverride>
}
```

### 7. openrouter.ts — Vision API Function + Constants
Restored `callOpenRouterVision` exported function, `VISION_MODEL` constant, `YOUTUBE_VISION_MODEL` export, `VisionContentPart` type, and `OpenRouterVisionMessage` interface.

## Verification

| Check | Result |
|-------|--------|
| Dev server (HTTP 200) | Pass |
| Font files in `public/fonts/carousel/` | 7 TTF files present |
| `@font-face` in compiled CSS | 4 Saira + 3 Montserrat declarations |
| `callOpenRouterVision` TS import | No errors |
| New TS errors from our changes | **None** |
| Pre-existing TS errors (Adeel's code) | 6 files — unrelated |

## Prevention Strategies

### 1. Branch Protection on `main`
- Require 1+ pull request approval before merge
- Require status checks to pass (build, typecheck, tests)
- Dismiss stale approvals when new commits are pushed

### 2. Git Best Practices for Merge Conflicts
- **Never "accept mine" on files you didn't author** — inspect each conflict individually
- Use 3-way merge view (VS Code merge editor) to understand both sides
- If unsure about a file, ask the original author before resolving
- Test locally after resolving: `npm run build && npx tsc --noEmit`

### 3. PR Review Checklist
- Check `git diff --stat` — if > 50 files, request justification
- Look for unexpected deletions in files the PR author didn't write
- Verify commit message matches scope of changes
- Run `git diff upstream/main...feature-branch -- <critical-files>` on suspicious PRs

### 4. Recovery Commands
When a bad merge is discovered:
```bash
# 1. Quantify the damage
git diff HEAD~1 HEAD --stat

# 2. Per-file inspection
git diff HEAD~1 HEAD -- path/to/file.ts

# 3. Get the pre-merge version
git show HEAD~1:path/to/file.ts

# 4. Restore file to pre-merge state (preferred over pipe-to-file)
git checkout HEAD~1 -- path/to/file.ts

# 5. If total revert needed
git revert -m 1 <merge-commit-hash>
```

### 5. Post-Merge Verification Checklist
After pulling upstream changes, run these in sequence:

```bash
# 1. Scope check — investigate if more than ~20 files changed for a routine sync
git diff HEAD~1 HEAD --stat | tee /tmp/merge-diff-stat.txt
git diff HEAD~1 HEAD --name-only | wc -l

# 2. Flag files with 100+ lines deleted (likely overwritten)
git diff HEAD~1 HEAD --stat | grep -E '\-[0-9]{3,}'

# 3. Check for uniform blame date (sign of wholesale overwrite)
git blame --date=short src/lib/ai/openrouter.ts | awk '{print $4}' | sort -u
# If only one date for a large file, it was likely blanket-replaced

# 4. Verify critical exports still exist
grep -l "callOpenRouterVision\|SlideLayerOverride\|createServiceClient" \
  src/lib/ai/openrouter.ts src/types/database.ts

# 5. Check font-face count (project-specific — should be 7)
grep -c "@font-face" src/app/globals.css

# 6. TypeScript and build
npx tsc --noEmit
npm run build
```

### 6. Pre-Merge Safety (Backup Branch)
Create a backup branch before any upstream sync — zero cost, instant recovery:
```bash
git branch backup/before-upstream-merge-$(date +%Y%m%d) HEAD
git push origin backup/before-upstream-merge-$(date +%Y%m%d)
```

### 7. CODEOWNERS File
Add a `CODEOWNERS` file to auto-request reviews from file authors on any PR:
```
# CODEOWNERS
src/lib/ai/           @kenooimh
src/components/figma/ @kenooimh
src/app/api/webhook/  @kenooimh
src/types/database.ts @kenooimh
worker/               @kenooimh
```
GitHub enforces this: any PR touching owned files automatically requests the owner's review.

## Cross-References

- [Fork-Based PR Merge Workflow](../integration-issues/fork-based-pr-merge-workflow-and-conflict-resolution.md) — fork PR workflow and conflict resolution patterns
- [Remotion Stale Source Overwrite](../build-errors/remotion-deployment-stale-source-overwrite.md) — similar "wrong version overwrites correct version" pattern
- [Supabase Table Name Mismatch](../database-issues/supabase-table-name-mismatch-content-runs-vs-runs.md) — n8n webhook route table name issue (also affected by this merge)
- [Multi-Agent Code Review](./clip-acquirer-multi-agent-review.md) — review methodology that catches subtle regressions
