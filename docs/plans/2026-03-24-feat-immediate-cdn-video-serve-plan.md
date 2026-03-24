---
title: "feat: Serve BytePlus CDN video URL immediately, reupload in background"
type: feat
status: active
date: 2026-03-24
brainstorm: docs/brainstorms/2026-03-24-ai-video-transfer-optimization-brainstorm.md
deepened: 2026-03-24
---

# feat: Immediate CDN Video Serve with Background Reupload

## Enhancement Summary

**Deepened on:** 2026-03-24 (round 2)
**Round 1 agents:** TypeScript Reviewer, Security Sentinel, Performance Oracle, Architecture Strategist, Code Simplicity Reviewer, Data Migration Expert, Deployment Verification Agent, Solution Docs Analyzer
**Round 2 agents:** Schema Drift Detector, Data Integrity Guardian, Frontend Races Reviewer, Pattern Recognition Specialist, Solution Docs Analyzer (8 docs), Best Practices Researcher (Vercel cron), Codebase Explorer, Deployment Verification Agent

### Key Improvements from Round 1
1. **Remove feature flag** — YAGNI for hackathon; `git revert` is simpler than flag management
2. **Single-row cron processing** in Phase 1 — defer parallelization to Phase 2
3. **Memory safety**: 3 parallel 100MB downloads = 300MB → OOM on Vercel 512MB. Start with 1 per invocation.
4. **CHECK constraint required** on `reupload_status` — without it, typos cause silent cron failures
5. **Discriminated union return type** for `handleVideoCompletion()` instead of `{ ok: boolean }`

### Critical Fixes from Round 2
6. **URL pinning moved to Phase 1** — URL swap mid-playback restarts the video (demo-breaking UX). Was Phase 2, now mandatory before shipping.
7. **Fix `VideoRow.tsx` → `VideoCard.tsx`** — `VideoRow.tsx` doesn't exist. Target `VideoCard.tsx` `CompletedCard` + `VideoLightbox.tsx`.
8. **Fix `downloadAndUploadVideo` call signature** — Plan's pseudocode used positional args; actual function takes a named params object `{ videoUrl, publisherId, rowId, serviceClient }`.
9. **Fix `createServiceClient()` — must be `await`ed** — It's async; without `await`, all `.from()` calls throw at runtime.
10. **Add `.eq('status', 'downloading')` guard** to `handleVideoCompletion()` UPDATE — prevents double-write race.
11. **Add `!cronSecret` truthiness guard** — without it, `Bearer undefined` bypasses auth (verbatim P1 from existing queue cron review).
12. **Distinguish CAS error vs race loss** — `null` from `.maybeSingle()` can mean CHECK constraint violation OR race loss. Must inspect `error` object separately.
13. **Backfill must also check `storage_path IS NOT NULL`** — rows with `video_url` but no `storage_path` are broken data, not successfully reuploaded.
14. **Use `NextRequest`/`NextResponse`** — existing codebase convention, not bare `Request`/`Response`.
15. **Status CHECK constraint does NOT need updating** — confirmed by schema drift detector. New code only writes `completed` and reads `downloading`, both already in constraint.

### New Considerations from Round 2
- Vercel cron does NOT prevent overlapping invocations — CAS guard handles this, but be aware
- `maxDuration = 120` is the codebase convention (not 55); 55s may timeout on large files
- Use typed constant for intermediate `'uploading'` string to prevent ghost-status bugs
- Add `reupload_completed_at` timestamp for permanent reupload latency tracking
- DELETE handler should cancel pending reupload before deleting row to prevent orphan race
- Emergency script should parallelize (batches of 5-10) since it runs on local machine, not Vercel

---

## Test Results (2026-03-24)

**Environment:** Vercel preview deploy (`feat/immediate-cdn-video-serve` branch)
**Test video ID:** `90b60751-f358-43cc-9b6f-8425c177b1b2`
**Model:** Seedance 1.5 Pro, 720p, 5s

### Timeline

| Event | Timestamp (UTC) | Delta |
|-------|-----------------|-------|
| Job created | 13:23:21 | — |
| Video completed (CDN URL served) | 13:24:40 | +79s (generation time only) |
| Cron reupload to Supabase | 13:30:20 | +5m 40s after completion |

### Key Observations

1. **Immediate CDN serve: WORKING** — `video_url` set to BytePlus CDN URL at completion, `reupload_status` = `pending`
2. **Background reupload: WORKING** — cron swapped `video_url` to Supabase permanent URL, `reupload_status` = `completed`
3. **`provider_video_url` preserved** — original CDN URL kept as a record after reupload
4. **Webhook routed to preview** — `completed_via: webhook` confirmed our code handled it (not production)
5. **Vercel crons don't run on preview deploys** — had to trigger manually via `curl`. Will run automatically on production.
6. **CDN URL TTL:** 24h (`X-Tos-Expires=86400` in the signed URL) — confirmed sufficient

### Queue System Compatibility

