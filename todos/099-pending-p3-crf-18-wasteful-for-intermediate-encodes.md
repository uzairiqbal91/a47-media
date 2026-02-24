---
status: pending
priority: p3
issue_id: "099"
tags: [performance, ffmpeg, video-worker]
dependencies: ["094"]
---

# Use CRF 23 for Intermediate FFmpeg Encodes

## Problem Statement
`normalizeVideo()` in `video.ts:83` uses CRF 18 (near-visually-lossless) for intermediate files that are re-encoded by Remotion later. CRF 18 at 720x1280 takes ~40-60% longer than CRF 23 with negligible quality difference in the final output.

Similarly, `trimToExactDuration()`, `darkenVideo()`, and `kenBurns()` all use CRF 18 for intermediates.

## Findings
- **Sources**: Performance Oracle (CRITICAL #3)
- CRF 23 saves 30-60 seconds per video across all intermediate passes
- If #094 (double encode fix) is implemented first, fewer intermediate encodes exist, reducing the total savings

## Proposed Solution

Change CRF from 18 to 23 in these functions in `video.ts`:
- `normalizeVideo()` line 83
- `trimToExactDuration()` line 286
- `darkenVideo()` line 317
- `kenBurns()` line 257

Keep CRF 18 (or lower) only for the final Remotion render output.

## Acceptance Criteria
- [ ] Intermediate FFmpeg encodes use CRF 23
- [ ] Final Remotion output quality is unchanged
- [ ] Build passes, video quality is visually acceptable

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-24 | Created | From performance oracle review |
