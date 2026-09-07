---
title: "Immediate CDN Video Serve with Background Reupload"
category: performance-issues
tags: [ai-video, byteplus, cdn, reupload, queue, cron, cas, url-pinning]
module: AI Videos
symptom: "20-60s delay after BytePlus generation completes before user sees video; queue slots held during download+reupload"
root_cause: "Synchronous download from CDN + reupload to Supabase blocked the completion path and held global queue slots via 'downloading' status"
date: 2026-03-24
---

# Immediate CDN Video Serve with Background Reupload

## Problem

After BytePlus video generation completed, users waited **20-60 seconds** while the system:
1. Downloaded the video from BytePlus CDN (~5-15s)
2. Uploaded it to Supabase storage (~15-45s)
3. Only then marked `status = 'completed'`

Worse, the `downloading` status **held a global queue slot** during this entire transfer. Slot counting has since moved out of that file; it now lives in `src/lib/ai/provider-concurrency.ts:69-71` (`countActiveByProvider`). At the time it read:

```typescript
.in('status', ['processing', 'downloading'])  // downloading counted as active slot
```

With the BytePlus cap then at 10 (`MAX_GLOBAL_CONCURRENT_JOBS`, since applied **per provider** via `getProviderConcurrencyCap`, `src/lib/ai/provider-concurrency.ts:50-57` — it is no longer one global limit), 1-2 slots were permanently consumed by file transfers under normal load. Under hackathon stress (600 videos), up to 4-5 slots wasted at peak — directly reducing generation throughput by 10-40%.

## Root Cause

The old completion flow was fully synchronous:

```
BytePlus: succeeded
  → CAS: processing → downloading      (slot occupied)
  → fetch(videoUrl)                     (5-15s network I/O)
  → supabase.storage.upload(buffer)     (15-45s)
  → UPDATE status='completed'           (slot freed only NOW)
  → drainPendingJobs()
```

The download+reupload was **not part of the user-facing value** (the video was already ready on BytePlus CDN), yet it blocked both the user experience and the queue.

## Solution: Two-Phase URL Serving

### Phase 1 — Immediate CDN serve (< 1s)

On generation success, mark the row `completed` immediately with the BytePlus CDN URL. User sees video right away.

**`src/lib/storage/handle-video-completion.ts`** (new shared handler):

```typescript
export async function handleVideoCompletion(
  serviceClient: SupabaseClient,
  row: CompletionRow,
  videoUrl: string,
  completedVia: 'webhook' | 'poll'
): Promise<VideoCompletionResult> {
  if (!isAllowedVideoUrl(videoUrl)) {
    // SSRF check + refund credits
    return { success: false, reason: 'SSRF check failed', retryable: false }
  }

  const { data: updated } = await serviceClient
    .from('ai_video_generations')
    .update({
      status: 'completed',
      video_url: videoUrl,           // CDN URL — user sees this immediately
      provider_video_url: videoUrl,  // Permanent record, never overwritten
      reupload_status: 'pending',    // Signals cron to pick it up
      completed_at: new Date().toISOString(),
      completed_via: completedVia,
    })
    .eq('id', row.id)
    .eq('status', 'downloading')     // CAS guard
    .select('id')
    .maybeSingle()

  if (!updated) {
    return { success: false, reason: 'Already completed by another handler', retryable: false }
  }
  return { success: true, videoUrl, source: 'cdn' }
}
```

### Phase 2 — Background reupload (cron, deferred)

**`src/app/api/cron/ai-video-reupload/route.ts`** runs every 60s via Vercel Cron. It processed one video per invocation when this was written; it now drains a batch under a 90s time budget (`maxDuration = 120`) plus a second pass that retries `failed` rows.

- CAS claim: `pending → uploading` (prevents double-processing)
- Downloads from CDN, uploads to Supabase
- Swaps `video_url` to the permanent storage URL and records `storage_provider` — Supabase or TOS, per `VIDEO_STORAGE_PROVIDER` (`src/lib/storage/upload-video.ts:11-13`); it is no longer always Supabase
- Stale cleanup: rows stuck in `uploading` >10min reset to `pending`

### URL Pinning in React

When cron swaps `video_url` from CDN to Supabase, React would re-render `<video>` with new `src`, causing mid-playback restart. Both `VideoCard.tsx` and `VideoLightbox.tsx` pin the URL on mount:

