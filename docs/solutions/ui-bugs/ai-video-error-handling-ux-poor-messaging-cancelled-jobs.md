---
title: "AI Video Error Handling UX — Friendly Errors, Cancelled Row, Thumbnails"
type: ui-bugs
date: 2026-03-18
modules: [ai-videos, VideoRow, AiVideoStudio, ai-video-providers, webhook/byteplus-video]
symptoms:
  - "Generic 'Failed' status with no explanation when BytePlus rejects jobs"
  - "Cancelled in-progress videos disappear from UI — users lose prompt and attachments"
  - "Failed video rows missing thumbnails (only red error icon shown)"
  - "Download buttons open in new tab instead of triggering download (cross-origin)"
root_cause: |
  1. No client-side error mapping — raw/generic error strings stored and displayed
  2. Cancel handler removed row from state instead of updating status to 'cancelled'
  3. FailedRow component didn't access reference images from options JSONB
  4. Server error extraction inconsistent — hardcoded "Model generation failed" in poll/webhook
  5. Cross-origin Supabase URLs break native <a download> attribute
---

# AI Video Error Handling UX — Friendly Errors, Cancelled Row, Thumbnails

## Problem Statement

The AI Video Generator had four UX gaps:

1. **Generic error messages**: Failed videos showed "Model generation failed" with no explanation of WHY (content policy? timeout? rate limit?)
2. **Cancelled jobs disappear**: Cancel removed the row entirely via `setVideos(prev => prev.filter(...))`, losing the user's prompt and reference images
3. **No thumbnails on failed rows**: Failed rows showed only a red error icon, not the attached first-frame/reference image
4. **Server stored unhelpful errors**: Poll route hardcoded `"Model generation failed"`, webhook stored `"Generation failed"` — BytePlus response detail was discarded

## Root Cause

- **Client**: No error categorization layer between raw `error_message` and user display
- **Cancel handler**: Treated cancel as delete (filter out) instead of status update
- **FailedRow**: Never extracted `firstFrameUrl`/`referenceImageUrl` from `video.options` JSONB
- **Server**: `pollSeedanceJob()` didn't return error detail; webhook didn't parse `body.error`

## Solution

### 1. Client-side error mapping (`src/lib/ai/video-error-categories.ts` — NEW)

Pattern-matches `error_message` against 7 categories with user-friendly labels + actionable suggestions:

| Pattern | Label | Suggestion |
|---------|-------|------------|
| content policy, moderation, safety, prohibited, sensitive, nsfw, violat | Content policy violation | Try rephrasing — avoid restricted subjects |
| timed out, timeout, timed_out | Generation timed out | Try a simpler prompt or shorter duration |
| rate limit, 429, too many, throttl | Service busy | Please try again in a few minutes |
| expired | Job expired | Please try again |
| model, unsupported, no longer supported | Model unavailable | Try a different model |
| invalid, ssrf, video url, download failed | Download error | Please try again |
| submit, failed to submit | Submission failed | Check your prompt and try again |
| *(fallback)* | Generation failed | Try again or simplify your prompt |

```typescript
export function categorizeVideoError(errorMessage: string | null | undefined): VideoError
```

### 2. CancelledRow component (`VideoRow.tsx`)

- Grey `bg-muted/50` styling with X circle icon
- Shows prompt text + thumbnail from `video.options.firstFrameUrl ?? video.options.referenceImageUrl`
- "Cancelled" badge + "Credits refunded" badge when applicable
- Retry + Delete actions
- Routing: `if (video.status === 'cancelled') return <CancelledRow />`

### 3. Enhanced FailedRow (`VideoRow.tsx`)

- Replaced raw `error_message` with `categorizeVideoError()` → label in destructive color + suggestion in muted text
- Added thumbnail via `getOptionsThumbnail()` helper
- Added green "Credits refunded" badge when `video.credits_refunded === true`

### 4. Cancel keeps row visible (`AiVideoStudio.tsx`)

```typescript
// Before: removed row
setVideos(prev => prev.filter(v => v.id !== id))

// After: detects in-progress → updates status
if (wasInProgress) {
  setVideos(prev => prev.map(v =>
    v.id === id ? { ...v, status: 'cancelled', credits_refunded: true } : v
  ))
} else {
  setVideos(prev => prev.filter(v => v.id !== id)) // hard-delete for terminal rows
}
```

### 5. Server-side error detail extraction

- **`pollSeedanceJob()`**: Now returns `errorMessage` from `data.error?.message || data.error?.code || data.message || data.reason`, truncated to 200 chars
- **Poll route** (`[id]/route.ts`): Uses `result.errorMessage` instead of hardcoded string
- **Webhook route**: Parses `body.error?.message` from BytePlus callback body
- **Submit route**: Includes `err.message` in error: `Failed to submit: ${errDetail}`

### 6. Cross-origin download fix (`utils.ts`)

```typescript
export async function downloadFile(url: string, filename: string): Promise<void> {
  const res = await fetch(url)
  const blob = await res.blob()
  const blobUrl = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = blobUrl; a.download = filename; a.click()
  URL.revokeObjectURL(blobUrl)
}
```

## Files Changed

| File | Change |
|------|--------|
| `src/lib/ai/video-error-categories.ts` | NEW — error mapping utility (7 categories + fallback) |
| `src/components/ai-videos/VideoRow.tsx` | CancelledRow + enhanced FailedRow + routing + getOptionsThumbnail |
| `src/components/ai-videos/AiVideoStudio.tsx` | Cancel updates status instead of removing row |
| `src/lib/ai/ai-video-providers.ts` | `pollSeedanceJob()` returns `errorMessage` |
| `src/app/api/ai-videos/[id]/route.ts` | Uses BytePlus error detail in poll failure path |
| `src/app/api/ai-videos/route.ts` | Submit errors include `err.message` detail |
| `src/app/api/webhook/byteplus-video/route.ts` | Parses BytePlus callback error body |
| `src/components/ai-videos/utils.ts` | Added `downloadFile()` for cross-origin blob downloads |

## Prevention Strategies

1. **Extract error detail at source**: Always parse provider API responses for error reason immediately — don't store generic strings
2. **Soft-update, never delete user context**: Use status transitions instead of row removal for user-initiated cancellations
3. **Show all available context on failure**: Thumbnails, prompts, and metadata should persist across all terminal states
4. **Pattern**: When adding new error sources from BytePlus, add matching patterns to `video-error-categories.ts`

## Testing

- Submit a content-policy-violating prompt → verify friendly "Content policy violation" label
- Cancel an in-progress job → verify row stays visible with grey "Cancelled" badge
- Check a failed row with reference image → verify thumbnail displays
- Verify `error_message` in Supabase contains BytePlus detail (not generic string)

## Cross-References

- Plan: `docs/plans/2026-03-17-feat-ai-video-error-handling-ux-plan.md`
- Brainstorm: `docs/brainstorms/2026-03-17-ai-video-error-handling-ux-brainstorm.md`
- Credit refund pattern: `docs/solutions/security-issues/byteplus-webhook-p1-fixes-credit-refund-idempotency-size-guard.md`
- CAS idempotency: `docs/solutions/logic-errors/webhook-poll-race-cas-idempotency-downloading-status.md`
- P1/P2 code review: `docs/solutions/security-issues/video-generator-code-review-p1-p2-fixes.md`
