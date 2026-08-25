# I2V Lip Sync Drift — Debug & Fix

**Date**: February 24, 2026
**Status**: Ready for planning
**Related**: `docs/solutions/integration-issues/av-sync-drift-ffmpeg-whisper-timing.md`, `docs/solutions/runtime-errors/ffmpeg-shortest-flag-unreliable-video-duration.md`

---

## What We're Building

A two-phase fix for persistent lip sync drift in I2V-generated presenter clips:

1. **Phase A — Diagnostics**: Instrument the pipeline to log I2V clip properties (native FPS, embedded audio, actual duration, codec) and compute sync metrics. Outputs to `run-log.json` only (no UI changes).

2. **Phase C — Post-I2V Audio Re-alignment**: Based on diagnostic findings, apply targeted corrections — likely FPS-aware re-timing and/or audio cross-correlation offset.

## Problem Statement

After fixing FFmpeg pipeline timing (PTS resets, b-roll duration trimming, timing orchestrator), overall video timing has improved. However, **within I2V on-cam presenter clips**, lip sync drift remains:

- **Severity**: >1s by end of a 30-45s video
- **Direction**: Inconsistent — sometimes audio ahead, sometimes behind
- **Accumulation**: Starts acceptable, gets worse over time
- **Scope**: Mainly I2V presenter clips (DashScope wan2.6-i2v), b-roll portions are fine

## Why This Approach

### Why Diagnostics First (Phase A)

There are multiple possible causes of I2V lip sync drift:

1. **FPS mismatch**: I2V may output 24fps or variable FPS; `normalizeVideo()` converts to 30fps CFR. Frame interpolation during conversion could shift audio-video alignment.
2. **I2V model limitation**: The wan2.6-i2v model itself may generate imperfect lip sync. Drift quality may vary per run (explains inconsistent direction).
3. **Audio split boundary**: On-cam audio is split at `effectiveOnCamSec` (usually 3s), which may not align with word boundaries. If the I2V model processes audio slightly differently than expected, the split point matters.
4. **Embedded audio discrepancy**: I2V clips likely contain an embedded audio track. When we discard it and use our original TTS audio (via `replaceAudio` in the b-roll path, or `concatCopy` for on-cam), any timing difference between embedded and original audio manifests as drift.
5. **Sample rate mismatch**: TTS audio at 24kHz fed to I2V; I2V may resample internally, causing sub-frame shifts.

Without diagnostics, we'd be guessing which of these to fix. Logging I2V native FPS, audio track presence, and duration deltas tells us exactly which factor dominates.

### Why Re-alignment (Phase C)

If diagnostics show model-inherent drift (likely), post-processing correction is the most robust fix:

- **FPS correction**: If I2V outputs 24fps, we can correct the timebase before normalization instead of relying on frame interpolation.
- **Audio offset correction**: If I2V embeds audio with a consistent offset from the TTS, we can extract that offset and compensate.
- **Cross-correlation**: For inconsistent drift, compute alignment between I2V embedded audio and original TTS to find the optimal per-clip offset.

## Key Decisions

### Decided

1. **Diagnostics first, then targeted fix** — Not guessing at the root cause
2. **Logs only** — No frontend UI changes for sync quality metrics
3. **Run-log.json** — All diagnostic data written to existing structured log
4. **Don't change on-cam clip duration** — Keep 3s default; fix the sync, don't mask it

### To Decide During Implementation

1. **Which I2V properties to probe**: FPS, has_audio, audio_duration, video_duration, codec, sample_rate — start with all, prune later
2. **Cross-correlation method**: FFmpeg `areasync` filter vs custom (depends on diagnostic results)
3. **Per-clip vs global offset**: Apply correction per I2V clip individually, or compute a global model offset

## Phase A — Diagnostic Instrumentation

### What to Log (per I2V clip)

```typescript
i2vDiagnostics: {
  // Raw I2V output properties (before any processing)
  nativeFps: number;           // e.g., 24 vs 30
  nativeCodec: string;         // e.g., h264, vp9
  nativeDuration: number;      // Actual duration from probe
  requestedDuration: number;   // What we asked for (effectiveOnCamSec)
  durationDelta: number;       // nativeDuration - requestedDuration
  hasAudioTrack: boolean;      // Does I2V embed audio?
  audioSampleRate?: number;    // If audio exists
  audioDuration?: number;      // If audio exists — compare to video duration
  avDelta?: number;            // audioDuration - nativeDuration (internal sync)

  // Post-normalize properties
  normalizedFps: number;       // Should be 30
  normalizedDuration: number;  // After FPS conversion
  fpsConversionDelta: number;  // normalizedDuration - nativeDuration
}
```

### Where to Instrument

- `scene-processor.ts` → `processPresenterScene()`: After I2V download (step 6), before trim
- `run-logger.ts` → Add `i2vDiagnostics` field to `SceneLog` type

### Analysis Plan

After 3-5 test runs with diagnostics:
1. Check if `nativeFps` is consistently not 30 → FPS conversion is likely culprit
2. Check if `hasAudioTrack` is true and `avDelta` is significant → model internal drift
3. Check if `durationDelta` is consistent direction → model over/under-generates
4. Check if `fpsConversionDelta` is significant → normalization introduces drift

## Phase C — Re-alignment (Post-Diagnostics)

### Likely Fix Paths (depends on Phase A results)

**If FPS mismatch is the culprit**:
- Probe I2V native FPS
- If not 30fps, use `-r 30` input option or `fps=30` filter with proper timebase conversion instead of generic `normalizeVideo()`
- This preserves original audio timing during FPS conversion

**If model embeds drifted audio**:
- Extract I2V embedded audio
- Cross-correlate with original TTS audio to find offset
- Apply offset when muxing original audio back (shift by N frames)

**If model generates variable drift**:
- Per-clip Whisper alignment: transcribe both original TTS and I2V audio
- Compare word timestamps to compute per-segment offset map
- Apply non-linear time correction (stretch/shrink) via FFmpeg `atempo` or PTS manipulation

## Scope Boundaries

### In Scope
- I2V clip diagnostic logging
- Post-I2V audio re-alignment in presenter mode
- Run-log.json enrichment

### Out of Scope
- Changing the I2V model (wan2.6-i2v)
- Frontend sync quality indicators
- Voiceover/kinetic mode changes (no I2V clips)
- Storyboard prompt changes (keep 3s on-cam duration)
