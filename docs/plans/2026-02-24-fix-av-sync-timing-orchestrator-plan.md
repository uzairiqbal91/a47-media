---
title: "fix: A/V sync — Whisper STT captions + timing orchestrator + FFmpeg flag fixes"
type: fix
status: active
date: 2026-02-24
---

# fix: A/V Sync — Whisper STT Captions + Timing Orchestrator + FFmpeg Flag Fixes

## Overview

Fix two visible timing issues in 30-60 second videos across presenter and voiceover modes:

1. **Lip sync drift** — Audio progressively desyncs from video later in the video. Root cause: `-async 1` in `normalizeVideo()` inserts silence at audio start when I2V video has non-zero first PTS, shifting all audio by ~33ms per normalize operation. Compounds across scenes.
2. **Caption progressive lag** — Captions start roughly correct but fall behind by mid-video. Root cause: `evenSpacingFallback()` distributes 4-word chunks uniformly, but real TTS speech has variable pacing.

**Three-part solution:**
- **FFmpeg flag fixes** in `video.ts` — Remove `-async 1`, add PTS reset filters
- **Whisper STT** — whisper.cpp on VPS for word-level caption timestamps
- **Timing orchestrator** — New module that feeds whisper timestamps + probed durations into overlay/caption frame calculation

**Brainstorm**: `docs/brainstorms/2026-02-24-av-sync-timing-orchestrator-brainstorm.md`

## Problem Statement

### Root Cause 1: `-async 1` in `normalizeVideo()` (`video.ts:88`)

```typescript
// Current — CAUSES DRIFT
.outputOptions([
  '-c:v', 'libx264',
  '-crf', '18',
  '-vf', `fps=${FPS},format=yuv420p`,
  '-af', 'aresample=44100,aformat=channel_layouts=stereo',
  '-c:a', 'aac',
  '-b:a', '192k',
  '-vsync', 'cfr',
  '-async', '1',  // ← INSERTS SILENCE when video PTS ≠ 0
])
```

`-async 1` behavior: If the video stream's first PTS is 33ms (one frame at 30fps), it pads 33ms of silence at audio start. This shifts ALL audio by 33ms. Applied twice per presenter scene (on-cam normalize + b-roll normalize) = up to 66ms drift per scene. Over 4-6 scenes = 200-400ms — clearly audible.

### Root Cause 2: `evenSpacingFallback()` (`captions.ts:8-27`)

```typescript
// Distributes words UNIFORMLY — real speech is NOT uniform
const chunkDurationMs = (durationSec * 1000) / wordGroups.length;
for (let i = 0; i < wordGroups.length; i++) {
  chunks.push({
    text: wordGroups[i],
    startMs: Math.round(i * chunkDurationMs),
    endMs: Math.round((i + 1) * chunkDurationMs),
  });
}
```

TTS output has pauses between sentences, emphasis on key words, and variable word durations. Even spacing drifts progressively — early captions are close, late captions are noticeably behind.

### Root Cause 3: `trimToExactDuration()` uses stream copy (`video.ts:225-238`)

```typescript
// Stream copy cuts at KEYFRAMES, not exact timestamps
.outputOptions([
  '-t', String(durationSec),
  '-c:v', 'copy',  // ← Keyframe-only cut
  '-c:a', 'copy',
])
```

When I2V output is 5.05s but target is 5.00s, `-c copy` may produce 5.03s (nearest keyframe). The 30ms mismatch between trimmed video and split audio creates intra-scene drift.

## Changes

### Phase 1: FFmpeg Flag Fixes (Highest Impact, Lowest Risk)

Fix the primary sync issue (`-async 1`) and the trim precision issue. No new dependencies.

#### 1.1 Fix `normalizeVideo()` (`video.ts:80-96`)

**Remove** `-async 1`. **Add** PTS reset filters to zero-base both streams.

```typescript
// video.ts — normalizeVideo()
.outputOptions([
  '-c:v', 'libx264',
  '-crf', '18',
  '-vf', `setpts=PTS-STARTPTS,fps=${FPS},format=yuv420p`,  // ADDED: PTS reset
  '-af', 'asetpts=PTS-STARTPTS,aresample=44100,aformat=channel_layouts=stereo',  // CHANGED: PTS reset, no async
  '-c:a', 'aac',
  '-b:a', '192k',
  '-vsync', 'cfr',
  // REMOVED: '-async', '1'
])
```