Verified that `drainPendingJobs()` is unaffected:
- Queue counts active jobs by `status IN ('processing', 'downloading')` — reupload_status is independent
- `handleVideoCompletion` transitions `downloading → completed` (frees a slot), then `drainPendingJobs` fires to fill the slot
- Both webhook and poll handlers call `drainPendingJobs` after completion — same as before
- The reupload cron runs on a separate schedule and doesn't interact with the queue system at all

---

## Overview

After BytePlus finishes generating a video, the user currently waits an unknown duration (estimated 30-60s) while a Vercel serverless function downloads the video from BytePlus CDN and reuploads it to Supabase. This plan eliminates that wait by serving the BytePlus CDN URL immediately, then reuploading to Supabase in the background.

## Problem Statement

The `downloadAndUploadVideo()` function in `src/lib/storage/upload-video.ts` runs synchronously inside webhook/poll handlers:
1. Downloads up to 100MB from BytePlus CDN into a memory buffer
2. Uploads the buffer to Supabase storage
3. Only then marks the video as `completed`

The user sees nothing during this transfer. The 120s Vercel timeout creates a hard ceiling, and the full memory buffer risks OOM on serverless.

## Proposed Solution

**Phase 0 (Go/No-Go Gate):** Verify BytePlus CDN URL TTL and CORS headers before any code changes.

**Phase 1 (Core):** Modify webhook/poll handlers to immediately mark videos as `completed` with the BytePlus CDN URL. Add a dedicated reupload cron that transfers videos to Supabase in the background. No feature flag — direct implementation after Phase 0 passes.

**Phase 2 (Hardening):** Add retry logic with attempt counting, parallel cron processing, failure handling with credit refunds, monitoring, and client-side URL pinning.

## Technical Approach

### Phase 0: Validation (Go/No-Go Gate)

**Goal:** Confirm the approach is viable before writing any code.

#### Task 0.1: Measure BytePlus CDN URL TTL
- Generate a test video via the existing pipeline
- Record the BytePlus CDN URL from the webhook payload
- Test URL accessibility at 1h, 6h, 24h, 7d intervals
- **Go criteria:** TTL >= 4 hours
- **No-go:** TTL < 1 hour → fall back to stream-through approach instead

#### Task 0.2: Verify CORS on BytePlus CDN
- Create a simple HTML page on your domain with `<video src="[byteplus-cdn-url]">`
- Check browser console for CORS errors
- Inspect response headers: `Access-Control-Allow-Origin`
- **Go criteria:** Video plays cross-origin without errors
- **No-go:** CORS blocked → need a streaming proxy route (`/api/proxy-video/[id]`), which reduces the latency benefit significantly. Reassess whether to proceed.

**Files:** None modified. Manual testing only.

#### Task 0.3: Baseline Timing Measurement (Before vs After)

**Goal:** Measure current end-to-end time from BytePlus completion to user seeing video, so we can quantify the improvement after implementation.

**Step 1: Deploy timing instrumentation (temporary)**

Add timing logs to the webhook handler (no behavior changes — logging only):

```typescript
// In webhook route.ts, at succeeded handler:
const webhookReceivedAt = Date.now()
// ... after downloadAndUploadVideo completes:
const totalMs = Date.now() - webhookReceivedAt
const contentLength = dlResult.contentLength ?? 'unknown'
console.log(`[baseline-timing] ${row.id}: webhook-to-completed=${totalMs}ms, size=${contentLength}, via=webhook`)
```

Also add to the poll handler (`[id]/route.ts`):
```typescript
console.log(`[baseline-timing] ${row.id}: poll-to-completed=${totalMs}ms, size=${contentLength}, via=poll`)
```

**Step 2: Run 3-5 test video generations**

Generate videos with different prompt lengths to get a representative sample:
1. Short prompt (5 words) — likely smallest output
2. Medium prompt (20 words)
3. Long prompt (50 words)

Record for each:
- `webhook-to-completed` time (from Vercel logs)
- File size (from `content-length` log)
- CDN URL domain (for TTL testing)

**Step 3: Record baseline metrics**

| Metric | Test 1 | Test 2 | Test 3 | Avg |
|--------|--------|--------|--------|-----|
| Download+upload time (ms) | | | | |
| File size (bytes) | | | | |
| Completed via (webhook/poll) | | | | |
| CDN URL domain | | | | |

**Step 4: After implementation — repeat same tests**

Run the same 3 prompts again and measure:
- Time from webhook received to `completed` status (should be <2s, was 20-60s)
- Time from `completed` to `reupload_status=completed` (cron latency)
- User-perceived wait time (CDN URL available immediately)

**Expected improvement:** webhook-to-completed drops from 20-60s → <2s (10-30x faster)

**Step 5: CDN URL TTL check (piggyback on test runs)**

Save the CDN URLs from Step 2 and check at:
- T+1h, T+6h, T+24h, T+7d

This fulfills Task 0.1 (TTL measurement) simultaneously.

**Files modified (logging only, no behavior changes):**
- `src/app/api/webhook/byteplus-video/route.ts` — `webhookClaimedAt` + `[baseline-timing]` log
- `src/app/api/ai-videos/[id]/route.ts` — `pollClaimedAt` + `[baseline-timing]` log
- `src/lib/storage/upload-video.ts` — `fileSizeBytes` added to `DownloadAndUploadResult` success type

