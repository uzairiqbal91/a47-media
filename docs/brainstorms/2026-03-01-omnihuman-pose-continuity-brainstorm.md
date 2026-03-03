---
title: "OmniHuman Pose Continuity — Eliminating Hand/Body Jumps Between Scenes"
type: brainstorm
status: active
date: 2026-03-01
triggered_by: User feedback — presenter hands shift unnaturally between scene cuts
related: docs/brainstorms/2026-02-25-video-quality-review-brainstorm.md
---

# OmniHuman Pose Continuity — Eliminating Hand/Body Jumps Between Scenes

## What We're Building

A phased solution to eliminate the unnatural hand/body pose discontinuities that occur when OmniHuman generates independent talking-head clips for each scene in a video. Currently, each scene's on-cam clip starts from the same static composite image with no memory of the previous scene's ending pose, causing jarring visual jumps when scenes cut back to the presenter.

## Why This Matters

- Videos have 3-6 scenes, each with an on-cam segment where the presenter appears
- Every scene transition back to the presenter shows a different hand/body position
- This makes videos look amateurish and AI-generated rather than professional
- Current mitigations (crossfade, longer clips) are insufficient

## Critical Discovery: Crossfade Not Actually Running

The crossfade implementation (`video.ts:xfadeConcat()`) exists but is **not used** for presenter videos:

- **Remotion segment path** (`server.ts:343-363`): Presenter mode scenes have clip metadata, so they take the Remotion path which places segments back-to-back with **hard cuts**
- **Legacy FFmpeg path** (`server.ts:486-489`): Only runs for kinetic mode or scenes without clip metadata
- The `xfadeConcat` with 0.4s dissolve was implemented but the pipeline evolved to use Remotion segments, bypassing it entirely

**Current flow**: `oncam1 → broll1 → oncam2 → broll2 → oncam3 → broll3` (all hard cuts via Remotion)

The B-roll between on-cam segments provides a visual break, but when the presenter reappears, the pose jump is stark.

## Why This Approach (Phased)

Three phases, each independently valuable, building toward full elimination:

1. **Phase 1 — Fix missing crossfade** (quick win, immediate improvement)
2. **Phase 2 — Last-frame seeding** (medium effort, significant improvement)
3. **Phase 3 — Single continuous OmniHuman clip** (pipeline redesign, eliminates problem)

Each phase can ship independently. Phase 1 provides immediate relief while Phase 3 is built.

---

## Phase 1: Fix Missing Crossfade in Remotion Segments

### Problem
The Remotion segment path places video clips back-to-back with no transition. The xfade implementation exists in FFmpeg but is bypassed.

### Solution
Add dissolve transitions at segment boundaries in MasterComposition, specifically at **broll→oncam transitions** where the presenter reappears with a different pose.

### Implementation Options

**Option A: Remotion-level opacity crossfade**
- In `MasterComposition.tsx`, detect segment boundaries (broll→oncam)
- Apply opacity fade on outgoing segment (last N frames) and incoming segment (first N frames)
- Pros: No re-encode, stays in Remotion's render pipeline
- Cons: Needs careful frame math at segment boundaries

**Option B: Re-enable FFmpeg xfadeConcat in the segment path**
- After building segment clips, run xfadeConcat on the individual clip paths before Remotion
- Stitch into one video, then Remotion applies overlays on top
- Pros: Already implemented, proven to work
- Cons: Extra FFmpeg pass, may conflict with segment-based overlay timing

**Recommended: Option A** — keeps everything in Remotion, more flexible, no extra encode pass.

### Scope
- Duration: ~0.5 days
- Files: `worker/remotion/MasterComposition.tsx` (segment transition logic)
- Risk: Low — additive change, no pipeline restructuring

---

## Phase 2: Last-Frame Seeding

### Problem
Each OmniHuman call starts from the same static composite image. Scene N's ending pose has no influence on Scene N+1's starting pose.

### Solution
After each OmniHuman call completes, extract the last frame of the generated clip and use it as the input image for the next scene's OmniHuman call.

### Implementation
```
Scene 1: compositeUrl → OmniHuman → clip1.mp4
          ↓ (extract last frame)
          last_frame_1.png
Scene 2: last_frame_1.png → OmniHuman → clip2.mp4
          ↓ (extract last frame)
          last_frame_2.png
Scene 3: last_frame_2.png → OmniHuman → clip3.mp4
```

**Frame extraction**: `ffmpeg -sseof -0.04 -i clip.mp4 -frames:v 1 last_frame.png`

### Key Details
- **Sequential dependency**: Each scene must wait for previous scene's I2V to complete before starting its own. This is already the case — OmniHuman has a mutex (1 concurrent request), so scenes process one at a time anyway.
- **Quality drift risk**: After 3+ chains, the background may soften or shift. Mitigation: always use the original composite for the first scene, only seed subsequent scenes.
- **B-roll not affected**: Only on-cam OmniHuman calls are seeded. B-roll acquisition can still parallelize with the previous scene's I2V.
- **Fallback**: If last-frame extraction fails, fall back to original composite image (graceful degradation).

### Changes Required
- `scene-processor.ts`: Accept optional `previousLastFrame` parameter in `processPresenterScene()`
- `scene-processor.ts`: After I2V download, extract last frame and return it in result
- `server.ts`: Pass last frame from scene N to scene N+1 in the processing loop
- `omnihuman.ts`: No changes needed (already accepts any `imageUrl`)

### Scope
- Duration: ~1 day
- Risk: Medium — quality degradation after 5+ scenes, needs testing with various presenter/background combos

---

## Phase 3: Single Continuous OmniHuman Clip

