---
title: BytePlus OmniHuman 429 Concurrency Limit — Timeout & Orphaned Task Retry Loop
category: integration-issues
tags:
  - byteplus
  - omnihuman
  - 429-concurrency
  - retry-backoff
  - timeout-configuration
  - video-pipeline
  - deployment-mismatch
module: Video Worker Pipeline
symptom: "HTTP 429 'Request Has Reached API Concurrency Limit' during OmniHuman avatar generation; immediate retry loop prevents recovery"
root_cause: "VPS deployment missing omnihuman.ts timeout fix (3min vs 10min); orphaned tasks from timeout + immediate retry created blocking 429 cycle"
date: 2026-02-27
---

# BytePlus OmniHuman 429 Concurrency Limit — Timeout & Orphaned Task Retry Loop

## Context

The A47 Video Worker Pipeline runs on VPS `72.62.254.27:3100` (PM2 managed, Node.js). It generates AI presenter videos using the BytePlus OmniHuman 1.5 API for audio-driven talking head clips. BytePlus enforces a hard limit of **1 concurrent OmniHuman request per account** — any second request returns HTTP 429.

**File**: `worker/pipeline/omnihuman.ts`

## Symptom

During video generation, the pipeline failed with:

```
BytePlus CVSubmitTask failed: 429 - Request Has Reached API Concurrency Limit
```

The error repeated on every retry, creating a blocking cycle that prevented any video from completing.

## Investigation Steps

1. **Checked VPS logs**: Scene 2 OmniHuman task submitted at 09:56:59, timed out after 180,000ms (3 minutes)
2. **Identified orphaned task**: BytePlus was still processing the task after the client-side timeout — the task occupied the single concurrency slot
3. **Retry created 429 loop**: The code retried after only 5 seconds, but the orphaned task was still running on BytePlus, so every retry got 429
4. **Discovered deployment gap**: The local codebase already had a 10-minute timeout (`DEFAULT_TIMEOUT_MS = 600_000`), but `omnihuman.ts` wasn't included in the multi-file SCP deployment — VPS was running the old 3-minute timeout
5. **First fix deployed**: SCP'd `omnihuman.ts` to VPS, rebuilt, PM2 restarted — still hit 429 on next run because PM2 restarted while a task submitted under old code was still running on BytePlus
6. **Enhanced retry logic**: Increased retries from 1 to 3, added 429-specific escalating backoff (60s/90s/120s) to give orphaned tasks time to finish

## Root Cause

Three compounding factors:

1. **Timeout too short**: VPS had `DEFAULT_TIMEOUT_MS = 180_000` (3 minutes), but OmniHuman tasks typically take 5-8 minutes. Client abandoned the task, but BytePlus continued processing.
2. **Naive retry delay**: 5-second retry (`RETRY_DELAY_MS = 5_000`) is nowhere near enough time for BytePlus to finish a task that was already running for 3+ minutes.
3. **Deployment oversight**: Only 3 pipeline files were SCP'd during a multi-file deployment — `omnihuman.ts` (which had the timeout fix) was left behind.

## Solution

Three coordinated changes in `worker/pipeline/omnihuman.ts`:

### 1. Increase timeout from 3 minutes to 10 minutes

```typescript
// BEFORE
const DEFAULT_TIMEOUT_MS = 180_000; // 3 minutes

// AFTER
const DEFAULT_TIMEOUT_MS = 600_000; // 10 minutes (prevents orphaned tasks)
```

This is the primary fix. If the client waits long enough for BytePlus to actually finish, the task never becomes orphaned.

### 2. Increase default retries from 1 to 3

```typescript
// BEFORE
const maxRetries = options?.maxRetries ?? 1;

// AFTER
const maxRetries = options?.maxRetries ?? 3;
```

Three retries cover the full escalating backoff window (60s + 90s + 120s = 4.5 minutes total wait).

### 3. 429-specific escalating backoff

The `generateOmniHuman` function passes `maxRetries` twice — as the countdown (`retriesLeft`) and as the fixed total (`totalRetries`) — so `attemptGeneration` can calculate the attempt number for escalating delay:

