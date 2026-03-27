---
title: "feat: Swap Frame Reference Image + Prompt Guardrails"
type: feat
status: completed
date: 2026-03-27
---

# feat: Swap Frame Reference Image + Prompt Guardrails

## Overview

The core purpose of image generation in the refine flow is to let users **swap characters or make visual edits** while keeping the scene intact. Currently, swap-frame generates images from text only — producing frames that may look nothing like the original video. This plan adds reference image support (img2img) and motion-stripping so Seedream gets an image-optimized prompt.

## Problem Statement

1. **No visual continuity**: Seedream generates from scratch. A video showing a red chair in a café will produce a completely different scene when the user just wants to swap the character.
2. **Motion pollution in image prompt**: The same prompt goes to both Seedream (still image) and Seedance (video). Camera/motion directions like "camera pans left" confuse Seedream.

## Proposed Solution

### Change 1: Reference Image (img2img)

Pass the user's video frame to Seedream as reference image. Seedream preserves scene composition while applying prompt-described changes.

**Frame source**: Client already captures frames via `capture-frame.ts`. The first captured frame is auto-selected for auto-start. If user picked a specific frame in the frame picker, that one is used instead.

**Transmission**: Send the frame URL (already uploaded to Supabase `ai_videos` bucket) to the API. No new upload step needed — frames from the frame picker are already uploaded.

**Fallback**: If no frame URL is available (e.g. CDN expired, video not loaded), silently fall back to text-only generation (current behavior).

### Change 2: Motion Stripping

Have the refine-prompt AI return two fields: `imagePrompt` (scene-only) and the existing `refinedPrompt` (full, with motion). This is the most reliable approach — the AI already separates scene from motion per the system prompt format rule.

**Why not regex?** "A woman walks confidently down a sunlit street" — "walks" is both motion and scene description. Regex can't disambiguate.

## Technical Approach

### Phase 1: Refine-prompt returns `imagePrompt` field

#### src/app/api/ai-videos/refine-prompt/route.ts

- [x] Update REFINE mode JSON schema to include `imagePrompt`:
  ```json
  {
    "refinedPrompt": "Full prompt with motion/camera/audio for Seedance",
    "imagePrompt": "Scene-only prompt optimized for still image generation via Seedream",
    "explanation": "..."
  }
  ```
- [x] Update system prompt instructions: "imagePrompt must describe ONLY the visual scene — no motion, camera movement, audio, or transitions. This will be used to generate a single still image."
- [x] Update response parsing to extract `imagePrompt` (fall back to `refinedPrompt` if missing)

#### src/components/ai-videos/useRefinementChat.tsx

- [x] Store `imagePrompt` alongside `refinedPrompt` in chat messages state
- [x] Pass `imagePrompt` to `handleSwapFrame()` for Seedream call
- [x] Keep using `refinedPrompt` (with motion) for Seedance video generation via `onSwapFrameGenerate`

### Phase 2: Reference image in swap-frame API

#### src/app/api/ai-videos/swap-frame/route.ts

- [x] Accept new optional body field: `referenceFrameUrl` (string)
- [x] Validate `referenceFrameUrl` against SSRF allowlist (Supabase storage + BytePlus CDN hosts)
- [x] Pass to `generateCorrectedFrame()` as optional param
- [x] In Seedream request body, add `image: referenceFrameUrl` when available:
  ```typescript
  body: JSON.stringify({
    model: SEEDREAM_MODEL,
    prompt: prompt.trim(),
    size: '2K',
    ...(referenceFrameUrl ? { image: referenceFrameUrl } : {}),
    response_format: 'url',
    // ...
  })
  ```
- [x] Add `InputImageSensitiveContentDetected` to `SEEDREAM_USER_ERRORS` with user-friendly message
- [x] On `InputImageSensitiveContentDetected`: auto-retry once without reference image (text-only fallback), log the fallback

#### src/components/ai-videos/useRefinementChat.tsx

- [x] In `handleSwapFrame()`, determine reference frame URL:
  1. If user selected a frame in the frame picker → use that URL
  2. Else if captured frames exist → use first captured frame URL
  3. Else → no reference (text-only fallback)
- [x] Pass `referenceFrameUrl` in the API request body
- [x] Wire up `'capturing'` state in `SwapFlowState` for when frame capture is in progress

### Phase 3: UI feedback (SKIPPED — YAGNI)

UI labels skipped — feature works transparently without extra indicators.

## Acceptance Criteria

- [x] Swap-frame with reference image preserves scene composition (background, objects, lighting)
- [x] Character/element swaps work correctly when described in prompt
- [x] Motion directions are NOT sent to Seedream (imagePrompt is scene-only)
- [x] Motion directions ARE preserved for Seedance (refinedPrompt is unchanged)
- [x] Falls back to text-only silently when no reference frame available
- [x] Falls back to text-only on `InputImageSensitiveContentDetected`
- [x] SSRF validation on `referenceFrameUrl` (Supabase + BytePlus CDN only)
- [x] Existing flows (cancel, error retry, inline edit, multi-turn refinement) still work

## Dependencies & Risks

| Risk | Mitigation |
|------|-----------|
| Seedream img2img may not accept URL directly (may need base64) | Test against API first; if needed, fetch + base64-encode server-side |
| `imagePrompt` field may be inconsistently returned by AI | Fall back to `refinedPrompt` when `imagePrompt` is missing |
| img2img may be slower than text-only | `maxDuration=60` on route should be sufficient; monitor |
| Content safety filter on reference frame (new failure mode) | Auto-retry text-only on `InputImageSensitiveContentDetected` |

## References

- Brainstorm: `docs/brainstorms/2026-03-27-swap-frame-reference-image-prompt-guardrails-brainstorm.md`
- Existing img2img pattern: `src/app/api/ai-images/route.ts:71` — `image: referenceImageUrl`
- Swap-frame API: `src/app/api/ai-videos/swap-frame/route.ts:73-90`
- Refine-prompt format: `src/app/api/ai-videos/refine-prompt/route.ts:152`
- Frame capture: `src/lib/ai/capture-frame.ts`
- Seedream models: `src/lib/ai/ai-image-models.ts`
- Solution doc (rate limit + cache): `docs/solutions/ui-bugs/swap-frame-cache-and-rate-limit-tuning.md`
