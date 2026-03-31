# Post-Hackathon Fixes: Reference Image Removal + Swap-Frame CORS Fix

**Date**: 2026-03-30
**Status**: Brainstorm complete

## What We're Building

Two targeted fixes to improve reliability of the AI video generation experience:

1. **Remove reference image upload UI** from the video generator form (hide upload slot, keep backend intact)
2. **Fix swap-frame CORS failure** — client-side frame capture fails on BytePlus CDN URLs because they lack CORS headers, causing the refine-prompt flow to lose character/scene preservation

## Why This Approach

### Fix 1: Remove Reference Image Upload UI

**Problem**: The reference image upload slot in VideoGeneratorForm adds complexity without clear user value — most users don't understand when to use it.

**Decision**: Hide the UI only. Keep all backend validation and swap-frame logic intact for future use. Minimal change, easily reversible.

**Files affected**: `src/components/ai-videos/VideoGeneratorForm.tsx` — hide the reference image FrameUploadSlot.

### Fix 2: Swap-Frame CORS — Wait for Supabase URL

**Problem**: When a user completes a video and opens the refine prompt flow, `captureAndUploadFrame()` tries to grab a frame from the video using HTML5 `<video>` + `<canvas>`. If the `video_url` still points to BytePlus CDN (before background reupload completes), the browser blocks the canvas read due to missing CORS headers. The function silently returns `null`, so Seedream does text-to-image instead of img2img — generating a completely new scene instead of preserving the original character with modifications (e.g., "swap the hat").

**Approach evaluated**:

| | Server-Side Proxy | Wait for Supabase URL |
|---|---|---|
| **Vercel load** | Each swap downloads 5-20MB video through serverless function | Zero additional load |
| **At scale (600 users)** | 100 concurrent video downloads, bandwidth limits risk | No impact |
| **Complexity** | Needs ffmpeg-wasm (10MB bundle, slow cold starts) or custom video decoder | Trivial — check URL prefix |
| **Cost** | ~1GB bandwidth per 100 swap-frames | $0 additional |
| **Latency** | +2-5s per request | 0s per request (but 20-60s wait after completion) |

**Decision**: Wait for Supabase URL. Zero additional infrastructure load, zero cost, trivial implementation.

**Why the wait is acceptable**: Users don't immediately swap-frame the instant a video finishes. They watch it, think about changes, then start refining. By that time (~30-60s), the background reupload is typically done.

## Existing Database Schema (No Changes Needed)

The `ai_video_generations` table already has the fields we need:

| Column | Type | Purpose |
|--------|------|---------|
| `video_url` | TEXT | Current public URL (CDN initially, then Supabase after reupload) |
| `provider_video_url` | TEXT | Original BytePlus CDN URL (24h TTL) |
| `reupload_status` | TEXT | NULL, `'pending'`, `'uploading'`, `'completed'`, `'failed'` |
| `reupload_completed_at` | TIMESTAMPTZ | When Supabase reupload finished |

**No new columns or tables needed.** We just need to check `reupload_status === 'completed'` before enabling swap-frame.

## Key Decisions

1. **Reference image upload**: Hide UI only, keep backend — reversible
2. **CORS fix approach**: Wait for Supabase URL (not server-side proxy) — zero load at scale
3. **Storage**: No schema changes — existing `reupload_status` column is sufficient
4. **UX during wait**: Show "Preparing for editing..." indicator while reupload is pending, auto-enable swap-frame when ready
5. **Dead code cleanup**: Delete unused `src/lib/ai/extract-keyframes.ts` (ffmpeg binary calls that can't work on Vercel)

## Implementation Plan

### Task 1: Hide reference image upload UI
- In `VideoGeneratorForm.tsx`, remove or hide the reference image FrameUploadSlot
- Keep `referenceImageUrl` state and backend validation intact

### Task 2: Fix swap-frame eligibility check
- In `useRefinementChat.tsx` and wherever `swapFrameConfig.isEligible` is computed:
  - Add condition: `reupload_status === 'completed'` (video_url points to Supabase)
  - When `reupload_status` is `'pending'` or `'uploading'`, show "Preparing for editing..." message
  - When `reupload_status` is `'completed'`, enable swap-frame normally

### Task 3: Client-side polling for reupload completion
- When user opens refine chat and `reupload_status !== 'completed'`:
  - Poll the video record every 5-10s to check if reupload has completed
  - Auto-enable swap-frame when status transitions to `'completed'`
  - After 2 minutes of polling, show fallback: "Generate without frame reference" option

### Task 4: Delete dead code
- Remove `src/lib/ai/extract-keyframes.ts` (unused, calls ffmpeg binaries)

## Test Plan

### Test 1: Verify CORS issue exists (reproduce the bug)
1. Generate a video via Seedance
2. Immediately open refine prompt (before reupload completes)
3. Check browser console for CORS/tainted canvas errors
4. Confirm `captureAndUploadFrame` returns null
5. Confirm Seedream generates unrelated scene (no character preservation)

### Test 2: Verify Supabase URL works
1. Generate a video, wait for `reupload_status = 'completed'`
2. Open refine prompt
3. Confirm `captureFrames()` succeeds (no CORS error)
4. Confirm swap-frame receives reference image
5. Confirm Seedream preserves character/scene with modifications

### Test 3: Verify eligibility gating
1. Video with `reupload_status = 'pending'` → swap-frame button disabled, "Preparing..." shown
2. Video with `reupload_status = 'completed'` → swap-frame button enabled
3. Video with `reupload_status = 'failed'` → show "Generate without frame" fallback
4. Polling: video transitions from `pending` → `completed` while chat is open → button auto-enables

### Test 4: Verify reference image removal
1. Open video generator form
2. Confirm no reference image upload slot visible
3. Submit video — confirm backend still accepts requests without reference image

### Test 5: Scale verification
1. Generate 10+ videos rapidly
2. Confirm reupload cron processes them within expected time
3. Confirm swap-frame works on all reuploaded videos

## Open Questions

None — all resolved during brainstorm.