**Rollback (revert logging instrumentation):**
```bash
# Safe rollback point: commit 29d46ab on branch feat/branding-cleanup-hackathon-prep
# Revert just the 3 logging files (instant, no side effects):
git checkout -- src/app/api/webhook/byteplus-video/route.ts src/app/api/ai-videos/\[id\]/route.ts src/lib/storage/upload-video.ts

# Or nuclear rollback to pre-instrumentation state:
git reset --hard 29d46ab
```

**Revert after baseline captured** — these logs are temporary instrumentation only

### Research Insights (Phase 0)

**CORS note:** `<video>` elements do NOT require CORS headers for basic playback — CORS only applies to programmatic access (fetch, canvas). So CORS may not actually be a blocker for simple `<video src>` playback. Still verify to be safe, as some CDNs restrict via other mechanisms (referrer checks, signed URLs).

---

### Phase 1: Core Implementation

#### Task 1.1: Database Migration — Add columns and constraints

Add columns to `ai_video_generations` with proper constraints:

```sql
-- migration: add_reupload_columns.sql

-- 1. Add new columns
ALTER TABLE ai_video_generations
  ADD COLUMN provider_video_url TEXT,
  ADD COLUMN reupload_status TEXT DEFAULT NULL;

-- 2. Add CHECK constraints to prevent garbage data
ALTER TABLE ai_video_generations
  ADD CONSTRAINT chk_reupload_status
  CHECK (reupload_status IS NULL OR reupload_status IN ('pending', 'uploading', 'completed', 'failed'));

ALTER TABLE ai_video_generations
  ADD CONSTRAINT chk_provider_video_url_not_empty
  CHECK (provider_video_url IS NULL OR provider_video_url != '');

-- 3. Add timestamp for reupload latency tracking
ALTER TABLE ai_video_generations
  ADD COLUMN reupload_completed_at TIMESTAMPTZ;

-- 4. Partial index for cron query performance (use completed_at for TTL queries)
CREATE INDEX idx_ai_video_reupload_pending
  ON ai_video_generations (completed_at)
  WHERE reupload_status = 'pending';

-- 5. Backfill existing completed rows — must also check storage_path IS NOT NULL
--    (rows with video_url but no storage_path are broken data, not successfully reuploaded)
UPDATE ai_video_generations
  SET reupload_status = 'completed'
  WHERE status = 'completed' AND video_url IS NOT NULL AND storage_path IS NOT NULL;
```

**Column semantics:**
- `provider_video_url`: Original BytePlus CDN URL. Kept permanently for audit trail. Nullable (old rows + non-CDN paths).
- `reupload_status`: `NULL` (pre-feature rows after backfill become `'completed'`), `pending`, `uploading`, `completed`, `failed`

**Migration safety notes:**
- `ADD COLUMN ... DEFAULT NULL` is instant on Postgres (no table rewrite)
- Backfill UPDATE should be fast (~500 rows at most)
- CHECK constraints only validate new writes, not existing data (but backfill handles that)
- Deploy migration BEFORE code changes to avoid constraint violations

**Files:** New migration in Supabase dashboard

#### Task 1.2: Extract Shared Completion Logic

Current state: webhook and poll handlers have ~70 LOC of duplicated download+upload logic. Extract to a shared function with a discriminated union return type.

```typescript
// src/lib/storage/handle-video-completion.ts (new file)

import type { SupabaseClient } from '@supabase/supabase-js'

export type VideoCompletionResult =
  | { success: true; videoUrl: string; source: 'cdn' | 'storage' }
  | { success: false; reason: string; retryable: boolean }

export async function handleVideoCompletion(
  serviceClient: SupabaseClient,
  row: { id: string; publisher_id: string; credit_cost: number },
  videoUrl: string,  // BytePlus CDN URL
  completedVia: 'webhook' | 'poll'
): Promise<VideoCompletionResult> {
  // SSRF check
  if (!isAllowedHost(videoUrl)) {
    await refundAndFail(serviceClient, row, 'SSRF check failed')
    return { success: false, reason: 'SSRF check failed', retryable: false }
  }

  // Mark completed immediately with CDN URL
  // Guard: .eq('status', 'downloading') prevents double-write race between webhook + poll
  const { data: updated, error } = await serviceClient
    .from('ai_video_generations')
    .update({
      status: 'completed',
      video_url: videoUrl,
      provider_video_url: videoUrl,
      reupload_status: 'pending',
      completed_at: new Date().toISOString(),
      completed_via: completedVia,
    })
    .eq('id', row.id)
    .eq('status', 'downloading')  // CAS guard — only if still in downloading state
    .select('id')
    .maybeSingle()

  if (error) {
    return { success: false, reason: error.message, retryable: true }
  }
  if (!updated) {
    return { success: false, reason: 'Already completed by another handler', retryable: false }
  }

  return { success: true, videoUrl, source: 'cdn' }
}
```

### Research Insights (Task 1.2)

