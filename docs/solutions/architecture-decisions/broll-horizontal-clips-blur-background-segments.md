---
title: "Horizontal B-Roll Blur Background in Remotion"
category: architecture-decisions
tags:
  - remotion
  - broll
  - ffmpeg
  - blur-background
  - portrait-video
  - clip-acquirer
  - MasterComposition
  - VideoSegment
  - performance
module: "Video Pipeline (VPS Worker)"
symptom: "Landscape B-roll clips were center-cropped to 9:16, discarding ~60% of frame and removing main subject; result looked unprofessional compared to industry blur-background standard"
root_cause: "cropAndNormalize() used FFmpeg hard center-crop with no mechanism to preserve full frame; pipeline pre-stitched all clips via FFmpeg before Remotion, making per-clip visual treatment impossible"
date: "2026-02-27"
status: solved
---

# Horizontal B-Roll Blur Background in Remotion

## Problem Statement

`cropAndNormalize()` in `clip-acquirer.ts` center-cropped all B-roll to 9:16 using FFmpeg's `crop=min(iw,ih*9/16):min(ih,iw*16/9),scale=720:1280`. This destroyed ~60% of horizontal (16:9) frames, often removing the main subject, text, or action. The industry standard for portrait video (YouTube Shorts, Instagram Reels, TikTok) uses a **blur-background** treatment for landscape clips.

Additionally, the pipeline pre-stitched all clips into a single video via FFmpeg (`concatClips` + `xfadeConcat`) before sending to Remotion, making per-clip visual treatment impossible and causing **double-encoding** waste (90-180s per video).

## Root Cause

Two architectural issues:

1. **cropAndNormalize()** assumed all source clips were vertical. Horizontal YouTube clips (16:9) were aggressively cropped to fit 9:16, losing the majority of the frame content.

2. **Single-video-before-Remotion architecture** — all clips were concatenated by FFmpeg into one video, then Remotion overlaid captions/graphics. This prevented per-clip treatment entirely and caused redundant FFmpeg re-encoding.

## Solution: 7-File Refactor

### 1. VideoClip.tsx (NEW) — Three-Layer Blur Background Component

`worker/remotion/components/VideoClip.tsx`

```tsx
export const VideoClip: React.FC<VideoClipProps> = ({
  clipPath, overlayOpacity = 0, kenBurns = false, volume = 0,
}) => {
  const src = staticFile(clipPath);
  const bgScale = 1.15; // prevents blur edge halos
  return (
    <AbsoluteFill>
      {/* Layer 1: Blurred background — objectFit:cover fills 9:16 frame */}
      <AbsoluteFill style={{ filter: 'blur(30px)', transform: `scale(${bgScale})`, overflow: 'hidden' }}>
        <OffthreadVideo src={src} style={{ width: '100%', height: '100%', objectFit: 'cover' }} muted />
      </AbsoluteFill>
      {/* Layer 2: Clean foreground — objectFit:contain preserves full frame */}
      <AbsoluteFill>
        <OffthreadVideo src={src} style={{ width: '100%', height: '100%', objectFit: 'contain' }} volume={volume} />
      </AbsoluteFill>
      {/* Layer 3: Optional dark overlay for text readability */}
      {overlayOpacity > 0 && (
        <AbsoluteFill style={{ backgroundColor: `rgba(0, 0, 0, ${overlayOpacity})` }} />
      )}
    </AbsoluteFill>
  );
};
```

**Why `bgScale = 1.15`**: The CSS blur filter creates semi-transparent halos at container edges. Scaling the blurred layer up by 15% pushes artifacts outside the visible frame.

**Why `objectFit: 'contain'` on foreground**: Letterboxes the original clip without cropping, preserving all content. The blurred background fills the black bars.

### 2. normalizeOnly() — Replaces cropAndNormalize()

`worker/pipeline/clip-acquirer.ts`

