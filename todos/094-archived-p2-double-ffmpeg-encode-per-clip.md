---
status: pending
priority: p2
issue_id: "094"
tags: [performance, ffmpeg, clip-acquirer, scene-processor, video-worker]
dependencies: []
supersedes: ["089"]
---

# Eliminate Double FFmpeg Encode Per Clip

## Problem Statement
Every YouTube/Pexels clip goes through TWO full x264 re-encodes:

1. `cropAndNormalize()` in `clip-acquirer.ts:254` — CRF 23, crop + scale 720x1280 + fps=30, `-an`
2. `normalizeVideo()` in `scene-processor.ts:152` (via `concatClips()`) — CRF 18, fps=30, yuv420p

The second pass does overlapping work (fps=30 already done) and re-encodes video that was just encoded. Since clips are audio-stripped by `cropAndNormalize()`, `normalizeVideo()` also processes a silent audio stream through AAC filters needlessly.

**Impact**: Each encode takes 5-15s on the single-core VPS. With 18 clips across 6 scenes, the redundant second pass wastes ~90-180 seconds (2-4 minutes) per video.

## Findings
- **Sources**: Performance Oracle (CRITICAL #1), TypeScript Reviewer (MEDIUM #4), Architecture Strategist (noted)
- Solving this also eliminates the sequential normalization loop in `concatClips()` (supersedes TODO #089)
- `cropAndNormalize()` already outputs at 720x1280, 30fps — only missing `yuv420p` pixel format

## Proposed Solution

### Option A: Make `cropAndNormalize()` concat-ready (recommended)
1. Add `-pix_fmt yuv420p` to `cropAndNormalize()` output options
2. Match CRF to 23 (already is)
3. Modify `concatClips()` to skip normalization loop — call `concatCopy()` directly on input paths
4. Keep normalization loop as fallback for mixed-source clips (if needed)

### Option B: Remove `cropAndNormalize()`, normalize in `concatClips()` only
1. Download raw clips to temp paths
2. Add crop filter to `normalizeVideo()` or create `cropNormalizeVideo()` in `video.ts`
3. Single encode pass per clip in `concatClips()`

**Option A is simpler** — one flag added to existing function, one loop removed.

## Acceptance Criteria
- [ ] Each clip is encoded exactly once (not twice)
- [ ] Concat output has consistent pixel format (yuv420p)
- [ ] Video quality is visually unchanged
- [ ] Build passes, test video renders correctly
- [ ] TODO #089 can be closed (superseded)

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-24 | Created | From performance oracle + TS reviewer |
