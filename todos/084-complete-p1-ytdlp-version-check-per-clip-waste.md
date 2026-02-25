---
status: complete
priority: p1
issue_id: "084"
tags: [code-review, performance, video-worker, clip-acquirer]
dependencies: []
---

# yt-dlp Version Check Per Clip Wastes 8-24s Per Scene

## Problem Statement
`downloadYouTube()` calls `yt-dlp --version` before every clip download to verify the binary exists. With 3-8 clips per scene and 3-8 scenes per video, this adds 8-24 seconds of pure waste per scene (each `execFile` call takes ~1-3s for process spawn + check).

## Findings
- **Sources**: Performance Oracle (CRITICAL-1), Code Simplicity Reviewer
- `server.ts` already has a startup `checkYtDlp()` function that logs availability
- The per-clip check is redundant — yt-dlp won't disappear mid-job
- Total waste across a full video: 24-192 seconds of unnecessary process spawning

## Proposed Solutions

### Option A: Check once at module load, cache result (Recommended)
```typescript
let ytDlpAvailable: boolean | null = null;

async function isYtDlpAvailable(): Promise<boolean> {
  if (ytDlpAvailable !== null) return ytDlpAvailable;
  try {
    await execFilePromise('yt-dlp', ['--version']);
    ytDlpAvailable = true;
  } catch {
    ytDlpAvailable = false;
  }
  return ytDlpAvailable;
}
```
- **Effort**: Small
- **Risk**: Low — yt-dlp binary presence is stable within a process lifetime

### Option B: Use server.ts startup check result
Pass `ytDlpAvailable: boolean` from server.ts startup into `acquireSceneClips()` options.
- **Effort**: Small (add to ClipAcquireOptions)
- **Risk**: Low

## Acceptance Criteria
- [ ] yt-dlp availability checked at most once per process lifetime
- [ ] No per-clip version check calls
- [ ] Graceful fallback if yt-dlp unavailable (skip YouTube, go to Pexels)

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-24 | Created | From video worker B-roll review |
