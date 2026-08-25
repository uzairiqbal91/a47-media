---
title: "BytePlus OmniHuman 429 Concurrency Error from Client-Side Timeout Race Condition"
problem_type: integration-issue
component: worker/pipeline/omnihuman.ts
symptom: "Subsequent I2V submissions receive 429 'Request Has Reached API Concurrency Limit' for hours after a client-side timeout, because BytePlus continues processing the original task server-side"
tags: [byteplus, omnihuman, i2v, timeout, 429, concurrency-limit, talking-head]
related_services: [byteplus-omnihuman-api, video-worker, i2v-generation]
severity: high
solved_date: "2026-02-27"
---

# BytePlus OmniHuman 429: Client Timeout Creates Orphaned Server-Side Task

## Symptom

All I2V generation attempts fail with:

```
BytePlus CVSubmitTask failed: 429 - Request Has Reached API Concurrency Limit, Please Try Later
```

The error occurs **immediately on the first submission attempt** (not after a retry), and persists for hours. The video worker falls back to T2I + Ken Burns for all scenes.

**Example log sequence:**

```
[16:23:36] INFO  OmniHuman: Submitting task
[16:23:40] INFO  OmniHuman: Task created  taskId: "13938990486284155680"
[16:26:42] WARN  OmniHuman: Failed, retrying  error: "OmniHuman task timed out after 180000ms (36 polls)"
[16:26:47] WARN  OmniHuman: Failed, retrying  error: "BytePlus CVSubmitTask failed: 429 ..."
[16:33:35] WARN  OmniHuman: Failed, retrying  error: "BytePlus CVSubmitTask failed: 429 ..."
...
[01:22:43] INFO  OmniHuman: Task completed   ← 9 hours later
```

## Root Cause

**Category:** External API rate limiting caused by client-side timeout mismatch with server-side task lifecycle.

BytePlus OmniHuman enforces a strict **1 concurrent request limit per account**, enforced on their servers. Once BytePlus accepts a task, it occupies the account's slot until BytePlus marks it terminal (completed, failed, or expired) — **regardless of whether the client is still polling**.

The worker's 180s (3-minute) client-side timeout is far shorter than BytePlus's actual processing time, which can reach **9+ hours** for long audio clips. When the client times out, it:

1. Stops polling ✓
2. Releases its in-memory concurrency mutex ✓ *(mutex was working correctly)*
3. Falls back to T2I + Ken Burns ✓

But the BytePlus task remains active in their system, consuming the concurrency slot. All subsequent submissions receive 429 until BytePlus finishes that task.

**Core mismatch:** The client assumed a local timeout freed the concurrency slot. BytePlus's model is: the slot is free only when BytePlus's task reaches a terminal state.

## Step-by-Step Investigation

**1. Check the error pattern from PM2 logs:**

```bash
pm2 logs a47-video-worker --lines 200 --nostream | grep -E "(OmniHuman|CVSubmitTask|429)"
```

Key signal: if the 429 appears on the *first* submission attempt (no prior timeout), an orphaned task is blocking.

**2. Rule out the in-memory lock:**

The async mutex (`pendingLock` in `omnihuman.ts`) releases in a `finally` block — it always releases even on timeout exceptions. If the mutex were stuck, the error would come from local code, not the BytePlus API.

**3. Extract the orphaned task ID from logs:**

```bash
pm2 logs a47-video-worker --lines 300 --nostream | grep -A2 "Task created" | grep "taskId"
# → taskId: "13938990486284155680"
```

**4. Confirm BytePlus concurrency model:**

BytePlus OmniHuman has no cancel endpoint. The slot frees only on task completion, failure, or server-side expiry. There is no workaround other than waiting.

**5. Identify the timeline:**

In this incident:
- `16:23:40` — Task submitted and accepted by BytePlus
- `16:26:42` — Client timed out after 180s (36 polls × 5s)
- `16:26:47–16:33:40` — New submissions immediately rejected with 429
- `01:22:43` — BytePlus task finally completed (~**9 hours** after submission)

