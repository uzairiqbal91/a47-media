---
title: "feat: Horizontal B-Roll Blur Background in Remotion"
type: feat
status: completed
date: 2026-02-27
---

# feat: Horizontal B-Roll Blur Background in Remotion

## Overview

Refactor the video pipeline so horizontal (16:9) B-roll clips display the **full frame** inside the 9:16 portrait composition, with a **blurred, scaled-up duplicate** filling the letterbox bars — instead of being center-cropped by FFmpeg (which throws away ~60% of the frame).

This is a pure **Remotion** solution based on `carousel_test_output/horizontal_blur.md`. No FFmpeg blur preprocessing. The same `VideoClip` component handles both landscape and portrait clips transparently.

## Problem Statement

Currently, `cropAndNormalize()` in `clip-acquirer.ts` center-crops all B-roll to 9:16 using FFmpeg's `crop=min(iw,ih*9/16):min(ih,iw*16/9)`. This:

- Loses ~60% of horizontal frames (cuts off edges)
- Often removes the main subject, text, or action
- Produces a zoomed-in, context-poor result

The industry standard (YouTube Shorts, Instagram Reels, TikTok) is blur-background for landscape clips.

## Proposed Solution

A three-layer `VideoClip` Remotion component (from `horizontal_blur.md`):

```
Layer 1: Background — OffthreadVideo objectFit:cover + blur(30px) + scale(1.32x)
Layer 2: Foreground — OffthreadVideo objectFit:contain (clean, centered, audio)
Layer 3: Dark overlay — rgba(0,0,0,opacity) for text readability
```

### Scope

- **B-roll clips**: Rendered via `<VideoClip>` in Remotion (blur for horizontal, transparent for vertical)
- **On-cam clips**: Stay in FFmpeg (already 9:16 from OmniHuman)
- **Audio**: FFmpeg still bakes TTS via `replaceAudio()` before clips reach Remotion
- **Transitions**: Hard cuts for MVP (crossfade as follow-up)
- **Overlays**: Captions, lower-thirds, etc. render on top as before (unchanged)

## Technical Approach

### Architecture Change

**Current flow:**
```
B-roll clips → cropAndNormalize (crop + re-encode) → concatClips → xfadeConcat(all scenes)
→ single stitched video → Remotion overlays on top → final.mp4
```

**New flow:**
```
B-roll clips → normalizeOnly (codec/fps/strip audio, NO crop) → individual clip files
On-cam clips → FFmpeg normalize (audio replace) → individual clip files
All clips → copied to Remotion publicDir → MasterComposition renders:
  - <Sequence> per segment
  - <VideoClip> for B-roll (blur background)
  - <OffthreadVideo> for on-cam
  - Overlays on top (unchanged)
→ final.mp4
```

### Key Benefit: Double-Encode Elimination

