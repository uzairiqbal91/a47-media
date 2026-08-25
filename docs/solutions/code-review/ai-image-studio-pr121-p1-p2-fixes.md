---
title: "AI Image Studio PR #121 — P1/P2 Code Review Fixes"
category: code-review
date: 2026-03-17
pr: 121
branch: feat/ai-image-studio
component: ai-image-studio
module:
  - src/app/api/ai-images/
  - src/components/ai-images/
  - src/lib/ai/ai-image-models.ts
tags:
  - code-review
  - security
  - ssrf
  - react-hooks
  - rate-limiting
  - performance
  - byteplus
  - seedream
  - soft-delete
severity:
  p1: 5
  p2: 5
status: fixed
---

# AI Image Studio PR #121 — P1/P2 Code Review Fixes

PR #121 code review for the AI Image Studio identified 5 P1 and 5 P2 issues spanning security (SSRF via permissive subdomain matching, rate limit bypass via hard-delete), reliability (missing storage bucket migration, no API retry/backoff), React correctness (hooks ordering violation, unguarded findIndex), performance (memory doubling, sequential queries), and UX consistency (alert() instead of toast, flash of empty state). All 10 issues were fixed and verified with browser tests before merge.

## Review Methodology

7 parallel review agents: Security Sentinel, Performance Oracle, Architecture Strategist, TypeScript Reviewer, Code Simplicity Reviewer, Agent-Native Reviewer, Learnings Researcher. Browser tests via agent-browser on localhost:3000.

---

## P1 — Critical Fixes

### 1. React Hooks Violation (ImageLightbox.tsx)

**Problem**: Early return `if (!image) return null` on line 41 sat between `useState`/`useCallback` hooks and `useEffect` hooks. This violates React Rules of Hooks — hooks called conditionally will crash at runtime.

**Fix**: Moved the early return after ALL hook declarations. Guard now executes after all `useState`, `useCallback`, and `useEffect` calls.

**File**: `src/components/ai-images/ImageLightbox.tsx`

### 2. SSRF — Reference URL Validation Too Broad (route.ts)

**Problem**: `isAllowedReferenceUrl()` checked `hostname.endsWith('.supabase.co')`, accepting any Supabase project's storage URLs. An attacker could create a free Supabase project and pass that URL as a reference image.

**Fix**: Pin validation to the project's own Supabase hostname using `new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname` for exact-match comparison.

**File**: `src/app/api/ai-images/route.ts:27-36`

### 3. Missing Storage Bucket Creation in Migration

**Problem**: Storage policy migration had a comment "Bucket must be created manually in Supabase dashboard" but the AI Videos migration properly included `INSERT INTO storage.buckets ... ON CONFLICT DO NOTHING`. Deploying to a fresh environment would silently fail on all uploads.

**Fix**: Added `INSERT INTO storage.buckets (id, name, public) VALUES ('ai-generated-images', 'ai-generated-images', true) ON CONFLICT (id) DO NOTHING;` to the migration.

**File**: `supabase/migrations/20260316_ai_images_storage_policies.sql`

### 4. No Retry/Backoff on Seedream API Calls (route.ts)

**Problem**: `generateSingleImage()` had zero retry logic. The video pipeline's `submitSeedanceJob()` already had 3x retry with exponential backoff for the same BytePlus API family. Batch operations (4 parallel calls) are likely to hit 429 responses.

**Fix**: Added `isRetryableStatus()` (429 + 5xx), `sleepWithJitter()`, and 3-attempt loop with exponential backoff (1s/2s/4s base + random jitter). Client errors (400/401/403) fail immediately.

**File**: `src/app/api/ai-images/route.ts:39-101`

### 5. Daily Rate Limit Bypassable via Delete

**Problem**: DELETE endpoint hard-deleted rows from the database. The 24-hour rate limit counted existing rows with `gte('created_at', oneDayAgo)`. A user could generate 20 images (hitting the limit), delete all 20, and generate 20 more — effectively unlimited.

**Fix**:
- Added `deleted_at TIMESTAMPTZ` column to migration
- Changed DELETE to soft-delete: `UPDATE SET deleted_at = now()`
- Display/list queries filter `.is('deleted_at', null)`
- Rate limit count includes all rows (both active and soft-deleted)
- Client-side `handleDelete` no longer increments `remaining`