## Working Solution

**File:** `worker/pipeline/omnihuman.ts`, line 15

Increase `DEFAULT_TIMEOUT_MS` from 180,000ms (3 min) to 600,000ms (10 min):

```typescript
// BEFORE — 3-minute timeout caused client to abandon tasks BytePlus was still processing
const DEFAULT_POLL_INTERVAL_MS = 5_000;
const DEFAULT_TIMEOUT_MS = 180_000;
const RETRY_DELAY_MS = 5_000;

// AFTER — 10-minute timeout gives BytePlus more time to complete before client gives up
const DEFAULT_POLL_INTERVAL_MS = 5_000;
const DEFAULT_TIMEOUT_MS = 600_000; // 10 minutes (increased from 3min to prevent orphaned tasks)
const RETRY_DELAY_MS = 5_000;
```

**Why this helps:** Tasks that previously timed out at 3 minutes now have a 10-minute window. If BytePlus completes within that window, the slot is freed before the next run's submission attempt. Tasks exceeding 10 minutes still fall back to T2I + Ken Burns.

**What this does not fully solve:** Audio clips requiring more than 10 minutes of BytePlus processing (e.g., very long segments) will still create orphaned tasks. The complete solution requires durable task ID persistence (see Long-Term Fixes below).

## Prevention Strategies

### Immediate (Already Applied)
- Increased `DEFAULT_TIMEOUT_MS` to 600,000ms — covers most common cases

### Architecture Improvements

**1. Persist task ID to Supabase immediately after submission**

Write the BytePlus task ID to a `byteplus_tasks` table before polling begins. On worker startup, query any non-terminal task IDs and resume polling them before accepting new work. This eliminates orphaned tasks from worker restarts.

**2. Detect 429 on submission → wait-and-retry with exponential backoff**

When a 429 is received, instead of immediately falling back to T2I, wait and retry: start at 60s, double each attempt, cap at 30 minutes, up to 5 retries. This handles cases where the previous task is near completion.

**3. Distinguish timeout from failure in logs**

On a polling timeout, emit a structured WARNING with `ORPHANED_TASK_SUSPECTED` and the task ID:

```
WARN  OmniHuman: Polling timeout — BytePlus task may still be running
      taskId: "13938990486284155680"
      runId: "..."
      elapsedMs: 600000
      recommendation: "Wait before submitting new I2V task"
```

**4. Alert on T2I fallback**

Every T2I fallback is a signal that I2V failed (possibly due to an orphaned task). Log a structured event to Supabase and/or send a Slack/webhook alert.

### Never Do This
- Do not treat a local polling timeout as equivalent to a BytePlus task completion
- Do not submit a new I2V task immediately after a timeout without checking concurrency

## Monitoring Suggestions

- **I2V success rate** — track ratio of `OmniHuman: Task completed` vs T2I fallbacks per hour. A sudden fallback spike indicates an orphaned task.
- **Orphaned task detector** — alert if any `byteplus_tasks` row has been in non-terminal status for >10 hours (slot is permanently lost for the session).
- **Poll exit reasons** — log structured events on every polling loop exit: `reason: completed | failed | timed_out_locally | cancelled`.

## Key Lesson

The client-side timeout and the server-side task lifetime are completely independent. Any architecture that treats a local polling timeout as equivalent to task completion will inevitably create orphaned concurrency slots that block all subsequent submissions for the duration of the server-side task.

## Related Documentation

- [A/V sync drift fix](./av-sync-drift-ffmpeg-whisper-timing.md) — timing orchestrator for presenter clips
- [FFmpeg -shortest flag unreliable](../runtime-errors/ffmpeg-shortest-flag-unreliable-video-duration.md) — duration trim fixes in scene-processor
- [HeyGen polling false timeout](../ui-bugs/heygen-polling-false-timeout-error.md) — similar polling timeout pattern (HeyGen API)
- [OmniHuman upgrade plan](../../plans/2026-02-25-feat-omnihuman-lip-sync-upgrade-plan.md) — original BytePlus integration design
