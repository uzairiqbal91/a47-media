---
title: "feat: Add branded transitions and split dialogue for news presenter style"
type: feat
status: active
date: 2026-03-09
deepened: 2026-03-09
brainstorm: docs/brainstorms/2026-03-09-transition-clips-news-timing-brainstorm.md
---

# feat: Add branded transitions and split dialogue for news presenter style

## Enhancement Summary

**Deepened on**: 2026-03-09
**Sections enhanced**: All 8 phases + design decisions
**Review agents used**: TypeScript Reviewer, Performance Oracle, Code Simplicity Reviewer, Learnings Checker, Pattern Recognition Specialist, Architecture Strategist, Deployment Verification Agent, Best Practices Researcher

### Key Improvements from Research

1. **BLOCKING FIX**: Replace fragile `|||` marker in script refiner with structured JSON fields — LLMs unreliably preserve arbitrary delimiters
2. **BLOCKING FIX**: Keep `onCamDurationSec` as optional field (don't remove) — legacy path still reads it
3. **BLOCKING FIX**: Use FFmpeg filter-based audio concat (`[0:a][1:a]concat=n=2:v=0:a=1`) instead of demuxer — prevents sample rate mismatch
4. **PERFORMANCE**: Use `ultrafast -crf 23` for `xfadeConcat` intermediate (output feeds into Remotion re-encoding) — saves 3-5s per scene
5. **ARCHITECTURE**: Extract split-dialogue path into `processPresenterSceneSplit()` to keep functions focused (<400 lines)
6. **ARCHITECTURE**: Pass `transitionDurationSec` as parameter to `convertOverlayIntents()` instead of importing from module
7. **PATTERN**: `insertTransitionClips()` should delegate to existing `concatCopy()` — no reimplementation
8. **TYPE SAFETY**: Backfill missing fields on `SceneInstruction` and `SceneResult` (`brollVideoQueries`, `visualBrief`, `wordTimestamps`, `clips`)
9. **DEPLOYMENT**: Full 5-phase Go/No-Go checklist with rollback procedures added
10. **SAFETY FIX**: Add `?? 3` fallback when `onCamDurationSec` is optional to prevent NaN in legacy path
11. **SAFETY FIX**: Skip transition clips for kinetic mode — no audio track on kinetic scenes causes FFmpeg concat failure

### Critical Considerations Discovered

- ElevenLabs voices may hit concurrency cap with parallel TTS — run sequentially for ElevenLabs, parallel for DashScope
- Duration budget should use max scene count (not midpoint) to avoid under-subtracting transition overhead
- Log when split fields detected but flag is off (operator visibility)
- Add `logger.warn` when `|||` marker is lost after refinement (if not using structured JSON approach)
- Transition clip normalization must use same `normalizeVideo()` as scene clips (720x1280, 30fps, h264, yuv420p, aac 44100)

---

## Overview

Transform the video pipeline from arbitrary time-based on-cam/b-roll splits with hard cuts into a professional news presenter style. Two changes:

1. **Branded A47 transition clip** (~1s logo animation) inserted between scenes
2. **Split dialogue** — AI generates distinct `onCamDialogue` + `brollNarration` per scene, each with its own TTS call, so the presenter finishes a complete thought before cutting to b-roll

## Problem Statement / Motivation

Currently the presenter talks for an arbitrary ~3s (via `computeOnCamDuration()` 60/40 ratio), then hard-cuts to b-roll mid-sentence. This feels abrupt and unprofessional. Real news broadcasts have the presenter deliver a complete thought, then smoothly transition to relevant footage. The video also lacks branded identity between segments.

## Proposed Solution

### Architecture Changes

```
BEFORE (per scene):
  dialogue → 1 TTS → splitAudio(60/40) → [on-cam hard-cut b-roll]

AFTER (per scene):
  onCamDialogue → TTS #1 → on-cam audio (drives I2V)
  brollNarration → TTS #2 → b-roll audio (drives clip acquisition)
  [on-cam] --0.3s dissolve--> [b-roll]

BEFORE (assembly):
  [scene1][scene2][scene3]

AFTER (assembly):
  [scene1][transition ~1s][scene2][transition ~1s][scene3]
```

### Data Flow (New)

```
Storyboard AI → beats with split narration:
  beat.onCamNarration: "Dubai's skyline reflects the city's economic ambition."
  beat.brollNarration: "Home to the world's tallest building, this emirate attracts billions in investment."
  beat.narration: (concatenation of both — backward compat)

Script Expander → scenes:
  scene.onCamDialogue: (copy of beat.onCamNarration)
  scene.brollNarration: (copy of beat.brollNarration)
  scene.dialogue: (concatenation — for captions/overlays)

Scene Processor (presenter mode, per scene):
  TTS #1: onCamDialogue → 3.2s WAV     ┐
  TTS #2: brollNarration → 6.8s WAV     ┘ (parallel)
  Concat WAVs → combined.wav → Whisper word timestamps
  Upload on-cam WAV to Supabase
  I2V(portrait, onCamAudioUrl) → 3.2s video  ┐
  acquireClips(queries, 6.8s) → b-roll video  ┘ (parallel)
  replaceAudio(i2v, onCamWAV) → on-cam final
  replaceAudio(broll, brollWAV) → b-roll final
  xfadeConcat([onCam, broll], 0.3s dissolve) → composed scene (9.7s)

Final Assembly:
  [scene1 9.7s] [transition ~1s] [scene2 8.5s] [transition ~1s] [scene3 10.2s]
  → stitched.mp4
  → convertOverlayIntents (with transition-aware offsets)
  → renderMasterOverlays → final.mp4
```

## Critical Design Decisions

### D1: Duration Budget — Subtract transition time from content target

The storyboard AI calibrates total narration to `targetDuration * 2.5 words`. Transitions add `(numScenes - 1) * ~1s` to the final video. Without adjustment, a 30s video with 3 scenes becomes ~32s.

**Decision**: In the storyboard route, calculate `contentDuration = targetDuration - (expectedSceneCount - 1) * TRANSITION_DURATION_SEC` and pass that as the effective duration to the AI. The scene count range is already in the prompt (e.g., <=35s: 2-3 scenes) — use the **maximum** from the range (not midpoint).

> **Research Insight**: Use max scene count from the duration range table. Over-subtracting by 1s is preferable to under-subtracting, because slightly faster delivery is less noticeable than exceeding the target duration. Add post-generation validation: compare actual beat count to estimated, log warning if they differ.

### D2: Whisper timestamps — Concatenate both WAVs, run once

With two TTS audio files per scene, word timestamps must be continuous across the full scene for captions to render correctly.

**Decision**: After both TTS calls complete, concatenate the two WAV files into a temporary `{prefix}_tts_combined.wav` using a new `concatAudio()` helper. Run Whisper once on the combined file. This preserves the current Whisper integration unchanged.

### D3: Minimum on-cam dialogue — 5 words (~2s TTS)

At 2.5 words/sec, fewer than 5 words produces sub-2s audio. OmniHuman needs meaningful audio for lip-sync, and the 0.3s dissolve would consume a large fraction of a very short clip.

**Decision**: Enforce in storyboard prompt: "On-cam narration MUST be at least 5 words (one complete sentence)." In scene-processor, if on-cam TTS is under 1.5s, skip dissolve and use hard cut as safety fallback.

### D4: Backward compatibility — Feature flags + field detection

Old storyboards have single `narration`. New code expects `onCamNarration` + `brollNarration`.

**Decision**: Two feature flags:
- `ENABLE_SPLIT_DIALOGUE=true` — activates split dialogue in scene processor
- `ENABLE_TRANSITION_CLIPS=true` — activates branded transitions in assembly

Detection: If `beat.onCamNarration` exists and is non-empty, use split mode. Otherwise fall back to current single-dialogue behavior (computeOnCamDuration + splitAudio). Both flags default to `false` for safe rollout.

### D5: Parallel TTS — Run both calls concurrently (with voice-type awareness)

**Decision**: `Promise.all([tts(onCamDialogue), tts(brollNarration)])`. After both resolve, start I2V (needs TTS #1 audio) + B-roll acquisition (needs TTS #2 duration) in parallel. No extra latency vs current approach.

> **Research Insight (Performance Oracle)**: ElevenLabs voices may hit concurrency cap (2-5 concurrent per plan) with two parallel calls to the same voice. Run TTS **sequentially** for ElevenLabs voices (`presenter.voice.startsWith('elevenlabs:')`) and **in parallel** for DashScope/Qwen voices. Same total characters = same cost either way. Add `TTS_CONCURRENCY` env var (default 3 for ElevenLabs Starter/Creator plans).
>
> **Research Insight (Pattern Recognition)**: If TTS #1 succeeds but TTS #2 fails, the first TTS result is wasted. This is acceptable since both calls use the same total character count (same cost as one call), and retry re-runs both. Document this in code comments.

### D6: Script refiner — Structured JSON fields (REVISED from `|||` marker)

The refiner humanizes text for natural speech. With split dialogue, it must maintain the boundary between on-cam and b-roll.

~~**Original Decision**: Send combined text with `|||` marker.~~ **REPLACED after review.**

> **BLOCKING (Architecture Strategist + TypeScript Reviewer + Pattern Recognition)**: The `|||` marker approach is architecturally fragile. LLMs do not reliably preserve arbitrary delimiters, especially when instructed to rewrite text for natural speech. The refiner prompt says "vary rhythm" and "use natural conversational connectors" — an LLM may remove, relocate, or interpret the marker. Silent fallback to single-dialogue with no logging means the split feature silently degrades.

**Revised Decision**: Refine on-cam and b-roll as **separate structured JSON fields**. The refiner already uses `response_format: { type: 'json_object' }` (`script-refiner.ts:155`). Extend the response schema:

```json
{
  "beats": [{
    "beat_number": 1,
    "onCamNarration": "refined on-cam text",
    "brollNarration": "refined b-roll text",
    "narration": "combined",
    "word_count": 25
  }]
}
```

JSON field boundaries are machine-enforced, not delimiter-dependent. This maintains word budget constraints per field and eliminates the marker fragility entirely. **This removes Phase 6 from the plan** — the refiner changes are now part of Phase 3 (schema updates).

### D7: Transition clip caching — Download once at startup

**Decision**: Download transition clip from Supabase to `/opt/a47-video-worker/assets/transition.mp4` at worker startup (alongside Remotion bundle warmup). Normalize to 720x1280/30fps if needed. Re-download if file missing. Fall back to hard-cut assembly if download fails.

> **Research Insight (Pattern Recognition)**: Follow the `bundle-cache.ts` warmup pattern exactly: `.catch()` with `logger.warn` on failure, non-blocking at startup. Ensure `normalizeVideo()` uses same parameters as scene clips (720x1280, 30fps, h264, yuv420p, aac 44100). Add a probe-and-log after normalization to verify parameters match.
>
> **Research Insight (Deployment Verification)**: Create `assets/` directory on VPS before deploy: `mkdir -p /opt/a47-video-worker/assets`. Test clip accessibility from VPS IP with `curl -I` before deploy.

### D8: Storyboard UI — Minimal change

**Decision**: Show combined narration with a visual divider marking the split point. No separate editing of on-cam vs b-roll in this phase.

## Technical Approach

### Implementation Phases

#### Phase 1: Types & Transition Clip Infrastructure

**Files**: `worker/types.ts`, `worker/pipeline/video.ts`, `worker/server.ts`

**Tasks**:

- [ ] Add fields to `VideoBeat` in `types.ts`:
  ```typescript
  // worker/types.ts — VideoBeat interface
  onCamNarration?: string;   // what presenter says on camera
  brollNarration?: string;   // what narrates over b-roll
  // existing 'narration' kept as concatenation / fallback
  ```

- [ ] Add fields to `SceneInstruction` in `types.ts`:
  ```typescript
  // worker/types.ts — SceneInstruction interface
  onCamDialogue?: string;    // from beat.onCamNarration
  brollNarration?: string;   // from beat.brollNarration
  // existing 'dialogue' = concatenation of both (for captions/overlays)
  ```

- [ ] **Backfill missing type declarations** (pre-existing technical debt):
  ```typescript
  // worker/types.ts — SceneInstruction (add fields already used at runtime)
  brollVideoQueries?: string[];   // set by visual orchestrator
  visualBrief?: unknown;          // set by visual orchestrator

  // worker/types.ts — SceneResult (add fields already used at runtime)
  wordTimestamps?: WordChunk[];   // set by scene processor, read by timing orchestrator
  clips?: ClipInfo[];             // set by scene processor
  ```
  > **Research Insight (Pattern Recognition)**: These fields are already used in `scene-processor.ts` and `timing-orchestrator.ts` but never declared in `types.ts`. Adding them alongside the new split-dialogue fields turns this feature from a consistency-neutral change into a net positive for type safety.

- [ ] Add `concatAudio()` helper in `video.ts`:
  ```typescript
  // worker/pipeline/video.ts
  export async function concatAudio(
    inputPaths: string[], outputPath: string
  ): Promise<string>
  // IMPORTANT: Use filter-based concat, NOT concat demuxer
  // FFmpeg: -filter_complex "[0:a][1:a]concat=n=2:v=0:a=1" -c:a pcm_s16le
  ```

  > **BLOCKING (TypeScript Reviewer)**: Concat demuxer requires identical audio formats. TTS providers may return WAVs with different sample rates (24000 for DashScope/Qwen vs 44100 for ElevenLabs). Filter-based concat handles resampling automatically. Use:
  > ```
  > ffmpeg -i input1.wav -i input2.wav \
  >   -filter_complex "[0:a][1:a]concat=n=2:v=0:a=1[aout]" \
  >   -map "[aout]" -c:a pcm_s16le -ar 24000 -y output.wav
  > ```
  > **Probe-verify after concat** (from AV sync learning): `probeAudio(combinedAudioPath)` to confirm duration matches sum of inputs.

- [ ] Add `insertTransitionClips()` helper in `video.ts`:
  ```typescript
  // worker/pipeline/video.ts — delegate to existing concatCopy()
  export async function insertTransitionClips(
    scenePaths: string[],
    transitionPath: string,
    outputPath: string,
  ): Promise<string> {
    const interleaved: string[] = [];
    for (let i = 0; i < scenePaths.length; i++) {
      interleaved.push(scenePaths[i]);
      if (i < scenePaths.length - 1) {
        interleaved.push(transitionPath);
      }
    }
    return concatCopy(interleaved, outputPath);
  }
  ```

  > **Research Insight (Pattern Recognition)**: Delegates to existing `concatCopy()` which already writes segment files with `writeFileSync`. No reimplementation needed. This is the cleanest approach and fully consistent with existing patterns.

- [ ] Add transition clip download + normalization in `server.ts` startup:
  ```typescript
  // worker/server.ts — alongside warmupBundle()
  const TRANSITION_CLIP_URL = process.env.TRANSITION_CLIP_URL ||
    'https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/videos/A47%20news%20video%20transition1.mp4';
  const TRANSITION_CLIP_PATH = '/opt/a47-video-worker/assets/transition.mp4';
  const TRANSITION_DURATION_SEC = 1.0; // probed at startup

  async function warmupTransitionClip(): Promise<void>
  // Download if missing → normalize to 720x1280/30fps → probe duration → cache
  ```

- [ ] Add `ENABLE_SPLIT_DIALOGUE` and `ENABLE_TRANSITION_CLIPS` env vars

**Success criteria**: Types compile, transition clip downloads and normalizes at startup, new video helpers pass manual test.

---

#### Phase 2: Storyboard Prompt Changes

**Files**: `src/lib/ai/video-storyboard-prompt.ts`, `src/app/api/runs/[id]/storyboard/route.ts`

**Tasks**:

- [ ] Update `PRESENTER_RULES` in `video-storyboard-prompt.ts`:
  - Change scene structure rules to require split narration:
    ```
    NARRATION SPLIT (PRESENTER MODE):
    Each beat must have TWO narration fields:
    - "onCamNarration": 1-2 complete sentences the presenter says while looking at camera.
      Minimum 5 words. This is the hook, setup, or opening thought.
    - "brollNarration": Remaining narration that plays over b-roll footage.
      Supporting detail, evidence, or visual description.
    - "narration": Full text (onCamNarration + " " + brollNarration) — kept for validation.

    Word budget: Total of both fields = duration × 2.5 words/sec.
    On-cam: ~30-40% of total words (minimum 5 words).
    B-roll: ~60-70% of total words.
    ```
  - Add `onCam_word_count` and `broll_word_count` to output schema
  - Update quality_checks to validate both fields

- [ ] Update storyboard route to adjust content duration:
  ```typescript
  // src/app/api/runs/[id]/storyboard/route.ts
  const TRANSITION_DURATION_SEC = 1.0;
  // Estimate scene count from duration range table
  const estimatedScenes = getEstimatedSceneCount(durationSec);
  const transitionOverhead = (estimatedScenes - 1) * TRANSITION_DURATION_SEC;
  const contentDurationSec = durationSec - transitionOverhead;
  // Pass contentDurationSec to the prompt instead of raw durationSec
  ```

- [ ] Update output JSON schema in `COMMON_FOOTER` to include `onCamNarration`, `brollNarration`, `onCam_word_count`, `broll_word_count` per beat

- [ ] Keep voiceover and kinetic prompts unchanged (no split needed)

**Success criteria**: Storyboard AI generates beats with split narration fields. Total word budget is maintained. Each on-cam narration is a complete sentence >= 5 words.

---

#### Phase 3: Script Expander Changes

**Files**: `worker/script-expander.ts`

**Tasks**:

- [ ] Update `PRESENTER_SYSTEM_PROMPT` rules:
  - Change rule 3: Remove `onCamDurationSec: 3` instruction — it's now derived from TTS
  - Add: "Copy `onCamNarration` into `onCamDialogue` and `brollNarration` into `brollNarration` EXACTLY"
  - Update rule 12 (DIALOGUE PASSTHROUGH): Apply to all three fields

- [ ] Update `buildOutputSchema()` for presenter mode:
  ```json
  {
    "id": "s1-hook",
    "beatRef": "1.1",
    "onCamDialogue": "exact on-cam narration from the beat",
    "brollNarration": "exact b-roll narration from the beat",
    "dialogue": "concatenation of both (for captions)",
    "ttsVoice": "Neil",
    "ttsInstructions": "delivery style guidance",
    "videoPrompt": "...",
    "brollQueries": ["query1", "query2"],
    "brollImagePrompts": ["desc1", "desc2"],
    "presenter": "ali",
    "overlayIntents": [...]
  }
  ```
  - Make `onCamDurationSec` **optional** (do NOT remove — legacy path reads it)
  > **BLOCKING (TypeScript Reviewer + Architecture Strategist)**: `onCamDurationSec` is required (not optional) on `SceneInstruction`. Removing it breaks the legacy `computeOnCamDuration()` at `scene-processor.ts:46`. Instead: make it optional (`onCamDurationSec?: number`), keep the legacy expander producing it. The new split-dialogue path ignores this field since on-cam duration is derived from TTS.
  >
  > **SAFETY FIX (NaN risk)**: After making `onCamDurationSec` optional, the legacy call site `computeOnCamDuration(fullDuration, scene.onCamDurationSec)` will pass `undefined` if the field is missing, producing `NaN` in all math. **Must add nullish coalescing**: `computeOnCamDuration(fullDuration, scene.onCamDurationSec ?? 3)` to default to 3s convention.

- [ ] Update force-passthrough logic (line 442-453):
  ```typescript
  // Force passthrough for split dialogue fields
  for (let i = 0; i < Math.min(parsed.length, allBeats.length); i++) {
    const beat = allBeats[i];
    if (beat.onCamNarration?.trim()) {
      // New split mode
      if (parsed[i].onCamDialogue?.trim() !== beat.onCamNarration.trim()) {
        parsed[i].onCamDialogue = beat.onCamNarration.trim();
      }
      if (parsed[i].brollNarration?.trim() !== beat.brollNarration?.trim()) {
        parsed[i].brollNarration = beat.brollNarration?.trim() || '';
      }
      parsed[i].dialogue = `${parsed[i].onCamDialogue} ${parsed[i].brollNarration}`.trim();
    } else {
      // Legacy single-dialogue mode
      const narration = beat.narration?.trim();
      if (narration && parsed[i].dialogue?.trim() !== narration) {
        parsed[i].dialogue = narration;
      }
    }
  }
  ```

- [ ] Keep voiceover/kinetic expander paths unchanged

**Success criteria**: Expander outputs `onCamDialogue` + `brollNarration` + `dialogue`. Force-passthrough covers all three fields. Legacy beats still work.

---

#### Phase 4: Scene Processor — Split TTS + Dissolve

**Files**: `worker/scene-processor.ts`

This is the largest and most critical change. The `processPresenterScene()` function gets restructured.

> **Research Insight (Architecture Strategist)**: Extract the split-dialogue path into a separate function `processPresenterSceneSplit()` to keep each function focused and testable. The existing `processPresenterScene()` is already 230+ lines — adding the split path inline would push it well beyond 400 lines.

**Tasks**:

- [ ] Add split-dialogue detection at top of `processPresenterScene()`:
  ```typescript
  const useSplitDialogue = Boolean(
    process.env.ENABLE_SPLIT_DIALOGUE === 'true' &&
    scene.onCamDialogue?.trim() &&
    scene.brollNarration?.trim()
  );

  if (useSplitDialogue) {
    return processPresenterSceneSplit(scene, client, poller, ...);
  }
  // ... existing code unchanged below
  ```
  > **Research Insight (Pattern Recognition)**: Also log when split fields are detected but the flag is off — gives operator visibility: `logger.info({ sceneId }, 'Split fields present but ENABLE_SPLIT_DIALOGUE is off — using legacy path')`

- [ ] **If `useSplitDialogue` is TRUE** — new path:

  Step 1: Two TTS calls (parallel for DashScope, sequential for ElevenLabs)
  ```typescript
  const onCamText = scene.onCamDialogue!.trim();
  const brollText = scene.brollNarration!.trim();
  const ttsOpts = { voice: presenter.voice, instructions: scene.ttsInstructions, workDir };

  // ElevenLabs may hit concurrency cap — run sequentially
  const isElevenLabs = presenter.voice.startsWith('elevenlabs:');
  let onCamTts: TTSResult, brollTts: TTSResult;
  if (isElevenLabs) {
    onCamTts = await generateTTS(client, { text: onCamText, ...ttsOpts });
    brollTts = await generateTTS(client, { text: brollText, ...ttsOpts });
  } else {
    [onCamTts, brollTts] = await Promise.all([
      generateTTS(client, { text: onCamText, ...ttsOpts }),
      generateTTS(client, { text: brollText, ...ttsOpts }),
    ]);
  }
  ```
  > **Research Insight (Performance Oracle)**: ElevenLabs Starter/Creator plans may have 2-5 concurrent request limits. Two parallel calls to the same voice risk 429 errors. DashScope/Qwen voices are less restrictive — keep parallel for those.

  Step 2: Download both WAVs + concat for Whisper
  ```typescript
  const onCamAudioPath = resolve(workDir, `${prefix}_tts_oncam.wav`);
  const brollAudioPath = resolve(workDir, `${prefix}_tts_broll.wav`);
  const combinedAudioPath = resolve(workDir, `${prefix}_tts_combined.wav`);

  await Promise.all([
    fetchAudio(onCamTts.audioUrl, onCamAudioPath),
    fetchAudio(brollTts.audioUrl, brollAudioPath),
  ]);

  // Concat both WAVs for continuous Whisper timestamps
  await video.concatAudio([onCamAudioPath, brollAudioPath], combinedAudioPath);
  ```

  Step 3: Probe durations + Whisper (parallel)
  ```typescript
  const [onCamMeta, brollMeta, wordTimestamps] = await Promise.all([
    video.probeAudio(onCamAudioPath),
    video.probeAudio(brollAudioPath),
    transcribeWordTimestamps(combinedAudioPath, workDir, prefix),
  ]);
  const onCamDuration = onCamMeta.duration;
  const brollDuration = brollMeta.duration;
  const fullDuration = onCamDuration + brollDuration;
  ```

  Step 4: Upload on-cam audio + parallel I2V + B-roll
  ```typescript
  const supabaseOnCamUrl = await uploadToSupabase(onCamAudioPath, `runs/${runId}/audio/${prefix}_oncam.wav`);
  const supabaseFullAudioUrl = await uploadToSupabase(combinedAudioPath, `runs/${runId}/audio/${prefix}_full.wav`);

  const [i2vResult, clipResult] = await Promise.all([
    generateOmniHuman({ imageUrl: presenter.portraitUrl, audioUrl: supabaseOnCamUrl, resolution: 720 }),
    acquireSceneClips(scene.brollVideoQueries || scene.brollQueries, scene.brollImagePrompts, brollDuration, scene.dialogue, ...),
  ]);
  ```

  Steps 5-8: Download, trim, replace audio, xfade (same structure as current, but use `xfadeConcat` instead of `concatCopy`)
  ```typescript
  // After normalizing both clips...
  // Apply trimToExactDuration() on b-roll BEFORE replaceAudio (from -shortest learning)
  await video.trimToExactDuration(brollVideoPath, brollDuration);
  await video.replaceAudio(brollVideoPath, brollAudioPath, normBrollPath);

  const useDissolve = onCamDuration >= 1.5; // Safety: skip dissolve for very short on-cam
  if (useDissolve) {
    await video.xfadeConcat([normOnCamPath, normBrollPath], composedPath, 0.3);
  } else {
    await video.concatCopy([normOnCamPath, normBrollPath], composedPath);
  }
  ```
  > **CRITICAL (Performance Oracle)**: Current `xfadeConcat` uses `-preset fast -crf 18`, which adds 5-10s per scene (not 2-5s as estimated). Since this output feeds into Remotion re-encoding, use **`-preset ultrafast -crf 23`** for the intermediate. The quality loss is imperceptible since Remotion re-encodes at final quality.
  >
  > **Research Insight (Learnings Checker)**: Must explicitly show `trimToExactDuration()` BEFORE `replaceAudio()` for b-roll — never rely on `-shortest` flag. Also probe composed scene after dissolve to verify total duration.

  Step 9: Probe composed + build result
  ```typescript
  const composedMeta = await video.probe(composedPath);
  // totalDurationSec = composedMeta.duration (accounts for 0.3s dissolve overlap)
  ```

- [ ] **If `useSplitDialogue` is FALSE** — keep existing path unchanged (single TTS, computeOnCamDuration, splitAudio, concatCopy)

- [ ] Update scene log to capture both TTS results:
  ```typescript
  sceneLog.tts = {
    model: onCamTts.model,
    voice: presenter.voice,
    instructions: scene.ttsInstructions,
    dialogueText: scene.dialogue,
    onCamDialogueText: scene.onCamDialogue,
    brollNarrationText: scene.brollNarration,
    dialogueLength: scene.dialogue.length,
    audioUrl: supabaseFullAudioUrl,
    fullAudioDurationSec: fullDuration,
    onCamDurationSec: onCamDuration,
    brollDurationSec: brollDuration,
    characters: onCamTts.characters + brollTts.characters,
    elapsedMs: Date.now() - ttsStart,
  };
  ```

- [ ] Keep `processVoiceoverScene()` and `processKineticScene()` unchanged

**Success criteria**: Presenter scenes use two TTS calls, xfade dissolve between on-cam and b-roll. Legacy path still works when feature flag is off. Word timestamps are continuous across both audio segments.

---

#### Phase 5: Final Assembly — Insert Transitions

**Files**: `worker/server.ts`

**Tasks**:

- [ ] Import transition clip path and duration from startup warmup:
  ```typescript
  import { getTransitionClipPath, getTransitionDuration } from './transition-cache.js';
  ```

- [ ] Create `worker/transition-cache.ts`:
  ```typescript
  let cachedPath: string | null = null;
  let cachedDuration = 0;

  export async function warmupTransitionClip(): Promise<void> { ... }
  export function getTransitionClipPath(): string | null { return cachedPath; }
  export function getTransitionDuration(): number { return cachedDuration; }
  ```

- [ ] Replace assembly in `processJob()` (line 314-316):
  ```typescript
  const stitchedPath = resolve(workDir, 'stitched_all_scenes.mp4');
  const composedPaths = sceneResults.map((r) => r.composedVideoPath);

  const transitionPath = getTransitionClipPath();
  // SAFETY: Skip transitions for kinetic mode — kinetic scenes have NO audio track
  // (darkenVideo uses -an, kenBurns never adds audio), but the transition clip HAS audio.
  // concatCopy with -c copy fails when mixing video-only and video+audio inputs.
  const useTransitions = process.env.ENABLE_TRANSITION_CLIPS === 'true'
    && transitionPath
    && workerMode !== 'kinetic';

  if (useTransitions) {
    await video.insertTransitionClips(composedPaths, transitionPath, stitchedPath);
  } else {
    await video.concatCopy(composedPaths, stitchedPath);
  }
  ```

- [ ] Update `convertOverlayIntents()` to accept transition duration as **parameter** (not import):
  ```typescript
  // Pass transitionDurationSec as parameter — keeps function pure and testable
  function convertOverlayIntents(
    scenes: SceneInstruction[],
    sceneResults: SceneResult[],
    totalDurationSec: number,
    fps: number,
    transitionDurationSec: number = 0,  // NEW parameter
  ): unknown[]

  // Inside the function:
  let cumulativeOffset = 0;
  for (let i = 0; i < scenes.length; i++) {
    // ... process scene intents at cumulativeOffset ...
    cumulativeOffset += sceneResults[i].totalDurationSec;
    if (i < scenes.length - 1) {
      cumulativeOffset += transitionDurationSec; // gap for transition clip
    }
  }
  ```
  > **Research Insight (Architecture Strategist)**: Don't import `getTransitionDuration()` directly into `convertOverlayIntents()`. Pass the value as a parameter — the caller (`processJob`) already knows whether transitions are enabled and can pass 0 or the probed duration. Keeps the function pure and eliminates tight coupling to `transition-cache.ts`.

- [ ] Update `buildMasterTimeline()` in `timing-orchestrator.ts` (if wired in):
  ```typescript
  export function buildMasterTimeline(
    sceneResults: SceneResult[],
    stitchedDurationSec: number,
    transitionDurationSec: number = 0,  // new param
  ): MasterTimeline
  ```

**Success criteria**: Stitched video has branded transitions between scenes. Overlay timings (captions, lower-thirds, data-cards) are correctly offset. All three modes (presenter, voiceover, kinetic) get transitions.

---

#### Phase 6: Script Refiner Update (SIMPLIFIED — JSON fields, no `|||` marker)

**Files**: `worker/script-refiner.ts`

> **REVISED**: The `|||` marker approach has been replaced with structured JSON fields (see D6). The refiner already uses `response_format: { type: 'json_object' }`. We extend the schema to include `onCamNarration` and `brollNarration` as separate fields.

**Tasks**:

- [ ] Update refiner response schema to include split fields:
  ```typescript
  // worker/script-refiner.ts — update the JSON schema instruction
  // Add to the per-beat response shape:
  {
    "beat_number": 1,
    "narration": "combined refined text",
    "onCamNarration": "refined on-cam text (complete sentence)",   // NEW
    "brollNarration": "refined b-roll text (supporting detail)",   // NEW
    "word_count": 25
  }
  ```

- [ ] Add detection: if input beat has `onCamNarration`, include both fields in the refiner prompt and expect both back. Otherwise, legacy single `narration` field.

- [ ] Add instruction to refiner prompt: "When `onCamNarration` and `brollNarration` are provided, refine each independently while maintaining natural flow between them. The on-cam text MUST remain a complete sentence. Keep word counts proportional to the original split."

- [ ] After refinement, update all three fields:
  ```typescript
  if (hasSplit && refined.onCamNarration && refined.brollNarration) {
    beat.onCamNarration = refined.onCamNarration.trim();
    beat.brollNarration = refined.brollNarration.trim();
    beat.narration = `${beat.onCamNarration} ${beat.brollNarration}`;
  } else {
    beat.narration = refined.narration || refined;
  }
  ```

**Success criteria**: Refiner humanizes both fields independently while maintaining natural cross-boundary flow. JSON field boundaries are machine-enforced — no delimiter fragility.

---

#### Phase 7: Run Logger Updates

**Files**: `worker/run-logger.ts`, `worker/sheets-logger.ts`

**Tasks**:

- [ ] Add optional fields to `TTSLog`:
  ```typescript
  onCamDialogueText?: string;
  brollNarrationText?: string;
  ```

- [ ] Sheets logger: Sum both TTS character counts into existing cost column (no new columns needed)

**Success criteria**: Run logs capture split dialogue metadata. Sheets costs are accurate.

---

#### Phase 8: Deploy & Test

**Tasks**:

- [ ] Build locally with `--noEmitOnError false`
- [ ] SCP changed files to VPS:
  - `dist/types.js`
  - `dist/script-expander.js`
  - `dist/scene-processor.js`
  - `dist/server.js`
  - `dist/pipeline/video.js`
  - `dist/transition-cache.js`
  - `dist/run-logger.js`
  - `dist/sheets-logger.js`
  - `worker/remotion/components/*.tsx` + `worker/remotion/*.tsx` (Remotion source)
- [ ] Add env vars to VPS `.env`:
  ```
  ENABLE_SPLIT_DIALOGUE=true
  ENABLE_TRANSITION_CLIPS=true
  TRANSITION_CLIP_URL=https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/videos/A47%20news%20video%20transition1.mp4
  ```
- [ ] `pm2 restart a47-video-worker`
- [ ] Verify transition clip downloads at startup (check PM2 logs)
- [ ] Submit test job, verify:
  - [ ] Two TTS calls per scene in logs
  - [ ] On-cam dialogue is a complete sentence
  - [ ] Dissolve visible between on-cam and b-roll
  - [ ] Branded transition visible between scenes
  - [ ] Captions are timed correctly across full video
  - [ ] Total duration is approximately the target
  - [ ] Lower-third overlay appears correctly on first scene

## Storyboard Prompt Update

- [ ] Deploy updated `video-storyboard-prompt.ts` to Vercel (frontend)
- [ ] Test storyboard generation produces split narration
- [ ] Verify word budgets are correct

## Files to Modify (Complete List)

| File | Phase | Change Summary |
|------|-------|----------------|
| `worker/types.ts` | 1 | Add `onCamDialogue`, `brollNarration` to SceneInstruction; `onCamNarration`, `brollNarration` to VideoBeat |
| `worker/pipeline/video.ts` | 1 | Add `concatAudio()`, `insertTransitionClips()` |
| `worker/transition-cache.ts` | 1 | **NEW** — download, normalize, cache transition clip |
| `src/lib/ai/video-storyboard-prompt.ts` | 2 | Split narration rules for presenter mode, output schema |
| `src/app/api/runs/[id]/storyboard/route.ts` | 2 | Subtract transition overhead from content duration |
| `worker/script-expander.ts` | 3 | New output schema, force-passthrough for 3 fields |
| `worker/scene-processor.ts` | 4 | Two TTS calls, remove computeOnCamDuration/splitAudio, xfadeConcat |
| `worker/server.ts` | 5 | Insert transitions in assembly, update convertOverlayIntents offsets |
| `worker/timing-orchestrator.ts` | 5 | Add transitionDuration param to buildMasterTimeline |
| `worker/script-refiner.ts` | 6 | Handle split fields with `\|\|\|` marker |
| `worker/run-logger.ts` | 7 | Add split dialogue fields to TTSLog |
| `worker/sheets-logger.ts` | 7 | Sum both TTS costs |

## Risk Analysis & Mitigation (Enhanced)

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| AI produces poor on-cam/b-roll split | Medium | Medium | Minimum 5 words enforced in prompt; scene processor falls back to hard cut for sub-1.5s on-cam |
| xfadeConcat adds encoding time | High | Low | Use `ultrafast -crf 23` for intermediate (saves 3-5s per scene vs `fast -crf 18`); output feeds into Remotion re-encoding |
| Transition clip format mismatch | Low | Medium | Pre-normalize at startup with same `normalizeVideo()` as scene clips; probe-verify after |
| ElevenLabs TTS concurrency limit (429) | Medium | Medium | Run sequential for ElevenLabs voices, parallel for DashScope; same total cost |
| Old storyboards break with new expander | Low | High | Feature flag + field detection fallback; both flags default `false` |
| Scene processor complexity (already fragile) | Medium | High | Extract to `processPresenterSceneSplit()` function; feature flag isolates new path |
| Overlay timing drift from transition offsets | Medium | Medium | Pass `transitionDurationSec` as parameter; verify captions on scene 2+ in test video |
| `TRANSITION_DURATION_SEC` drifts between frontend/VPS | Low | Low | Probe at startup and use probed value; frontend hardcodes 1.0 with documented dependency |
| `concatAudio` sample rate mismatch | Medium | High | Use filter-based concat (not demuxer); auto-resamples to target rate |
| Remotion bundle cache stale assets | Low | Low | No change to Remotion rendering — transitions are pre-Remotion |
| `scene-processor.ts` was restored from bad merge | Medium | High | Verify emitted JS contains `useSplitDialogue` AND `computeOnCamDuration` (both paths) |
| `onCamDurationSec` becomes `undefined` after making optional | Medium | High | Add `?? 3` fallback at `computeOnCamDuration()` call site to prevent NaN propagation |
| Kinetic scenes + transition clip audio mismatch | High | High | Skip transitions for kinetic mode — kinetic scenes have no audio track, transition clip has audio, `concatCopy -c copy` fails on mixed streams |

## Institutional Learnings Applied

From `docs/solutions/`:

1. **AV sync drift** (`av-sync-drift-ffmpeg-whisper-timing.md`): Use probed durations, not calculated. The combined audio file gets probed; dissolved scene gets probed. All timing from probed values.
2. **`-shortest` unreliable** (`ffmpeg-shortest-flag-unreliable-video-duration.md`): Use explicit `-t` trim. Applied: `trimToExactDuration()` before `replaceAudio()`.
3. **Remotion bundle cache** (`remotion-bundle-cache-public-dir-mismatch.md`): No change to Remotion — transitions are inserted before overlay rendering.
4. **VPS deployment** (`remotion-deployment-stale-source-overwrite.md`): Deploy complete `dist/` + `.tsx` files. Never `cp -r remotion dist/`.
5. **OmniHuman 429** (`byteplus-omnihuman-429-concurrency-limit-timeout.md`): No change to I2V — same single OmniHuman call per scene.

## Deployment Checklist (from Deployment Verification Agent)

### Pre-Deploy
- [ ] VPS health check: `curl http://72.62.254.27:3100/health` → `status: ok`, no running jobs
- [ ] No stuck jobs: `content_outputs.status = 'processing'` count = 0
- [ ] Transition clip accessible from VPS: `curl -I <URL>` → HTTP 200
- [ ] `mkdir -p /opt/a47-video-worker/assets` on VPS
- [ ] Backup: `cp -r dist dist.bak-$(date +%Y%m%d)` and `.env.bak-$(date +%Y%m%d)`
- [ ] Local build: `npx tsc --project worker/tsconfig.json --noEmitOnError false`
- [ ] Verify: `grep "useSplitDialogue" dist/scene-processor.js` (must be >= 1)
- [ ] Verify: `dist/transition-cache.js` exists

### Deploy Steps
1. SCP 8 JS files + Remotion TSX to VPS (individual files, NEVER `cp -r remotion dist/`)
2. Add env vars (`ENABLE_SPLIT_DIALOGUE=false`, `ENABLE_TRANSITION_CLIPS=false`, `TRANSITION_CLIP_URL=...`)
3. `pm2 restart a47-video-worker` — verify clean startup
4. Enable `ENABLE_TRANSITION_CLIPS=true` first — verify clip downloads + normalizes
5. Enable `ENABLE_SPLIT_DIALOGUE=true` — verify clean startup
6. Deploy Vercel (frontend prompt changes) AFTER VPS is ready

### Post-Deploy Verification
- [ ] Two TTS log entries per scene (`useSplitDialogue: true`)
- [ ] `xfadeConcat` or dissolve log entry (0.3s)
- [ ] `insertTransitionClips` log entry
- [ ] Output video: presenter finishes sentence before b-roll
- [ ] Output video: branded transition between scenes
- [ ] Captions timed correctly (no drift)
- [ ] Total duration within +/- 3s of target

### Rollback (30 seconds)
```bash
# Fastest: disable flags
sed -i 's/ENABLE_SPLIT_DIALOGUE=true/ENABLE_SPLIT_DIALOGUE=false/' /opt/a47-video-worker/.env
sed -i 's/ENABLE_TRANSITION_CLIPS=true/ENABLE_TRANSITION_CLIPS=false/' /opt/a47-video-worker/.env
pm2 restart a47-video-worker
```

### Full Rollback (3 minutes)
```bash
cp -r dist.bak-YYYYMMDD dist && cp .env.bak-YYYYMMDD .env && pm2 restart a47-video-worker
```

## References

- Brainstorm: `docs/brainstorms/2026-03-09-transition-clips-news-timing-brainstorm.md`
- Transition clip: `https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/videos/A47%20news%20video%20transition1.mp4`
- xfadeConcat (unused but implemented): `worker/pipeline/video.ts:417`
- computeOnCamDuration (to be replaced): `worker/scene-processor.ts:46`
- convertOverlayIntents (timing offsets): `worker/server.ts:49`
- Storyboard prompt: `src/lib/ai/video-storyboard-prompt.ts`
- Script expander: `worker/script-expander.ts`
- Scene processor: `worker/scene-processor.ts`

## Verification Plan

### Pre-Deploy Verification (Local)

1. **TypeScript check passes**: `npx tsc --noEmit` (frontend)
2. **Worker build succeeds**: `npm run build` on VPS
3. **No import errors**: All new modules resolve (transition-cache.ts, concatAudio, insertTransitionClips)

### Staged Deployment (VPS)

#### Step 1: Deploy with both features OFF (baseline)
```bash
# .env — both features disabled
ENABLE_TRANSITION_CLIPS=false
ENABLE_SPLIT_DIALOGUE=false
```
- Run a standard presenter video
- Verify: output matches pre-change behavior exactly (no regressions)
- Check: `GET /health` shows `transitionClipsEnabled: false`, `splitDialogueEnabled: false`

#### Step 2: Enable transition clips only
```bash
ENABLE_TRANSITION_CLIPS=true
ENABLE_SPLIT_DIALOGUE=false
```
- Run a presenter video (~30s)
- **Verify**:
  - `/health` shows `transitionClipReady: true`
  - Transition clip downloads and caches at `/opt/a47-video-worker/assets/transition.mp4`
  - Final video has branded A47 logo animation between scenes
  - Overlay timing (captions, lower-thirds) are correctly offset to account for transition duration
  - `run-log.json` shows `assembly.transitionsEnabled: true`
  - Video duration ≈ target duration (transitions add ~1s each between scenes)
- Run a voiceover video — verify transitions also work
- Run a kinetic video — verify transitions are SKIPPED (no crash)

#### Step 3: Enable split dialogue only
```bash
ENABLE_TRANSITION_CLIPS=false
ENABLE_SPLIT_DIALOGUE=true
```
- Run a presenter video
- **Verify**:
  - Storyboard JSON has `onCamNarration` and `brollNarration` per beat
  - Scene processor logs show "Split dialogue TTS complete" with separate on-cam/b-roll durations
  - Two TTS calls per scene (check logs for sequential ElevenLabs or parallel DashScope)
  - On-cam clip duration matches the on-cam TTS audio length (no arbitrary split)
  - 0.3s dissolve transition between on-cam and b-roll within each scene
  - Full audio = on-cam audio + b-roll audio concatenated (no splitAudio)
  - Presenter completes a full sentence before cutting to b-roll
- Run with a DashScope voice (Aisha) — verify parallel TTS works
- Run with ElevenLabs voice (Ali) — verify sequential TTS works

#### Step 4: Enable both features together
```bash
ENABLE_TRANSITION_CLIPS=true
ENABLE_SPLIT_DIALOGUE=true
```
- Run a full presenter video
- **Verify**:
  - Branded transitions between scenes + dissolve within scenes
  - Timing: presenter talks → dissolve to b-roll → transition clip → next scene
  - Overlay timing accounts for both transition clips and within-scene dissolves
  - Total duration is close to target (content + transitions)
  - Google Sheets log shows both `transitionsEnabled` and `splitDialogueEnabled`

### Rollback Triggers
- Any FFmpeg crash or encode error → disable offending feature flag
- Audio/video desync visible → disable `ENABLE_SPLIT_DIALOGUE`
- Transition clip fails to download → system gracefully skips (verify)
- Scene processing time increases >50% → check `concatAudio` overhead

### Success Criteria
- [ ] Baseline (both OFF): identical to pre-change output
- [ ] Transitions only: branded clip visible between scenes, no timing drift
- [ ] Split dialogue only: presenter completes sentence before b-roll cut
- [ ] Both ON: full news-presenter style with transitions
- [ ] Voiceover mode: transitions work, split dialogue ignored
- [ ] Kinetic mode: both features safely skipped
- [ ] Run logger captures new fields correctly
- [ ] Google Sheets populated with new data
