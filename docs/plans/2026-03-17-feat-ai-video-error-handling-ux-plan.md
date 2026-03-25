---
title: "feat: AI Video Error Handling UX"
type: feat
status: active
date: 2026-03-17
brainstorm: docs/brainstorms/2026-03-17-ai-video-error-handling-ux-brainstorm.md
---

# feat: AI Video Error Handling UX

Improve error feedback for failed/cancelled AI video jobs. Users need to understand WHY a video failed and what to do next. Cancelled jobs should remain visible with retry capability.

## Acceptance Criteria

- [x] Failed video rows show a friendly error label + actionable suggestion (not raw API error)
- [x] Failed rows show attached image thumbnail (first frame or reference) when available
- [x] Failed rows show "Credits refunded" badge when `credits_refunded` is true
- [x] Cancelled jobs appear in history with grey "Cancelled" badge
- [x] Cancelled rows show original prompt + image thumbnail + retry/delete actions
- [x] Cancelled rows show "Credits refunded" badge
- [x] Null/empty `error_message` falls back to "Generation failed — try again or simplify your prompt"
- [x] `play()` AbortError silenced (already done)

## Implementation

### Task 1: Create error mapping utility

**File**: `src/lib/ai/video-error-categories.ts` (NEW)

```typescript
interface VideoError {
  label: string
  suggestion: string
}

function categorizeVideoError(errorMessage: string | null | undefined): VideoError
```

Mapping table (match via `includes()` on lowercased `error_message`):

| Pattern match | Label | Suggestion |
|---|---|---|
| content policy, moderation, safety, prohibited, sensitive | Content policy violation | Try rephrasing — avoid restricted subjects |
| timed out, timeout | Generation timed out | Try a simpler prompt or shorter duration |
| rate limit, 429, too many | Service busy | Please try again in a few minutes |
| expired | Job expired | Please try again |
| model, unsupported, no longer supported | Model unavailable | Try a different model |
| invalid.*url, ssrf, video url | Download error | Please try again |
| submit, failed to submit | Submission failed | Check your prompt and try again |
| *(default)* | Generation failed | Try again or simplify your prompt |

### Task 2: Add CancelledRow sub-component

**File**: `src/components/ai-videos/VideoRow.tsx` (MODIFY)

Add `CancelledRow` alongside existing `FailedRow` and `InProgressRow`. Pattern:

- **Thumbnail**: Show image from `video.options.firstFrameUrl ?? video.options.referenceImageUrl` if available, otherwise grey placeholder with stop icon
- **Badge**: Grey "Cancelled" pill
- **Text**: "You cancelled this generation" + "Credits refunded" if applicable
- **Prompt**: Full prompt text (same as FailedRow)
- **Actions**: Retry + Delete (same handlers as FailedRow)
- **Styling**: `bg-muted/30` instead of `bg-destructive/10`

Add routing in main `VideoRow`:
```typescript
if (video.status === 'cancelled') {
  return <CancelledRow video={video} onDelete={onDelete} onRetry={onRetry} />
}
```

### Task 3: Enhance FailedRow with friendly errors + thumbnails

**File**: `src/components/ai-videos/VideoRow.tsx` (MODIFY)

Changes to existing `FailedRow`:

1. **Replace raw error_message** with `categorizeVideoError(video.error_message)` → show `label` in destructive color, `suggestion` in muted text below
2. **Add thumbnail**: Same logic as CancelledRow — check `video.options.firstFrameUrl ?? video.options.referenceImageUrl`, show image or keep error icon placeholder
3. **Add "Credits refunded" badge**: Show when `video.credits_refunded === true` — small green text/badge
4. **Add Refine button**: Already exists, keep as-is

### Task 4: Improve server-side error messages

**Files**:
- `src/app/api/ai-videos/[id]/route.ts` (MODIFY) — poll failure path
- `src/app/api/webhook/byteplus-video/route.ts` (MODIFY) — webhook failure path

Currently writes generic messages like `"Generation failed"` or `"Model generation failed"`. Improve:

1. **Webhook failed**: Try to parse BytePlus response body for rejection reason. Store parsed reason in `error_message` instead of just `"Generation failed"`.
2. **Poll failed**: Same — capture response body detail.
3. **Keep messages concise** — max ~200 chars stored in DB.

### Task 5: Ensure cancelled jobs appear in list

**File**: `src/components/ai-videos/AiVideoStudio.tsx` (VERIFY)

The GET query already returns all statuses (no filter). The `handleDelete` function for in-progress jobs already uses soft-cancel (`status='cancelled'`). Verify:

1. After cancel, the local state update removes the row — change to update status instead of removing
2. Cancelled row should remain visible immediately after cancel action

## Key Files

| File | Change |
|------|--------|
| `src/lib/ai/video-error-categories.ts` | NEW — error mapping utility |
| `src/components/ai-videos/VideoRow.tsx` | ADD CancelledRow, ENHANCE FailedRow |
| `src/components/ai-videos/AiVideoStudio.tsx` | FIX cancel to keep row visible |
| `src/app/api/ai-videos/[id]/route.ts` | IMPROVE poll error messages |
| `src/app/api/webhook/byteplus-video/route.ts` | IMPROVE webhook error messages |

## References

- Brainstorm: `docs/brainstorms/2026-03-17-ai-video-error-handling-ux-brainstorm.md`
- Existing FailedRow: `src/components/ai-videos/VideoRow.tsx:163-258`
- Existing InProgressRow: `src/components/ai-videos/VideoRow.tsx:106-159`
- Error message sources: `docs/solutions/integration-issues/enhance-prompt-over-enhancement-and-vision-context.md`
- Credit refund pattern: `docs/solutions/security-issues/byteplus-webhook-p1-fixes-credit-refund-idempotency-size-guard.md`
- CAS idempotency: `docs/solutions/logic-errors/webhook-poll-race-cas-idempotency-downloading-status.md`