**Files**: `supabase/migrations/20260316_create_ai_image_generations.sql`, `src/app/api/ai-images/[id]/route.ts`, `src/app/api/ai-images/route.ts`, `src/components/ai-images/AiImageStudio.tsx`

---

## P2 — Quality & Performance Fixes

### 6. alert() Replaced with toast()

5 instances of `window.alert()` replaced with `toast.error()` from sonner, matching the AI Videos pattern. `alert()` blocks the UI thread and cannot be styled.

**Files**: `src/components/ai-images/AiImageStudio.tsx`, `src/components/ai-images/ImagePromptBar.tsx`

### 7. Memory Optimization in Image Download

- Changed `new Uint8Array(buffer)` to `Buffer.from(await imageRes.arrayBuffer())` (shares memory, halves peak usage)
- Passed shared `serviceClient` as parameter to `downloadAndReupload()` instead of creating one per image via `createServiceClient()`

**File**: `src/app/api/ai-images/route.ts:103-136`

### 8. Flash of Empty State After Generation

Removed redundant `setImages` that stripped placeholders before the refresh fetch completed. Now goes straight to server refresh with fallback — no visible flash.

**File**: `src/components/ai-images/AiImageStudio.tsx`

### 9. Parallel GET Queries with Promise.all()

Two independent DB queries (image list + rate limit count) wrapped in `Promise.all()` in both the GET API route and SSR page. Saves ~50-100ms per request.

**Files**: `src/app/api/ai-images/route.ts`, `src/app/dashboard/ai-images/page.tsx`

### 10. Lightbox -1 Index Guard

Added `resolvedLightboxIndex` via `useMemo` that returns `null` when `findIndex` returns -1. Memoized `lightboxImages` array to prevent duplicate filtering.

**File**: `src/components/ai-images/AiImageStudio.tsx`

---

## Prevention Checklist for Future AI Features

This PR's issues stem from **copy-paste degradation**: the developer referenced AI Videos code but missed hardening applied over time. Future AI feature integrations should verify:

### Security
- [ ] External URL inputs validated against shared SSRF allowlist (exact hostname, not suffix)
- [ ] Rate limits count submissions, not surviving rows (delete-resistant)
- [ ] Reference/input URLs pinned to project's own Supabase hostname

### Resilience
- [ ] External API calls wrapped in retry-with-backoff (3x on 429/5xx)
- [ ] Migrations include bucket creation (`INSERT INTO storage.buckets ON CONFLICT DO NOTHING`)
- [ ] `maxDuration` exported from routes doing external downloads

### Frontend
- [ ] All hooks called unconditionally at component top (no early returns before hooks)
- [ ] No `alert()`/`confirm()` — use `toast()` from sonner
- [ ] `findIndex` results checked for -1 before use
- [ ] Loading states preserve existing data (no flash)

### Performance
- [ ] No unnecessary buffer copies (`Buffer.from()` not `new Uint8Array()`)
- [ ] Independent DB queries wrapped in `Promise.all()`
- [ ] Shared `serviceClient` passed as parameter, not created per-call

---

## Related Documentation

- [AI Image Studio Implementation](../integration-issues/byteplus-seedream-ai-image-studio-implementation.md) — Full implementation blueprint
- [BytePlus Seedance SSRF Allowlist](../integration-issues/byteplus-seedance-polling-broken-response-path-and-ssrf-allowlist.md) — SSRF allowlist pattern origin
- [AI Video P1/P2 Fixes](../security-issues/video-generator-code-review-p1-p2-fixes.md) — Same review patterns applied to AI Videos
- [AI Video Rate Limiting](../security-issues/ai-video-api-concurrency-rate-limiting.md) — Rate limit pattern template
- [AI Video Queue PR #119 Fixes](ai-video-queue-pr119-p1-p2-fixes.md) — CAS guard and cron auth patterns
- [AI Video Reference Image PR #120 Fixes](ai-video-reference-image-pr120-prefill-visibility-bug.md) — Collapsible section prefill pattern

## Systemic Recommendation

Extract shared utilities from AI Videos before building the next similar feature:
1. `src/lib/security/validate-external-url.ts` — SSRF allowlist check
2. `src/lib/api/retry-fetch.ts` — retry with exponential backoff
3. `src/lib/storage/proxy-upload.ts` — download from CDN, upload to Supabase

Each exists today as inline code in the video feature. Extracting them turns tribal knowledge into importable functions.