**TypeScript review:** Use a discriminated union (`VideoCompletionResult`) instead of `{ ok: boolean }` so callers must handle both success and failure via type narrowing. Include `retryable` flag so webhook can decide whether to reset status.

**Simplicity review:** No feature flag branching — just the CDN path. If you ever need to revert, `git revert` the commit. Simpler than maintaining dual code paths.

**Files:**
- `src/lib/storage/handle-video-completion.ts` (new, ~50 lines)
- `src/app/api/webhook/byteplus-video/route.ts` (modify: replace inline download+upload)
- `src/app/api/ai-videos/[id]/route.ts` (modify: same replacement)

#### Task 1.3: Webhook Handler Update

Replace the synchronous download+upload block with `handleVideoCompletion()`.

**After:**
```typescript
const result = await handleVideoCompletion(serviceClient, claimed, videoUrl, 'webhook')
if (result.success) {
  drainPendingJobs() // fire-and-forget, existing behavior
}
```

The CAS claim still uses `processing → downloading` as the intermediate state for idempotency. The `handleVideoCompletion()` function then transitions `downloading → completed`.

### Research Insights (Task 1.3)

**From solution docs:** CAS must transition to a DIFFERENT state. The existing `processing → downloading` transition is correct and should be kept as the idempotency guard. `handleVideoCompletion()` operates on the already-claimed row.

**Security review:** Re-validate `videoUrl` with SSRF check even though it came from BytePlus webhook. The webhook payload could theoretically be spoofed if the secret is compromised.

**Files:** `src/app/api/webhook/byteplus-video/route.ts`

#### Task 1.4: Poll Handler Update

Same change as webhook. Replace inline download+upload with `handleVideoCompletion()`.

**Key difference:** The poll handler returns the completed row to the client. With immediate CDN serve, the response includes `video_url` pointing to the CDN URL, so the client can render immediately.

**Files:** `src/app/api/ai-videos/[id]/route.ts`

#### Task 1.5: Background Reupload Cron

New API route that runs every 60s. **Phase 1: single-row processing** — simple, debuggable, sufficient for launch.

```typescript
// src/app/api/cron/ai-video-reupload/route.ts (new file, ~55 lines)

import { NextRequest, NextResponse } from 'next/server'  // Fix #14: codebase convention
import { createServiceClient } from '@/lib/supabase/service'
import { downloadAndUploadVideo } from '@/lib/storage/upload-video'

export const maxDuration = 120  // Codebase convention (not 55 — large files need time)

// Typed constant for intermediate status (prevents ghost-status typo bugs)
const REUPLOAD_UPLOADING = 'uploading' as const

export async function GET(req: NextRequest) {
  // Auth: verify CRON_SECRET
  // Fix #11: truthiness guard — without it, `Bearer undefined` bypasses auth
  const cronSecret = process.env.CRON_SECRET
  const authHeader = req.headers.get('authorization')
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // Fix #9: createServiceClient() is async — must await
  const serviceClient = await createServiceClient()

  // Stale cleanup: reset stuck 'uploading' rows (>10 min)
  await serviceClient
    .from('ai_video_generations')
    .update({ reupload_status: 'pending' })
    .eq('reupload_status', REUPLOAD_UPLOADING)
    .lt('updated_at', new Date(Date.now() - 10 * 60 * 1000).toISOString())

  // CAS claim ONE row (Phase 1 — simple, no parallelization)
  const { data: rows } = await serviceClient
    .from('ai_video_generations')
    .select('id, publisher_id, provider_video_url, credit_cost')
    .eq('reupload_status', 'pending')
    .order('completed_at', { ascending: true })  // FIFO by completion time
    .limit(1)

  if (!rows?.length) {
    return NextResponse.json({ ok: true, processed: 0 })
  }

  const row = rows[0]

  // Fix: null guard on provider_video_url (broken data protection)
  if (!row.provider_video_url) {
    await serviceClient
      .from('ai_video_generations')
      .update({ reupload_status: 'failed' })
      .eq('id', row.id)
    return NextResponse.json({ ok: true, processed: 0, reason: 'null provider_video_url' })
  }

  // CAS: pending → uploading
  // Fix #12: distinguish CAS error (CHECK violation) from race loss (null)
  const { data: claimed, error: casError } = await serviceClient
    .from('ai_video_generations')
    .update({ reupload_status: REUPLOAD_UPLOADING })
    .eq('id', row.id)
    .eq('reupload_status', 'pending')
    .select('id')
    .maybeSingle()

  if (casError) {
    console.error('[reupload] CAS failed:', casError)
    return NextResponse.json({ error: 'CAS transition failed' }, { status: 500 })
  }
  if (!claimed) {
    return NextResponse.json({ ok: true, processed: 0, reason: 'claimed by another' })
  }

  // Download + upload (reuse existing function with all safety checks)
  try {
    const t0 = Date.now()
    // Fix #8: downloadAndUploadVideo takes named params object, not positional args
    const result = await downloadAndUploadVideo({
      videoUrl: row.provider_video_url,
      publisherId: row.publisher_id,
      rowId: row.id,
      serviceClient,
    })
    console.log(`[reupload] ${row.id}: ${Date.now() - t0}ms`)

    if (!result.ok) throw new Error(result.reason || 'download+upload failed')

    // Success: swap video_url to permanent Supabase URL
    await serviceClient
      .from('ai_video_generations')
      .update({
        video_url: result.videoUrl,
        storage_path: result.storagePath,
        storage_provider: result.storageProvider,
        reupload_status: 'completed',
        reupload_completed_at: new Date().toISOString(),
      })
      .eq('id', row.id)

    // Verify row still exists (user may have deleted during upload)
    const { data: stillExists } = await serviceClient
      .from('ai_video_generations')
      .select('id')
      .eq('id', row.id)
      .maybeSingle()

    if (!stillExists) {
      // Row deleted during reupload — clean up orphaned Supabase file
      console.warn(`[reupload] row ${row.id} deleted during upload, cleaning orphan`)
      await deleteVideoFromStorage(result.storagePath, result.storageProvider, serviceClient)
      return NextResponse.json({ ok: true, processed: 0, reason: 'row deleted during reupload' })
    }

    return NextResponse.json({ ok: true, processed: 1 })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    console.error(`[reupload] failed ${row.id}:`, message)

    // Reset to pending for retry — but only if row still exists
    await serviceClient
      .from('ai_video_generations')
      .update({ reupload_status: 'pending' })
      .eq('id', row.id)

    return NextResponse.json({ ok: true, processed: 0, error: message })
  }
}
```

