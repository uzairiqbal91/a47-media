---
title: BytePlus video webhook idempotency race condition causes permanent processing state
type: bug_fix
category: integration-issues
severity: critical
date: 2026-03-13
status: resolved
tags: [byteplus, seedance, webhook, idempotency, race-condition, cas, ai-video-generation, polling]
components: [byteplus-video-webhook, ai-video-polling, ai-video-models, video-generation-ui]
symptoms:
  - Video stuck in "loading" indefinitely in UI
  - Polling continues every 60s with GET 200 but never completes
  - BytePlus API confirms job succeeded with valid video URL
  - Supabase storage has no file for the video
  - Database row permanently stuck in processing status
root_cause: Idempotency guard used no-op update (processing->processing) allowing simultaneous webhook/polling handlers; missing error handling left row stuck on download/upload failure
resolution: Implemented real compare-and-swap transition (processing->downloading) with try-catch recovery in webhook handler
pr: "#111"
commit: "7633599"
---

# BytePlus Webhook + Polling Race Condition (CAS Idempotency Fix)

## Problem

After PR #109 introduced the BytePlus webhook endpoint alongside the existing polling fallback, videos could get permanently stuck in `processing` status. The webhook received the `succeeded` callback (HTTP 200), BytePlus confirmed the job was done with a valid video URL, but the video never appeared in the UI.

**Observable symptoms:**
- Video shows spinner/loading indefinitely in the AI Videos page
- Vercel logs show polling continuing every ~60s with `GET 200` but status never advancing
- BytePlus API returns `succeeded` with a downloadable 5.3MB video URL
- Supabase `ai_videos` bucket has no file for this video
- DB row `status = 'processing'` with no `storage_path` or `video_url`

## Investigation Steps

1. **Checked Vercel logs** — Polling continuing every 60s with 200 responses, never transitioning to completed
2. **Queried Supabase directly** — Row stuck in `processing`, no `storage_path` or `video_url` set
3. **Queried BytePlus API** — Job `succeeded` with valid `content.video_url` (5.3MB, downloadable via curl)
4. **Checked Supabase storage** — No file existed at the expected path `{userId}/{rowId}.mp4`
5. **Identified the idempotency guard** — Both webhook and polling used `update({ status: 'processing' }).eq('status', 'processing')` — a no-op that let both proceed simultaneously

## Root Cause

The idempotency guard in both the webhook route and polling route was a **no-op**:

```typescript
// BEFORE — broken: no-op CAS (same status in UPDATE and WHERE)
await serviceClient
  .from('ai_video_generations')
  .update({ status: 'processing' })  // sets to 'processing'
  .eq('id', row.id)
  .eq('status', 'processing')        // WHERE status = 'processing'
  // No .select() — can't tell if row was actually claimed
```

This UPDATE sets `status = 'processing'` where `status = 'processing'` — it always "succeeds" without changing anything. Both the webhook handler and the polling handler could read the same row, both pass this "guard," and both proceed to download and upload the video simultaneously.

**Two compounding problems:**

1. **No real mutual exclusion.** Both handlers raced to fetch the same BytePlus CDN URL, both tried to upload to the same Supabase storage path (`{uid}/{rowId}.mp4`), and the upload with `upsert: false` meant the second upload errored.

2. **No try-catch in the webhook handler.** If any step after the guard threw an error (network timeout, failed upload, content-type mismatch), the webhook handler exited without updating the row. The row remained permanently stuck in `processing`. Polling would then loop indefinitely — seeing `processing`, calling BytePlus (which returns `succeeded`), hitting the same broken guard, and repeating.

## Working Solution

### 1. Real CAS transition: `processing → downloading`

Both handlers now perform a genuine Compare-And-Swap using a new intermediate status `downloading`. PostgreSQL row-level locks ensure only one `UPDATE ... WHERE status = 'processing'` can match — the loser sees `status = 'downloading'` and returns null.

```typescript
// AFTER — real CAS: distinct state transition
const { data: claimed } = await serviceClient
  .from('ai_video_generations')
  .update({ status: 'downloading' })   // NEW status
  .eq('id', row.id)
  .eq('status', 'processing')          // Only matches if still processing
  .select('id')
  .maybeSingle()                       // null = lost the race

if (!claimed) {
  return NextResponse.json({ received: true, ignored: true })
}
```

### 2. Try-catch in webhook with reset-to-processing recovery

The entire download+upload block in the webhook is wrapped in try-catch. On failure, the row resets to `processing` so polling can retry on the next 60s cycle:

```typescript
try {
  const videoResponse = await fetch(videoUrl, {
    signal: AbortSignal.timeout(120_000),
  })
  // ... content-type validation, size guard, storage upload ...
  await serviceClient
    .from('ai_video_generations')
    .update({ status: 'completed', storage_path, video_url, completed_at })
    .eq('id', row.id)
} catch (err) {
  console.error('[byteplus-webhook] Unexpected error:', {
    rowId: row.id, error: err instanceof Error ? err.message : err
  })
  // Reset to processing so polling fallback can retry
  await serviceClient
    .from('ai_video_generations')
    .update({ status: 'processing' })
    .eq('id', row.id)
  return NextResponse.json({ received: true })
}
```