```typescript
export async function generateOmniHuman(
  params: OmniHumanParams,
  options?: OmniHumanOptions,
): Promise<OmniHumanResult> {
  const maxRetries = options?.maxRetries ?? 3;
  const pollIntervalMs = options?.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const lock = acquireLock();
  await lock.ready;

  try {
    return await attemptGeneration(params, pollIntervalMs, timeoutMs, maxRetries, maxRetries);
    //                                                                 ^^^^^^^^   ^^^^^^^^^^
    //                                                                 countdown   fixed total
  } finally {
    lock.release();
  }
}

async function attemptGeneration(
  params: OmniHumanParams,
  pollIntervalMs: number,
  timeoutMs: number,
  retriesLeft: number,
  totalRetries: number,  // new parameter for escalating calculation
): Promise<OmniHumanResult> {
  const start = Date.now();

  try {
    const taskId = await submitTask(params);
    const videoUrl = await pollResult(taskId, pollIntervalMs, timeoutMs);
    return { taskId, videoUrl, elapsedMs: Date.now() - start };
  } catch (error) {
    if (retriesLeft > 0) {
      const errMsg = (error as Error).message;
      // 429 means previous task still running on BytePlus — escalating backoff
      const is429 = errMsg.includes('429');
      // 429 backoff: 60s -> 90s -> 120s (gives orphaned tasks time to finish)
      const attemptNum = totalRetries - retriesLeft; // 0, 1, 2...
      const delay = is429 ? 60_000 + (attemptNum * 30_000) : RETRY_DELAY_MS;

      logger.warn(
        { error: errMsg, retriesLeft, delayMs: delay, is429 },
        'OmniHuman: Failed, retrying after delay',
      );
      await new Promise((r) => setTimeout(r, delay));
      return attemptGeneration(params, pollIntervalMs, timeoutMs, retriesLeft - 1, totalRetries);
    }
    throw error;
  }
}
```

**429 backoff schedule**:
- Retry 0 (first retry): wait 60 seconds
- Retry 1 (second retry): wait 90 seconds
- Retry 2 (third retry): wait 120 seconds

Non-429 errors use the standard 5-second `RETRY_DELAY_MS` for quick recovery from transient network issues.

### Supporting: In-process concurrency mutex

The file already had an async mutex to prevent the worker's own parallel scene processing from submitting multiple requests simultaneously:

```typescript
let pendingLock: Promise<void> = Promise.resolve();

function acquireLock(): { release: () => void; ready: Promise<void> } {
  let release: () => void;
  const next = new Promise<void>((resolve) => { release = resolve; });
  const ready = pendingLock;
  pendingLock = next;
  return { release: release!, ready };
}
```

This prevents intra-process 429s but does not protect against cross-run orphaned tasks (which is what the timeout + backoff fixes address).

## What Didn't Work

| Attempt | Why It Failed |
|---------|---------------|
| Immediate retry (5s delay) | BytePlus task runs 5-8 minutes — 5 seconds is nowhere near enough |
| Single retry (maxRetries=1) | One retry often not enough if orphaned task runs long |
| Deploying the fix without deploying `omnihuman.ts` | VPS still had old 3-minute timeout — root cause unchanged |
| PM2 restart while job running | The already-queued job was submitted with old code; restarting didn't retroactively fix the orphaned BytePlus task |

## Prevention

### Deployment
- **Always deploy entire `dist/`** — never SCP individual files from scattered locations. Run `npm run build` locally, then SCP the complete `dist/` directory.
- Alternatively, use a deploy script that copies all pipeline files atomically and verifies file timestamps on VPS.

### API Concurrency
- **Timeout rule**: For single-concurrency APIs, set timeout to **at least 1.5x the worst-case task duration**. Document the measurement in a code comment.
- **429-specific backoff**: Match backoff delays to expected task completion time, not generic retry intervals.
- **Log configuration on startup**: Log timeout values, concurrency limits, and retry settings at worker startup to catch stale configurations.

### Monitoring
- Track OmniHuman task duration distribution to detect API degradation.
- Alert on consecutive 429 errors (>3 in a window).

## Related Documentation

- `docs/solutions/runtime-errors/ffmpeg-shortest-flag-unreliable-video-duration.md` — Similar pattern: external tool behaving unexpectedly, solved with explicit control instead of relying on tool defaults
- `docs/solutions/integration-issues/av-sync-drift-ffmpeg-whisper-timing.md` — Centralized state management for multi-step pipeline (timing orchestrator pattern)
- `docs/solutions/integration-issues/clip-acquisition-youtube-bot-pexels-schema-fixes.md` — Fast-fail module flag pattern for rate-limited/blocked APIs

## Key Takeaway

When working with single-concurrency external APIs: **the client-side timeout must exceed the server-side task duration**. If the client gives up before the server finishes, the orphaned task blocks all subsequent requests until it completes. Pair this with error-specific backoff delays that match the expected task duration, not generic retry intervals.
