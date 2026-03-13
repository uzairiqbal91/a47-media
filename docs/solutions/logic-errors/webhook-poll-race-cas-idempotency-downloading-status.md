---
title: "Webhook/Poll Race Condition — CAS Idempotency with downloading Status"
category: logic-errors
date: 2026-03-13
tags: [ai-videos, webhook, polling, race-condition, idempotency, cas, credits, byteplus]
modules: [ai-video-generations, webhook/byteplus-video, ai-videos/[id]]
related_prs: [111, 109]
related_docs:
  - docs/solutions/security-issues/byteplus-webhook-p1-fixes-credit-refund-idempotency-size-guard.md
---

# Webhook/Poll Race Condition — CAS Idempotency with `downloading` Status

## Problem

Both the BytePlus webhook handler (`/api/webhook/byteplus-video`) and the polling route (`/api/ai-videos/[id]`) could simultaneously claim a completed video row. The original CAS guard was a no-op: it updated `status = 'processing'` WHERE `status = 'processing'` — both handlers matched the WHERE clause and proceeded to download+upload the same video concurrently. The second handler's `upsert: false` storage upload would fail, marking the row `failed` even though the first handler completed successfully. Result: videos stuck in `processing` forever.

## Root Cause

Updating a column to its **current value** is not a valid Compare-And-Set. Both concurrent requests see `processing`, both issue `UPDATE ... SET status = 'processing' WHERE status = 'processing'`, both succeed because the value hasn't changed.

## Solution

Introduced `downloading` as a true intermediate status. The CAS now transitions `processing → downloading` — only one handler can win the WHERE clause. The loser gets `null` from `.maybeSingle()` and bails.

```typescript
const { data: claimed } = await serviceClient
  .from('ai_video_generations')
  .update({ status: 'downloading' })
  .eq('id', row.id)
  .eq('status', 'processing')
  .select('id')
  .maybeSingle()

if (!claimed) return // another handler already claimed
```

On transient failure (network error during download), `catch` resets status back to `processing` so the next poll can retry.

### Additional Fixes in Code Review (PR #111)

1. **Ghost status bug**: `cleanupStaleJobs` referenced `'completing'` (never set by any code path) instead of `'downloading'`. Rows stuck in `downloading` were never cleaned up. Fixed by replacing with `'downloading'`.

2. **Timing-unsafe token comparison**: Webhook used `!==` for secret comparison. Replaced with `crypto.timingSafeEqual` to prevent timing oracle attacks.

3. **Size guard bypass**: Content-Length header can be absent with chunked transfer encoding, defaulting to 0 and bypassing the 100MB guard. Added post-download `byteLength` check as fallback.

4. **DELETE handler gap**: Soft-cancel only covered `pending`/`processing`, not `downloading`. A cancel during active download would hard-delete the row while the handler continued uploading, creating orphaned storage files. Added `downloading` to the soft-cancel check.

## Prevention

- **CAS guards must transition to a DIFFERENT state** — never update a column to its current value.
- **When adding a new status value**, grep for ALL status-dependent code: cleanup queries, DELETE handlers, UI filters, type unions. TypeScript won't catch `.in()` with raw string arrays.
- **Use typed constants** for status groups: `const STALE_STATUSES: AiVideoGeneration['status'][] = [...]` catches mismatches at compile time.
- **Duplicated logic between handlers** is the root cause class — the webhook and poll routes share ~70 LOC of identical download+upload code. Extract to a shared function (tracked as todo #222).

## Status Flow

```
pending → processing → downloading → completed
                ↓            ↓
              failed       failed (or reset to processing on transient error)
```
