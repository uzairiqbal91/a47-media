---
status: complete
priority: p2
issue_id: "087"
tags: [code-review, architecture, video-worker, deployment]
dependencies: []
---

# darkenVideo Runtime typeof Check + video.ts Not in Source Control

## Problem Statement
Two related issues: (1) `scene-processor.ts` uses `typeof video.darkenVideo === 'function'` as a runtime feature guard — a fragile pattern that hides missing functionality. (2) `video.ts` (the FFmpeg wrapper module) exists only on the VPS, not in the git repository. This means deployments are fragile, the function signature can drift, and the codebase is incomplete.

## Findings
- **Sources**: Architecture Strategist, Code Simplicity Reviewer
- `video.ts` contains all FFmpeg operations (probe, concatCopy, cropAndNormalize, darkenVideo, etc.)
- It's manually maintained on VPS at `/opt/a47-video-worker/worker/pipeline/video.ts`
- The runtime typeof check was a workaround for adding darkenVideo without redeploying everything
- This creates deployment risk: `scp` individual files instead of `git pull && build`

## Proposed Solutions

### Option A: Add video.ts to source control (Recommended)
1. Copy current VPS `video.ts` into `worker/pipeline/video.ts` in the repo
2. Remove the `typeof` runtime check — just call `video.darkenVideo()` directly
3. Future deployments: `git pull && npm run build && pm2 restart`
- **Effort**: Medium (one-time migration)
- **Risk**: Low — just adding an existing file to git

### Option B: Keep VPS-only but add type declaration
Create `worker/pipeline/video.d.ts` with proper type declarations.
- **Effort**: Small
- **Risk**: Medium — types can drift from implementation

## Acceptance Criteria
- [ ] video.ts is in the git repository under `worker/pipeline/`
- [ ] `typeof video.darkenVideo === 'function'` replaced with direct call
- [ ] VPS deployment uses git-based workflow

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-24 | Created | From video worker B-roll review |