This also fixes a known performance issue: `concatClips()` normalizes each clip (encode #1), then `xfadeConcat()` re-encodes the stitch (encode #2). The new flow encodes clips once during normalization, then Remotion does the final compose — eliminating 90-180s of wasted FFmpeg work per video. (See `video-pipeline-performance.md`.)

## Implementation Phases

### Phase 1: VideoClip Component + normalizeOnly

**Files to create:**
- [x] `worker/remotion/components/VideoClip.tsx`

**Files to modify:**
- [x] `worker/pipeline/clip-acquirer.ts` — add `normalizeOnly()` alongside `cropAndNormalize()`

#### VideoClip.tsx

```tsx
// worker/remotion/components/VideoClip.tsx
import React from 'react';
import {
  AbsoluteFill, OffthreadVideo, staticFile,
  useCurrentFrame, useVideoConfig, interpolate,
} from 'remotion';

interface VideoClipProps {
  clipPath: string;        // relative to Remotion public/
  overlayOpacity?: number; // default 0 (overlays handled separately)
  kenBurns?: boolean;      // default false (inside Loop = jump)
  volume?: number;         // default 0 (audio baked via FFmpeg)
}

export const VideoClip: React.FC<VideoClipProps> = ({
  clipPath,
  overlayOpacity = 0,
  kenBurns = false,
  volume = 0,
}) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();

  const kenBurnsScale = kenBurns
    ? interpolate(frame, [0, durationInFrames], [1.0, 1.15], {
        extrapolateRight: 'clamp',
      })
    : 1;
  const bgScale = kenBurnsScale * 1.15; // halo prevention

  return (
    <AbsoluteFill>
      {/* Background — blurred cover */}
      <AbsoluteFill
        style={{
          filter: 'blur(30px)',
          transform: `scale(${bgScale})`,
          overflow: 'hidden',
        }}
      >
        <OffthreadVideo
          src={staticFile(clipPath)}
          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          muted
        />
      </AbsoluteFill>

      {/* Foreground — contained, no crop */}
      <AbsoluteFill>
        <OffthreadVideo
          src={staticFile(clipPath)}
          style={{ width: '100%', height: '100%', objectFit: 'contain' }}
          volume={volume}
        />
      </AbsoluteFill>

      {/* Dark overlay for text readability */}
      {overlayOpacity > 0 && (
        <AbsoluteFill
          style={{ backgroundColor: `rgba(0, 0, 0, ${overlayOpacity})` }}
        />
      )}
    </AbsoluteFill>
  );
};
```

#### normalizeOnly() in clip-acquirer.ts

Add a new function that normalizes codec/fps/audio without cropping:

```typescript
// worker/pipeline/clip-acquirer.ts

async function normalizeOnly(
  inputPath: string,
  outputPath: string,
): Promise<void> {
  await execFilePromise('ffmpeg', [
    '-i', inputPath,
    '-vf', 'fps=30,setsar=1:1',
    '-c:v', 'libx264', '-crf', '23', '-preset', 'fast',
    '-an', // strip audio (TTS baked separately)
    '-y', outputPath,
  ], 60_000);
}
```

**Call sites**: When acquiring B-roll clips, use `normalizeOnly()` instead of `cropAndNormalize()`. Keep `cropAndNormalize()` available for fallback/legacy.

### Phase 2: VideoSegment Type + MasterComposition Refactor

**Files to modify:**
- [x] `worker/types.ts` — add `VideoSegment` interface
- [x] `worker/remotion/MasterComposition.tsx` — accept segments + overlays
- [x] `worker/remotion/render.ts` — copy multiple clip files to publicDir

#### VideoSegment in types.ts

```typescript
// worker/types.ts

export interface VideoSegment {
  type: 'oncam' | 'broll';
  clipPath: string;         // filename in Remotion publicDir
  durationInFrames: number;
  startFrame: number;       // absolute position in composition
  isHorizontal?: boolean;   // triggers blur for broll (optional — VideoClip handles both)
}
```

#### MasterComposition.tsx

Refactor to accept either the legacy `videoSrc` (backward compat) or new `segments` array:

```tsx
// worker/remotion/MasterComposition.tsx

import { Sequence } from 'remotion';
import { VideoClip } from './components/VideoClip.js';

export interface MasterCompositionProps {
  videoSrc?: string;              // LEGACY — single pre-stitched video
  segments?: VideoSegment[];      // NEW — individual clip timeline
  elements: OverlayElement[];
}

export const MasterComposition: React.FC<MasterCompositionProps> = ({
  videoSrc,
  segments,
  elements,
}) => {
  return (
    <AbsoluteFill>
      {/* Video layer */}
      {segments ? (
        // New: per-segment rendering
        segments.map((seg, i) => (
          <Sequence
            key={`seg-${i}`}
            from={seg.startFrame}
            durationInFrames={seg.durationInFrames}
          >
            {seg.type === 'broll' ? (
              <VideoClip clipPath={seg.clipPath} />
            ) : (
              <OffthreadVideo src={staticFile(seg.clipPath)} />
            )}
          </Sequence>
        ))
      ) : videoSrc ? (
        // Legacy: single pre-stitched video
        <OffthreadVideo src={staticFile(videoSrc)} />
      ) : null}

      {/* Overlay layer (unchanged) */}
      {elements.map((element, i) => (
        <OverlayRenderer key={`${element.type}-${i}`} element={element} />
      ))}
    </AbsoluteFill>
  );
};
```

#### render.ts — Copy Multiple Clips

Update `renderMasterOverlays()` to accept and copy multiple clip files:

```typescript
// worker/remotion/render.ts

export interface MasterOverlayConfig {
  videoSrc?: string;           // LEGACY
  segments?: VideoSegment[];   // NEW
  fps: number;
  durationInFrames: number;
  width: number;
  height: number;
  elements: unknown[];
}

// In renderMasterOverlays():
// Copy each segment's clip file to publicDir
if (config.segments) {
  for (const seg of config.segments) {
    const srcPath = seg.clipPath; // absolute path on disk
    const filename = path.basename(srcPath);
    copyFileSync(srcPath, path.join(publicDir, filename));
    seg.clipPath = filename; // now relative to publicDir for staticFile()
  }
}
```

### Phase 3: Scene Processor + Server Integration

**Files to modify:**
- [x] `worker/scene-processor.ts` — return clip metadata instead of concatenating
- [x] `worker/server.ts` — build segments, skip xfadeConcat, pass to Remotion
- [x] `worker/types.ts` — extend `SceneResult` with clip info

#### SceneResult Extension

```typescript
// worker/types.ts — add to SceneResult

export interface ClipInfo {
  path: string;          // absolute path on disk
  durationSec: number;   // probed duration
  type: 'oncam' | 'broll';
  isHorizontal?: boolean;
}

export interface SceneResult {
  // ... existing fields ...
  composedVideoPath: string;  // KEEP for backward compat (kinetic mode still uses)
  clips?: ClipInfo[];         // NEW — individual clips for Remotion assembly
}
```

#### scene-processor.ts Changes

For presenter/voiceover modes, instead of `concatClips()` + `concatCopy([oncam, broll])`, return individual clip metadata:

```typescript
// In processPresenterScene():
// After TTS + I2V + clip acquisition...

// Probe each clip for exact duration
const brollClips: ClipInfo[] = [];
for (const clipPath of normalizedBrollPaths) {
  const meta = await video.probe(clipPath);
  brollClips.push({
    path: clipPath,
    durationSec: meta.duration,
    type: 'broll',
    isHorizontal: meta.width > meta.height,
  });
}

const oncamClip: ClipInfo = {
  path: oncamVideoPath,
  durationSec: oncamMeta.duration,
  type: 'oncam',
};

// Still compose for backward compat (remove later)
// But also return clips array for new Remotion path
return {
  ...result,
  clips: [oncamClip, ...brollClips],
};
```

#### server.ts Changes

Replace xfadeConcat with segment building:

```typescript
// In server.ts Phase 3 (Assembly):

// Build segments from individual clips
const segments: VideoSegment[] = [];
let currentFrame = 0;

for (const sceneResult of sceneResults) {
  if (sceneResult.clips) {
    for (const clip of sceneResult.clips) {
      const durationInFrames = Math.round(clip.durationSec * FPS);
      segments.push({
        type: clip.type,
        clipPath: clip.path,
        durationInFrames,
        startFrame: currentFrame,
        isHorizontal: clip.isHorizontal,
      });
      currentFrame += durationInFrames;
    }
  }
}

// Skip xfadeConcat — Remotion handles sequencing
const totalFrames = currentFrame;

// Pass segments to renderMasterOverlays
await renderMasterOverlays(
  {
    segments,
    fps: FPS,
    durationInFrames: totalFrames,
    width: WIDTH,
    height: HEIGHT,
    elements,
  },
  finalPath,
);
```

### Phase 4: Cleanup + Testing

- [ ] Remove `concatClips()` call in presenter/voiceover paths (keep function for kinetic)
- [ ] Remove `xfadeConcat()` call for presenter/voiceover paths
- [ ] Keep `cropAndNormalize()` function for emergency rollback (but stop calling it for B-roll)
- [ ] Update `timing-orchestrator.ts` to use probed clip durations for segment offsets
- [ ] Verify overlay timing still works with new segment-based timeline
- [ ] Test with horizontal 16:9 B-roll clips (YouTube, Pexels)
- [ ] Test with vertical 9:16 B-roll clips (should look identical to before)
- [ ] Test with mixed horizontal + vertical clips in same video
- [ ] Test kinetic mode still works (unaffected — no on-cam, uses own path)

## Acceptance Criteria

### Functional
- [ ] Horizontal B-roll shows 100% of original frame (no cropping)
- [ ] Letterbox bars filled with blurred, frame-synced background
- [ ] Vertical B-roll renders identically to current behavior
- [ ] On-cam clips render identically to current behavior (no regression)
- [ ] Captions and overlays render correctly on top of both segment types
- [ ] Kinetic mode unaffected (still uses FFmpeg stitch path)
- [ ] Audio sync maintained (TTS baked before Remotion, PTS reset rules followed)

### Performance
- [ ] No increase in Remotion render time beyond 2x current overlay render
- [ ] Elimination of concatClips + xfadeConcat saves 90-180s per video
- [ ] Net pipeline time should decrease or stay neutral

### Quality
- [ ] No blur edge halos visible at frame borders (scale(1.15x) halo prevention)
- [ ] Both OffthreadVideo instances stay frame-synced (same src, same Remotion frame)
- [ ] Professional appearance matching Instagram/TikTok/YouTube Shorts treatment

## Technical Considerations

### Remotion staticFile() Path Handling
All clip files must be copied to Remotion's `publicDir` before bundling. The `renderMasterOverlays()` function already does this for a single video — extend to copy N clip files. Use `path.basename()` for filenames; ensure no collisions (prefix with scene index if needed).

### Two OffthreadVideo Instances Per B-Roll Clip
The VideoClip component creates two `OffthreadVideo` elements for the same source file (background + foreground). This doubles frame extraction work per clip. In practice, this is negligible on the VPS. If it becomes a bottleneck, swap the background to `<Video>` (browser `<video>` element) which shares media cache.

### Probed Durations vs Estimated Durations
**CRITICAL** (from `av-sync-drift-ffmpeg-whisper-timing.md`): Always use `ffprobe`-measured durations for segment timing, never TTS-estimated durations. The timing orchestrator must calculate segment `startFrame` from probed durations to prevent audio drift.

### PTS Reset
**CRITICAL** (from A/V sync learnings): All clips entering Remotion should already have PTS reset via `setpts=PTS-STARTPTS` in the normalize step. Without this, FFmpeg-produced clips may have non-zero start times that cause Remotion seeking issues.

### Kinetic Mode Exemption
Kinetic mode has no on-cam segments and uses its own Ken Burns + TextCard render path. It's completely unaffected by this change and should continue using the existing FFmpeg stitch + renderTextCards path.

### Backward Compatibility
MasterComposition accepts both `videoSrc` (legacy single video) and `segments` (new per-clip). This allows incremental rollout — enable segments for presenter/voiceover while kinetic continues on the old path. The legacy path can be removed once segments are proven stable.

### Clip File Cleanup
Currently, intermediate files are deleted after FFmpeg stitching. With Remotion needing individual clip files during render, they must persist until after the Remotion render completes. The existing `workDir` cleanup at job end handles this — just don't delete clips mid-pipeline.

## Dependencies & Risks

### Dependencies
- Remotion `OffthreadVideo` with `objectFit: contain/cover` (already used in project)
- `staticFile()` requires files in `publicDir` at bundle time (already handled in render.ts)
- `ffprobe` for duration measurement (already used throughout pipeline)

### Risks
| Risk | Likelihood | Mitigation |
|------|-----------|------------|
| Remotion render slower with segments | Low | Eliminates concatClips + xfadeConcat, net should be faster |
| Overlay timing breaks with new timeline | Medium | Use probed durations, test overlay positions |
| publicDir filename collision | Low | Prefix with `s{sceneIdx}_` or `clip_{idx}_` |
| Two OffthreadVideo doubles memory | Low | Remotion handles this; swap bg to `<Video>` if needed |

## Files Changed Summary

| File | Action | Description |
|------|--------|-------------|
| `worker/remotion/components/VideoClip.tsx` | CREATE | Three-layer blur background component |
| `worker/pipeline/clip-acquirer.ts` | MODIFY | Add `normalizeOnly()`, use for B-roll |
| `worker/types.ts` | MODIFY | Add `VideoSegment`, `ClipInfo`, extend `SceneResult` |
| `worker/remotion/MasterComposition.tsx` | MODIFY | Accept `segments[]`, render per-segment |
| `worker/remotion/render.ts` | MODIFY | Copy multiple clips to publicDir |
| `worker/scene-processor.ts` | MODIFY | Return clip metadata, skip concat |
| `worker/server.ts` | MODIFY | Build segments, skip xfadeConcat |
| `worker/timing-orchestrator.ts` | MODIFY | Segment-aware offset calculation |

## Success Metrics

- **Visual**: Horizontal B-roll shows full frame with professional blur background
- **Performance**: Net pipeline time decreases (eliminated double encode)
- **Regression**: Vertical clips, on-cam, kinetic mode, overlays all unchanged

## References

- **Reference implementation**: `carousel_test_output/horizontal_blur.md`
- **Brainstorm**: `docs/brainstorms/2026-02-27-horizontal-broll-blur-background-brainstorm.md`
- **Current composition**: `worker/remotion/MasterComposition.tsx`
- **Clip acquisition**: `worker/pipeline/clip-acquirer.ts` (`cropAndNormalize()` at line 440)
- **Scene processing**: `worker/scene-processor.ts` (`concatClips()` at line 143)
- **Assembly + render**: `worker/server.ts` (lines 300-424), `worker/remotion/render.ts` (line 194)
- **A/V sync learnings**: `docs/solutions/integration-issues/av-sync-drift-ffmpeg-whisper-timing.md`
- **Performance analysis**: `.claude/projects/.../memory/video-pipeline-performance.md`
- **Duration trim fix**: `docs/solutions/runtime-errors/ffmpeg-shortest-flag-unreliable-video-duration.md`
