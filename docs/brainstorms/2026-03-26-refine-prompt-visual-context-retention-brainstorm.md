# Brainstorm: Visual Context Retention on Refine Prompt → Generate

**Date:** 2026-03-26
**Status:** Draft
**Author:** Ken + Claude

---

## Problem

When a user opens the refinement chat on a completed video, chats with the AI to get a refined prompt, and clicks **"Generate now"**, the new generation has **no visual anchor** to the original video. The result can drift significantly in style, composition, colour, and subject framing — even though the intent was to iterate on the same base video.

The existing system already passes a `referenceImageUrl` to Seedance 1.5 Pro for style guidance. It just isn't used in the refine-to-generate flow.

---

## What We're Building

When the user clicks **"Generate now"** from the refinement chat panel:

1. Capture a representative frame from the original video using the existing HTML5 `<video>` + `<canvas>` client-side mechanism (already implemented in `analyze-video` flow)
2. Upload that frame to Supabase (already have `/api/ai-videos/upload-image` or equivalent)
3. Silently pass it as `referenceImageUrl` when submitting the new video generation job

No new UI. Fully automatic. Zero user friction.

---

## Why This Approach

### Chosen: Extract frame from existing video (silent, automatic)

**Why:**
- The frame capture + upload pipeline already exists in the codebase (`analyze-video` uses `<canvas>` frame capture; image upload endpoints exist for `ai_images/`)
- No added cost (no Seedream API call)
- No added latency for the user — can be done in parallel with the API call prep
- Automatic = no decision fatigue for the user
- The original video is available in the DOM (it's playing in the history panel)

**Alternatives considered:**
- **Generate with Seedream 5.0 lite**: Cleaner image but adds ~3-5s latency and credit cost. Overkill since we already have a real frame from the actual video.
- **Smart fallback (frame → Seedream)**: Useful if the job failed and there's no video. Could be a Phase 2 addition.

---

## Key Decisions

| Decision | Choice | Rationale |
|---|---|---|
| Image source | Extract frame from video | Free, fast, already built |
| UX | Automatic, no UI change | Zero friction |
| Frame selection | Middle frame (or ~25% mark) | Captures established scene before motion extremes |
| Upload target | Supabase `ai_videos/` bucket, user-scoped | Same SSRF-allowlisted path already validated |
| Reference role | `referenceImageUrl` (no role field) | Style influence without constraining frame composition |
| Failure handling | Fail silently — generate without reference | Don't block generation if frame capture fails |

---

## Affected Files

| File | Change |
|---|---|
| `src/components/ai-videos/useRefinementChat.tsx` | On "Generate now" click: capture frame → upload → attach `referenceImageUrl` to generation options |
| `src/app/api/ai-videos/upload-image/route.ts` (or create) | Accept base64 image, upload to Supabase, return URL — may already exist |
| `src/components/ai-videos/VideoRow.tsx` (or equivalent) | Ensure `videoElement` ref is accessible to the refinement hook for frame capture |

---

## Data Flow

```
User clicks "Generate now" in refinement chat
        │
        ▼
[Capture frame from <video> via canvas]  (client-side, ~50ms)
        │
        ▼
[Upload JPEG to Supabase ai_videos/{userId}/ref-{timestamp}.jpg]  (~200ms, parallel)
        │
        ├─→ [On success] attach as referenceImageUrl in generation payload
        └─→ [On failure] log warning, proceed without reference
        │
        ▼
POST /api/ai-videos  {prompt: refinedPrompt, referenceImageUrl: ...}
        │
        ▼
Seedance 1.5 Pro generates with visual style anchor from original
```

---

## Open Questions

None — design is clear enough to proceed to planning.

---

## Out of Scope (Phase 2)

- Seedream fallback when no video exists (failed jobs)
- Letting user see/remove the captured reference thumbnail
- Using the reference in the pre-generation "Enhance prompt" re-click flow
