---
status: pending
priority: p2
issue_id: "096"
tags: [performance, youtube, clip-acquirer, video-worker]
dependencies: []
---

# Move ytBotBlocked Reset from Per-Scene to Per-Run

## Problem Statement
`ytBotBlocked` is a module-level flag that short-circuits YouTube attempts once bot detection is triggered. It is reset at line 382 in `acquireSceneClips()`, which is called once per scene.

**Problem**: If YouTube blocks the worker on scene 1, clip 2:
- Remaining clips in scene 1 correctly skip YouTube (flag = true)
- Scene 2 starts, resets flag to false, retries YouTube
- YouTube blocks again (30s wasted on timeout)
- Repeat for scenes 3-6

**Impact**: With 6 scenes and YouTube consistently blocked, up to 180 seconds wasted on doomed retries.

## Findings
- **Sources**: TypeScript Reviewer (MEDIUM #6), Performance Oracle (MEDIUM #5), Architecture Strategist (MEDIUM)
- The intent is "reset per-run" but the code resets "per-scene"
- Module-level mutable state is also a concurrency risk if worker ever processes jobs in parallel

## Proposed Solution

1. Export a `resetYtBotBlocked()` function from `clip-acquirer.ts`
2. Call it once in `processJob()` in `server.ts` (before the scene loop)
3. Remove the reset from `acquireSceneClips()`

```typescript
// clip-acquirer.ts
export function resetYtBotBlocked(): void {
  ytBotBlocked = false;
}

// server.ts — in processJob(), before scene loop
resetYtBotBlocked();
```

## Acceptance Criteria
- [ ] `ytBotBlocked` reset once per job, not per scene
- [ ] If YouTube blocks on scene 1, scenes 2-6 skip YouTube immediately
- [ ] Flag still resets between different video generation runs
- [ ] Build passes

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-24 | Created | From TS reviewer + performance oracle + architecture |
