---
title: "fix: Swap-frame CORS failure + hide reference image upload"
type: fix
status: active
date: 2026-03-30
brainstorm: docs/brainstorms/2026-03-30-post-hackathon-fixes-brainstorm.md
---

# fix: Swap-frame CORS failure + hide reference image upload

## Overview

Two targeted post-hackathon fixes for the AI video generator:

1. **Hide reference image upload UI** — remove the FrameUploadSlot for reference images in VideoGeneratorForm
2. **Fix swap-frame CORS failure** — client-side frame capture fails on BytePlus CDN URLs (no CORS headers), breaking character/scene preservation in the refine-prompt flow

## Problem Statement

When a video completes, the CDN immediate serve pattern sets `video_url` to a BytePlus CDN URL. The swap-frame flow calls `captureAndUploadFrame()` which uses `<video crossOrigin="anonymous">` + `<canvas>` — but BytePlus CDN lacks CORS headers, so the canvas read is blocked. The function silently returns `null`, and Seedream generates from scratch instead of doing img2img — losing the original character/scene.

## Proposed Solution

Gate swap-frame eligibility on the video URL being a Supabase URL (which has proper CORS). Use a dual check: `reupload_status === 'completed'` OR `reupload_status IS NULL` (old videos) OR URL contains Supabase hostname. Show "Preparing for editing..." while waiting, poll for completion, timeout after 2 minutes with a "Generate without frame" fallback.

## Implementation Plan

### Phase 1: Type + Data Layer

#### 1.1 Add `reupload_status` to TypeScript interface

**File**: [ai-video-models.ts](src/lib/ai/ai-video-models.ts)

Add to `AiVideoGeneration` interface (after `completed_at`):

```typescript
reupload_status?: 'pending' | 'uploading' | 'completed' | 'failed' | null
```

No migration needed — column already exists in DB, and `.select('*')` already returns it.

#### 1.2 Create shared `useReuploadStatus` hook

**New file**: `src/components/ai-videos/useReuploadStatus.ts`

```typescript
/**
 * Polls reupload_status for a video until it's ready for frame capture.
 * Returns { isReady, isPolling, timedOut }.
 *
 * "Ready" means: reupload_status is 'completed', or NULL (old video),
 * or video_url contains Supabase hostname (belt-and-suspenders).
 */
export function useReuploadStatus(videoId: string, videoUrl: string | null, reuploadStatus: string | null) {
  // If already ready (completed, null, or Supabase URL), return immediately
  // Otherwise poll every 10s via supabase.from('ai_video_generations').select('reupload_status, video_url').eq('id', videoId).single()
  // Timeout after 2 minutes → timedOut = true
  // Cleanup: AbortController on unmount
}
```

**Readiness logic** (handles all edge cases):
```typescript
function isFrameCaptureReady(reuploadStatus: string | null, videoUrl: string | null): boolean {
  // Old videos (pre-CDN feature) — NULL status, URL is already Supabase
  if (reuploadStatus === null || reuploadStatus === undefined) return true
  // Reupload completed — URL is Supabase
  if (reuploadStatus === 'completed') return true
  // Belt-and-suspenders: URL itself is Supabase (handles any column state)
  if (videoUrl?.includes(process.env.NEXT_PUBLIC_SUPABASE_URL || 'supabase.co')) return true
  // Failed reupload — CDN URL may still work within 24h, but CORS won't
  // Pending/uploading — not ready yet
  return false
}
```

### Phase 2: UI Changes

#### 2.1 Update swap-frame eligibility

