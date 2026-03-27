---
title: "feat: Retain Visual Context on Refine Prompt → Generate"
type: feat
status: active
date: 2026-03-26
brainstorm: docs/brainstorms/2026-03-26-refine-prompt-visual-context-retention-brainstorm.md
---

# feat: Retain Visual Context on Refine Prompt → Generate

## Overview

When a user refines a completed video in the chat panel and clicks **"Generate now"**, the resulting generation has no visual anchor to the original. The new video can drift in composition, subject framing, and colour palette even though the user intended to iterate on the same base.

This feature automatically captures a representative frame from the original video at click time, uploads it to Supabase, and silently passes it as `referenceImageUrl` to the new Seedance generation. No UI change — zero friction.

---

## Problem Statement

**Current flow**: Refine chat → `onGenerateNow(refinedPrompt)` → `handleSubmit({ prompt, options })` → Seedance API

The `options` object passed to `handleSubmit` is `video.options` from the original generation — copied as-is. It does **not** include `referenceImageUrl`. Seedance therefore generates the new video with no visual anchor.

**Result**: Iterative refinements can produce visually disconnected videos despite using a semantically refined prompt.

---

## Proposed Solution

1. Extract the existing `captureFrames()` private function from `useRefinementChat.tsx` into a shared utility.
2. Add a `captureAndUploadFrame(videoUrl)` helper that captures one frame and uploads it via the existing `POST /api/ai-videos/upload-frame` endpoint.
3. Call this helper inside `handleSubmitRefined` and `handleRefineComplete` in `AiVideoStudio.tsx`, *after* `setIsSubmitting(true)` (so the UI is already locked) and *before* `handleSubmit`.
4. Merge the returned URL into `options.referenceImageUrl` before passing to `handleSubmit`.
5. Fail silently on any error — generate without reference if capture or upload fails.

---

## Technical Considerations

### Architecture

The frame capture happens **in `AiVideoStudio.tsx`** — the component that already has the `video` object with `video_url` and calls `handleSubmit`. This avoids touching the callback signature chain (`onGenerateNow` → lightbox → studio) and keeps the async complexity isolated in one place.

The `isSubmitting(true)` call already fires before frame capture, so the submit button is disabled during the ~2-3s capture+upload window. No extra loading state is needed.

### Frame Selection

Reuse the existing multi-frame capture logic (25%/50%/75% for short videos, 25%/40%/60%/80% for long). Upload only the **first captured frame** as the reference. This gives a visually established scene without capturing a motion extreme.

### CORS Consideration

Videos served via BytePlus CDN (`*.volces.com`) need `Access-Control-Allow-Origin: *` for client-side `crossOrigin = 'anonymous'` canvas reads to work. **Verify this in a browser console before implementing** — if the CDN blocks cross-origin canvas reads, `toDataURL()` will throw and fail silently. Supabase-reuploaded videos will not have this issue.

If CORS fails on CDN URLs, the fail-silent behaviour handles it gracefully — the generation proceeds without a reference image.

### Storage

Captured frames are stored at `ai_videos/{userId}/uploads/{timestamp}.jpg` by the existing upload endpoint. These are not cleaned up automatically. Accept as storage debt for now — a future cleanup cron (reusing the existing reupload cron pattern) can remove `uploads/` files older than 7 days.

---

## Acceptance Criteria

- [ ] Clicking "Generate now" in the lightbox refinement panel auto-captures a frame from the original video and passes it as `referenceImageUrl` in the new generation payload
- [ ] Clicking "Generate now" in the non-lightbox `VideoRefinementChat` left-panel path does the same
- [ ] If the original video has no `video_url` (failed/pending job), generation proceeds without `referenceImageUrl`
- [ ] If frame capture throws (CORS, network, timeout), generation proceeds without `referenceImageUrl` — no error shown to user
- [ ] If upload fails, generation proceeds without `referenceImageUrl` — no error shown to user
- [ ] The "Generate now" button is already in a disabled/submitting state during frame capture (no extra UI needed)
- [ ] The `referenceImageUrl` passes SSRF validation in `POST /api/ai-videos/` (format: `{SUPABASE_URL}/storage/v1/object/public/ai_videos/{userId}/uploads/...`)
- [ ] The captured frame URL is stored in `options.referenceImageUrl` on the `ai_video_generations` row (audit trail)

---

## Implementation Plan

### Step 1 — Create `capture-frame.ts` utility

**File**: `src/components/ai-videos/capture-frame.ts` *(new)*

Extract and generalise the private `captureFrames(url)` function from `useRefinementChat.tsx`. Add a `base64ToFile` helper and a `captureAndUploadFrame` orchestrator.

