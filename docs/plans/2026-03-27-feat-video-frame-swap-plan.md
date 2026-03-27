---
title: "feat: Video Frame Swap (AI-driven character/visual correction)"
type: feat
status: active
date: 2026-03-27
brainstorm: docs/brainstorms/2026-03-27-video-frame-swap-brainstorm.md
---

# feat: Video Frame Swap

## Overview

Add a "Swap Frame" button on completed AI-generated videos that uses an AI agent to automatically detect visual mismatches (wrong character, background, style), generate a corrected first frame via Seedream 5.0, and auto-regenerate the video with that frame as `firstFrameUrl` input to Seedance.

**Problem**: Video models sometimes hallucinate the wrong character (e.g., prompt says Superman, output shows Batman). Users need a fast, one-click correction path.

**User flow**: Click "Swap Frame" → agent auto-captures frame → Gemini Flash identifies mismatch → Seedream generates corrected frame → user approves/rejects → video auto-regenerates.

## Technical Approach

### Architecture

```
┌─────────────────┐     ┌──────────────────────────┐     ┌──────────────────┐
│  VideoLightbox   │     │  POST /api/ai-videos/    │     │  Seedance 1.5    │
│  "Swap Frame"    │────▶│      swap-frame           │     │  (video regen)   │
│   button         │     │                          │     │                  │
└────────┬────────┘     │  1. Gemini Flash vision   │     └────────▲─────────┘
         │              │  2. Generate image prompt  │              │
         │              │  3. Seedream 5.0 generate  │              │
         │              │  4. Upload to ai_videos    │              │
         │              │  5. Return frame URL       │              │
         │              └──────────┬───────────────┘              │
         │                         │                               │
         │              ┌──────────▼───────────────┐              │
         │              │  SwapFrameModal           │              │
         └──────────────│  Shows result + approve/  │──────────────┘
                        │  reject buttons           │  (on approve: submit
                        └──────────────────────────┘   to POST /api/ai-videos)
```

### Key Design Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| New row vs replace | **New row** with `parent_video_id` | Preserves history, matches existing retry pattern |
| Max retries | **3 rejections** then fallback message | Prevents infinite loop + abuse |
| Rate limit | **10 swap-frame/user/hour** | Free endpoint needs abuse protection |
| CDN-only videos | **Block with "try again shortly"** | CORS blocks client-side frame capture on CDN URLs |
| Wan 2.6 videos | **Hide button** (Seedance only) | Wan 2.6 doesn't support `firstFrameUrl` |
| Frame selection | **3 frames, send all to Gemini** | Reuses existing `captureFrames()` pattern |
| Mismatch visibility | **Show brief summary above image** | "Identified: Batman instead of Superman" — helps user understand |
| Cancel during gen | **AbortController** | Cancels in-flight Seedream request |
| Orphan cleanup | **Not needed initially** | Storage cost negligible; can add cron later |

## Implementation Phases

### Phase 1: API Endpoint — `POST /api/ai-videos/swap-frame`

**New file**: `src/app/api/ai-videos/swap-frame/route.ts`

```typescript
// POST /api/ai-videos/swap-frame
// Body: { videoId: string, frames: string[] (base64 JPEGs) }
// Returns: { frameUrl: string, mismatchSummary: string, correctedPrompt: string }

// Steps:
// 1. Auth + verify user owns videoId
// 2. Rate limit check (10/hr per user)
// 3. Fetch original video row (prompt, model, options)
// 4. Validate model is Seedance (reject Wan 2.6)
// 5. Validate frames (base64, JPEG SOI marker, max 667KB each)
// 6. Call Gemini Flash vision: analyze frames vs original prompt
// 7. Extract mismatch summary + generate corrected image prompt
// 8. Call Seedream 5.0 generateSingleImage() with corrected prompt
// 9. Download temp URL + upload to ai_videos bucket: {userId}/uploads/{timestamp}.jpg
// 10. Return { frameUrl, mismatchSummary, correctedPrompt }
```

