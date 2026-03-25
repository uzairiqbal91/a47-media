---
problem_id: "pr-122-code-review-ai-video-error-handling-ux"
category: "code-review"
severity: "P1"
status: "resolved"
date_discovered: "2026-03-18"
date_resolved: "2026-03-18"
branch: "fix/show-reference-image"
pr_number: 122
affected_files:
  - "src/lib/render-markdown.tsx"
  - "src/lib/ai/condense-prompt.ts"
  - "src/app/api/ai-videos/enhance-prompt/route.ts"
  - "src/app/api/ai-videos/refine-prompt/route.ts"
  - "src/components/ai-videos/VideoRefinementChat.tsx"
  - "src/components/ai-videos/VideoRow.tsx"
  - "src/components/ai-images/ImageCard.tsx"
  - "src/components/ai-images/ImageLightbox.tsx"
  - "src/components/help/FAQChatWidget.tsx"
tags:
  - xss
  - ssrf
  - code-duplication
  - error-handling
  - ai-videos
  - input-validation
  - maxDuration
---

# PR #122 Multi-Agent Code Review: Security & Quality Fixes

## Problem Description

PR #122 introduced AI video error handling UX improvements, an enhance-prompt API with vision pre-pass, a refine-prompt chat API for iterative prompt refinement, and cross-origin download fixes. A 7-agent parallel code review (security-sentinel, performance-oracle, architecture-strategist, kieran-typescript-reviewer, code-simplicity-reviewer, agent-native-reviewer, learnings-researcher) identified 9 findings across P1, P2, and P3 severity levels.

Three P1 security and reliability issues were the most critical: an XSS vulnerability in `renderMarkdown()` where AI chat responses were passed through `dangerouslySetInnerHTML` without HTML escaping; an SSRF vector in the enhance-prompt route where user-supplied image URLs were forwarded to the Gemini vision API without origin validation; and missing JSON parse error handling plus an unbounded `originalPrompt` length in the refine-prompt route.

Four P2 issues addressed operational reliability and code quality: `maxDuration` too tight for a 3-call AI pipeline, and three instances of code duplication (download-as-blob, delete confirmation, condensing fallback).

## Root Cause

Each finding had a distinct root cause:

1. **XSS**: `renderMarkdown()` was copy-pasted between two components, both applying regex markdown transformations on raw input without an HTML escaping step. This is the **first documented XSS/dangerouslySetInnerHTML finding** in this codebase.
2. **SSRF**: The enhance-prompt route was added after the main video submission route but didn't inherit its `isValidFrameUrl()` validation — a classic "fix applied to one code path but missed in sibling" pattern (documented as recurring in `inconsistent-error-sanitization-and-auth-guards.md`).
3. **Input validation**: Inconsistent defensive patterns between two routes written in the same PR — one wrapped `request.json()` in try-catch, the other didn't.
4. **maxDuration**: Calculated from a single call's timeout but the route chains 3 sequential calls.
5. **Duplication**: Three separate instances of the "rule of three" pattern — same logic in 3+ places without extraction.

## Solution

### Fix 1: XSS in renderMarkdown() — P1

Created shared `src/lib/render-markdown.tsx` with `escapeHtml()` applied **before** regex markdown replacements:

```typescript
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export function renderMarkdown(text: string) {
  // Escape HTML first, then apply markdown regex transforms
  let processed = escapeHtml(line)
  processed = processed.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
  // ...
}
```

Both `VideoRefinementChat.tsx` and `FAQChatWidget.tsx` now import from the shared utility.

### Fix 2: SSRF in enhance-prompt — P1

Added `isValidImageUrl()` validation requiring URLs match the Supabase storage prefix:

```typescript
const FRAME_URL_PREFIX = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/ai_videos/`