```typescript
// src/components/ai-videos/capture-frame.ts

/**
 * Captures frames from a video URL using offscreen canvas.
 * Returns array of raw base64 JPEG strings (no data-URL prefix).
 * Reuses same logic as analyze-video frame capture.
 */
export async function captureFrames(videoUrl: string): Promise<string[]>

/**
 * Converts a raw base64 string to a File object suitable for FormData upload.
 */
export function base64ToFile(base64: string, filename: string, mimeType = 'image/jpeg'): File

/**
 * Captures the first available frame from a video and uploads it via
 * POST /api/ai-videos/upload-frame. Returns the Supabase URL or null on any error.
 */
export async function captureAndUploadFrame(videoUrl: string): Promise<string | null>
```

### Step 2 — Update `useRefinementChat.tsx`

**File**: `src/components/ai-videos/useRefinementChat.tsx`

Replace the private `captureFrames` definition inside `analyzeVideo()` with a call to the imported utility.

```typescript
// Before (private inline function):
const captureFrames = async (url: string): Promise<string[]> => { ... }

// After (import from utility):
import { captureFrames } from './capture-frame'
```

No other changes to this file.

### Step 3 — Update `AiVideoStudio.tsx`

**File**: `src/components/ai-videos/AiVideoStudio.tsx`

In `handleSubmitRefined` and `handleRefineComplete`, call `captureAndUploadFrame` before `handleSubmit`.

```typescript
// handleSubmitRefined (line ~236)
async function handleSubmitRefined(
  video: AiVideoGeneration,
  prompt: string,
  options: Record<string, unknown>
) {
  setIsSubmitting(true)

  let referenceImageUrl: string | undefined
  if (video.video_url) {
    referenceImageUrl = await captureAndUploadFrame(video.video_url) ?? undefined
  }

  handleSubmit(
    { prompt, model: video.model, options: { ...options, ...(referenceImageUrl ? { referenceImageUrl } : {}) } },
    { parentVideoId: video.id }
  )
}

// handleRefineComplete (line ~253) — same pattern using refinementVideo.video_url
```

> Note: `handleSubmit` internally calls `setIsSubmitting(true)` as well. The existing call at the top of `handleSubmitRefined` already ensures the button is locked during capture. The double-call to `setIsSubmitting(true)` is harmless (idempotent state set).

### Step 4 — Verify SSRF passthrough (no code change needed)

The `referenceImageUrl` validation in `src/app/api/ai-videos/route.ts` already validates:
```
url.startsWith(`${FRAME_URL_PREFIX}${userId}/uploads/`)
```
The `upload-frame` endpoint already stores to `ai_videos/{userId}/uploads/{timestamp}.jpg`. These match — no route changes needed.

---

## Files to Change

| File | Type | Change |
|---|---|---|
| `src/components/ai-videos/capture-frame.ts` | **New** | Extract `captureFrames`, add `base64ToFile`, add `captureAndUploadFrame` |
| `src/components/ai-videos/useRefinementChat.tsx` | Edit | Import `captureFrames` from utility, remove inline definition |
| `src/components/ai-videos/AiVideoStudio.tsx` | Edit | Call `captureAndUploadFrame` in `handleSubmitRefined` + `handleRefineComplete` |

---

## Dependencies & Risks

| Risk | Severity | Mitigation |
|---|---|---|
| BytePlus CDN CORS blocks canvas reads | Medium | Fail-silent already handles this. Verify before shipping — if blocked, CDN-served videos won't get a reference (acceptable given Supabase-reuploaded videos will) |
| Double-click submits two jobs | Low | `setIsSubmitting(true)` fires before async capture begins — button is disabled on first click |
| Storage accumulation in `uploads/` prefix | Low | Accept as debt; add cleanup cron in a follow-up |
| `handleSubmitRefined` is synchronous today | Low | Safe to make async — it already calls `setIsSubmitting` first |

---

## References

- Brainstorm: `docs/brainstorms/2026-03-26-refine-prompt-visual-context-retention-brainstorm.md`
- Frame capture pattern: `docs/solutions/integration-issues/analyze-video-client-side-frame-capture.md`
- Reference image API behaviour: `docs/solutions/integration-issues/seedance-reference-image-undocumented-api-behavior.md`
- SSRF validation: `src/app/api/ai-videos/route.ts:25-29` (`isValidFrameUrl`)
- Upload endpoint: `src/app/api/ai-videos/upload-frame/route.ts`
- Existing frame capture: `src/components/ai-videos/useRefinementChat.tsx:51-91`
- Generation submission: `src/components/ai-videos/AiVideoStudio.tsx:236, 253`