**Key implementation details**:

- **No credit deduction** for the image gen step
- **No concurrency check** against `ai_image_generations`
- **Ownership check**: `video.user_id === session.user.id` (REQUIRED — security)
- **Rate limit**: Query `COUNT(*)` of swap-frame calls in last hour (track via a `swap_frame_attempts` column or separate log)
- **Seedream size**: Hardcoded `'2K'` (existing gotcha)
- **Storage path**: `{userId}/uploads/{Date.now()}.jpg` in `ai_videos` bucket (passes `isValidFrameUrl()`)
- **SSRF**: Download Seedream temp URL server-side (existing `isAllowedImageHost()` check)

**Gemini Flash prompt structure**:
```
System: You are a video generation QA specialist. Analyze these frames from a generated video
and compare against the intended prompt. Identify the primary visual mismatch and generate a
corrected Seedream image generation prompt that fixes only the mismatch while preserving
everything else (composition, lighting, style, background).

User:
Original prompt: "{originalPrompt}"
[frame images attached]

Respond in JSON:
{
  "mismatchSummary": "Brief description of what went wrong (1 sentence)",
  "correctedPrompt": "Full Seedream image prompt that fixes the mismatch",
  "confidence": 0.0-1.0
}
```

**Files to reference/reuse**:
- [analyze-video/route.ts](src/app/api/ai-videos/analyze-video/route.ts) — Gemini Flash vision call pattern
- [ai-images/route.ts](src/app/api/ai-images/route.ts) — `generateSingleImage()` function
- [upload-frame/route.ts](src/app/api/ai-videos/upload-frame/route.ts) — upload to `ai_videos` bucket
- [ai-video-providers.ts](src/lib/ai/ai-video-providers.ts) — `callOpenRouterVision()` helper

### Phase 2: SwapFrameModal Component

**New file**: `src/components/ai-videos/SwapFrameModal.tsx`

```
┌─────────────────────────────────────┐
│  Swap Frame                      ✕  │
│─────────────────────────────────────│
│                                     │
│  [Loading states:]                  │
│  ⏳ Capturing frames...             │
│  ⏳ Analyzing video...              │
│  ⏳ Generating corrected frame...   │
│                                     │
│  [Result state:]                    │
│  ┌─────────────────────────┐        │
│  │                         │        │
│  │   Generated frame       │        │
│  │   (9:16 aspect ratio)   │        │
│  │                         │        │
│  └─────────────────────────┘        │
│                                     │
│  ⓘ Identified: Batman instead      │
│    of Superman in the scene         │
│                                     │
│  [Approve]  [Try Again]  [Cancel]   │
│                                     │
│  Attempt 1 of 3                     │
└─────────────────────────────────────┘
```

**Component props**:
```typescript
interface SwapFrameModalProps {
  video: VideoGeneration          // The completed video to swap
  isOpen: boolean
  onClose: () => void
  onApprove: (frameUrl: string, originalPrompt: string) => void  // triggers video regen
}
```

**State machine**:
```
idle → capturing → analyzing → generating → reviewing → (approve | reject)
                                                            ↓         ↓
                                                      submitting   analyzing (retry)
                                                            ↓
                                                         closed
```

**Loading states**: Show 3 distinct phases with progress text:
1. "Capturing frames..." (client-side, ~1-2s)
2. "Analyzing video..." (Gemini Flash, ~3-5s)
3. "Generating corrected frame..." (Seedream 5.0, ~10-20s)

**Reject/retry**: Increment attempt counter, re-call `/api/ai-videos/swap-frame` with same frames + `{ retryCount, previousMismatch }` so Gemini tries a different interpretation.

**Max 3 attempts**: After 3 rejections, show: "Unable to generate a matching frame. Try using Refine Prompt for more control." with Cancel button only.

**CDN guard**: Before opening modal, check if `video.video_url` starts with Supabase storage URL. If CDN-only, show toast: "Video is still processing. Try again in a moment."

