---
title: "BytePlus Webhook P1 Fixes: Missing Credit Refunds, Broken Idempotency Guard, Missing Size Guard"
category: security-issues
date: 2026-03-12
tags: [ai-videos, webhook, credits, idempotency, race-condition, oom, byteplus, seedance]
modules: [ai-video-generations, webhook/byteplus-video, ai-videos/[id]]
pr: 109
severity: P1
---

# BytePlus Webhook P1 Fixes

PR #109 introduced a BytePlus webhook endpoint for instant video completion callbacks (replacing polling-first architecture). Code review by 7 parallel agents uncovered 3 critical bugs, all stemming from duplicated download+reupload logic between the webhook and poll routes.

## Problem 1: Missing Credit Refunds on All Webhook Failure Paths

**Symptom**: Users permanently lose credits when videos fail via the webhook path (the primary completion path after this PR).

**Root cause**: The webhook handler at `src/app/api/webhook/byteplus-video/route.ts` set `status: 'failed'` on 5 failure paths but never called `refundVideoCredits()`. The poll route at `src/app/api/ai-videos/[id]/route.ts` correctly refunds on every failure path. The duplication caused the webhook to omit the refund logic entirely.

**Fix**:
1. Added `import { refundVideoCredits } from '@/lib/credits/refund-video-credits'`
2. Added `credit_cost` to the webhook's DB SELECT query
3. Added `await refundVideoCredits(serviceClient, row.id, row.publisher_id, row.credit_cost, reason)` on all 6 failure paths:
   - Generation failed/expired
   - SSRF check failure (invalid video URL)
   - Download failed
   - Non-video content type
   - Video too large (new — see Problem 3)
   - Storage upload failed

## Problem 2: Idempotency Guard Was a No-Op

**Symptom**: Both webhook and poll handlers could simultaneously "claim" the same video row, causing duplicate downloads and false `failed` status overwriting a successful `completed` status.

**Root cause**: The CAS (compare-and-set) guard updated `status = 'processing'` WHERE `status = 'processing'` — setting the same value. In PostgreSQL, this UPDATE succeeds for all concurrent callers because the row still matches the WHERE clause after the first UPDATE. The second handler's storage upload then fails with `upsert: false`, marking the row as `failed` even though the first handler completed successfully.

**Fix**: Changed the CAS to transition to a distinct intermediate status:

```typescript
// Before (no-op — both handlers succeed)
.update({ status: 'processing' })
.eq('status', 'processing')

// After (true CAS — only one handler wins)
.update({ status: 'completing' })
.eq('status', 'processing')
```

Applied to both:
- `src/app/api/webhook/byteplus-video/route.ts` (webhook handler)
- `src/app/api/ai-videos/[id]/route.ts` (poll handler)

Also added `'completing'` to the stale job cleanup in `src/app/api/ai-videos/route.ts` so rows stuck in `completing` for >30 min (crashed download handler) are auto-failed and refunded.

**Key insight**: The `ai_video_generations.status` column is a text type, not an enum, so adding `'completing'` requires no migration. The poll route only enters the external API call block when `status === 'processing'`, so a `completing` row correctly falls through to "return current state" — the client continues polling until it transitions to `completed` or `failed`.

> **Name drift:** the intermediate status shown above is now **`'downloading'`**, not `'completing'` — the latter no longer appears anywhere in the tree. The completion logic also moved into a shared `handleVideoCompletion()` (this doc's own Prevention #1, since carried out). The principle is unchanged and still enforced: a CAS must transition to a *distinct* state, so the claim can win exactly once. Only the literal name drifted.

## Problem 3: Missing 100MB Size Guard

**Symptom**: The webhook called `videoResponse.arrayBuffer()` without checking `Content-Length`, risking OOM on Vercel serverless functions. The poll route had a 100MB guard; the webhook did not.

**Root cause**: Duplicated download logic — the size guard was present in the poll route but omitted when copying the logic to the webhook.

**Fix**: Added before `arrayBuffer()`:

```typescript
const contentLength = Number(videoResponse.headers.get('content-length') ?? 0)
if (contentLength > 100 * 1024 * 1024) {
  await serviceClient.from('ai_video_generations')
    .update({ status: 'failed', error_message: 'Video file too large (>100MB)' })
    .eq('id', row.id)
  await refundVideoCredits(serviceClient, row.id, row.publisher_id, row.credit_cost, 'video too large')
  return NextResponse.json({ received: true })
}
```

## Bonus Fix: Unsafe Type Assertions on Webhook Payload

Replaced `as string` casts on unvalidated external JSON with runtime `typeof` checks:

```typescript
// Before (silently passes if body.id is a number)
const taskId = body.id as string | undefined

// After (returns undefined for non-string values)
const taskId = typeof body.id === 'string' ? body.id : undefined
```

## Prevention

1. **Never duplicate download+reupload logic** — extract to a shared `handleVideoCompletion()` function (tracked as todo #222). The "keep in sync" comment in the webhook was a code smell that predicted exactly these bugs.

2. **CAS guards must transition to a DIFFERENT state** — updating a column to its current value is not a valid compare-and-swap. Always use a distinct intermediate status (e.g., `processing → completing → completed`).

3. **Mirror the poll route's checklist for any new completion handler**: SSRF check, size guard, content-type validation, credit refund on every failure path, idempotent refund via `p_video_gen_id`.

4. **When adding a new status value**, update all status-based queries: stale job cleanup, client-side terminal status checks, and any status-filtering UI queries.

## Related

- `docs/solutions/architecture-issues/credit-based-billing-ai-video-generation.md` — documents "refund on ALL failure paths" requirement
- `docs/solutions/security-issues/video-generator-code-review-p1-p2-fixes.md` — prior P1/P2 fixes including size guard and stale job cleanup
- `docs/solutions/integration-issues/byteplus-seedance-polling-broken-response-path-and-ssrf-allowlist.md` — SSRF allowlist and response path gotchas
