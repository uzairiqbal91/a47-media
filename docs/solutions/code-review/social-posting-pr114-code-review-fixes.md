---
title: "Social Posting PR #114 — P1/P2 Code Review Fixes"
category: code-review
date: 2026-03-14
tags: [social-posting, security, idor, ssrf, typescript, code-deduplication, linkedin, facebook, instagram, x-twitter]
modules: [src/app/api/linkedin, src/app/api/facebook, src/app/api/instagram, src/app/api/x, src/lib/social, src/components/library]
---

## Problem

PR #114 added social posting capabilities (LinkedIn, Facebook, Instagram, X/Twitter) for multi-image, carousel, video, and text posts. Code review identified 5 critical (P1) and 8 important (P2) issues across 8+ API routes and several frontend modals.

## P1 Fixes (Security / Reliability)

### 1. Missing IDOR Protection
**Routes affected:** All new social posting routes lacked ownership verification.
**Fix:** Added `verifyContentOutputOwnership()` from `src/lib/social/verify-ownership.ts` to every route before processing. This shared utility joins `content_outputs → runs → publishers` to confirm the authenticated user owns the content.

### 2. SSRF via Unvalidated Image URLs
**Fix:** Created `ALLOWED_IMAGE_HOSTS` allowlist in `src/lib/social/image-utils.ts` with `isAllowedImageHost()` validation. Only Supabase storage URLs pass through to external APIs.

### 3. Missing `maxDuration` Export
**Routes affected:** Instagram and X routes could be killed by Vercel's 10s default timeout during multi-step uploads.
**Fix:** Added `export const maxDuration = 300` to all social posting routes.

### 4. Error Message Leakage
**Fix:** Created `sanitizeErrorForUser()` in `post-helpers.ts` — strips API paths, token fragments (40+ char alphanumeric strings), and truncates to 200 chars. Raw errors logged server-side only.

### 5. LinkedInPostModal Race Condition
**Symptom:** `useEffect` for data loading had `modalState` in its dependency array, causing re-fires when state changed.
**Fix:** Introduced `initializedRef` (useRef boolean) to gate data loading. Separated `loadingImages` into its own boolean state. Removed `modalState` from the data-loading effect's dependencies.

## P2 Fixes (Quality / Consistency)

### 6. Canonical Type for ContentOutputDetails (#224)
**Problem:** 4 divergent `ContentOutputDetails` interfaces across files.
**Fix:** Created `src/types/content-output.ts` with single canonical type. All consumers import from there.

### 7. Error Sanitization in DB (#225)
**Fix:** `handlePostFailure()` now calls `sanitizeErrorForUser()` before writing to `content_output_posts.error_message` and notification messages.

### 8. Duplicate Post Guard (#226)
**Fix:** `isPostAlreadyInProgress()` checks for `status = 'uploading'` before allowing new posts. Returns 409 if already in progress. Added to all routes.

### 9. Migration Comment (#227)
**Fix:** Added SQL comment documenting that `UNIQUE(content_output_id, platform)` is intentional and `post_type` is informational only.

### 10. Remove `any` Types (#228)
**Routes affected:** X post-video, verify-ownership, posting-registry.
**Fix:** Replaced `any` with `Record<string, unknown>`, typed function params with `SupabaseClient`, added explicit type assertions for API response fields.

### 11. Meta API Version Standardization (#229)
**Fix:** Updated `instagram/access-token/route.ts` from v19.0 → v22.0 to match all other Meta routes.

### 12. Eliminate Redundant DB Queries (#230)
**Routes affected:** LinkedIn post-image and post-multi-image.
**Fix:** Image URLs now extracted from `owned` data in the POST handler and passed to the background function, eliminating a second `content_outputs` query.

### 13. Bounded Parallel Image Uploads (#231)
**Routes affected:** Instagram carousel, Facebook multi-photo, LinkedIn multi-image.
**Fix:** Created `boundedParallel<T, R>()` in `post-helpers.ts` — runs async operations with configurable concurrency (default 3) while preserving input order. Prevents overwhelming provider APIs.

## Shared Utility: `src/lib/social/post-helpers.ts`

Eliminated ~200+ lines of duplicated code across 8 routes by centralizing:
- `downloadTokenData()` — OAuth token retrieval from Supabase storage
- `markPostUploading()` / `markPostCompleted()` / `markPostFailed()` — status management
- `notifyPublisher()` — notification insertion
- `handlePostFailure()` — full error flow (log raw, sanitize for DB, notify, disconnect on auth error)
- `disconnectOnAuthError()` — pattern-matched OAuth expiry detection per platform
- `boundedParallel()` — concurrent async with order preservation
- `sanitizeErrorForUser()` — strips sensitive data from error messages
- `isPostAlreadyInProgress()` — duplicate submission guard

## Key TypeScript Gotchas Encountered

### Supabase `PromiseLike` vs `Promise`
Supabase query chains (`.from().select().eq().single()`) return `PromiseLike`, not `Promise`. This means `.finally()` is not available. **Fix:** Wrap with `Promise.resolve(supabase.from(...).select(...).single())` to get a real Promise.

### `Buffer` not assignable to `BodyInit`
Node.js `Buffer` from `downloadImageBuffer()` can't be passed directly to `fetch()` body. **Fix:** Wrap with `new Uint8Array(buffer)`.

### Destructured props missing from component
`FacebookPostModal` defined `postType` in its props interface but forgot to destructure it. TypeScript only errors at usage sites, not at the destructuring omission. **Fix:** Add `postType = 'video'` to the destructured props with a default value.

## Prevention

- **Always add `verifyContentOutputOwnership()` to new social posting routes** — it's the standard IDOR guard.
- **Always add `maxDuration = 300`** to any route that calls external APIs with multi-step flows.
- **Use `post-helpers.ts`** for all new social platform integrations — don't duplicate the upload/notify/error pattern.
- **Wrap Supabase queries with `Promise.resolve()`** when you need `.finally()` in React components.
- **Use `sanitizeErrorForUser()`** before storing error messages in the database or showing them to users.