### Research Insights (Cron)

**Performance review — CRITICAL:** 3 parallel 100MB downloads = 300MB buffer. Vercel serverless has ~212MB available after runtime overhead (512MB total - 300MB for Next.js). **This will OOM.** Start with 1 row per invocation. At 1 reupload/min, a backlog of 100 videos clears in ~2 hours — acceptable for launch.

**Simplicity review:** Phase 1 does 1 row per invocation. No p-limit, no retry counting, no parallelization. All error handling is 3 paths: download fails → reset, upload fails → reset, success → mark completed. ~45 lines vs original ~80.

**Architecture review:** Stale cleanup at the start of the cron is correct — rows stuck in `uploading` for >10 min get reset to `pending` before new work is claimed.

**Security review:** Existing cron (`ai-video-queue`) uses simple string comparison `authHeader !== \`Bearer ${cronSecret}\`` with a truthiness guard on `cronSecret`. Match that pattern — `timingSafeEqual` is overkill for cron secrets (attacker can't observe timing on Vercel's network). The critical fix is the `!cronSecret` truthiness guard.

**Cancellation/deletion race:** If a user deletes a completed video while the cron is mid-reupload, the cron's final UPDATE returns 0 rows and an orphaned file is left in Supabase. The cron now checks row existence after upload and cleans up orphaned files. See code above.

**Server load impact:** The cron actually REDUCES total server load vs current behavior. Currently, every webhook callback triggers a ~100MB download+upload inside the webhook handler — with 50 completions/minute, that's 50 concurrent heavy functions. The new design replaces all of that with 1 sequential cron invocation per minute. Vercel cron invocations are independent serverless instances that don't share memory with other routes.

**Vercel cron config** (`vercel.json`):
```json
{
  "crons": [
    { "path": "/api/cron/ai-video-queue", "schedule": "* * * * *" },
    { "path": "/api/cron/ai-video-reupload", "schedule": "* * * * *" }
  ]
}
```

**Files:**
- `src/app/api/cron/ai-video-reupload/route.ts` (new, ~55 lines)
- `vercel.json` (add cron entry)

#### Task 1.6: Client-Side URL Pinning (moved from Phase 2 — demo-breaking UX)

**Why Phase 1:** When the cron reuploads a video and swaps `video_url` from CDN → Supabase, the polling loop replaces the video object in state. This causes `<video>` elements to restart playback mid-watch — demo-breaking during hackathon.

**Fix:** Pin the URL on component mount so swaps are invisible to the user.

```typescript
// src/components/ai-videos/VideoCard.tsx — CompletedCard component
const [pinnedUrl] = useState(() => video.video_url ?? video.provider_video_url)
if (!pinnedUrl) return <LoadingPlaceholder />
// Use pinnedUrl in <video src={pinnedUrl}> instead of video.video_url

// src/components/ai-videos/VideoLightbox.tsx — same pattern
const [pinnedUrl] = useState(() => video.video_url ?? video.provider_video_url)
// handleDownload should also use pinnedUrl, not video.video_url
```

**Note:** Component remounts at `processing → completed` boundary, so `useState` initializer captures the CDN URL correctly. On next page load, it captures the Supabase URL (if reuploaded by then).

**Files:**
- `src/components/ai-videos/VideoCard.tsx` (~3 lines changed)
- `src/components/ai-videos/VideoLightbox.tsx` (~3 lines changed)

---

### Phase 2: Hardening

#### Task 2.1: Parallel Cron Processing + Retry Logic

After Phase 1 is stable, add parallelization and retry counting:

