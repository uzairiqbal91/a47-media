---
title: "DashScope CDN URL Expiry — Reupload Retry Recovery via Fresh Job Poll"
type: fix
status: solved
date: 2026-04-08
category: integration-issues
component: ai-videos
tags: [dashscope, wan2.7, cdn-expiry, reupload-cron, job-polling]
severity: medium
---

# DashScope CDN URL Expiry — Reupload Retry Recovery via Fresh Job Poll

## Problem

Videos completed on DashScope (Wan 2.7) got stuck with `reupload_status='failed'` permanently. The reupload cron had no recovery path for DashScope videos — once a CDN URL expired (24h TTL) and the initial reupload failed, the video was lost despite being successfully generated on DashScope's servers.

6 videos affected (5 from one user on Apr 4-5, 1 Seedance from another user). Root cause: reupload cron wasn't reliably running in early Apr 4-5 when these videos completed.

## Investigation

- Queried `ai_video_generations` for all `reupload_status='failed'` rows
- Found 6 total across all users (not widespread)
- 966 videos had permanent Supabase URLs (healthy)
- 34 had CDN URLs pending reupload (normal queue)
- 0 stuck jobs
- Key insight: DashScope async tasks retain results for days — `pollWanJob()` can return fresh signed URLs long after original completion

## Root Cause

The reupload cron only handled the happy path (pending → uploading → completed) and had a 12h expiry cutoff that moved old pending items to `failed`. Once failed, there was no retry mechanism. DashScope videos were treated identically to BytePlus videos, but DashScope uniquely supports re-polling for fresh URLs via `external_task_id`.

## Solution

Added a retry block at the end of the reupload cron (`src/app/api/cron/ai-video-reupload/route.ts`) that:

1. Queries failed DashScope videos completed within last 7 days
2. Limits to 2 per cron cycle (conservative — avoids rate limits)
3. Re-polls DashScope for fresh signed URL via `pollWanJob(external_task_id)`
4. Downloads and reuploads to Supabase on success
5. Updates DB with permanent URL

### Key Code

```typescript
// Retry failed DashScope reuploads — re-poll for fresh signed URL
const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
const { data: failedDashscope } = await serviceClient
  .from('ai_video_generations')
  .select('id, publisher_id, external_task_id, credit_cost')
  .eq('provider', 'dashscope')
  .eq('reupload_status', 'failed')
  .eq('status', 'completed')
  .not('external_task_id', 'is', null)
  .gt('completed_at', sevenDaysAgo)
  .limit(2)

for (const row of failedDashscope) {
  const pollResult = await pollWanJob(row.external_task_id!)
  if (pollResult.status !== 'completed' || !pollResult.videoUrl) continue

  const result = await downloadAndUploadVideo({
    videoUrl: pollResult.videoUrl,
    publisherId: row.publisher_id,
    rowId: row.id,
    serviceClient,
  })
  if (!result.ok) continue

  await serviceClient
    .from('ai_video_generations')
    .update({
      video_url: result.videoUrl,
      provider_video_url: pollResult.videoUrl,
      storage_path: result.storagePath,
      storage_provider: result.storageProvider,
      reupload_status: 'completed',
      reupload_completed_at: new Date().toISOString(),
    })
    .eq('id', row.id)
}
```

## Files Changed

- `src/app/api/cron/ai-video-reupload/route.ts` — Added retry block + `pollWanJob` import

## Prevention Strategies

1. **Monitor cron heartbeat**: Alert if reupload cron hasn't run in >45 minutes
2. **DashScope-specific**: Always store `external_task_id` — it's the recovery key
3. **7-day retry window**: DashScope tasks return fresh URLs for days; the 7-day cutoff is conservative but safe
4. **2 per cycle limit**: Prevents cron from spending all 120s on retries instead of fresh reuploads

## Cross-References

- [Immediate CDN Video Serve](../performance-issues/ai-video-immediate-cdn-serve-background-reupload.md) — Original CDN serve + background reupload architecture
- [CDN immediate serve](../performance-issues/ai-video-immediate-cdn-serve-background-reupload.md) — design and production test data
- [BytePlus Queue Management](../integration-issues/byteplus-queue-buffer-concurrent-limit-management.md) — Queue system context
- [Webhook + Polling Race Condition](../integration-issues/byteplus-webhook-polling-race-condition-cas-idempotency.md) — CAS pattern used in reupload
- PR #172 (`feat/wan27-multi-model-video`)
