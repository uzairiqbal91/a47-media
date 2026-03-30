---
title: "Swap Frame: Img2Img Reference, Dual Prompts & UX Polish"
date: 2026-03-27
category: integration-issues
severity: high
component: swap-frame
tags: [seedream-img2img, dual-prompt, oversizeimage, content-safety-filter, inline-edit, frame-picker, byteplus-endpoints]
symptoms:
  - "Passing video_url directly to Seedream triggers OversizeImage error (12MB+)"
  - "Same prompt used for both image and video generation produces poor results"
  - "Content safety filter blocks character likenesses (platform-level, not bypassable)"
  - "No way to edit refined prompts inline or retry on error"
  - "Model endpoints hardcoded in multiple files"
root_cause: "Seedream's image API rejects payloads over ~50MB (OversizeImage). Video URLs are 12MB+, far exceeding the limit. Using the same prompt for Seedream (static image) and Seedance (video with motion) produced mismatched results because motion/camera/audio descriptions are irrelevant for image generation. UX lacked editing and error recovery flows."
---

# Swap Frame: Img2Img Reference, Dual Prompts & UX Polish

## Problem

The swap-frame feature lets users fix visual mismatches in generated videos by generating a corrected first frame (Seedream 5.0) and re-generating the video (Seedance 1.5) using that frame. Three categories of issues:

### API Integration Issues
1. **OversizeImage**: Passing `video_url` directly to Seedream as reference image → 12MB+ payload → `InvalidParameter.OversizeImage` error
2. **Single prompt for dual purpose**: Same `refinedPrompt` sent to both Seedream (image) and Seedance (video). Motion descriptions ("camera pans left", "subject walks forward") confused the image generator
3. **Content safety filter**: Seedream's platform-level filter blocks character likenesses even without names. Not bypassable by changing endpoints

### UX Issues
4. **No inline editing**: Users couldn't modify refined prompts without starting over
5. **Poor error states**: Failures showed generic messages with no context or retry option
6. **Hardcoded endpoints**: Model endpoint IDs scattered across multiple files

## Solution

### 1. Client-Side Frame Capture for Reference Image

Instead of passing video URLs, capture a 720p JPEG frame (~50-200KB) client-side and upload to Supabase:

```typescript
// capture-frame.ts — captureAndUploadFrame()
const frames = await captureFrames(videoUrl)  // offscreen video+canvas, 720p JPEG
const file = base64ToFile(frames[0], `ref-${Date.now()}.jpg`)
// Upload via FormData → Supabase ai_videos bucket
// Returns public URL (~200KB) instead of video URL (~12MB)
```

**CRITICAL**: Never pass `video_url` directly to Seedream. Always capture a frame first.

### 2. Dual-Prompt System

`refine-prompt` API now returns two separate prompts:

| Field | Purpose | Used By | Contains |
|-------|---------|---------|----------|
| `imagePrompt` | Scene-only description | Seedream (image gen) | Composition, lighting, colors, subjects |
| `refinedPrompt` | Full video description | Seedance (video gen) | Motion, camera, pacing + scene |
| `explanation` | User-facing summary | UI (collapsed card) | 1-2 sentence explanation |

System prompt instructs the LLM:
- `imagePrompt`: No motion, camera, or audio descriptions. Static scene only.
- `refinedPrompt`: Full video prompt with motion + timing.
- Fallback: If `imagePrompt` missing, use `refinedPrompt` for both.

### 3. Content Safety Auto-Fallback

Seedream's content filter is platform-level (detects character likenesses even without names). When triggered:

```typescript
// swap-frame/route.ts
try {
  tempUrl = await generateCorrectedFrame(correctedPrompt, referenceFrameUrl)
} catch (err) {
  // Auto-fallback: if reference image triggered filter, retry text-only
  const isRefImageError = referenceFrameUrl && err instanceof Error &&
    (err.message.includes('input was flagged') || err.message.includes('could not be processed'))
  if (isRefImageError) {
    tempUrl = await generateCorrectedFrame(correctedPrompt) // no reference
  } else {
    throw err
  }
}
```

Known error codes mapped to user-friendly messages:
- `OutputImageSensitiveContentDetected` → "Try describing the scene differently"
- `InputImageSensitiveContentDetected` → "Try a different description"
- `InvalidParameter` → "Try simplifying or shortening it"

### 4. UX Polish

**Inline Prompt Editing**: Pencil icon always visible on latest refined prompt card. Clicking opens edit mode with textarea + "Retry" button.