**Files to reference**:
- [VideoRefinementChat.tsx](src/components/ai-videos/VideoRefinementChat.tsx) — modal-in-lightbox pattern
- [capture-frame.ts](src/components/ai-videos/capture-frame.ts) — `captureFrames()` function

### Phase 3: Integration into VideoLightbox

**Modify**: `src/components/ai-videos/VideoLightbox.tsx`

Add "Swap Frame" button to the action bar (between "Reuse Prompt" and "Refine"):

```typescript
// Only show for completed Seedance videos with Supabase URLs
{isCompleted && video.model?.includes('seedance') && isSupabaseUrl(video.video_url) && (
  <button onClick={() => setShowSwapFrame(true)}>
    <RefreshCw className="h-4 w-4" />
    Swap Frame
  </button>
)}
```

**On approve callback**:
```typescript
const handleSwapApprove = (frameUrl: string, originalPrompt: string) => {
  setShowSwapFrame(false)
  onClose() // close lightbox

  // Trigger video generation via the existing submit flow
  onSubmitSwapped({
    prompt: originalPrompt,
    model: video.model,
    options: { ...video.options, firstFrameUrl: frameUrl },
    parentVideoId: video.id,
  })
}
```

**New callback prop on VideoHistoryList → VideoLightbox**: `onSubmitSwapped(formData)` — calls the same `handleSubmit()` in `AiVideoStudio.tsx`.

**Files to modify**:
- [VideoLightbox.tsx](src/components/ai-videos/VideoLightbox.tsx) — add button + modal trigger
- [VideoHistoryList.tsx](src/components/ai-videos/VideoHistoryList.tsx) — pass `onSubmitSwapped` callback
- [AiVideoStudio.tsx](src/components/ai-videos/AiVideoStudio.tsx) — wire `handleSubmitSwapped` to existing `handleSubmit`

### Phase 4: Show Used Frame on Video

**Modify**: `src/components/ai-videos/VideoLightbox.tsx`

When viewing a video that has `options.firstFrameUrl` or `options.referenceImageUrl`, display a small thumbnail showing the input image that was used for generation. This applies to all videos (not just swap-frame), since users can also attach reference images via the form.

```
┌─────────────────────────────────────┐
│  Video Player                       │
│                                     │
│  ┌──────┐  Used as input:           │
│  │ thumb│  "Reference image"        │
│  └──────┘  or "First frame"         │
│                                     │
│  [Download] [Copy] [Reuse] ...      │
└─────────────────────────────────────┘
```

- Read `video.options?.firstFrameUrl` or `video.options?.referenceImageUrl`
- If present, render a small clickable thumbnail (48x80px, 9:16 ratio) with label
- Click opens the image in a new tab or inline preview
- This data is already in the DB — no schema changes needed

### Phase 5: Rate Limiting

**Approach**: Lightweight — count recent swap-frame attempts in the API route.

Option A (simple, no schema change): Use an in-memory Map with TTL per user. Resets on deploy but acceptable for v1.

Option B (durable): Add `swap_frame_count` tracking. Could use a `swap_frame_log` table or piggyback on `ai_video_generations` with a `source='swap_frame'` marker.

**Recommended**: Option A for v1. If abuse is detected, upgrade to Option B.

```typescript
// In-memory rate limiter (swap-frame/route.ts)
const swapFrameRateLimit = new Map<string, number[]>()

function checkSwapFrameRateLimit(userId: string): boolean {
  const now = Date.now()
  const hourAgo = now - 3600000
  const attempts = (swapFrameRateLimit.get(userId) || []).filter(t => t > hourAgo)
  swapFrameRateLimit.set(userId, attempts)
  return attempts.length < 10
}
```

## Acceptance Criteria

