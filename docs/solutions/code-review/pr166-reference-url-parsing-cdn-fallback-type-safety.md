---
title: "PR #166 review: shared reference URL parser, CDN reupload signal, batch error reporting, type narrowing"
date: 2026-04-01
category: code-review
module: AI Image & Video Generation
problem_type: logic_error
component: api_endpoint
severity: high
symptoms:
  - Dual-format reference_image_url column parsed ad-hoc in two UI components
  - Swap-frame silently returns expiring CDN URL when Supabase reupload fails
  - CDN expiry check reports only first failed frame, masking second
  - generateSingleImage union type accepts string or array without normalization
root_cause: logic_error
resolution_type: code_fix
tags:
  - ai-images
  - ai-videos
  - swap-frame
  - type-safety
  - error-handling
  - cdn-expiry
  - reference-images
  - code-review
---

# PR #166 review: shared reference URL parser, CDN reupload signal, batch error reporting, type narrowing

## Problem

Code review of PR #166 identified four related defects in the AI video/image pipeline where data format changes (multi-reference image support) were introduced without consistent handling. Parsing logic was duplicated, failure modes were silent, error reporting was incomplete, and function signatures were ambiguous.

## Symptoms

1. **Duplicated parsing**: `ImageLightbox.tsx` and `AiImageStudio.tsx` each independently implemented try/catch blocks to parse `reference_image_url` (which now stores JSON arrays instead of plain URL strings). Any new code path reading the column would need to re-implement the same logic.

2. **Silent CDN fallback**: `swap-frame/route.ts` returned success with a CDN URL (24h TTL) when Supabase reupload failed, without telling the client. User sees "frame generated successfully" but the URL dies within a day, causing 410 errors on video generation.

3. **Single-failure reporting**: `ai-videos/route.ts` ran parallel HEAD checks on `firstFrameUrl` and `lastFrameUrl` but used `.find()` — only the first failure was reported. If both frames expired, the user would fix one, retry, and immediately hit the second error.

4. **Union type ambiguity**: `generateSingleImage()` accepted `referenceImageUrls?: string | string[]`. BytePlus Seedream API accepts either, but the union type masked the intended contract (always array).

## What Didn't Work

The original PR #165/#166 code introduced these issues:

- **JSON column format** added without a shared parsing helper — each consumer implemented its own try/catch
- **Reupload failure** caught and logged but execution continued silently, returning the CDN URL as if the reupload succeeded
- **`.find()` on parallel results** — a natural pattern but wrong when you need all failures, not just the first
- **Union type** was expedient (BytePlus API accepts both) but semantically incorrect at the TypeScript boundary

## Solution

### Fix 1: Shared `parseReferenceImageUrls()` helper

**File**: `src/lib/ai/ai-image-models.ts`

```typescript
// Single source of truth for parsing dual-format reference_image_url column
export function parseReferenceImageUrls(raw: string | null | undefined): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) return parsed.filter((u): u is string => typeof u === 'string')
  } catch {
    // Not JSON — treat as a single URL (legacy format)
  }
  return [raw]
}
```

Replaces duplicated try/catch in `ImageLightbox.tsx` and `AiImageStudio.tsx`.

### Fix 2: `reuploadFailed` signal to client

**File**: `src/app/api/ai-videos/swap-frame/route.ts`

```typescript
// Response now signals reupload failure
let reuploadFailed = false
// ... reupload attempt ...
// On failure:
reuploadFailed = true

return NextResponse.json({
  frameUrl,        // Supabase URL or CDN fallback
  mismatchSummary,
  correctedPrompt,
  reuploadFailed,  // NEW: true when using CDN fallback
})
```

**File**: `src/components/ai-videos/useRefinementChat.tsx`

```typescript
// Client warns user about temporary URL
if (data.reuploadFailed) {
  warnings.push('Frame saved temporarily (expires in ~24h). Use it soon or regenerate later.')
}
```

### Fix 3: Report all CDN expiry failures

**File**: `src/app/api/ai-videos/route.ts`

```typescript
// Before: only first failure
const cdnFailure = cdnResults.find(r => r !== null)

// After: all failures collected and reported
const cdnFailures = cdnResults.filter((r): r is NonNullable<typeof r> => r !== null)
if (cdnFailures.length > 0) {
  const parts = cdnFailures.map(f => {
    const name = f.label === 'firstFrameUrl' ? 'first' : 'last'
    return f.reason === 'expired'
      ? `The ${name} frame image has expired`
      : `The ${name} frame image is unreachable`
  })
  const msg = `${parts.join(' and ')}. Please regenerate using Swap Frame.`
  return NextResponse.json({ error: msg }, { status: 410 })
}
```

### Fix 4: Narrow type to `string[]`

**File**: `src/lib/ai/seedream.ts`

```typescript
// Before: union type
referenceImageUrls?: string | string[]
...(referenceImageUrls ? { image: referenceImageUrls } : {})

// After: array only, with length check
referenceImageUrls?: string[]
...(referenceImageUrls?.length ? { image: referenceImageUrls } : {})
```

## Why This Works

All four issues share a root cause: **data format changes introduced without consistent handling at the boundary**.

- **Shared helper** creates a single contract for the dual-format column. New code paths import `parseReferenceImageUrls()` instead of re-implementing parsing.
- **Explicit failure signal** transforms a silent fallback into an informed user decision. The CDN URL still works as a short-term fallback, but the user knows it's temporary.
- **`.filter()` over `.find()`** collects all parallel results. The user sees every problem in one attempt instead of cascading errors.
- **Narrowed type** enforces the intended contract at compile time. Callers must normalize strings to arrays before calling.

## Prevention

1. **Data format migrations need shared helpers**: When changing a column's format (string to JSON array), introduce a parsing helper in the same PR. Export from the model file so all consumers use the same logic.

2. **Never silently swallow fallbacks**: When a secondary operation (reupload, CDN refresh) fails and you fall back to a degraded result, signal it in the response. Return a status flag alongside the data so downstream code can warn users.

3. **Batch error collection from parallel checks**: When using `Promise.all()` with validation checks, use `.filter()` to collect all failures, not `.find()` for just the first. Report all issues in one pass to avoid retry cascades.

4. **Exact types at call boundaries**: Use precise types (`string[]`, not `string | string[]`) at function signatures. Unions belong at data parsing layers. Once data is normalized, callers work with the narrow form.

## Related Issues

- [byteplus-cdn-proxy-cors-ssrf-partial-mp4.md](../integration-issues/byteplus-cdn-proxy-cors-ssrf-partial-mp4.md) — SSRF allowlist and proxy redirect handling in same PR
- [seedream-5-0-reference-image-parameter-format-silent-ignore.md](../integration-issues/seedream-5-0-reference-image-parameter-format-silent-ignore.md) — Seedream `image` parameter format discovery
- [ai-video-immediate-cdn-serve-background-reupload.md](../performance-issues/ai-video-immediate-cdn-serve-background-reupload.md) — CDN immediate serve pattern (reupload status field)
- [compound-conditional-operator-precedence-swap-frame-fallback.md](../logic-errors/compound-conditional-operator-precedence-swap-frame-fallback.md) — Related swap-frame error handling bug
- PR #166: https://github.com/andreteow/a47-newsroom-platform-andre/pull/166
