---
title: FFmpeg -shortest flag unreliable with stream copy causing video desynchronization
category: runtime-errors
severity: high
component: video-worker/scene-processor.ts
tags: [ffmpeg, video-generation, audio-video-sync, stream-copy, concatenation, vps-worker, b-roll, pexels, desync, timing-issues]
date_solved: 2026-02-24
symptoms:
  - Generated video duration exceeds target (47.7s vs 30s)
  - Audio/video desynchronization starts mid-video (at ~17s mark)
  - B-roll clips not trimmed to audio duration despite -shortest flag
  - Scene durations inconsistent — some scenes trimmed correctly, others not
  - Presenter avatar stitching misaligned with audio timing
root_cause: FFmpeg -shortest flag silently fails when used with -c:v copy (stream copy mode), causing concatenated b-roll clips to exceed audio duration instead of being trimmed
---

# FFmpeg `-shortest` Flag Unreliable with Stream Copy — Video Duration Fix

## Problem

Generated videos were significantly over their target duration. A 30-second target video was produced at 47.7 seconds, with audio/video timing breaking at the ~17s mark.

**Run**: `219f9a79-dee5-42d8-8e80-842ebe84a5d6`

| Scene | TTS Audio | B-roll Target | Clips Acquired | Composed Duration | Status |
|-------|-----------|--------------|----------------|-------------------|--------|
| s1-hook | 8.56s | 5.56s | 2 x 5s = 10s | 8.18s | OK |
| s2-pivot | 8.32s | 5.32s | 2 x 5s = 10s | 18.28s | BROKEN |
| s3-close | 10.16s | 7.16s | 2 x 5s = 10s | 20.82s | BROKEN |

All scenes had identical clip acquisition (2 Pexels clips x 5s each = 10s total), but `-shortest` only worked for scene 1.

## Investigation Steps

1. Downloaded `run-log.json` from Supabase storage and analyzed per-scene timing
2. Identified that all 3 scenes acquired 2 Pexels clips x 5s = 10s total b-roll video
3. Scene 1 composed correctly (8.18s) but scenes 2+3 were significantly over (18.28s, 20.82s)
4. Traced composition code in `scene-processor.ts`:
   - `concatClips()` concatenates clips without duration awareness
   - `replaceAudio()` uses FFmpeg `-shortest` flag with `-c:v copy`
5. Confirmed the `-shortest` flag worked for scene 1 but **silently failed** for scenes 2 and 3

## Root Cause

FFmpeg's `-shortest` flag is **unreliable when combined with `-c:v copy`** (stream copy mode).

In stream copy mode, FFmpeg processes packets rather than frames. End-of-stream detection depends on container-specific DTS/PTS values that aren't always accurate. This causes **non-deterministic behavior** — sometimes trimming works, sometimes it doesn't.

### Problematic Code

The `replaceAudio()` function in `video.ts`:

```typescript
export function replaceAudio(videoPath, audioPath, outputPath) {
  ffmpeg()
    .input(videoPath)
    .input(audioPath)
    .outputOptions([
      '-c:v', 'copy',
      '-c:a', 'aac',
      '-b:a', '192k',
      '-map', '0:v:0',
      '-map', '1:a:0',
      '-shortest',  // UNRELIABLE with -c:v copy
    ])
    .output(outputPath)
}
```

## Solution

Added explicit `video.trimToExactDuration()` calls after `concatClips()` in all 3 scene processing modes, **before** `replaceAudio()` is called. The `trimToExactDuration()` function uses FFmpeg's `-t` flag which is deterministic.

Each trim only fires if actual duration exceeds target by >0.1s (avoids unnecessary re-encodes for sub-frame differences).

### Presenter Mode (step 7b)

```typescript
// 7b. Trim concatenated b-roll to exact brollDuration
const brollProbe = await video.probe(brollConcatPath);
if (brollProbe.duration > brollDuration + 0.1) {
  logger.info({
    sceneId: scene.id,
    actual: brollProbe.duration,
    target: brollDuration
  }, 'Trimming b-roll to target duration');
  const trimmedBrollPath = resolve(workDir, `${prefix}_broll_trimmed.mp4`);
  await video.trimToExactDuration(brollConcatPath, trimmedBrollPath, brollDuration);
  brollConcatPath = trimmedBrollPath;
}
```

### Voiceover Mode (step 3b)

Same pattern, trimming to `fullDuration` (entire TTS audio length since there's no on-cam split).

### Kinetic Mode (step 2, before darken)

Same pattern, trimming to `sceneDuration` (`cardDurationSec * numCards`).

## Modified Files

- `worker/scene-processor.ts` — Added trim steps in all 3 processing modes (presenter, voiceover, kinetic)
- No changes to `worker/pipeline/video.ts` — `trimToExactDuration()` already existed

## Prevention Strategies

### Never rely on `-shortest` for critical duration control

| Use Case | Recommended Approach |
|----------|---------------------|
| Duration must be exact | `-t <duration>` flag (deterministic) |
| Quick preview/thumbnail | `-shortest` is acceptable |
| Feeding downstream processor (Remotion) | Explicit trim + probe verification |

### Probe-Verify pattern

Always probe media after operations that affect duration:

```typescript
const meta = await video.probe(outputPath);
if (Math.abs(meta.duration - targetDuration) > tolerance) {
  // Re-trim or throw error
}
```

### Key FFmpeg gotchas

1. **`-shortest` + `-c:v copy`**: Unreliable — use `-t` instead
2. **Container metadata vs actual duration**: May not match after copy operations
3. **Concat demuxer**: Doesn't always sum clip durations accurately — verify after concat
4. **Float precision**: Use tolerance-based comparisons (`> 0.1` threshold), not exact equality

## Related Documentation

- [A/V Sync Drift Fix](../integration-issues/av-sync-drift-ffmpeg-whisper-timing.md) — Related FFmpeg timing issue (lip sync drift, solved with PTS reset + timing orchestrator)
- [Clip Acquisition Fixes](../integration-issues/clip-acquisition-youtube-bot-pexels-schema-fixes.md) — B-roll clip acquisition pipeline hardening
