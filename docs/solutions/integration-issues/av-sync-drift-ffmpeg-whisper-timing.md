---
title: "A/V Sync Drift and Caption Timing Desync in Video Pipeline"
date: 2026-02-24
category: integration-issues
component: video-worker
tags:
  - ffmpeg
  - audio-sync
  - video-encoding
  - captions
  - whisper
  - timing
  - speech-recognition
  - remotion
severity: high
symptoms:
  - Audio gradually drifts out of sync with video in generated videos
  - Captions display at wrong times relative to actual speech
  - Scene transitions cause cumulative timing errors across full video
  - Manual duration accumulation produces different offsets than actual probed durations
  - FFmpeg trimming with stream copy fails to enforce exact duration
root_causes:
  - Deprecated `-async 1` FFmpeg flag causing audio resampling drift
  - Missing PTS reset in video/audio filter chains (`setpts=PTS-STARTPTS`)
  - Stream copy mode in `trimToExactDuration()` cannot enforce frame-accurate duration
  - Even-spacing caption distribution ignoring actual word timing from speech
  - No centralized timing orchestrator — offsets accumulated manually in multiple code paths
technologies:
  - ffmpeg
  - whisper.cpp
  - typescript
  - remotion
  - node.js
related_files:
  - worker/pipeline/video.ts
  - worker/pipeline/whisper.ts
  - worker/pipeline/captions.ts
  - worker/scene-processor.ts
  - worker/timing-orchestrator.ts
  - worker/server.ts
  - worker/types.ts
---

# A/V Sync Drift and Caption Timing Desync in Video Pipeline

## Problem

Generated news videos exhibited two visible quality issues:

1. **Audio-video drift**: Lip sync progressively drifted over multi-scene videos. A 6-scene presenter video could accumulate 200-500ms of A/V desync by the final scene.
2. **Caption timing desync**: Captions were evenly distributed across scene duration regardless of actual speech timing, causing visible mismatch between spoken words and displayed text.

### Root Causes

| Cause | Impact |
|-------|--------|
| FFmpeg `-async 1` flag in `normalizeVideo()` | Inserts silence when audio PTS doesn't match video PTS, causing progressive drift |
| Missing `setpts=PTS-STARTPTS` on filter chains | Presentation timestamps not reset, allowing drift to compound across scenes |
| `trimToExactDuration()` using stream copy (`-c copy`) | Can't enforce exact duration — respects keyframe boundaries instead |
| Even-spacing captions (no word timestamps) | Captions distributed uniformly, not matching actual speech rhythm |
| Manual offset accumulation in 3+ code paths | Each path independently accumulates scene offsets, potentially drifting from probed durations |

## Solution

### Phase 1: FFmpeg Flag Fixes (`worker/pipeline/video.ts`)

**normalizeVideo() changes**:
- Removed `-async 1` (deprecated in FFmpeg 5.0+, causes drift by inserting silence)
- Added video PTS reset: `-vf 'setpts=PTS-STARTPTS,fps=30,format=yuv420p'`
- Added audio PTS reset: `-af 'asetpts=PTS-STARTPTS,aresample=44100,aformat=channel_layouts=stereo'`

**trimToExactDuration() changes**:
- Changed from stream copy (`-c copy`) to re-encode: `-c:v libx264 -crf 18 -preset fast -c:a aac -b:a 192k`
- Re-encoding allows precise frame-level duration control

### Phase 2: Whisper Word-Level Timestamps (`worker/pipeline/whisper.ts`)

Created whisper.cpp integration for word-level speech-to-text:

```typescript
// Binary: /opt/whisper.cpp/whisper-cli
// Model: ggml-base.en.bin (~142MB, ~5s for 30s audio on 4 threads)

export async function transcribeWordTimestamps(
  audioPath: string, workDir: string, prefix: string
): Promise<WordChunk[] | null> {
  // 1. Convert to 16kHz mono WAV (whisper.cpp native format)
  // 2. Run: whisper-cli -m model -f audio.wav -ml 1 -sow -oj -of output -t 4 -np
  // 3. Parse JSON: transcription[].offsets.{from, to} (ms integers)
  // 4. Returns null on failure -> triggers even-spacing fallback
}
```

Key whisper-cli flags: `-ml 1` (1-word segments), `-sow` (split on word), `-oj` (JSON output)

**Fallback**: Returns `null` on any failure -> calling code falls back to `evenSpacingFallback()` which distributes 4-word chunks evenly.