**File**: [VideoLightbox.tsx:387](src/components/ai-videos/VideoLightbox.tsx#L387)

```typescript
// Before:
const isSwapEligible = video.status === 'completed'
  && !!video.model?.includes('seedance')

// After:
const { isReady: isReuploadReady, isPolling, timedOut } = useReuploadStatus(
  video.id, video.video_url, (video as any).reupload_status
)
const isSwapEligible = video.status === 'completed'
  && !!video.model?.includes('seedance')
  && isReuploadReady
```

Note: `(video as any).reupload_status` is needed initially since the field was just added to the interface. Once the type is updated, remove the cast.

**Same change in**: [VideoRefinementChat.tsx:17](src/components/ai-videos/VideoRefinementChat.tsx#L17)

#### 2.2 Show "Preparing for editing..." indicator

When `isPolling === true` (video is completed + seedance but reupload pending):

```tsx
{isPolling && (
  <div className="flex items-center gap-2 text-xs text-muted-foreground">
    <Loader2 className="h-3 w-3 animate-spin" />
    Preparing for editing...
  </div>
)}
{timedOut && (
  <p className="text-[10px] text-muted-foreground">
    Frame reference unavailable. You can still generate without it.
  </p>
)}
```

#### 2.3 Hide reference image upload

**File**: [VideoGeneratorForm.tsx:496-506](src/components/ai-videos/VideoGeneratorForm.tsx#L496-L506)

Remove or wrap in `{false && (...)}` the reference image FrameUploadSlot block. Keep state variables and backend validation intact.

### Phase 3: Cleanup

#### 3.1 Delete dead code

**Delete**: `src/lib/ai/extract-keyframes.ts`

Confirmed unused — no imports anywhere in `src/`. Uses `execFile('ffmpeg')` and `execFile('ffprobe')` which don't exist on Vercel.

### Phase 4: Reupload failure handling

When `reupload_status === 'failed'`:
- Swap-frame is disabled (CDN URL won't have CORS)
- Show: "Frame reference unavailable. You can still generate without it."
- User can still use "Generate without frame" from the dropdown

No auto-retry of reupload — that's the cron's job. If cron fails, it retries on next cycle.

## Acceptance Criteria

- [ ] Reference image upload slot hidden in VideoGeneratorForm
- [ ] `reupload_status` added to `AiVideoGeneration` TypeScript interface
- [ ] Swap-frame disabled when `reupload_status` is `'pending'` or `'uploading'`
- [ ] Swap-frame enabled when `reupload_status` is `'completed'` or `NULL`
- [ ] "Preparing for editing..." shown while polling
- [ ] Polling stops after 2 minutes with fallback message
- [ ] Polling cleans up on component unmount
- [ ] Old videos (NULL reupload_status) still have swap-frame working
- [ ] `extract-keyframes.ts` deleted, build still passes
- [ ] `reupload_status === 'failed'` shows appropriate fallback

## Test Plan

### Test 1: Reproduce CORS bug (before fix)
1. Generate a Seedance video
2. Immediately open refine prompt (before reupload completes)
3. Check browser console for CORS/tainted canvas errors
4. Confirm `captureAndUploadFrame` returns null

### Test 2: Verify gating works
1. Generate a video → opens with CDN URL → swap-frame button disabled, "Preparing..." shown
2. Wait for reupload cron (~30-60s) → poll detects `completed` → swap-frame auto-enables
3. Use swap-frame → frame captured successfully → Seedream preserves character

### Test 3: Old videos (NULL status)
1. Open an older video (pre-CDN feature, `reupload_status` is NULL)
2. Swap-frame should be immediately available
3. Frame capture should succeed (URL is Supabase)

### Test 4: Timeout fallback
1. Generate a video, stop the reupload cron (or set `REUPLOAD_BATCH_SIZE=0`)
2. Open refine prompt → "Preparing..." shown
3. Wait 2 minutes → fallback message appears
4. "Generate without frame" option works

### Test 5: Failed reupload
1. Set a video's `reupload_status` to `'failed'` manually in Supabase
2. Open it → swap-frame disabled with fallback message

### Test 6: Reference image upload hidden
1. Open video generator form
2. Confirm no reference image upload slot visible
3. First frame and last frame slots still present
4. Generate a video — works normally

### Test 7: Build verification
1. `npm run build` passes after deleting `extract-keyframes.ts`
2. No broken imports

## Files Changed

| File | Change |
|------|--------|
| `src/lib/ai/ai-video-models.ts` | Add `reupload_status` to interface |
| `src/components/ai-videos/useReuploadStatus.ts` | **New** — shared polling hook |
| `src/components/ai-videos/VideoLightbox.tsx` | Add reupload check to `isSwapEligible` |
| `src/components/ai-videos/VideoRefinementChat.tsx` | Add reupload check to `isSwapEligible` |
| `src/components/ai-videos/VideoGeneratorForm.tsx` | Hide reference image FrameUploadSlot |
| `src/lib/ai/extract-keyframes.ts` | **Delete** |

## References

- Brainstorm: `docs/brainstorms/2026-03-30-post-hackathon-fixes-brainstorm.md`
- CDN immediate serve pattern: `docs/solutions/performance-issues/ai-video-immediate-cdn-serve-background-reupload.md`
- Client-side frame capture: `docs/solutions/integration-issues/analyze-video-client-side-frame-capture.md`
- Swap frame cache: `docs/solutions/ui-bugs/swap-frame-cache-and-rate-limit-tuning.md`
