# Video Worker Scalability: Concurrent Jobs on KVM2

## Context

The video worker (`72.62.254.27:3100`, PM2-managed) currently processes **1 job at a time**. With 10 users submitting videos, the last person waits ~100 minutes. The goal is to enable 2-3 concurrent jobs on the Hostinger KVM2 VPS (2 vCPU, 8 GB RAM, 100 GB NVMe).

## Current Architecture — Why It Can't Do Parallel Jobs

### 1. Hardcoded Sequential Queue (`server.ts:26-28`)
```typescript
let currentJob: WorkerJob | null = null;
let jobQueue: WorkerJob[] = [];
```
`processNextJob()` at line 398 checks `if (currentJob)` — only starts next job when current finishes. **Max throughput: ~4-6 videos/hour.**

### 2. No Queue Library
`package.json` has zero concurrency/queue dependencies — no Bull, BullMQ, p-queue, Redis client, or worker threads.

### 3. Remotion File Collision Bug (Critical)
All 3 render functions (`renderOverlays`, `renderTextCards`, `renderMasterOverlays`) in `remotion/render.ts` use a **shared** `.public-tmp` directory with hardcoded filename `source-video.mp4`. If 2 jobs render simultaneously, they **overwrite each other's source video**. This is a showstopper for any parallelism.

### 4. Resource Saturation Per Job
Per job at peak:
- **RAM**: ~600-1700 MB (Chromium headless for Remotion is the big one)
- **CPU**: Remotion `renderMedia()` uses ALL cores by default (no `concurrency` option set)
- **FFmpeg**: Also multi-threaded (libx264 uses 4-8 cores)

### 5. DashScope API Limits
No global rate limiter on DashScope calls. Multiple concurrent jobs could trigger mass 429 errors.

### 6. In-Memory Queue = No Persistence
If PM2 restarts the worker, all queued jobs are **lost**. No retry, no dead-letter queue.

---

## Key Insight: I/O-Bound vs CPU-Bound

A single video job takes ~8-15 minutes, but the breakdown is:
- **~80% waiting on DashScope APIs** (TTS, I2V polling, T2I) — zero CPU, zero RAM
- **~15% FFmpeg** (Ken Burns, concat) — moderate CPU, ~50-100 MB RAM
- **~5% Remotion render** — ALL CPU, ~500-1500 MB RAM (Chromium headless)

**Strategy**: Run 2-3 jobs concurrently (they overlap on I/O wait time), but serialize the Remotion render step behind a mutex so only 1 Chromium instance runs at a time. This roughly **doubles throughput** without overloading 2 cores.

---

## Realistic Concurrency Targets by VPS Tier

| VPS Specs | Safe Concurrency | Notes |
|-----------|------------------|-------|
| KVM2: 2 cores / 8 GB RAM | **2 jobs** (maybe 3) | Current VPS — I/O overlap + Remotion mutex |
| KVM4: 4 cores / 16 GB RAM | **3-4 jobs** | Sweet spot for single VPS |
| KVM8: 8 cores / 32 GB RAM | **4-5 jobs** | Diminishing returns from I/O contention |
| 10 parallel jobs | **Multiple VPS** | Need horizontal scaling with shared Redis queue |

---

## Changes Required

### 1. Fix Remotion File Collision (Critical Bug)
**File**: `worker/remotion/render.ts`

All 3 render functions use a shared `.public-tmp` dir with hardcoded `source-video.mp4`. Parallel jobs would overwrite each other.

**Fix**: Accept `workDir` parameter, create per-job public directory.
```typescript
// Before (all jobs share one dir):
const publicDir = path.resolve(path.dirname(entryPoint), '.public-tmp');
const videoFilename = 'source-video.mp4';

// After (per-job isolation):
renderOverlays(config, outputPath, onProgress, workDir)
  // publicDir = `{workDir}/.remotion-public/`
  // videoFilename = `source-{crypto.randomUUID().slice(0,8)}.mp4`
```

Affects: `renderOverlays()`, `renderTextCards()`, `renderMasterOverlays()` — all 3 functions, same pattern.

Also update `server.ts` to pass `workDir` when calling these render functions.

### 2. Add Remotion Render Mutex
**File**: `worker/server.ts` (new shared mutex)

Only 1 Remotion render at a time (the CPU/RAM bottleneck). Other jobs continue their DashScope API calls while waiting for their turn.

```bash
npm install async-mutex
```

```typescript
import { Mutex } from 'async-mutex';
const remotionMutex = new Mutex();

// In processJob(), wrap the Remotion render call:
const overlayOutput = await remotionMutex.runExclusive(() =>
  renderMasterOverlays(masterConfig, overlayOutputPath, onProgress, workDir)
);
```