### Problem
The root cause: multiple independent OmniHuman calls per video. Each call generates its own gesture/pose sequence with no continuity between calls.

### Solution
Generate ONE continuous talking-head clip for the entire video. B-roll appears as full-screen cutaways overlaid on top of the continuous presenter, with presenter audio continuing underneath.

### Architecture Change

**Current flow (per-scene)**:
```
Scene 1: TTS → split audio → OmniHuman(oncam) + B-roll → compose
Scene 2: TTS → split audio → OmniHuman(oncam) + B-roll → compose
Scene 3: TTS → split audio → OmniHuman(oncam) + B-roll → compose
→ Stitch scenes sequentially
```

**New flow (single continuous)**:
```
All scenes: Generate all TTS → concat ALL on-cam audio → single OmniHuman call
                                                            ↓
                                   One continuous talking-head video (15-30s)
                                                            ↓
Parallel: Acquire all B-roll clips for all scenes
                    ↓
         Remotion renders: continuous presenter as base layer
                          + B-roll as full-screen cutaways at designated timestamps
                          + captions, DataCard, LowerThird overlays on top
```

### Key Design Decisions

**Audio handling**:
- Concat only the on-cam portions of each scene's TTS audio (not narration/B-roll portions)
- OR: concat ALL audio (full dialogue) and let OmniHuman generate a continuous clip for the full duration
- **Recommended**: Concat ALL audio — simpler, one continuous clip, B-roll overlaid visually but audio plays continuously

**B-roll display**:
- Full-screen cutaway (B-roll replaces presenter visually while audio continues)
- The continuous presenter clip plays underneath but is hidden during B-roll segments
- Transition: Quick dissolve (0.3s) between presenter and B-roll

**Remotion composition**:
- Base layer: continuous OmniHuman clip (full video duration)
- Overlay layer: B-roll clips at designated timestamps (full-screen, with fade transitions)
- Top layer: Captions, DataCards, LowerThirds, LogoBug (unchanged)

**OmniHuman duration limits**:
- Need to verify BytePlus supports clips up to 45-60 seconds
- Current clips are 5s each — scaling to 30s+ is a significant change
- If there's a max duration limit, may need to split into 2 calls (still better than N calls)

**Failure handling**:
- Single point of failure: if the one OmniHuman call fails, entire video is blocked
- Mitigation: Retry with timeout, fall back to per-scene generation (Phase 2 path) if continuous fails

### Changes Required
- `scene-processor.ts`: New `processContinuousPresenter()` function that generates all TTS, concats audio, makes one I2V call
- `server.ts`: Detect presenter mode → use continuous path instead of per-scene loop
- `timing-orchestrator.ts`: Adapt for continuous clip + B-roll overlay timestamps
- `MasterComposition.tsx`: New segment type — continuous base + B-roll cutaway overlays
- `omnihuman.ts`: Verify long-duration support, adjust timeout if needed
- `pipeline/video.ts`: May need new concat logic for all-scene TTS audio

### Scope
- Duration: ~3-5 days
- Risk: High — pipeline redesign, OmniHuman duration limits unknown, failure mode changes
- **Pre-requisite**: Test OmniHuman with a 30s+ audio clip to verify it works before building the pipeline

---

## Priority & Timeline

| Phase | What | Impact | Effort | Ship Independently? |
|-------|------|--------|--------|---------------------|
| 1 | Fix missing crossfade in Remotion | Medium (softens jumps) | ~0.5 days | Yes |
| 2 | Last-frame seeding | High (pose continuity) | ~1 day | Yes |
| 3 | Single continuous clip | Very High (eliminates problem) | ~3-5 days | Yes |

**Recommended order**: Phase 1 first (immediate improvement) → test with real videos → Phase 2 → test → Phase 3

---

## Resolved Questions

1. **B-roll display in continuous mode**: Full-screen cutaway — B-roll replaces presenter visually while audio continues. Not PiP (possible future enhancement).
2. **Sequential processing for last-frame seeding**: Acceptable — OmniHuman already has a mutex (1 concurrent request), so scenes already process one at a time.
3. **B-roll timing in continuous mode**: Storyboard-driven — the storyboard AI will specify exact on-cam vs B-roll durations per scene. Worker follows these timestamps for cutaway placement on the continuous clip.

## Open Questions

1. **OmniHuman max duration**: Does BytePlus support 30-60 second clips? Need to test with a 30s+ audio clip before committing to Phase 3. If there's a 15s limit, Phase 2 becomes the long-term solution, or we split into 2 continuous chunks.
2. **Quality drift in last-frame seeding**: How much does quality degrade over 5-6 chained scenes? Needs empirical testing with real composites (Ali + Studio, Aisha + Cafe, etc.).

---

## Files Referenced

| File | Lines | Relevance |
|------|-------|-----------|
| `worker/server.ts` | 343-363 | Remotion segment path (hard cuts, no crossfade) |
| `worker/server.ts` | 486-489 | Legacy xfade path (not used for presenter) |
| `worker/pipeline/video.ts` | 340-442 | xfadeConcat implementation (bypassed) |
| `worker/scene-processor.ts` | 215-444 | processPresenterScene (per-scene I2V) |
| `worker/scene-processor.ts` | 298-303 | generateOmniHuman call (independent per scene) |
| `worker/pipeline/omnihuman.ts` | 162-193 | submitTask (imageUrl + audioUrl) |
| `worker/remotion/MasterComposition.tsx` | — | Segment rendering (needs transition support) |
| `worker/presenters.ts` | 47-62 | getPresenterFromPayload (composite → portraitUrl) |
| `worker/timing-orchestrator.ts` | — | Master timeline (needs continuous clip support) |
