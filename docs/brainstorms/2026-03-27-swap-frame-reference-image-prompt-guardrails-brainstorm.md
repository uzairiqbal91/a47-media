---
title: "Swap Frame: Reference Image + Prompt Guardrails"
date: 2026-03-27
status: decided
tags: [swap-frame, seedream, image-to-image, prompt-optimization, ai-video-generator]
---

# Swap Frame: Reference Image + Prompt Guardrails

## What We're Building

Two improvements to the swap-frame refinement flow:

### 1. Reference Image for Scene Consistency

**Problem**: Currently swap-frame generates images purely from text (Seedream text-to-image). This means the generated frame may look completely different from the original video — different background, lighting, composition. The user just wants to fix one thing (e.g. swap the character) while keeping the rest of the scene.

**Solution**: Pass the user's selected video frame as a reference image to Seedream's image-to-image mode. The refined prompt describes the desired change, and Seedream generates a new image that preserves the scene but swaps the specified elements.

**Flow**:
1. User picks a frame from the completed video (existing frame picker)
2. Frame is uploaded/available as a URL
3. Swap-frame API sends `{ prompt, image: frameUrl }` to Seedream
4. Seedream generates new image keeping scene composition but applying prompt changes
5. User reviews → approves → Seedance generates video with new frame as `firstFrameUrl`

**Use case**: Video shows a red chair + wrong character → user refines "change the character to a robot" → Seedream keeps the red chair and room but generates with a robot instead.

### 2. Auto-Strip Motion from Image Prompts

**Problem**: The same refined prompt goes to both Seedream (still image) and Seedance (video). Video prompts include motion/camera/audio directions like "camera pans left", "slow zoom", "character walks forward" — these don't make sense for a still image and may confuse Seedream.

**Solution**: Before sending to Seedream, automatically strip motion/camera/audio directions from the prompt. Keep only the scene description for image generation. The full prompt (with motion) is preserved for Seedance video generation.

**Stripping targets**:
- Camera directions: "camera pans", "zoom in", "tracking shot", "dolly", "tilt"
- Motion descriptions: "walks forward", "flies upward", "transitions to"
- Audio cues: "ambient sound", "music plays", "says:"
- Shot transitions: "cuts to", "fades to", "dissolves"

## Why This Approach

- **Reference image**: Uses Seedream's existing `image` parameter — no new API needed, just an extra field in the request body
- **Motion stripping**: Simple regex/keyword approach is sufficient (YAGNI) — the refine-prompt AI already structures prompts as `[Scene description] [Motion/camera/audio]`, so splitting at motion keywords works well
- **No separate AI prompt**: We considered having the AI return two prompts (image + video), but that adds complexity to the refine-prompt flow. Auto-stripping is simpler and the AI already follows the format convention.

## Key Decisions

1. **Reference image source**: Use the video frame the user already picked via the frame picker (already uploaded). For auto-start flow, use first captured frame.
2. **Prompt split strategy**: Auto-strip motion keywords before sending to Seedream. Keep full prompt for Seedance.
3. **Seedream mode**: Use `image` parameter for img2img when reference frame available, fall back to text-only when not.
4. **No UI changes needed**: Reference frame is already captured. Prompt stripping is server-side, invisible to user.

## Open Questions

None — all resolved during brainstorm.

## References

- Seedream image parameter: `src/app/api/ai-images/route.ts:71` — already uses `image: referenceImageUrl`
- Swap-frame API: `src/app/api/ai-videos/swap-frame/route.ts:73-90` — `generateCorrectedFrame()` needs image param
- Refine-prompt format rule: `src/app/api/ai-videos/refine-prompt/route.ts:152` — `[Scene] [Motion/camera/audio]`
- Seedance provider: `src/lib/ai/ai-video-providers.ts:74-89` — image content array construction
