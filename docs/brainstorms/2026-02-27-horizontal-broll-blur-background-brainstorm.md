# Horizontal B-Roll Blur Background in Remotion

**Date:** 2026-02-27
**Status:** Brainstorming Complete
**Next Step:** Implementation Planning

---

## What We're Building

A **blur-background effect for horizontal B-roll clips** rendered in Remotion, so landscape (16:9) clips inside the 9:16 portrait frame show the full video without cropping, with a blurred duplicate filling the letterbox bars behind it.

### Current Problem

Horizontal B-roll clips are **center-cropped** by FFmpeg's `cropAndNormalize()` to fit 9:16. This throws away ~60% of the frame — often cutting off the main subject, text, or action happening at the edges. The result looks zoomed-in and loses context.

### Desired Outcome

- Horizontal B-roll shows the **full frame** (no cropping) centered in the 9:16 portrait frame
- Letterbox bars are filled with a **blurred, scaled-up duplicate** of the same video (frame-synced)
- Portrait/vertical clips are **unaffected** (`objectFit: contain` already fills the frame)
- On-cam (presenter) clips are **unaffected** (already 9:16, processed by FFmpeg)

### Reference

Based on `horizontal_blur.md` — a three-layer Remotion `VideoClip` component:

```
Layer 1: Background — objectFit:cover + blur(30px) + scale(1.32x)
Layer 2: Foreground — objectFit:contain (clean, centered, audio here)
Layer 3: Dark overlay — rgba(0,0,0,opacity) for text readability
```

---

## Why This Approach

We chose **B-roll segments rendered in Remotion** (on-cam stays in FFmpeg) because:

### Strategic Fit
- **Exact match to reference**: `horizontal_blur.md` describes a pure Remotion solution with `VideoClip` component — no FFmpeg preprocessing
- **Dynamic at render time**: Blur effect adapts to any input aspect ratio automatically
- **Ken Burns option**: Background layer can animate (slow zoom) for visual polish
- **Future flexibility**: Once B-roll is in Remotion, we can add more per-clip effects later (color grading, picture-in-picture, etc.)

### Scope Containment
- **On-cam clips unchanged**: Already 9:16 from OmniHuman, still processed by FFmpeg (replace audio, normalize)
- **B-roll clips skip FFmpeg crop**: Passed at native aspect ratio to Remotion
- **MasterComposition updated**: Receives a segment timeline instead of single pre-stitched video
- **Overlays still work**: Captions, lower-thirds, etc. render on top as before

---

## Key Decisions

### 1. B-Roll Clips Skip cropAndNormalize()

**Decision:** Horizontal B-roll clips are **not center-cropped** by FFmpeg. They're kept at native resolution/aspect ratio and passed directly to Remotion.

**What changes in clip-acquirer.ts:**
- `cropAndNormalize()` still runs for basic normalization (frame rate, codec, strip audio)
- But the center-crop filter (`crop=min(iw,ih*9/16):min(ih,iw*16/9)`) and `force_original_aspect_ratio=disable` are removed
- Horizontal clips retain their 16:9 (or whatever) aspect ratio
- Vertical clips are still scaled to 720x1280 as before

---

### 2. VideoClip Component (from horizontal_blur.md)

**Decision:** Create `worker/remotion/components/VideoClip.tsx` — a drop-in B-roll renderer with blur background.

**Three-layer stack:**
- **Background**: `OffthreadVideo` with `objectFit: cover` + `filter: blur(30px)` + `scale(1.32x)` to hide blur edge halos
- **Foreground**: `OffthreadVideo` with `objectFit: contain` (no crop, centered)
- **Overlay**: Optional dark tint (`rgba(0,0,0, opacity)`) for caption readability

**Props:** `clipPath`, `overlayOpacity` (default 0), `kenBurns` (default false), `volume` (default 0)

**Key behaviors:**
- Portrait clips: `contain` already fills the frame — blur layer is hidden behind foreground
- Landscape clips: Foreground shows full frame centered, blur fills bars
- Both layers reference same `src` — always frame-synced, no drift

---

### 3. MasterComposition Receives Segment Timeline

**Decision:** Refactor `MasterComposition` to accept a list of video segments (on-cam + B-roll) with per-segment metadata, instead of a single `videoSrc`.