```sql
ALTER TABLE ai_video_generations ADD COLUMN reupload_attempts INTEGER DEFAULT 0;
```

Cron changes:
- Claim up to 2 rows per invocation (not 3 — memory safety on 512MB Vercel)
- Use `p-limit(2)` for bounded concurrency
- Increment `reupload_attempts` on each failure
- After 3 failed attempts: `reupload_status = 'failed'`, refund credits

```sql
-- Cron query with retry limit
WHERE reupload_status = 'pending' AND reupload_attempts < 3
```

### Research Insights (Task 2.1)

**Migration review:** Increment `reupload_attempts` atomically in the same UPDATE that transitions `reupload_status`:
```sql
UPDATE ai_video_generations
SET reupload_status = 'pending',
    reupload_attempts = reupload_attempts + 1
WHERE id = $1
```
This prevents race conditions where a crash between status update and increment leaves inconsistent state.

**Files:**
- Migration (new column)
- `src/app/api/cron/ai-video-reupload/route.ts` (update to p-limit(2) + retry counting)

#### Task 2.2: ~~Client-Side URL Pinning~~ → **Moved to Phase 1, Task 1.6**

URL pinning was moved to Phase 1 because URL swap mid-playback is demo-breaking UX, not a "nice to have" hardening item.

#### Task 2.3: Stale Reupload Cleanup

Already included in Phase 1 cron (stale cleanup at start of each invocation). Phase 2 adds:
- Alert logging if stale count exceeds threshold (e.g., >5 stuck rows)
- Reset `reupload_attempts` when resetting stale rows (they were interrupted, not truly failed)

**Files:** `src/app/api/cron/ai-video-reupload/route.ts`

#### Task 2.4: Logging and Monitoring

Add per-step timing for each reupload:

```typescript
const t0 = Date.now()
const dlResult = await fetch(row.provider_video_url)
console.log(`[reupload] download ${row.id}: ${Date.now() - t0}ms, ${dlResult.headers.get('content-length')} bytes`)

const uploadResult = await uploadToStorage(...)
console.log(`[reupload] upload ${row.id}: ${Date.now() - t0}ms total`)
```

Track in Vercel logs:
- `[reupload] processed: {count}` per cron invocation
- `[reupload] failed: {id} {reason}` for debugging
- `[reupload] stale_reset: {count}` for stuck job recovery

**Files:** `src/app/api/cron/ai-video-reupload/route.ts`

---

## Acceptance Criteria

### Functional Requirements

- [ ] Videos marked `completed` within 1-2s of BytePlus webhook (no download delay)
- [ ] Client displays video immediately from BytePlus CDN URL
- [ ] Background cron reuploads video to Supabase within 5 minutes of completion
- [ ] After reupload, `video_url` points to Supabase, `reupload_status=completed`
- [ ] Failed reuploads retry up to 3 times (Phase 2), then mark `failed` + refund credits
- [ ] Revert via `git revert` if issues arise — no flag management needed

### Non-Functional Requirements

- [ ] Webhook handler completes in <5s (down from up to 120s)
- [ ] Reupload cron processes 1 video per minute (Phase 1), 2 per minute (Phase 2)
- [ ] No OOM on Vercel serverless (stay under 512MB)
- [ ] All existing safety checks maintained: SSRF, size guard, content-type, credit refunds

### Quality Gates

- [ ] CAS idempotency verified: webhook + poll + cron cannot double-process
- [ ] CHECK constraints on `reupload_status` and `provider_video_url` in migration
- [ ] Stale reupload recovery verified (crash mid-upload → auto-retry on next cron)
- [ ] Existing completed rows backfilled with `reupload_status = 'completed'`

## Dependencies & Prerequisites

- **Phase 0 must pass before Phase 1 starts** — BytePlus CDN TTL >= 4h and CORS permissive
- Supabase migration access for new columns + constraints
- Vercel cron config update (vercel.json)
- No external dependencies or new packages needed

## Risk Analysis & Mitigation

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| BytePlus CDN URLs expire < 1hr | Medium | Critical — feature DOA | Phase 0 validation gate. Fallback: stream-through approach |
| CORS blocks browser playback | Low | Critical — broken UX | Phase 0 validation. Note: `<video>` may not need CORS for basic playback |
| OOM on Vercel from parallel downloads | High (if 3 parallel) | Service crash | Phase 1: 1 row/invocation. Phase 2: max 2 with p-limit |
| Reupload cron overwhelmed at scale | Low | Medium — delayed storage | 1/min throughput clears 100 videos in ~2 hours. Scale in Phase 2 |
| URL swap causes playback restart | Medium | **Critical — demo-breaking** | Client-side URL pinning (**Phase 1, Task 1.6**) |
| CHECK constraint violation from typo | Medium | Silent cron failure | CHECK constraint on `reupload_status` catches at DB level |
| Status CHECK constraint blocks new code | ~~High~~ **None** | N/A | Confirmed: constraint already allows `completed` + `downloading`. No update needed. |
| User deletes video during cron reupload | Low-Medium | Orphaned Supabase file | Cron checks row existence after upload, cleans up orphan if deleted |
| User cancels in-progress job + webhook races | Low | Credits double-refunded | Existing CAS guard: cancel sets `cancelled`, webhook CAS fails (status no longer `processing`) — safe |
| Cron overloads server | None | N/A | Cron REDUCES load: replaces 50 concurrent webhook downloads with 1 sequential cron. Independent serverless instance. |
| Large reupload backlog (500+ pending) | Low | Delayed permanent storage | 1/min = ~8 hours to clear. CDN URLs serve fine during this period. Scale to p-limit(2) in Phase 2 if needed. |