```typescript
const [pinnedUrl] = useState(() => video.video_url)
```

### Database Migration

**`supabase/migrations-archive/20260324_add_reupload_columns.sql`** (since graduated into `supabase/baseline/0001_public_schema.sql`):

```sql
ALTER TABLE ai_video_generations
  ADD COLUMN provider_video_url TEXT,
  ADD COLUMN reupload_status TEXT DEFAULT NULL,
  ADD COLUMN reupload_completed_at TIMESTAMPTZ;

-- CHECK constraints enforce state machine
ALTER TABLE ai_video_generations
  ADD CONSTRAINT chk_reupload_status
  CHECK (reupload_status IS NULL OR reupload_status IN ('pending', 'uploading', 'completed', 'failed'));

-- Partial index for cron query performance
CREATE INDEX idx_ai_video_reupload_pending
  ON ai_video_generations (completed_at)
  WHERE reupload_status = 'pending';

-- Backfill existing completed rows
UPDATE ai_video_generations
  SET reupload_status = 'completed'
  WHERE status = 'completed' AND video_url IS NOT NULL AND storage_path IS NOT NULL;
```

Safe to deploy before code changes — all columns nullable, old code unaffected.

### reupload_status State Machine

```
NULL → pending → uploading → completed
                    ↓
                  failed
                    ↓
               (stale cleanup resets to pending after 10min)
```

Independent from main `status` column. A video can be `status=completed, reupload_status=pending` — fully watchable but not yet on permanent storage.

## Test Results

### Preview Deploy (Mar 24)

**Video**: `90b60751-f358-43cc-9b6f-8425c177b1b2` (Seedance 1.5, 720p, 5s)