function isValidImageUrl(url: string | undefined, userId: string): boolean {
  if (!url) return true
  return url.startsWith(`${FRAME_URL_PREFIX}${userId}/uploads/`)
}
```

All image URLs are validated before being forwarded to the vision API.

### Fix 3: JSON try-catch + length limit — P1

- **enhance-prompt**: Wrapped `request.json()` in try-catch with `unknown` body typing (matching refine-prompt's pattern).
- **refine-prompt**: Added `originalPrompt` length limit of 2000 chars.

### Fix 4: maxDuration increase — P2

Increased from 45 to 60 on both routes. Calculation: vision pre-pass (10s) + enhancement (25s) + condensing fallback (15s) = 50s worst case + buffer.

### Fix 5: Download duplication — P2

`ImageCard` and `ImageLightbox` now import `downloadFile()` from the shared utility at `@/components/ai-videos/utils` instead of inlining the fetch-as-blob pattern.

### Fix 6: Delete confirm duplication — P2

Extracted `DeleteConfirmButton` component encapsulating `showConfirm`/`isDeleting` state and the Yes/No toggle UI. Used by `FailedRow`, `CancelledRow`, and completed `VideoRow`.

### Fix 7: Condense duplication — P2

Extracted `condensePromptIfNeeded()` to `src/lib/ai/condense-prompt.ts`:

```typescript
export async function condensePromptIfNeeded(text: string, maxChars = 1500): Promise<string> {
  const trimmed = text.trim()
  if (trimmed.length <= maxChars) return trimmed
  const condensed = await callOpenRouter(/* condensing prompt */, trimmed, { temperature: 0.3, maxTokens: 500 })
  return condensed.trim()
}
```

Both `enhance-prompt` and `refine-prompt` now call this shared function.

## Prevention Strategies

### XSS Prevention
- **Rule**: Never pass unsanitized strings to `dangerouslySetInnerHTML`. Always escape HTML entities first, then apply trusted transformations.
- **Grep check**: Search for `dangerouslySetInnerHTML` before every PR merge. If the input comes from AI responses, user input, or DB text, it MUST be escaped.
- **Test**: Input containing `<script>alert(1)</script>` or `<img onerror=...>` must render as visible text.

### SSRF Prevention Checklist (for new API routes)
1. Does the route accept a URL from the client? Check body fields, query params.
2. Validate against an allowlist of hosts (use existing `ALLOWED_VIDEO_HOSTS` / `isAllowedImageHost()` patterns).
3. Block private/internal IPs if proxying arbitrary URLs.
4. Do NOT pass user URLs to external APIs without validation.
5. Log rejected hostnames for investigation.

### API Route Input Validation Pattern
```typescript
// Standard skeleton for every API route:
let body: unknown
try { body = await request.json() } catch { return Response.json({ error: 'Invalid JSON' }, { status: 400 }) }
// Validate types explicitly — TypeScript casts do nothing at runtime
```

### maxDuration Calculation
1. List every sequential external call in the route's critical path
2. Assign realistic worst-case duration to each
3. Sum sequential worst cases + 30% buffer
4. Every route with external AI API calls MUST export `maxDuration`

### Extraction Rule of Three
- Extract when the same logic appears in 3+ places
- Always extract security or business logic (must be single-source-of-truth)
- Tolerate duplication for structural boilerplate that varies per route

## Summary Table

| # | Fix | Severity | Type | Files |
|---|-----|----------|------|-------|
| 1 | XSS in renderMarkdown | P1 | Security | render-markdown.tsx, VideoRefinementChat, FAQChatWidget |
| 2 | SSRF in enhance-prompt | P1 | Security | enhance-prompt/route.ts |
| 3 | JSON try-catch + length limit | P1 | Input validation | enhance-prompt/route.ts, refine-prompt/route.ts |
| 4 | maxDuration 45→60 | P2 | Reliability | enhance-prompt/route.ts, refine-prompt/route.ts |
| 5 | Download dedup | P2 | DRY | ImageCard.tsx, ImageLightbox.tsx |
| 6 | Delete confirm dedup | P2 | DRY | VideoRow.tsx |
| 7 | Condense dedup | P2 | DRY | condense-prompt.ts, enhance-prompt, refine-prompt |

## Remaining P3 Items

- **#311**: `Record<string, unknown>` used instead of `SeedanceFormOptions` across submit flow — type safety improvement, no runtime impact.
- **#312**: `categorizeVideoError()` runs client-only — agents don't get friendly error labels from API. Low-effort enrichment (~5 lines in GET route).

## Cross-References

- Feature docs for the reviewed PR:
  - [AI Video Error Handling UX](../ui-bugs/ai-video-error-handling-ux-poor-messaging-cancelled-jobs.md)
  - [Enhance Prompt Over-Enhancement and Vision Context](../integration-issues/enhance-prompt-over-enhancement-and-vision-context.md)
- Prior code reviews of the same module:
  - [Video Generator P1/P2 Fixes](../security-issues/video-generator-code-review-p1-p2-fixes.md)
  - [BytePlus Webhook P1 Fixes](../security-issues/byteplus-webhook-p1-fixes-credit-refund-idempotency-size-guard.md)
  - [AI Image Studio PR #121 Fixes](../code-review/ai-image-studio-pr121-p1-p2-fixes.md)
  - [BytePlus TOS Video Storage PR #118 Fixes](../code-review/byteplus-tos-video-storage-pr118-p1-p2-fixes.md)
  - [AI Video Queue PR #119 Fixes](../code-review/ai-video-queue-pr119-p1-p2-fixes.md)
- Related security patterns:
  - [Inconsistent Error Sanitization](../security-issues/inconsistent-error-sanitization-and-auth-guards.md)
  - [Seedance Polling SSRF Allowlist](../integration-issues/byteplus-seedance-polling-broken-response-path-and-ssrf-allowlist.md)