### Functional Requirements
- [ ] "Swap Frame" button visible on completed Seedance videos with Supabase URLs
- [ ] Button hidden for Wan 2.6 videos and CDN-only URLs
- [ ] Clicking opens SwapFrameModal with auto-analysis flow
- [ ] Modal shows 3 distinct loading phases
- [ ] Generated frame displayed in 9:16 aspect ratio
- [ ] Mismatch summary shown above the image
- [ ] Approve triggers video regeneration with `firstFrameUrl` + original prompt
- [ ] New video row created with `parent_video_id` linking to original
- [ ] Reject retries (up to 3 attempts), then shows fallback message
- [ ] Cancel closes modal at any point (AbortController for in-flight requests)
- [ ] No credits charged for frame generation
- [ ] Normal video credits charged for regeneration
- [ ] Rate limited to 10 swap-frame calls/user/hour

- [ ] Videos with `firstFrameUrl` or `referenceImageUrl` in options show a thumbnail in the lightbox

### Security Requirements
- [ ] Ownership check: `video.user_id === session.user.id`
- [ ] Frame base64 validation (JPEG SOI marker, max 667KB)
- [ ] Seedream temp URL downloaded server-side with SSRF allowlist check
- [ ] Generated frame stored in `ai_videos` bucket at `{userId}/uploads/` path
- [ ] Rate limiting enforced server-side

### Quality Gates
- [ ] TypeScript strict — no `any` types
- [ ] Design system tokens — no hardcoded colors
- [ ] Error states use `bg-destructive/5 border-destructive/20`
- [ ] Fonts: Saira Semi Condensed headings, Montserrat body

## Dependencies & Risks

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| Gemini misidentifies mismatch | Medium | User sees wrong correction | Show mismatch summary; max 3 retries |
| Seedream content policy rejection | Low | Generation fails silently | Catch error, show retry button with message |
| CDN CORS blocking frame capture | High (new videos) | Feature unavailable temporarily | Hide button for CDN-only URLs |
| Rate limit bypass via direct API | Low | Free image gen abuse | In-memory rate limiter; upgrade to DB if needed |
| AbortController not fully cancelling Seedream | Medium | Wasted API calls | Acceptable for v1; Seedream calls are cheap |

## File Summary

### New Files
| File | Purpose |
|------|---------|
| `src/app/api/ai-videos/swap-frame/route.ts` | API: Gemini analysis → Seedream gen → upload |
| `src/components/ai-videos/SwapFrameModal.tsx` | Modal UI: loading states, frame preview, approve/reject |

### Modified Files
| File | Change |
|------|--------|
| `src/components/ai-videos/VideoLightbox.tsx` | Add "Swap Frame" button + modal trigger + show used frame thumbnail |
| `src/components/ai-videos/VideoHistoryList.tsx` | Pass `onSubmitSwapped` callback through |
| `src/components/ai-videos/AiVideoStudio.tsx` | Wire `handleSubmitSwapped` to existing submit flow |

## References

### Internal
- [analyze-video/route.ts](src/app/api/ai-videos/analyze-video/route.ts) — Gemini Flash vision pattern
- [ai-images/route.ts](src/app/api/ai-images/route.ts) — `generateSingleImage()` Seedream 5.0
- [capture-frame.ts](src/components/ai-videos/capture-frame.ts) — Client-side frame extraction
- [upload-frame/route.ts](src/app/api/ai-videos/upload-frame/route.ts) — Supabase upload
- [ai-video-providers.ts](src/lib/ai/ai-video-providers.ts) — `firstFrameUrl` → Seedance content array
- Brainstorm: [2026-03-27-video-frame-swap-brainstorm.md](docs/brainstorms/2026-03-27-video-frame-swap-brainstorm.md)

### Learnings
- [Seedream 5.0 size gotcha](docs/solutions/integration-issues/seedream-5-0-size-keyword-ratio-parameter-format.md) — Always `size: '2K'`
- [Client-side frame capture](docs/solutions/ui-bugs/refine-prompt-frame-picker-collapsed-prompt.md) — HTML5 canvas pattern
- [SSRF allowlist](docs/solutions/integration-issues/byteplus-seedance-polling-broken-response-path-and-ssrf-allowlist.md)
- [Security review](docs/solutions/security-issues/video-generator-code-review-p1-p2-fixes.md)