| Event | Time (UTC) | Delta |
|-------|-----------|-------|
| Job created | 13:23:21 | — |
| CDN URL served to user | 13:24:40 | **+79s** (0s completion overhead) |
| Supabase reupload completed | 13:30:20 | +6m 59s (manual cron trigger — preview deploys don't run crons) |

### Production (Mar 25 — Post-Merge)

**Video**: `67591f83-f1be-4f4c-9061-eea0ffa9485a` (Seedance 1.5, 720p, 5s, enhanced prompt with audio)

| Event | Time (UTC) | Delta |
|-------|-----------|-------|
| Job created | 01:36:02 | — |
| CDN URL served to user | 01:38:01 | **+119s** (0s completion overhead) |
| Supabase reupload completed | 01:38:08 | **+7s** (production cron fired almost immediately) |

- `completed_via: webhook` confirmed on both tests
- `provider_video_url` preserves original CDN URL permanently
- Reupload on production was 7s (vs 7min on preview) — Vercel Cron runs reliably every 60s on production
- Longer generation time (119s vs 79s) due to more complex enhanced prompt with audio cues

**Old code**: User would have waited 119s + 20-60s = **139-179s**.
**New code**: User waits **119s** (generation time only).

### Database State Transitions

The two columns move independently, which is the whole point of the design: `status` is the queue's
business and `reupload_status` is storage's, so a slot is released while the file is still in flight.

| Stage | `status` | `video_url` | `reupload_status` |
|-------|----------|------------|-------------------|
| Submitted | `pending` → `processing` | null | null |
| Provider done (OLD code) | `downloading` for 20-60s → `completed` | permanent URL | N/A |
| Provider done (NEW code) | `completed` instantly | **CDN URL** | `pending` |
| After cron reupload (NEW) | `completed` | **permanent URL** | `completed` |

### Where the slot time actually went

The measurement that justified the change. "Holds slot?" is the column that matters — the download
and upload were never the slow part in absolute terms, they were the part that occupied a queue slot
while doing no generation work.

| Phase | OLD duration | Holds slot? | NEW duration | Holds slot? |
|---|---|---|---|---|
| Queue wait (varies) | 0-600s | No | 0-??? | No |
| Provider generation | ~60-90s | Yes (`processing`) | ~60-90s | Yes (`processing`) |
| Download from CDN | ~5-15s | Yes (`downloading`) | — | — |
| Upload to storage | ~15-45s | Yes (`downloading`) | — | — |
| CDN URL served | — | — | <1s | Yes (`downloading` → `completed`) |
| **Total slot hold** | **~80-150s** | — | **~60-91s** | — |
| Background reupload | — | — | ~20-60s | **No** (separate cron) |

## Queue Throughput Improvement

| Metric | Old | New | Improvement |
|--------|-----|-----|-------------|
| Slot hold time per video | ~80-150s | ~60-91s | **25-40% shorter** |
| Effective throughput (50 slots) | ~20-37 videos/min | ~33-50 videos/min | **35-65% more** |
| User wait after BytePlus | +20-60s | **0s** | Instant |

### 600-Video Hackathon Forecast

- **Old**: ~32 min wall time (from stress test data, 50 concurrent slots)
- **New (50 slots)**: ~20-25 min projected (**7-12 min saved**)
- **New (100 slots)**: ~10-15 min projected (**17-22 min saved**) — BytePlus increased Andre's single-account concurrency to 100 (Mar 25), potentially 200. Single ARK key, no key rotation needed. `MAX_GLOBAL_CONCURRENT_JOBS=100` on Vercel.
- **Cumulative user wait saved**: ~3.3-10 hours across 600 videos

Full results are inline above — the separate results doc was folded into this one.

## Rollback Plan

1. **Revert code** to synchronous download+upload path
2. **Run emergency script** for stuck CDN-only videos:
   ```bash
   npx tsx scripts/emergency-reupload.ts
   ```
   - Downloads from CDN if URL still valid (24h TTL)
   - Refunds credits if CDN expired
3. **Schema**: New columns are nullable and backward-compatible — can be left in place

## Prevention & Best Practices

### Key Patterns Used
- **CAS (compare-and-swap)** for idempotent webhook/poll/cron processing
- **Discriminated union** return types (`VideoCompletionResult`) for exhaustive error handling
- **useState pinning** prevents React re-renders on URL change
- **Partial index** on `reupload_status='pending'` for efficient cron queries
- **CHECK constraints** enforce valid state transitions at DB level
- **Stale cleanup** (10min timeout) prevents permanent deadlock from crashed cron

### Monitoring Checklist
- Track `reupload_status='pending'` count — should stay near 0 (if growing, cron falling behind)
- Alert on `reupload_status='failed'` count increasing
- CDN URL TTL is treated as **12h** in code (`MAX_REUPLOAD_AGE_MS`, `src/app/api/cron/ai-video-reupload/route.ts:22`); past that a pending reupload is expired to `failed` rather than retried, because the CDN URL is gone by then
- Track `provider_video_url IS NOT NULL AND reupload_status='pending' AND completed_at < now() - '1 hour'` as stuck indicator

### Key Invariant
The `reupload_status` lifecycle is **completely independent** of the queue system's `status` column. The queue only counts `processing` and `downloading` statuses. The cron only reads/writes `reupload_status`. No cross-contamination.

## Files Changed

| File | Change |
|------|--------|
| `src/lib/storage/handle-video-completion.ts` | New — shared completion logic |
| `src/app/api/webhook/byteplus-video/route.ts` | Use shared handler, maxDuration 120→30 |
| `src/app/api/ai-videos/[id]/route.ts` | Use shared handler (poll path) |
| `src/app/api/cron/ai-video-reupload/route.ts` | New — background reupload cron |
| `src/components/ai-videos/VideoCard.tsx` | URL pinning with useState |
| `src/components/ai-videos/VideoLightbox.tsx` | URL pinning with useState |
| `vercel.json` | Add cron: `* * * * *` for reupload |
| `scripts/emergency-reupload.ts` | New — rollback script |
| `supabase/migrations-archive/20260324_add_reupload_columns.sql` | New — 3 columns + constraints + index (now in the schema baseline) |

## Related Documentation

- [BytePlus Queue Buffer & Concurrent Limit Management](../integration-issues/byteplus-queue-buffer-concurrent-limit-management.md)
- [BytePlus Webhook/Polling Race Condition & CAS Idempotency](../integration-issues/byteplus-webhook-polling-race-condition-cas-idempotency.md)
- [BytePlus Key Rotation & Multi-Account Scaling](../integration-issues/byteplus-key-rotation-multi-account-scaling.md)
- [AI Video API Concurrency & Rate Limiting](../security-issues/ai-video-api-concurrency-rate-limiting.md)