**New data structure:**
```typescript
interface VideoSegment {
  type: 'oncam' | 'broll';
  clipPath: string;         // path relative to Remotion public/
  durationInFrames: number;
  startFrame: number;       // absolute position in composition
  isHorizontal?: boolean;   // triggers blur treatment for broll
}
```

**MasterComposition renders:**
- For `oncam` segments: `<OffthreadVideo>` (same as current)
- For `broll` segments: `<VideoClip>` (with blur for horizontal, plain for vertical)
- Overlays render on top of everything (unchanged)

---

### 4. Scene-Processor Passes Clips Instead of Pre-Stitching

**Decision:** `scene-processor.ts` stops concatenating B-roll clips in FFmpeg. Instead, it returns clip metadata (paths, durations, orientation) that gets passed to Remotion.

**Current flow (to be changed):**
```
B-roll clips → concatClips() → FFmpeg stitch → single B-roll video
On-cam + B-roll → FFmpeg concat → composed scene video
All scenes → xfadeConcat → final video → Remotion overlays
```

**New flow:**
```
B-roll clips → normalize only (no crop) → clip metadata (paths + durations)
On-cam → FFmpeg normalize (audio replace) → clip path + duration
All segments → passed to Remotion → VideoClip for B-roll, OffthreadVideo for on-cam
Remotion handles: sequencing + blur + overlays → final render
```

---

### 5. Transition Handling

**Decision:** Scene transitions move from FFmpeg `xfadeConcat` to Remotion.

**Options within Remotion:**
- Simple hard cut between segments (simplest, matches current `concatCopy`)
- CSS opacity crossfade between `Sequence` blocks (matches current 0.4s xfade)
- Remotion `<TransitionSeries>` with built-in effects (future enhancement)

**For MVP:** Start with hard cuts, add crossfade transitions as follow-up.

---

## Open Questions

### 1. Remotion Render Performance
Current pipeline renders overlays on a pre-stitched video (~15-30s). The new approach renders the full composition from individual clips. Will render time increase significantly?

**Mitigation:** Bundle caching (already identified as a performance win in `video-pipeline-performance.md`). Individual clip rendering may actually be faster since Remotion can seek directly.

### 2. Clip File Cleanup
Currently, intermediate files are deleted after FFmpeg stitching. With Remotion needing individual clip files during render, they must persist until after the Remotion render completes.

---

## Resolved Questions

### Audio Handling
**Decision:** Keep FFmpeg audio baking.

FFmpeg still handles `replaceAudio()` to bake TTS narration into both on-cam and B-roll clip files before they reach Remotion. Remotion only handles video composition + blur effect. This keeps the audio pipeline unchanged and avoids adding `<Audio>` component complexity to the composition.

### Transition Style
**Decision:** Hard cuts for MVP.

Start with simple hard cuts between on-cam and B-roll segments. Add 0.4s crossfade dissolve (matching current FFmpeg `xfadeConcat`) as a follow-up enhancement. Get the blur effect working first.

---

## Success Metrics

### Quantitative
- **No frame cropping**: Horizontal B-roll shows 100% of the original frame (vs ~40% with center-crop)
- **Render time**: Within 2x of current Remotion overlay render time
- **Visual quality**: Blur background fills bars smoothly, no edge halos visible

### Qualitative
- **Professional look**: Blur-background is the industry standard for landscape-in-portrait (YouTube Shorts, Instagram Reels, TikTok)
- **Content preserved**: Viewers see the full context of B-roll footage
- **Seamless transitions**: On-cam ↔ B-roll switches look clean

---

## Related Documents

- **Reference implementation**: `carousel_test_output/horizontal_blur.md`
- **Current B-roll pipeline**: `worker/pipeline/clip-acquirer.ts` (`cropAndNormalize()`)
- **Current composition**: `worker/remotion/MasterComposition.tsx`
- **Scene processing**: `worker/scene-processor.ts` (`concatClips()`, `processPresenterScene()`)
- **Multi-orientation brainstorm**: `docs/brainstorms/2026-02-26-multi-orientation-broll-brainstorm.md`
- **Performance analysis**: `.claude/projects/.../memory/video-pipeline-performance.md`