```typescript
// OLD — destroyed horizontal clips
async function cropAndNormalize(inputPath, outputPath) {
  // FFmpeg: crop=min(iw,ih*9/16):min(ih,iw*16/9),scale=720:1280,...
}

// NEW — preserves original aspect ratio
async function normalizeOnly(inputPath: string, outputPath: string): Promise<void> {
  await execFilePromise('ffmpeg', [
    '-i', inputPath,
    '-vf', 'fps=30,setpts=PTS-STARTPTS,setsar=1:1',
    '-c:v', 'libx264', '-crf', '23', '-preset', 'fast',
    '-an', '-y', outputPath,
  ], 60_000);
}
```

**Critical**: `setpts=PTS-STARTPTS` required for correct Remotion seeking. Without it, clips trimmed from mid-point in longer videos retain their original PTS offset, causing black frames or wrong-position seeking (lesson from `av-sync-drift-ffmpeg-whisper-timing.md`).

### 3. New Types — ClipInfo + VideoSegment

`worker/types.ts`

```typescript
export interface ClipInfo {
  path: string;           // absolute path on disk
  durationSec: number;    // probed duration (ffprobe)
  type: 'oncam' | 'broll';
  isHorizontal?: boolean; // true if width > height
}

export interface VideoSegment {
  type: 'oncam' | 'broll';
  clipPath: string;         // filename in Remotion publicDir
  durationInFrames: number;
  startFrame: number;       // absolute position in composition
  isHorizontal?: boolean;
}
```

`SceneResult` extended with `clips?: ClipInfo[]` — per-scene clip metadata for timeline building.

### 4. MasterComposition — Accepts segments[] + Legacy videoSrc

`worker/remotion/MasterComposition.tsx`

```tsx
{segments && segments.length > 0 ? (
  segments.map((seg, i) => (
    <Sequence key={`seg-${i}`} from={seg.startFrame} durationInFrames={seg.durationInFrames}>
      {seg.type === 'broll' ? (
        <VideoClip clipPath={seg.clipPath} />
      ) : (
        <OffthreadVideo src={staticFile(seg.clipPath)} style={{ objectFit: 'cover' }} />
      )}
    </Sequence>
  ))
) : videoSrc ? (
  <OffthreadVideo src={staticFile(videoSrc)} />  // Legacy path
) : null}
```

On-cam segments use plain `OffthreadVideo` (already 9:16). B-roll uses `VideoClip` for blur treatment.

### 5. render.ts — Multi-Clip publicDir Copy

`worker/remotion/render.ts`

```typescript
remotionSegments = config.segments.map((seg, i) => {
  const filename = `seg_${i}_${path.basename(seg.clipPath)}`;
  copyFileSync(seg.clipPath, path.join(publicDir, filename));
  return { ...seg, clipPath: filename };
});
```

Prefixing with `seg_${i}_` prevents filename collisions across scenes.

### 6. scene-processor.ts — Returns ClipInfo[] Per Scene

- **Presenter mode**: probes oncam + broll clips for width/height/duration, builds `ClipInfo[]`
- **Voiceover mode**: single broll `ClipInfo` from composed path
- Still produces `composedVideoPath` for backward compatibility (kinetic mode uses it)

### 7. server.ts — Segment Timeline Builder + uploadFinal Helper

```typescript
const segments: VideoSegment[] = [];
let currentFrame = 0;
for (const sceneResult of sceneResults) {
  if (sceneResult.clips) {
    for (const clip of sceneResult.clips) {
      const durationInFrames = Math.round(clip.durationSec * FPS);
      segments.push({ type: clip.type, clipPath: clip.path, durationInFrames, startFrame: currentFrame, isHorizontal: clip.isHorizontal });
      currentFrame += durationInFrames;
    }
  }
}
// xfadeConcat SKIPPED — Remotion handles sequencing directly
```

Also extracted `uploadFinal()` helper to deduplicate upload+log+sheets logic.

## Key Design Decisions