**Error State with Context**: On failure, card shows:
- Error message (red border)
- "View prompt used" collapsible section with full prompt text
- Edit field + "Retry" button
- "Generate without frame" fallback option

**Split Button**: Primary "Generate now" + dropdown menu:
- "Use this prompt" (copy to form)
- "Generate without frame" (text-only Seedance)

**Step Progress**: Lovable-style indicators during generation:
- Steps: Analyzing → Generating frame → Uploading
- States: done (green) / active (pulsing) / pending (gray) / error (red)
- Rotating fun messages during active step

**Lightbox**: Left panel scrollable (`overflow-y-auto`), showing both first and last frame thumbnails with labels.

### 5. Centralized Model Endpoints

Endpoints moved to shared config files:

```typescript
// ai-image-models.ts
export const SEEDREAM_ENDPOINT = 'ep-20260327150625-hdf7h'

// ai-video-providers.ts
export const SEEDANCE_ENDPOINT = 'ep-20260327151345-cgh2r'
```

Legacy `/api/generate-image` now imports from shared `ai-image-models.ts` (was hardcoded `seedream-4-5`).

### 6. Rate Limiting

In-memory rate limiter: `MAX_SWAP_FRAME_PER_HOUR` env var (default 30). Resets on deploy. Acceptable for v1 — the auto-start behavior (useEffect triggers `handleSwapFrame` when new refined prompt appears) was consuming the old limit of 10/hr too quickly.

### 7. Per-Prompt Frame Cache

```typescript
// useRefinementChat.tsx
const [frameCache, setFrameCache] = useState<Record<string, string>>({})
// Maps: refined prompt text → generated frame URL
// Previous refinements keep their cached frames (not overwritten)
// Non-latest cards show cached frames with "Previous frame" label + opacity
```

## Key Files

| File | Role |
|------|------|
| `src/app/api/ai-videos/swap-frame/route.ts` | Swap frame API: Gemini analysis → Seedream generation → upload |
| `src/app/api/ai-videos/refine-prompt/route.ts` | Returns dual prompts: `imagePrompt` + `refinedPrompt` |
| `src/components/ai-videos/useRefinementChat.tsx` | UI hook: frame cache, swap-frame orchestration, chat state |
| `src/components/ai-videos/capture-frame.ts` | Client-side video → JPEG frame capture + upload |
| `src/lib/ai/ai-image-models.ts` | Seedream endpoint, model ID, size config |
| `src/lib/ai/ai-video-providers.ts` | Seedance endpoint, SSRF allowlist |

## Key Constraints

- **Seedream size**: ONLY accepts `size: '2K'` — no aspect ratio param
- **Seedream reference**: Pass as `image` field in request body
- **Seedance first frame**: Pass as `firstFrameUrl` in options (role: `first_frame`)
- **Content filter**: Platform-level, not bypassable by endpoint change
- **Frame size**: Always capture at 720p JPEG (~50-200KB). Never pass raw video URLs.

## Prevention

1. **Centralize model config**: All endpoints, size params, and format constraints in `*-models.ts` files. One place to update.
2. **Validate payload sizes pre-API**: Check `Content-Length` via HEAD request before sending to APIs with size limits.
3. **Separate prompts for separate purposes**: When the same content feeds different AI models with different capabilities, generate purpose-specific prompts.
4. **Auto-fallback on content filters**: Platform-level filters can't be bypassed. Build graceful degradation (retry without reference image, then text-only).
5. **Env-configurable rate limits**: Hardcoded limits break when usage patterns change. Use env vars with sensible defaults.

## Related Docs

- [analyze-video-client-side-frame-capture.md](./analyze-video-client-side-frame-capture.md) — Client-side frame capture foundation
- [refine-prompt-frame-picker-collapsed-prompt.md](../ui-bugs/refine-prompt-frame-picker-collapsed-prompt.md) — Frame picker UI (Mar 26)
- [swap-frame-cache-and-rate-limit-tuning.md](../ui-bugs/swap-frame-cache-and-rate-limit-tuning.md) — Rate limit + cache tuning
- [byteplus-seedream-ai-image-studio-implementation.md](./byteplus-seedream-ai-image-studio-implementation.md) — Seedream API integration details
- [seedance-reference-image-undocumented-api-behavior.md](./seedance-reference-image-undocumented-api-behavior.md) — Seedance reference image roles
- Plan: `docs/plans/2026-03-27-feat-swap-frame-reference-image-prompt-guardrails-plan.md`