**Also** set Remotion `concurrency: 1` (Chromium workers) in all `renderMedia()` calls to limit RAM on 2-core machine:
```typescript
await renderMedia({
  ...existingOptions,
  concurrency: 1,  // Only 1 Chromium worker (default = os.cpus().length)
});
```

### 3. Replace Sequential Queue with p-queue
**File**: `worker/server.ts`

```bash
npm install p-queue
```

Replace the entire `currentJob` / `jobQueue[]` / `processNextJob()` pattern:

```typescript
// Before:
let currentJob: WorkerJob | null = null;
let jobQueue: WorkerJob[] = [];
function processNextJob(): void {
  if (currentJob || jobQueue.length === 0) return;
  const next = jobQueue.shift()!;
  processJob(next);
}

// After:
import PQueue from 'p-queue';
const MAX_CONCURRENT = Number(process.env.MAX_CONCURRENT_JOBS) || 2;
const jobQueue = new PQueue({ concurrency: MAX_CONCURRENT });

// In POST /jobs handler:
jobQueue.add(() => processJob(job));
res.json({ queued: true, pending: jobQueue.pending, size: jobQueue.size });
```

p-queue handles concurrency automatically — no manual `currentJob` tracking needed.

### 4. Add DashScope API Rate Limiter
**File**: `worker/pipeline/dashscope-client.ts`

```bash
npm install p-limit
```

Add a global concurrency limiter for DashScope calls to avoid 429 rate limit errors when multiple jobs hit the API simultaneously:

```typescript
import pLimit from 'p-limit';
const dashscopeLimit = pLimit(4); // Max 4 simultaneous DashScope requests across all jobs

// Wrap all API calls:
async submitTask(params) {
  return dashscopeLimit(() => this._submitTask(params));
}
```

### 5. Upgrade Health Endpoint
**File**: `worker/server.ts`

Add memory usage and active job count to `/health`:
```typescript
app.get('/health', (_req, res) => {
  const mem = process.memoryUsage();
  res.json({
    status: 'ok',
    activeJobs: jobQueue.pending,
    queuedJobs: jobQueue.size,
    maxConcurrency: MAX_CONCURRENT,
    memoryMB: Math.round(mem.rss / 1024 / 1024),
    heapUsedMB: Math.round(mem.heapUsed / 1024 / 1024),
  });
});
```

---

## Files to Modify

| File | Change |
|------|--------|
| `worker/package.json` | Add `p-queue`, `p-limit`, `async-mutex` |
| `worker/server.ts` | Replace queue logic with p-queue, add remotion mutex, upgrade /health, pass workDir to renders |
| `worker/remotion/render.ts` | Accept `workDir` param, per-job public dir, add `concurrency: 1` to `renderMedia()` |
| `worker/scene-processor.ts` | Pass `workDir` through to any render calls (if applicable) |

---

## Expected Impact

| Metric | Before | After (concurrency=2) |
|--------|--------|----------------------|
| **Concurrent jobs** | 1 | 2 (configurable to 3) |
| **Throughput** | ~4-6 videos/hr | ~8-10 videos/hr |
| **10-user queue wait** | ~100 min for last | ~50 min for last |
| **Peak RAM** | ~1.5 GB | ~3-4 GB (safe on 8 GB) |
| **Peak CPU** | 100% during render | Same (mutex serializes renders) |

---

## Verification Steps

1. **Deploy to VPS** — scp files, `npm install && npm run build && cp -r worker/remotion dist/ && pm2 restart a47-video-worker`
2. **Submit 2 jobs simultaneously** — both should start processing (visible in logs)
3. **Monitor with htop** — verify RAM stays under ~5 GB, CPU spikes only during Remotion
4. **Check /health endpoint** — should show `activeJobs: 2`
5. **Verify outputs** — both videos render correctly (no corruption from file collisions)
6. **Stress test 3 jobs** — if stable, increase `MAX_CONCURRENT_JOBS` to 3

---

## Future: Scaling Beyond Single VPS

If you eventually need 10 truly parallel jobs:
- **Upgrade VPS**: KVM4 (4 vCPU / 16 GB) → concurrency 3-4
- **Horizontal scaling**: Add BullMQ + Redis + second VPS pulling from shared queue
- **Job persistence**: BullMQ stores jobs in Redis — survives restarts, auto-retries failures
- **Separate API from worker**: One server accepts jobs into Redis, N workers pull and process
- But for now, **2-3 concurrent on KVM2 is the practical ceiling**