The polling handler has symmetric recovery, scoped to only reset if it actually claimed the row:

```typescript
} catch (err) {
  await serviceClient
    .from('ai_video_generations')
    .update({ status: 'processing' })
    .eq('id', row.id)
    .eq('status', 'downloading')  // Only resets if THIS handler claimed it
  return NextResponse.json(row)
}
```

### 3. Polling early return for `downloading` status

Polling checks for `downloading` before any external API work, preventing interference with an in-flight webhook:

```typescript
if (row.status === 'downloading') {
  return NextResponse.json(row)
}
```

### 4. Type system and UI updates

- Added `downloading` to `AiVideoGeneration` status union in `ai-video-models.ts`
- `AiVideoStudio.tsx` resumes polling for `downloading` status on mount
- `VideoRow.tsx` treats `downloading` as in-progress (shows spinner)

### 5. Logging at 5 points in webhook

```
[byteplus-webhook] Callback received: { taskId, status, hasVideoUrl, bodyKeys }
[byteplus-webhook] Row already claimed by another handler: <rowId>
[byteplus-webhook] Claimed row, starting download: { rowId, videoUrl }
[byteplus-webhook] Downloaded, uploading to storage: { rowId, bytes }
[byteplus-webhook] Video completed: { rowId, publicUrl }
```

## Status Flow

```
pending → processing → downloading → completed
                    ↘              ↗
                      (on failure: reset to processing for retry)
                    ↘
                      failed / cancelled (terminal)
```

- `downloading` is an intermediate state visible for seconds to minutes (duration of download+upload)
- The UI treats `downloading` identically to `processing` (shows spinner)
- Only one handler can hold a row in `downloading` at a time

## Files Changed

| File | Change |
|------|--------|
| `src/app/api/webhook/byteplus-video/route.ts` | Complete rewrite: CAS guard, try-catch recovery, 5 log points, credit refunds on all paths |
| `src/app/api/ai-videos/[id]/route.ts` | CAS guard (`downloading`), early return on `downloading`, catch resets to `processing` |
| `src/lib/ai/ai-video-models.ts` | Added `downloading` to `AiVideoGeneration.status` type union |
| `src/components/ai-videos/AiVideoStudio.tsx` | Include `downloading` in polling resume check |
| `src/components/ai-videos/VideoRow.tsx` | Treat `downloading` as in-progress |
| `CLAUDE.md` | Documented idempotency guard and status flow |

## Key Pattern: PostgREST CAS for Distributed Mutual Exclusion

```typescript
// CORRECT: Update to a DIFFERENT status, check if claimed
const { data: claimed } = await supabase
  .from('table')
  .update({ status: 'NEW_STATUS' })        // Must differ from WHERE value
  .eq('id', rowId)
  .eq('status', 'OLD_STATUS')              // Only matches if still in expected state
  .select('id')
  .maybeSingle()                           // null = another handler won

if (!claimed) { /* bail gracefully */ }

// WRONG: Same status in update and where (no-op)
.update({ status: 'processing' }).eq('status', 'processing')  // Always "succeeds"
```

## Prevention Strategies

### Code Review Checklist
- [ ] Every `.update()` with a `.eq('status', ...)` WHERE must transition to a **different** status
- [ ] Always call `.select().maybeSingle()` after CAS updates to detect race losses
- [ ] Wrap all side-effectful work after CAS claim in try-catch
- [ ] On catch, reset to pre-claim state so fallback handler can retry
- [ ] All failure paths must call `refundVideoCredits()` (6 paths in webhook, 6 in polling)

### Monitoring
- Alert on rows stuck in `processing` or `downloading` for >30 minutes
- Track collision frequency (webhook vs polling claiming same row)
- Monitor download/upload error rate per hour
- Log handler identity (`webhook` vs `poll`) on each claim for debugging

### Testing
- Simulate concurrent webhook + poll with `Promise.all()` — exactly one should claim
- Mock download failure after CAS claim — verify row resets to `processing`
- Verify `downloading` early return in polling prevents interference
- Test credit refund is called on every failure path

## Related Documentation

- [BytePlus Seedance polling broken response path](byteplus-seedance-polling-broken-response-path-and-ssrf-allowlist.md) — Initial Seedance integration (wrong JSON path, SSRF allowlist)
- [BytePlus OmniHuman 429 timeout mismatch](byteplus-omnihuman-429-client-timeout-mismatch.md) — Similar pattern: client timeout orphaning server tasks
- [Video generator P1/P2 security fixes](../security-issues/video-generator-code-review-p1-p2-fixes.md) — `maxDuration`, RLS, stale cleanup, poll debounce
- [Webhook P1 fixes: credit refund & idempotency](../security-issues/byteplus-webhook-p1-fixes-credit-refund-idempotency-size-guard.md) — First attempt at CAS (used `completing`, partial fix)
- [Credit-based billing architecture](../architecture-issues/credit-based-billing-ai-video-generation.md) — Upfront deduction + idempotent refund RPC
- [Hackathon prep doc](../../hackathon.md) — 600-user event context, webhook/polling trade-offs
