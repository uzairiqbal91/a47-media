# Brainstorm: A/V Sync — Timing Orchestrator + Whisper STT Captions

**Date**: 2026-02-24
**Status**: Ready for planning
**Related**: `worker/pipeline/video.ts`, `worker/pipeline/captions.ts`, `worker/scene-processor.ts`, `worker/server.ts`

## What We're Building

Fix two timing/sync issues visible even in 30-60 second videos:

1. **Lip sync drift** — Avatar mouth movement gradually desyncs from audio. Caused by keyframe-only trimming (`-c copy`) and cumulative rounding across scene composition steps.
2. **Caption progressive lag** — Captions start roughly correct but fall behind by mid-video. Caused by `evenSpacingFallback()` distributing words uniformly when real speech has variable pacing.

**Two-part solution:**
- **Whisper STT on VPS** for real word-level timestamps (fixes captions)
- **New `timing-orchestrator.ts` module** that probes every intermediate file and adjusts all downstream timing (fixes lip sync + scene boundary accumulation)

## Why This Approach

### Caption Fix: Whisper STT

Current `evenSpacingFallback()` assumes uniform speech rate — 4-word chunks distributed evenly across duration. Real TTS output has:
- Variable word durations (short vs long words)
- Pauses between sentences
- Emphasis/speed changes from TTS instructions

**Why Whisper over alternatives:**
- DashScope Paraformer-v2: Beijing-only, not available on intl endpoint (confirmed in captions.ts comment)
- DashScope SenseVoice: Unverified availability on intl endpoint
- OpenAI Whisper API: Works but adds cost ($0.006/min) + network latency
- **whisper.cpp on VPS**: Free, ~2s for 60s audio, no API dependency, ~1.5GB for model. VPS has enough disk.

**Word-level output**: Whisper returns per-word timestamps (`word_timestamps=True`). Map directly to caption chunks instead of even spacing.

### A/V Sync Fix: Timing Orchestrator

Current pipeline calculates durations mathematically (e.g., `totalDuration / imageCount`, `effectiveOnCamSec`) then hopes FFmpeg produces matching output. Three places where reality diverges from calculation:

1. **`trimToExactDuration()`** uses `-c:v copy -c:a copy` — stream copy cuts at keyframes, not exact timestamps. A 5.00s request might produce 5.03s.
2. **`normalizeVideo()`** re-encodes to 30fps — frame count may round up/down by 1 frame (±33ms per segment).
3. **`concatCopy()`** concatenates with `-c copy` — PTS values from different segments may not align perfectly.

**Why a new module (not refactoring server.ts):**
- Additive: doesn't touch existing working pipeline logic
- Single responsibility: one module owns "what is the actual timing?"
- server.ts calls orchestrator after scene processing, before overlay/caption generation
- Easy to disable if it causes issues (just skip the call)

### Combined: Why Both

Captions and A/V sync are **independent problems with different root causes**:
- Captions drift because word timing is **assumed** (even spacing)
- Lip sync drifts because video duration is **assumed** (mathematical calculation vs actual file)

Fixing only one still leaves the other broken. Both fixes are isolated and don't conflict.

## Key Decisions

### 1. Whisper model size
- **tiny.en** (~75MB): Fast (~1s for 60s), good enough for English word boundaries
- **base.en** (~150MB): Slightly better accuracy, still fast (~2s for 60s)
- **Decision: base.en** — word timestamp accuracy matters more than model size savings. Still tiny compared to video files.

### 2. Whisper integration point
- **Option A**: Run Whisper in `scene-processor.ts` right after TTS download, before anything else
- **Option B**: Run Whisper in `timing-orchestrator.ts` as part of the timing pass
- **Decision: Option A** — Whisper needs the raw TTS audio file. Scene processor already has it downloaded. Pass word timestamps through `SceneResult`.

### 3. Orchestrator scope
- Probes: every intermediate video file (I2V output, B-roll clips, Ken Burns output, normalized segments, composed scenes, final stitch)
- Adjusts: overlay frame numbers, caption frame numbers, Remotion `durationInFrames`
- Does NOT adjust: video files themselves (no re-trimming or re-encoding — that's `video.ts`'s job)
- **Decision**: Orchestrator is read-only on video files, write-only on timing metadata.

### 4. FFmpeg trim fix
- Current: `-c:v copy -c:a copy` (keyframe-only cuts)
- Fix: `-c:v libx264 -c:a aac` (re-encode for exact frame cuts)
- **Decision**: Re-encode trim in `trimToExactDuration()`. Costs ~1-2s extra per trim but guarantees exact duration. Only used when I2V drift > 50ms.

### 5. Fallback behavior
- If Whisper fails: fall back to `evenSpacingFallback()` (current behavior)
- If orchestrator probing fails: use calculated durations (current behavior)
- **Decision**: Both new systems have graceful fallback. No regressions if they fail.

### 6. Caption chunk size
- Current: 4 words per chunk (even spacing)
- With Whisper: variable — group words by natural phrase boundaries (punctuation, pauses >200ms)
- **Decision**: Phrase-aware chunking using Whisper pause detection. Max 6 words per chunk, split at pauses or punctuation.

## Architecture

### Data Flow (new additions in bold)

```
TTS audio generated
  → download to disk
  → **Whisper STT → word timestamps**
  → split audio (on-cam / b-roll)
  → I2V (on-cam) + B-roll acquisition (parallel)
  → **re-encode trim** (not stream copy) if I2V drift > 50ms
  → normalize + compose scene
  → **orchestrator probes composed scene → actual duration**
  → stitch all scenes
  → **orchestrator builds master timeline from probed durations**
  → **orchestrator adjusts caption frames + overlay frames**
  → Remotion render with corrected timing
```

### New Files

| File | Purpose |
|------|---------|
| `worker/pipeline/whisper.ts` | Run whisper.cpp on audio file, return word-level timestamps |
| `worker/timing-orchestrator.ts` | Probe all scene videos, build master timeline, recalculate frame offsets |

### Modified Files

| File | Change |
|------|--------|
| `worker/pipeline/video.ts` | `trimToExactDuration()` → re-encode instead of stream copy |
| `worker/pipeline/captions.ts` | New `whisperChunks()` function alongside existing `evenSpacingFallback()` |
| `worker/scene-processor.ts` | Call Whisper after TTS download, pass timestamps in `SceneResult` |
| `worker/server.ts` | Call orchestrator after scene processing, before Remotion render |
| `worker/types.ts` | Add `wordTimestamps` to `SceneResult`, `TimingMetadata` type |

### VPS Setup (one-time)

```bash
# Install whisper.cpp
cd /opt && git clone https://github.com/ggerganov/whisper.cpp
cd whisper.cpp && make
# Download base.en model (~150MB)
bash models/download-ggml-model.sh base.en
```

## Resolved Questions

1. **Which STT provider?** whisper.cpp on VPS (free, fast, no API dependency)
2. **Orchestrator architecture?** New additive module, not a refactor of server.ts
3. **Trim fix approach?** Re-encode in trimToExactDuration() for exact frame cuts
4. **Fallback?** Both systems fall back to current behavior on failure
5. **Whisper model?** base.en (~150MB, ~2s for 60s audio)

## Open Questions

None — all questions resolved during brainstorm.