## Deployment Checklist

### Pre-Deployment (Phase 0)
- [ ] BytePlus CDN URL TTL verified >= 4 hours
- [ ] Cross-origin `<video>` playback tested in Chrome, Firefox, Safari
- [ ] Status CHECK constraint confirmed — does NOT need updating (only writes `completed`, reads `downloading`)

### Pre-Deploy SQL Audit
```sql
-- Verify existing constraint allows our status values
SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
WHERE conrelid = 'ai_video_generations'::regclass AND contype = 'c';

-- Verify no pending/uploading rows exist before migration
SELECT reupload_status, COUNT(*) FROM ai_video_generations GROUP BY reupload_status;

-- Check current backlog size
SELECT status, COUNT(*) FROM ai_video_generations GROUP BY status;
```

### Deployment Order
1. **Deploy migration first** — new columns, constraints, index, backfill
2. **Verify migration** — run post-deploy SQL audit below
3. **Deploy code** — webhook/poll changes + new cron route + vercel.json
4. **Smoke test** — generate test video, confirm CDN URL appears immediately
5. **Monitor** — watch Vercel logs for `[reupload]` entries, confirm reuploads succeed

### Post-Deploy Verification
```sql
-- Confirm columns exist
SELECT column_name, data_type FROM information_schema.columns
WHERE table_name = 'ai_video_generations'
  AND column_name IN ('provider_video_url', 'reupload_status', 'reupload_completed_at');

-- Confirm backfill ran correctly
SELECT reupload_status, COUNT(*) FROM ai_video_generations
WHERE status = 'completed' GROUP BY reupload_status;

-- Should show: completed = N, NULL = 0 (all backfilled)
-- Any 'pending' rows = videos completed AFTER migration but BEFORE code deploy (expected)

-- Confirm partial index exists
SELECT indexname FROM pg_indexes
WHERE tablename = 'ai_video_generations' AND indexname = 'idx_ai_video_reupload_pending';
```

### Monitoring Plan (first 24 hours)
- [ ] Check `[reupload]` log entries every 30 min for first 2 hours
- [ ] Verify `reupload_status = 'pending'` count is decreasing
- [ ] Watch for `[reupload] failed` entries — investigate if >3 in a row
- [ ] Confirm no `uploading` rows stuck >10 min (stale cleanup should reset these)
- [ ] Run verification queries above at 1h, 6h, 24h marks

### Rollback Procedure

**Step 1: Revert code immediately**
```bash
git revert <commit>
# Redeploy — old synchronous download+upload resumes
# New DB columns remain (nullable, harmless) — no migration rollback needed
```

**Step 2: Run emergency reupload script within 1 hour**

After reverting, the cron is gone — any videos stuck on CDN URLs will expire. Run this ASAP:

```sql
-- 1. Find all videos stuck on CDN URLs
SELECT id, provider_video_url, reupload_status, completed_at
FROM ai_video_generations
WHERE reupload_status IN ('pending', 'uploading')
  AND provider_video_url IS NOT NULL;
```

Then run the emergency Node script (write this alongside Phase 1, keep in `scripts/`):

```typescript
// scripts/emergency-reupload.ts
// Run with: npx tsx scripts/emergency-reupload.ts

import { createClient } from '@supabase/supabase-js'
import { downloadAndUploadVideo } from '../src/lib/storage/upload-video'

const supabase = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_KEY!)

const { data: stuck } = await supabase
  .from('ai_video_generations')
  .select('id, publisher_id, provider_video_url, credit_cost')
  .in('reupload_status', ['pending', 'uploading'])
  .not('provider_video_url', 'is', null)

console.log(`Found ${stuck?.length ?? 0} videos to reupload`)

for (const row of stuck ?? []) {
  try {
    // Check if CDN URL is still accessible
    const head = await fetch(row.provider_video_url, { method: 'HEAD' })
    if (!head.ok) {
      console.error(`[LOST] ${row.id} — CDN URL returned ${head.status}, refunding credits`)
      await supabase.rpc('refund_video_credits', {
        p_generation_id: row.id,
        p_publisher_id: row.publisher_id,
        p_credit_cost: row.credit_cost,
      })
      await supabase
        .from('ai_video_generations')
        .update({ reupload_status: 'failed', status: 'failed', error: 'CDN URL expired during revert' })
        .eq('id', row.id)
      continue
    }

    const result = await downloadAndUploadVideo({
      videoUrl: row.provider_video_url,
      publisherId: row.publisher_id,
      rowId: row.id,
      serviceClient: supabase,
    })
    if (result.ok) {
      await supabase
        .from('ai_video_generations')
        .update({
          video_url: result.videoUrl,
          storage_path: result.storagePath,
          reupload_status: 'completed',
        })
        .eq('id', row.id)
      console.log(`[OK] ${row.id}`)
    } else {
      console.error(`[FAIL] ${row.id}: ${result.reason}`)
    }
  } catch (err) {
    console.error(`[ERROR] ${row.id}:`, err)
  }
}
```