### Phase 3: Centralized Timing Orchestrator (`worker/timing-orchestrator.ts`)

Single source of truth for all scene timing:

```typescript
export function buildMasterTimeline(
  sceneResults: SceneResult[], stitchedDurationSec: number
): MasterTimeline {
  // Cumulative offsets from probed scene durations (not calculated estimates)
  // Warns if stitch duration differs from sum of scenes by >100ms
  return { sceneOffsets: number[], totalDurationSec: number };
}

export function getSceneWordChunks(
  result: SceneResult, fallbackFn: (dialogue, duration) => WordChunk[]
): { chunks: WordChunk[]; source: 'whisper' | 'even-spacing' } {
  // Uses whisper timestamps if available, else fallback
}
```

All 3 caption code paths in `server.ts` updated to use `masterTimeline.sceneOffsets[i]`:
1. **Overlay intents** (`convertOverlayIntents()`) — new MasterComposition path
2. **Legacy captions** (`renderOverlays` fallback) — old caption-only path
3. **Kinetic text cards** (`renderTextCards`) — was using manual `cumulativeOffset += duration`

### Code Review Fixes

| Fix | File | Detail |
|-----|------|--------|
| Async Promise anti-pattern | `video.ts:splitAudio()` | `new Promise(async ...)` -> plain `async function` with sequential `await` |
| Dead code removal | `timing-orchestrator.ts` | Removed `driftLog` field — always populated with `driftMs: 0` |
| Path injection | `video.ts:concatCopy()` | `file '${p}'` -> `file '${p.replace(/'/g, "'\\''")}'` |
| Missing local file | `pipeline/captions.ts` | Created locally to match VPS version (existed on VPS from prior deploy) |

## Key Insight

The fundamental issue was **no single source of truth for timing**. Three independent code paths each manually accumulated scene offsets:

```
// BEFORE: Each path accumulates independently
let offset = 0;
for (scene of scenes) {
  // use offset for captions/overlays/text cards
  offset += scene.duration; // calculated, not probed
}
```

```
// AFTER: Single orchestrator, probed durations
const timeline = buildMasterTimeline(sceneResults, stitchedDuration);
// All paths use: timeline.sceneOffsets[i]
```

The probed durations (from ffprobe on actual rendered files) can differ from calculated durations by 50-200ms per scene due to codec frame alignment. Over 6 scenes, this compounds to visible drift.

## Prevention & Best Practices

### FFmpeg Flag Management
- Document WHY each flag is used, not just WHAT it does
- When upgrading FFmpeg, audit all flags in codebase for deprecation
- VPS uses FFmpeg 4.4.2 — keep `-vsync cfr` (not `-fps_mode`, which requires 5.0+)
- Never use `-async` — it's a band-aid that creates worse problems

### Timing Consistency
- All timing math goes through the orchestrator — no manual offset accumulation
- Use probed durations (ffprobe on actual files), never calculated estimates
- Convert to frames ONLY in the final step, keep everything in seconds until then
- Variable naming convention: `durationSec`, `startMs`, `startFrame` — always include units

### Whisper Monitoring
- Log caption source per scene (`whisper` vs `even-spacing`) for debugging
- If whisper success rate drops below 90%, investigate (model missing, binary update, etc.)
- Whisper should add <10s per scene — log execution time and alert if slower

### Code Quality
- No `new Promise(async ...)` — use plain async/await unless wrapping callback-only APIs
- Escape all user-controlled strings in FFmpeg concat file lists
- Remove dead code immediately — unused fields/variables accumulate confusion

## Related Documentation

- **Plan**: `docs/plans/2026-02-24-fix-av-sync-timing-orchestrator-plan.md`
- **Brainstorm**: `docs/brainstorms/2026-02-24-av-sync-timing-orchestrator-brainstorm.md`
- **Related solution**: `docs/solutions/integration-issues/clip-acquisition-youtube-bot-pexels-schema-fixes.md`
- **VPS deploy plan**: `.claude/plans/composed-doodling-sunbeam.md`
- **Project memory**: `video-worker.md` topic file

## Environment

- **VPS**: `72.62.254.27:3100`, PM2 managed (`a47-video-worker`)
- **FFmpeg**: 4.4.2 (no `-fps_mode` support)
- **whisper.cpp**: compiled from source at `/opt/whisper.cpp/`
- **Whisper model**: `ggml-base.en.bin` at `/opt/whisper.cpp/models/`
- **Node.js**: PM2 process, TypeScript compiled to `dist/`
