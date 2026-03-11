# Brainstorm: Transition Clips & News Presenter Timing

**Date**: 2026-03-09
**Status**: Ready for planning

## What We're Building

Transform the video output from its current format (arbitrary time-based on-cam/b-roll split with hard cuts) into a professional **news presenter style** with:

1. **Branded A47 transition clips** (~1s logo animation) inserted between scenes
2. **Split dialogue system** — AI generates distinct on-cam and b-roll narration per scene
3. **Natural sentence boundaries** — presenter finishes a complete thought before cutting to b-roll
4. **Quick dissolve** (~0.3s) between on-cam and b-roll within a scene

### Current Behavior
- Single `dialogue` field per scene, split by arbitrary time (60/40 ratio via `computeOnCamDuration()`)
- Hard cut between on-cam and b-roll segments
- Hard cut between scenes (via `concatCopy()`)
- No branded transitions

### Target Behavior
- Two dialogue fields per scene: `onCamDialogue` + `brollNarration`
- Presenter finishes a complete sentence on camera
- Quick dissolve (~0.3s) to b-roll, narration continues seamlessly
- ~1s branded A47 logo transition between scenes
- Professional news broadcast feel

## Why This Approach

**Split dialogue over smarter split-point**: Gives the AI explicit control over what's said on-cam vs over b-roll. The on-cam text is naturally designed to be a complete thought. No guessing where to split.

**Branded transition between scenes only (not within)**: Within a scene, the audio is continuous — a branded transition would break the narration flow. Between scenes, there's a natural topic shift where the branding fits.

**Quick dissolve within scenes**: Smoother than hard cuts but still fast enough for news pacing. Maintains professional look without the branded clip's overhead.

## Key Decisions

### 1. Transition Clip Integration
- **Asset**: `A47 news video transition1.mp4` (Supabase: `videos/A47 news video transition1.mp4`)
- **Duration**: ~1 second
- **Placement**: Between scenes only (not within on-cam/b-roll)
- **Method**: FFmpeg concat with the transition clip as an intermediate segment
- **Audio**: Transition clip plays its own audio (logo sound); TTS pauses naturally between scenes

### 2. Split Dialogue Schema Change
- **New fields on SceneInstruction**:
  - `onCamDialogue: string` — what presenter says while on camera (1-2 complete sentences)
  - `brollNarration: string` — what narrates over b-roll footage (remaining content)
  - Keep `dialogue` as concatenation for backward compat / overlay captions
- **Two TTS calls per scene** (presenter mode):
  - Call 1: `onCamDialogue` → on-cam audio (drives I2V lip-sync duration)
  - Call 2: `brollNarration` → b-roll audio (drives b-roll clip duration)
- **Word budget splits**: AI must calibrate word counts for both parts at 2.5 words/sec

### 3. Storyboard Prompt Changes
- Update `buildVideoStoryboardPrompt()` to instruct AI to split narration into two parts:
  - **On-cam**: Opening thought, hook, or setup (complete sentence)
  - **B-roll**: Supporting detail, evidence, or visual description
- Word-count calibration table stays but applies to total (on-cam + b-roll)

### 4. Script Expander Changes
- Update scene output schema to include `onCamDialogue` + `brollNarration`
- Force passthrough still applies (storyboard text is final)
- Expression evolution: on-cam dialogue drives facial expression prompts

### 5. Scene Processor Changes (Presenter Mode)
- Remove `computeOnCamDuration()` — no longer needed (TTS duration IS the split)
- Remove `splitAudio()` — no longer needed (two separate TTS calls)
- Pipeline becomes:
  1. TTS call 1: `onCamDialogue` → on-cam audio + duration
  2. TTS call 2: `brollNarration` → b-roll audio + duration
  3. Parallel: I2V (with on-cam audio) + B-roll acquisition (with b-roll duration)
  4. Replace audio on both video segments
  5. `xfadeConcat()` with 0.3s dissolve between on-cam and b-roll
  6. Output composed scene

### 6. Final Assembly Changes
- After all scenes rendered, insert transition clip between each scene:
  - `[scene1] [transition] [scene2] [transition] [scene3]`
- Use FFmpeg concat demuxer (transition clip is pre-normalized to 720x1280)
- Total video duration increases by `(numScenes - 1) * transitionDuration`

### 7. Voiceover Mode
- No on-cam/b-roll split (entire scene is b-roll)
- Still gets branded transitions between scenes
- No dissolve needed (b-roll to b-roll is already smooth)

### 8. Timing Orchestrator Update
- Scene offsets must account for transition clip duration between scenes
- `sceneOffset[i] = sum(sceneDurations[0..i-1]) + i * transitionDuration`

## Files to Modify

| File | Change |
|------|--------|
| `worker/pipeline/script-expander.ts` | New schema: `onCamDialogue` + `brollNarration` fields |
| `worker/scene-processor.ts` | Two TTS calls, remove `computeOnCamDuration`/`splitAudio`, use `xfadeConcat` |
| `worker/pipeline/tts.ts` | No changes needed (already supports per-call text) |
| `worker/remotion/timing-orchestrator.ts` | Account for transition duration in scene offsets |
| `worker/server.ts` | Insert transition clips in final assembly (after scene processing) |
| `worker/pipeline/video.ts` | Add `insertTransitionClips()` helper |
| `src/app/api/runs/[id]/storyboard/route.ts` | Update prompt for split narration format |
| `src/app/api/runs/[id]/content/route.ts` | No changes (passes storyboard through) |

## Data Flow (New)

```
Storyboard AI → beats with split narration:
  beat.onCamNarration: "Dubai's skyline reflects the city's economic ambition."
  beat.brollNarration: "Home to the world's tallest building, this emirate attracts billions in investment annually."

Script Expander → scenes:
  scene.onCamDialogue: "Dubai's skyline reflects the city's economic ambition."
  scene.brollNarration: "Home to the world's tallest building, this emirate attracts billions..."

Scene Processor (per scene):
  TTS #1: onCamDialogue → 3.2s audio
  TTS #2: brollNarration → 6.8s audio
  Parallel:
    I2V(portrait, onCamAudio) → 3.2s talking head
    acquireClips(brollQueries, 6.8s) → 6.8s b-roll
  replaceAudio(i2v, onCamAudio) → on-cam video
  replaceAudio(broll, brollAudio) → b-roll video
  xfadeConcat(onCam, broll, 0.3s) → 9.7s scene video

Final Assembly:
  [scene1 9.7s] [transition 1s] [scene2 8.5s] [transition 1s] [scene3 10.2s]
  Total: ~30.4s
```

## Resolved Questions

- **Transition placement**: Between scenes only (not within on-cam/b-roll)
- **Transition duration**: ~1 second branded A47 logo animation
- **Within-scene cut style**: Quick dissolve (~0.3s)
- **Dialogue approach**: Two distinct text blocks per scene (AI-generated split)
- **Audio pipeline**: Two separate TTS calls per scene (not one split by time)

## Open Questions

None — all decisions resolved through brainstorm dialogue.