| Decision | Rationale |
|----------|-----------|
| B-roll only gets blur treatment; on-cam stays plain | On-cam clips from OmniHuman are already 9:16 |
| Audio stays in FFmpeg via `replaceAudio()` | Avoids complex multi-track audio in Remotion |
| MVP: B-roll clips concatenated as single segment | Avoids splitting TTS audio per individual clip |
| Backward compat: accept both `videoSrc` and `segments` | Kinetic mode unaffected; incremental rollout |
| `isHorizontal` probed and passed through | Future use: different treatment for square vs wide |

## Performance Impact

- **Eliminated `xfadeConcat`**: saves 90-180s per video
- **Eliminated double-encode**: was cropAndNormalize + xfadeConcat; now normalizeOnly only
- **Net pipeline time**: should decrease or stay neutral

## Prevention Strategies

### 1. Never Center-Crop Horizontal Clips for Vertical Output
Visual treatment (blur, crop, letterbox) should happen at the **composition layer** (Remotion), not the **normalization layer** (FFmpeg). Normalization means codec/fps/PTS only.

### 2. Always Preserve Original Aspect Ratio Through Pipeline
`normalizeOnly()` normalizes codec and framerate but does not transform geometry. The composition layer decides how to display each clip based on its aspect ratio.

### 3. Use Probed Durations (ffprobe), Never Estimated
For segment timeline building, always probe actual clip duration rather than using TTS-estimated duration. This prevents A/V drift.

### 4. PTS Reset is Mandatory
`setpts=PTS-STARTPTS` in `normalizeOnly()` prevents Remotion seeking issues with clips trimmed from longer source videos. Non-negotiable for clips with unknown history.

### 5. Segment-Based Over Single-Stitched Video
Passing individual clips to Remotion enables per-clip visual treatment and eliminates double-encode waste. The old concat-then-overlay pattern should not be used for new video types.

### 6. Backward Compatibility Pattern
When refactoring composition components, accept both old and new props. Deprecate but don't remove. This allows incremental rollout without breaking existing modes.

### 7. Test With Mixed Orientations
Always test with horizontal (16:9), vertical (9:16), and square (1:1) clips in the same video to verify the blur/contain logic handles all aspect ratios correctly.

## Related Documentation

- **A/V sync timing**: `docs/solutions/integration-issues/av-sync-drift-ffmpeg-whisper-timing.md`
- **FFmpeg `-shortest` unreliable**: `docs/solutions/runtime-errors/ffmpeg-shortest-flag-unreliable-video-duration.md`
- **B-roll clip quality framework**: `docs/solutions/integration-issues/b-roll-clip-selection-quality-framework.md`
- **Clip acquisition fixes**: `docs/solutions/integration-issues/clip-acquisition-youtube-bot-pexels-schema-fixes.md`
- **Reference implementation**: `carousel_test_output/horizontal_blur.md`
- **Brainstorm**: `docs/brainstorms/2026-02-27-horizontal-broll-blur-background-brainstorm.md`
- **Plan**: `docs/plans/2026-02-27-feat-horizontal-broll-blur-background-plan.md`

## Files Changed

| File | Action | Description |
|------|--------|-------------|
| `worker/remotion/components/VideoClip.tsx` | CREATE | Three-layer blur background component |
| `worker/pipeline/clip-acquirer.ts` | MODIFY | `normalizeOnly()` replaces `cropAndNormalize()` |
| `worker/types.ts` | MODIFY | Added `ClipInfo`, `VideoSegment`, extended `SceneResult` |
| `worker/remotion/MasterComposition.tsx` | MODIFY | Accepts `segments[]`, per-clip `<Sequence>` rendering |
| `worker/remotion/render.ts` | MODIFY | Copies multiple clips to publicDir with unique prefixes |
| `worker/scene-processor.ts` | MODIFY | Returns `ClipInfo[]` per scene |
| `worker/server.ts` | MODIFY | Segment timeline builder, `uploadFinal()` helper |
