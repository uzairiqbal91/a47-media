---
title: Video Generation Blocked by Stale Processing Jobs (Worker reportError Missing status Update)
date: 2026-02-26
category: logic-errors
severity: critical
component: video-pipeline
tags:
  - video-generation
  - database-state
  - concurrency-control
  - progress-reporting
  - worker
related_files:
  - src/app/api/runs/[id]/content/route.ts
  - worker/progress-reporter.ts
  - worker/server.ts
symptoms:
  - HTTP 429 "Max concurrent generations reached" on all new content requests
  - 3/3 concurrency slots consumed despite no active jobs
  - Database shows rows with status='processing' but video_status='failed'
root_cause: reportError() in progress-reporter.ts updated video_status to 'failed' but did not update main status column, leaving failed jobs counted in concurrency check
---

# Video Generation Blocked by Stale Processing Jobs

## Symptom

User attempts to generate video content and receives:

```
POST /api/runs/[id]/content → 429 (Too Many Requests)
Error: Max concurrent generations reached. Please wait for current jobs to finish.
```

No video jobs are actually running. The error persists indefinitely.

## Investigation

Querying `content_outputs` revealed 3 rows with mismatched statuses:

```sql
SELECT id, status, video_status, video_stage
FROM content_outputs
WHERE status = 'processing';
```

| status | video_status | video_stage |
|--------|-------------|-------------|
| processing | failed | BytePlus CVSubmitTask failed: 429 |
| processing | failed | BytePlus CVSubmitTask failed: 500 |
| processing | failed | OmniHuman task timed out after 180000ms |

The VPS worker had correctly detected failures and updated `video_status` to `'failed'`, but the main `status` column remained `'processing'`.

## Root Cause

In `worker/progress-reporter.ts`, `reportCompletion()` and `reportError()` had an asymmetry:

**`reportCompletion` — correctly updates both columns:**
```typescript
await updateContentOutput(update.contentOutputId, {
  video_status: 'completed',
  video_progress: 100,
  video_stage: 'Complete',
  status: 'completed',  // ✅ present
});
```

**`reportError` — only updates video_status:**
```typescript
await updateContentOutput(update.contentOutputId, {
  video_status: 'failed',
  video_stage: update.error,
  // status: 'failed'  ← MISSING
});
```

The concurrency check in `src/app/api/runs/[id]/content/route.ts` counts rows where `status = 'processing'`:

```typescript
const { count: activeCount } = await serviceClient
  .from('content_outputs')
  .select('*, runs!inner(publisher_id)', { count: 'exact', head: true })
  .eq('runs.publisher_id', run.publisher_id)
  .eq('status', 'processing')

if (activeCount !== null && activeCount >= 3) {
  return NextResponse.json(
    { error: 'Max concurrent generations reached.' },
    { status: 429 }
  )
}
```

Since failed jobs kept `status = 'processing'`, they permanently consumed concurrency slots (max 3 per publisher).

## Solution

### 1. Fix reportError (`worker/progress-reporter.ts`)

Added `status: 'failed'` to match `reportCompletion` pattern:

```typescript
export async function reportError(update: ErrorUpdate): Promise<void> {
  await updateContentOutput(update.contentOutputId, {
    video_status: 'failed',
    video_stage: update.error,
    status: 'failed',  // ← Added
  });

  await updateRun(update.runId, {
    status: 'failed',
  });
}
```

### 2. Safety net: auto-cleanup (`content/route.ts`)

Added automatic cleanup of stale processing rows before the concurrency check:

```typescript
const thirtyMinutesAgo = new Date(Date.now() - 30 * 60 * 1000).toISOString()
await serviceClient
  .from('content_outputs')
  .update({ status: 'failed', video_status: 'failed', video_stage: 'Timed out (auto-cleaned)' })
  .eq('status', 'processing')
  .lt('created_at', thirtyMinutesAgo)
```

This ensures that even if the worker crashes without updating status, the concurrency counter self-heals within 30 minutes.

### 3. Database cleanup (one-time)

Manually cleaned the 3 stuck rows:

```sql
UPDATE content_outputs
SET status = 'failed'
WHERE status = 'processing'
  AND video_status = 'failed';
```

## Prevention

### Dual-column status rule

When a table has both `status` and `video_status`, terminal state updates (completed/failed) must always set both columns. Intermediate progress updates can update `video_status` alone (e.g., stage changes like "generating B-roll"), but any transition to a final state must include the main `status` column.

### Monitoring query

Run periodically to detect mismatched rows:

```sql
SELECT id, status, video_status, video_stage, created_at
FROM content_outputs
WHERE status = 'processing'
  AND video_status IN ('failed', 'completed');
```

Expected result: 0 rows. Any result indicates a bug.

## Deployment Note

The `worker/progress-reporter.ts` fix must be deployed to the VPS (rebuild + restart PM2). The content route auto-cleanup deploys to Vercel automatically on push to `main`.

## Related

- [FFmpeg -shortest flag unreliable video duration](../runtime-errors/ffmpeg-shortest-flag-unreliable-video-duration.md)
- [A/V sync drift FFmpeg whisper timing](../integration-issues/av-sync-drift-ffmpeg-whisper-timing.md)
- CLAUDE.md gotcha: "Stale `processing` rows (from crashed jobs) block new generations — fix by updating to `failed` status in Supabase"