**Rollback risk matrix:**

| Scenario | Severity | What happens | Action |
|----------|----------|-------------|--------|
| Pending reuploads orphaned | **Medium** | Videos stuck on expiring CDN URLs | Run emergency script within 1 hour |
| CDN URLs already expired | **High** | Videos permanently lost | Script detects 404/403, refunds credits automatically |
| Mid-generation videos | **None** | Old webhook code resumes normally | No action needed |
| Leftover DB columns | **None** | Nullable columns, old code ignores them | Leave in place |
| Cached CDN URLs in browser | **Low** | Broken on page refresh after expiry | User refreshes → gets Supabase URL (if reuploaded) or error |

**Key rule:** The emergency script must be written and tested BEFORE deploying Phase 1. Don't ship without a tested escape hatch.

### Verification Queries
```sql
-- Check reupload backlog
SELECT reupload_status, COUNT(*) FROM ai_video_generations
WHERE status = 'completed' GROUP BY reupload_status;

-- Find stuck reuploads
SELECT id, reupload_status, updated_at FROM ai_video_generations
WHERE reupload_status = 'uploading' AND updated_at < NOW() - INTERVAL '10 minutes';

-- Verify no CDN-only videos older than 1 hour
SELECT COUNT(*) FROM ai_video_generations
WHERE reupload_status = 'pending' AND completed_at < NOW() - INTERVAL '1 hour';
```

## Implementation Order

```
Phase 0: TTL + CORS validation (manual, ~1 hour)
  ↓ GO decision
Phase 1.1: DB migration (columns + constraints + index + backfill)
Phase 1.2: Extract shared completion logic (handle-video-completion.ts)
Phase 1.3-1.4: Update webhook + poll handlers (parallel)
Phase 1.5: Background reupload cron (single-row, ~55 lines)
Phase 1.6: Client-side URL pinning (VideoCard + VideoLightbox)
  ↓ Test end-to-end: generate video → CDN URL appears → cron reuploads → no playback restart
Phase 2.1, 2.3-2.4: Hardening (parallel)
  - p-limit(2) parallelization + retry limit
  - Stale cleanup alerts
  - Enhanced logging
```

**Estimated scope:** ~170 lines new code (Phase 1), ~60 lines modified, 1 new route, 1 new lib file, 1 migration, 1 emergency script.

## References & Research

### Internal References
- Brainstorm: `docs/brainstorms/2026-03-24-ai-video-transfer-optimization-brainstorm.md`
- Current download+upload: `src/lib/storage/upload-video.ts`
- Webhook handler: `src/app/api/webhook/byteplus-video/route.ts`
- Poll handler: `src/app/api/ai-videos/[id]/route.ts`
- Queue drain cron: `src/app/api/cron/ai-video-queue/route.ts`
- CAS idempotency docs: `docs/solutions/logic-errors/webhook-poll-race-cas-idempotency-downloading-status.md`
- P1 webhook fixes: `docs/solutions/security-issues/byteplus-webhook-p1-fixes-credit-refund-idempotency-size-guard.md`
- CHECK constraint gotcha: `docs/solutions/database-issues/supabase-check-constraint-missing-cas-status.md`
- Fire-and-forget pattern: `docs/solutions/architecture-decisions/fire-and-forget-hero-image-generation.md`
- Atomic credits: `docs/solutions/architecture-decisions/atomic-credit-system-with-postgres-functions.md`

### Key Gotchas from Past Solutions
- CAS must transition to a DIFFERENT state (not no-op) — prevents both webhook+poll from claiming same row
- Size guard must check BOTH Content-Length header AND post-download byteLength — chunked encoding can omit header
- Credit refund required on EVERY failure path (6+ paths) — use `refundVideoCredits` RPC
- BytePlus international uses `bytepluses.com`, not `volces.com` — SSRF allowlist must include both
- CHECK constraint on status column must include new values BEFORE code deploys — otherwise CAS fails silently
- Match existing cron auth pattern: `!cronSecret || authHeader !== \`Bearer ${cronSecret}\`` — truthiness guard is the critical part

### Deepening Insights
- **Memory safety**: Vercel 512MB limit minus ~300MB runtime = ~212MB available. Single 100MB download is safe; 3 parallel is not.
- **`<video>` CORS**: HTML `<video>` element does NOT require CORS headers for basic playback. Only programmatic access (fetch, canvas) needs CORS.
- **Backfill**: Existing completed rows should be set to `reupload_status = 'completed'` so cron doesn't try to reupload them.
- **Atomic retries**: Increment `reupload_attempts` in the same UPDATE that resets `reupload_status` to prevent inconsistency on crash.