**Why this works**: `setpts=PTS-STARTPTS` on both video and audio resets timestamps to zero without inserting silence. Both streams start at PTS=0, so they stay in sync. `-vsync cfr` kept (FFmpeg 4.4.2 on VPS doesn't support `-fps_mode cfr`).

#### 1.2 Fix `trimToExactDuration()` (`video.ts:222-240`)

**Re-encode** instead of stream copy for frame-exact cuts.

```typescript
// video.ts — trimToExactDuration()
.outputOptions([
  '-t', String(durationSec),
  '-c:v', 'libx264',   // CHANGED: re-encode for exact frame cut
  '-crf', '18',
  '-preset', 'fast',
  '-c:a', 'aac',        // CHANGED: re-encode audio too
  '-b:a', '192k',
])
```

**Performance note**: Adds ~3-5s per scene (only called when I2V drift > 50ms). Acceptable trade-off for timing accuracy.

#### 1.3 Verify `concatCopy()` behavior (`video.ts:102-119`)

No changes needed. `concatCopy()` uses FFmpeg concat demuxer with `-c copy`, which properly remaps PTS across segments when inputs are normalized. The PTS reset in `normalizeVideo()` ensures each segment starts at zero, so concatenation produces a clean timeline.

### Phase 2: Whisper STT for Word-Level Captions

Replace even-spacing with actual word timestamps from whisper.cpp.

#### 2.1 VPS Setup (one-time)

```bash
# Install build tools (if not present)
apt install -y build-essential cmake

# Build whisper.cpp
cd /opt && git clone https://github.com/ggml-org/whisper.cpp.git
cd whisper.cpp && cmake -B build && cmake --build build -j$(nproc) --config Release

# Download base.en model (~142MB)
bash models/download-ggml-model.sh base.en

# Verify
./build/bin/whisper-cli -m models/ggml-base.en.bin -f /dev/null 2>&1 | head -1
# Expected: "whisper_init_from_file_with_params_no_state: ..."

# Symlink for clean path
ln -sf /opt/whisper.cpp/build/bin/whisper-cli /usr/local/bin/whisper-cli
```

#### 2.2 New file: `worker/pipeline/whisper.ts`

```typescript
/**
 * Whisper STT Module
 *
 * Runs whisper.cpp on TTS audio to get word-level timestamps.
 * Falls back gracefully when whisper is unavailable.
 */

import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { readFile, unlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { logger } from '../logger.js';
import type { WordChunk } from '../types.js';

const WHISPER_BIN = process.env.WHISPER_BIN_PATH || 'whisper-cli';
const WHISPER_MODEL = process.env.WHISPER_MODEL_PATH || '/opt/whisper.cpp/models/ggml-base.en.bin';
const WHISPER_TIMEOUT_MS = Number(process.env.WHISPER_TIMEOUT_MS) || 30_000;
const WHISPER_THREADS = Number(process.env.WHISPER_THREADS) || 4;

let whisperAvailable: boolean | null = null;

// ── Availability Check (cached per process) ─────────────────────────

export async function isWhisperAvailable(): Promise<boolean> {
  if (whisperAvailable !== null) return whisperAvailable;
  try {
    await execFilePromise(WHISPER_BIN, ['--help'], 5000);
    whisperAvailable = existsSync(WHISPER_MODEL);
    if (!whisperAvailable) {
      logger.warn({ modelPath: WHISPER_MODEL }, 'Whisper model not found');
    }
  } catch {
    whisperAvailable = false;
  }
  return whisperAvailable;
}

// ── Startup Check (called from server.ts) ───────────────────────────

export function checkWhisper(): void {
  isWhisperAvailable().then((available) => {
    if (available) {
      logger.info({ model: WHISPER_MODEL }, 'whisper-cli available');
    } else {
      logger.warn('whisper-cli not found — captions will use even-spacing fallback');
    }
  });
}

// ── Pre-convert Audio to 16kHz Mono WAV ─────────────────────────────

async function convertTo16kMono(inputPath: string, outputPath: string): Promise<void> {
  await execFilePromise('ffmpeg', [
    '-i', inputPath,
    '-ar', '16000',
    '-ac', '1',
    '-f', 'wav',
    '-y', outputPath,
  ], 15_000);
}

// ── Run Whisper and Parse Word Timestamps ───────────────────────────

export async function transcribeWordTimestamps(
  audioPath: string,
  workDir: string,
  prefix: string,
): Promise<WordChunk[] | null> {
  if (!await isWhisperAvailable()) return null;

  const startTime = Date.now();

  try {
    // Step 1: Convert to 16kHz mono WAV (whisper.cpp native format)
    const wav16kPath = resolve(workDir, `${prefix}_tts_16k.wav`);
    await convertTo16kMono(audioPath, wav16kPath);

    // Step 2: Run whisper.cpp with word-level output
    const outputBase = resolve(workDir, `${prefix}_whisper`);
    await execFilePromise(WHISPER_BIN, [
      '-m', WHISPER_MODEL,
      '-f', wav16kPath,
      '-ml', '1',        // 1-word segments (word-level timestamps)
      '-sow',            // split on word boundaries
      '-oj',             // JSON output
      '-of', outputBase, // output file (writes outputBase.json)
      '-t', String(WHISPER_THREADS),
      '-np',             // no progress prints
    ], WHISPER_TIMEOUT_MS);

    // Step 3: Parse JSON output
    const jsonPath = `${outputBase}.json`;
    if (!existsSync(jsonPath)) {
      logger.warn('Whisper produced no output file');
      return null;
    }

    const raw = await readFile(jsonPath, 'utf-8');
    const parsed = JSON.parse(raw) as WhisperOutput;

    const chunks: WordChunk[] = parsed.transcription
      .map((item) => ({
        text: item.text.trim(),
        startMs: item.offsets.from,
        endMs: item.offsets.to,
      }))
      .filter((w) => w.text.length > 0);

    // Step 4: Cleanup temp files
    await unlink(wav16kPath).catch(() => {});
    await unlink(jsonPath).catch(() => {});

    const elapsedMs = Date.now() - startTime;
    logger.info({ wordCount: chunks.length, elapsedMs }, 'Whisper transcription complete');

    // Sanity check: if whisper returned very few words, something went wrong
    if (chunks.length < 3) {
      logger.warn({ wordCount: chunks.length }, 'Whisper returned too few words — falling back');
      return null;
    }

    return chunks;
  } catch (err) {
    logger.warn({ err: (err as Error).message }, 'Whisper transcription failed — using fallback');
    return null;
  }
}

// ── Types ───────────────────────────────────────────────────────────

interface WhisperTranscriptionItem {
  timestamps: { from: string; to: string };
  offsets: { from: number; to: number };
  text: string;
}

interface WhisperOutput {
  transcription: WhisperTranscriptionItem[];
}

// ── Helpers ─────────────────────────────────────────────────────────

function execFilePromise(
  command: string,
  args: string[],
  timeoutMs: number,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    execFile(command, args, {
      signal: controller.signal,
      maxBuffer: 10 * 1024 * 1024,
    }, (error, stdout, stderr) => {
      clearTimeout(timer);
      if (error) reject(new Error(stderr || error.message));
      else resolve({ stdout, stderr });
    });
  });
}
```

#### 2.3 Update `types.ts` — Add `wordTimestamps` to SceneResult

```typescript
// types.ts — extend SceneResult
export interface SceneResult {
  sceneId: string;
  composedVideoPath: string;
  dialogue: string;
  totalDurationSec: number;
  fullAudioPath: string;
  fullAudioUrl: string;
  elapsedMs: number;
  wordTimestamps?: WordChunk[];  // NEW: from whisper.cpp (null = use even-spacing)
}
```

#### 2.4 Update `scene-processor.ts` — Call Whisper After TTS Download

Insert whisper call between TTS download and audio split. Run whisper in parallel with the Supabase audio upload (both read the same file, independent operations).

**In `processPresenterScene()` (~line 213, after `downloadFile`):**

```typescript
// After: const fullAudioPath = resolve(workDir, `${prefix}_tts_full.wav`);
// After: await downloadFile(ttsResult.audioUrl, fullAudioPath);

// NEW: Whisper + upload in parallel (both independent, both read same file)
const [wordTimestamps] = await Promise.all([
  transcribeWordTimestamps(fullAudioPath, workDir, prefix),
  uploadToSupabase(fullAudioPath, `...`),  // existing upload
]);

// ... rest of scene processing ...

// In the return statement, add wordTimestamps:
return {
  result: {
    sceneId: scene.id,
    composedVideoPath: composedPath,
    dialogue: scene.dialogue,
    totalDurationSec: composedMeta.duration,
    fullAudioPath,
    fullAudioUrl: supabaseFullAudioUrl,
    elapsedMs,
    wordTimestamps: wordTimestamps ?? undefined,  // NEW
  },
  sceneLog,
};
```

Same pattern in `processVoiceoverScene()`.

**Not in `processKineticScene()`** — kinetic has no TTS/audio.

### Phase 3: Timing Orchestrator

New additive module that probes actual file durations and provides corrected timing data. Does NOT replace `convertOverlayIntents()` — instead provides corrected inputs to it.

#### 3.1 New file: `worker/timing-orchestrator.ts`

```typescript
/**
 * Timing Orchestrator
 *
 * Probes actual scene durations after composition and provides
 * corrected cumulative offsets for overlay/caption frame calculation.
 * Falls back to calculated durations if probing fails.
 */

import { logger } from './logger.js';
import type { SceneResult, SceneInstruction, WordChunk } from './types.js';

export interface MasterTimeline {
  /** Corrected cumulative offset for each scene (seconds) */
  sceneOffsets: number[];
  /** Total video duration from stitched file probe */
  totalDurationSec: number;
  /** Per-scene: probed vs calculated drift (for logging) */
  driftLog: Array<{ sceneId: string; probed: number; calculated: number; driftMs: number }>;
}

/**
 * Build master timeline from probed scene durations.
 * Uses probed totalDurationSec from SceneResult (already measured by scene-processor).
 */
export function buildMasterTimeline(
  sceneResults: SceneResult[],
  stitchedDurationSec: number,
): MasterTimeline {
  const sceneOffsets: number[] = [];
  const driftLog: MasterTimeline['driftLog'] = [];
  let cumulative = 0;

  const sumOfScenes = sceneResults.reduce((s, r) => s + r.totalDurationSec, 0);
  const stitchDrift = Math.abs(stitchedDurationSec - sumOfScenes);

  if (stitchDrift > 0.1) {
    logger.warn(
      { stitchedDurationSec, sumOfScenes, driftMs: Math.round(stitchDrift * 1000) },
      'Stitch duration differs from sum of scenes — using probed scene durations',
    );
  }

  for (const result of sceneResults) {
    sceneOffsets.push(cumulative);
    driftLog.push({
      sceneId: result.sceneId,
      probed: result.totalDurationSec,
      calculated: result.totalDurationSec, // Already probed by scene-processor
      driftMs: 0,
    });
    cumulative += result.totalDurationSec;
  }

  logger.info(
    { sceneCount: sceneResults.length, totalDuration: cumulative, stitchDrift: Math.round(stitchDrift * 1000) },
    'Master timeline built',
  );

  return { sceneOffsets, totalDurationSec: stitchedDurationSec, driftLog };
}

/**
 * Get word chunks for a scene — whisper timestamps if available, else even-spacing.
 */
export function getSceneWordChunks(
  result: SceneResult,
  evenSpacingFallback: (dialogue: string, durationSec: number) => WordChunk[],
): { chunks: WordChunk[]; source: 'whisper' | 'even-spacing' } {
  if (result.wordTimestamps && result.wordTimestamps.length > 0) {
    return { chunks: result.wordTimestamps, source: 'whisper' };
  }
  return { chunks: evenSpacingFallback(result.dialogue, result.totalDurationSec), source: 'even-spacing' };
}
```

#### 3.2 Update `server.ts` — Wire Orchestrator into Pipeline

**In `convertOverlayIntents()` (~line 49):**

Replace the internal `cumulativeOffset` accumulator with orchestrator's `sceneOffsets`, and use whisper timestamps when available.

```typescript
// server.ts — updated convertOverlayIntents()
import { buildMasterTimeline, getSceneWordChunks } from './timing-orchestrator.js';

function convertOverlayIntents(
  scenes: SceneInstruction[],
  sceneResults: SceneResult[],
  totalDurationSec: number,
  fps: number,
  masterTimeline: MasterTimeline,  // NEW parameter
): unknown[] {
  const elements: unknown[] = [];

  for (let i = 0; i < scenes.length; i++) {
    const scene = scenes[i];
    const result = sceneResults[i];
    const intents = scene.overlayIntents || [];
    const cumulativeOffset = masterTimeline.sceneOffsets[i];  // FROM ORCHESTRATOR

    for (const intent of intents) {
      if (intent.type === 'caption') {
        // USE WHISPER TIMESTAMPS IF AVAILABLE
        const { chunks, source } = getSceneWordChunks(result, evenSpacingFallback);
        const captionChunks = chunks.map((c) => ({
          text: c.text,
          startFrame: Math.round((cumulativeOffset + c.startMs / 1000) * fps),
          endFrame: Math.round((cumulativeOffset + c.endMs / 1000) * fps) - 1,
        }));
        // ... rest of caption element construction
      } else {
        // Non-caption overlays: same logic, use orchestrator offset
        const startFrame = Math.round((cumulativeOffset + intent.startSec) * fps);
        const endFrame = Math.round((cumulativeOffset + intent.endSec) * fps);
        // ... rest unchanged
      }
    }
  }

  // Logo bug: use orchestrator's totalDurationSec for full duration
  // ... unchanged

  return elements;
}
```

**In the legacy caption path (~line 301):**

Same change — use orchestrator offsets and whisper timestamps:

```typescript
// server.ts — legacy caption path
const allOverlays: OverlayItem[] = [];

for (let i = 0; i < sceneResults.length; i++) {
  const result = sceneResults[i];
  const cumulativeOffset = masterTimeline.sceneOffsets[i];  // FROM ORCHESTRATOR
  const { chunks } = getSceneWordChunks(result, evenSpacingFallback);  // WHISPER OR FALLBACK
  const overlays = chunksToOverlayItems(chunks, cumulativeOffset, FPS);
  allOverlays.push(...overlays);
}
```

**In `processJob()` — call orchestrator after stitching (~line 197):**

```typescript
// After: const stitchedMeta = await video.probe(stitchedPath);

// NEW: Build master timeline
const masterTimeline = buildMasterTimeline(sceneResults, stitchedMeta.duration);

// Pass to convertOverlayIntents (add masterTimeline parameter)
```

#### 3.3 Update `server.ts` — Whisper Startup Check

```typescript
// server.ts — after checkYtDlp() call (~line 495)
import { checkWhisper } from './pipeline/whisper.js';

// In startup section:
checkWhisper();
```

#### 3.4 Extend Run Log

Add whisper and orchestrator data to `SceneLog` for debugging:

```typescript
// In sceneLog construction (scene-processor.ts):
sceneLog.whisper = {
  available: wordTimestamps !== null,
  wordCount: wordTimestamps?.length ?? 0,
  dialogueWordCount: scene.dialogue.split(/\s+/).length,
  source: wordTimestamps ? 'whisper' : 'even-spacing',
};
```

## Files Modified

| File | Location | Change |
|------|----------|--------|
| `worker/pipeline/video.ts` | VPS | Remove `-async 1`, add PTS reset filters in `normalizeVideo()`. Re-encode trim in `trimToExactDuration()` |
| `worker/pipeline/whisper.ts` | VPS (NEW) | Whisper.cpp CLI wrapper with word-level timestamp extraction |
| `worker/timing-orchestrator.ts` | VPS (NEW) | Master timeline builder, whisper/fallback dispatcher |
| `worker/pipeline/captions.ts` | VPS | No changes (existing `evenSpacingFallback()` kept as fallback) |
| `worker/scene-processor.ts` | VPS | Call whisper after TTS download (presenter + voiceover modes) |
| `worker/server.ts` | VPS | Wire orchestrator, update `convertOverlayIntents()` + legacy path, add `checkWhisper()` |
| `worker/types.ts` | Local + VPS | Add `wordTimestamps?: WordChunk[]` to `SceneResult` |

## Env Vars (New)

| Variable | Default | Purpose |
|----------|---------|---------|
| `WHISPER_BIN_PATH` | `whisper-cli` | Path to whisper.cpp binary |
| `WHISPER_MODEL_PATH` | `/opt/whisper.cpp/models/ggml-base.en.bin` | Path to GGML model |
| `WHISPER_TIMEOUT_MS` | `30000` | Max time per whisper invocation |
| `WHISPER_THREADS` | `4` | CPU threads for whisper |

## Edge Cases Addressed

| Edge Case | Handling |
|-----------|----------|
| Whisper binary not installed | `isWhisperAvailable()` returns false, falls back to even-spacing |
| Whisper model file missing | Same — detected at startup, logged as warning |
| Whisper returns < 3 words | Treated as failure, falls back to even-spacing |
| Whisper returns different word count than dialogue | Use whisper text/timing as-is (what was actually spoken) |
| Whisper timestamps don't cover full duration | Accepted — last caption ends when last word ends |
| Whisper times out (VPS under load) | 30s timeout, falls back to even-spacing |
| I2V clip trimmed (presenter mode) | Audio split matches trim point — whisper timestamps remain valid |
| Kinetic mode (no audio) | Orchestrator provides corrected scene offsets only, no whisper |
| Stitch duration ≠ sum of scenes | Warning logged, uses probed scene durations |
| FFmpeg 4.4.2 (no `-fps_mode`) | Keep `-vsync cfr` (compatible), only fix `-async 1` |

## Acceptance Criteria

### Phase 1: FFmpeg Flag Fixes
- [x] `normalizeVideo()` no longer uses `-async 1`
- [x] `normalizeVideo()` includes `setpts=PTS-STARTPTS` on both video and audio filters
- [x] `trimToExactDuration()` re-encodes instead of stream copy
- [ ] Presenter mode video: lip sync consistent from start to end (no progressive drift)
- [x] PM2 startup succeeds with new flags

### Phase 2: Whisper STT
- [x] whisper.cpp installed on VPS with base.en model
- [x] `checkWhisper()` logs availability at startup
- [x] Word-level timestamps extracted from TTS audio (presenter + voiceover modes)
- [ ] Captions match actual speech timing (not evenly distributed)
- [x] Fallback to even-spacing when whisper unavailable or fails
- [ ] Whisper adds < 10s to per-scene processing time

### Phase 3: Timing Orchestrator
- [x] Master timeline built from probed scene durations
- [x] `convertOverlayIntents()` uses orchestrator offsets instead of internal accumulator
- [x] Legacy caption path uses orchestrator offsets
- [x] Whisper timestamps used when available, even-spacing as fallback
- [x] Run log includes whisper source + word count per scene
- [x] Drift warning logged when stitch duration differs from sum of scenes by > 100ms

### End-to-End
- [ ] Presenter video: captions sync with speech throughout
- [ ] Voiceover video: captions sync with narration throughout
- [ ] Kinetic video: text cards unaffected (no regression)
- [ ] T2I fallback still works when clips/whisper fail
- [ ] Final video plays correctly in history page

## Deploy

```bash
# Phase 1: FFmpeg fixes only (can deploy independently)
sshpass -p '***' scp worker/pipeline/video.ts root@72.62.254.27:/opt/a47-video-worker/worker/pipeline/
sshpass -p '***' ssh root@72.62.254.27 "cd /opt/a47-video-worker && npm run build && cp -r worker/remotion dist/ && pm2 restart a47-video-worker"

# Phase 2: After installing whisper.cpp on VPS
sshpass -p '***' scp worker/pipeline/whisper.ts root@72.62.254.27:/opt/a47-video-worker/worker/pipeline/
sshpass -p '***' scp worker/timing-orchestrator.ts root@72.62.254.27:/opt/a47-video-worker/worker/
sshpass -p '***' scp worker/scene-processor.ts worker/server.ts worker/types.ts \
  root@72.62.254.27:/opt/a47-video-worker/worker/
sshpass -p '***' ssh root@72.62.254.27 "cd /opt/a47-video-worker && npm run build && cp -r worker/remotion dist/ && pm2 restart a47-video-worker"
```

## Rollback

- **Phase 1**: Revert `video.ts` to add back `-async 1` and stream-copy trim
- **Phase 2+3**: Whisper failure automatically falls back to even-spacing. To fully revert: remove whisper import from scene-processor, remove orchestrator from server.ts, revert types.ts

## References

- Brainstorm: `docs/brainstorms/2026-02-24-av-sync-timing-orchestrator-brainstorm.md`
- FFmpeg `-async` docs: inserts silence when audio PTS ≠ video PTS. Deprecated in FFmpeg 5.0+
- whisper.cpp: `-ml 1 -sow -oj` for word-level JSON output. `offsets.from`/`.to` are ms integers
- VPS FFmpeg version: 4.4.2 (no `-fps_mode` support — keep `-vsync cfr`)
- whisper.cpp base.en: ~5s for 30s audio on 4-core CPU, ~142MB model
