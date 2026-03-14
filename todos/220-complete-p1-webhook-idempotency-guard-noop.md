---
status: complete
priority: p1
issue_id: "220"
tags: [code-review, ai-videos, webhook, race-condition]
dependencies: []
---

# Webhook Idempotency Guard Is a No-Op

## Problem Statement

The "idempotency guard" at `src/app/api/webhook/byteplus-video/route.ts` lines 89-100 updates `status = 'processing'` WHERE `status = 'processing'` -- setting the same value. This means both webhook and polling handlers can "claim" the same row concurrently. The second handler will attempt to upload to Supabase storage with `upsert: false`, fail, then mark the row as `failed` -- overwriting a successful completion.

**Why it matters**: At 600 concurrent users (hackathon target), webhook and polling will race frequently. A false `failed` status on a successfully completed video is a confusing UX bug and wastes credits.

## Findings

- **Source**: 5 review agents flagged this (security, performance, architecture, typescript, agent-native)
- **Location**: `src/app/api/webhook/byteplus-video/route.ts` lines 89-100
- **The initial SELECT guard at lines 55-60 provides some protection** (if the poll route completes first and sets status to `completed`, the webhook's initial SELECT won't find it). But if both start simultaneously while the row is still `processing`, both pass the initial SELECT.

## Proposed Solutions

### Option A: Use a distinct intermediate status (Recommended)
Update to `status: 'downloading'` instead of `status: 'processing'`:
```typescript
.update({ status: 'downloading' })
.eq('id', row.id)
.eq('status', 'processing')
```
Only one transaction can transition `processing -> downloading`. The loser's WHERE clause won't match.

- **Pros**: True CAS, simple change
- **Cons**: Requires adding 'downloading' as a valid status (schema/type change)
- **Effort**: Small-Medium
- **Risk**: Low

### Option B: Use `upsert: true` on storage upload
Change storage upload to `upsert: true` so the second upload silently succeeds rather than failing. Remove the misleading "idempotency guard" code.

- **Pros**: No schema change needed
- **Cons**: Wastes bandwidth (double download+upload), doesn't prevent the race
- **Effort**: Small
- **Risk**: Low

### Option C: Accept the race, improve error handling
Keep the no-op guard but add `.eq('status', 'processing')` to the final completion UPDATE so a failed upload doesn't overwrite a `completed` status.

- **Pros**: Minimal change
- **Cons**: Still wastes bandwidth on duplicate downloads
- **Effort**: Small
- **Risk**: Low

## Recommended Action

Option A is the cleanest fix. Option C is acceptable for hackathon timeline.

## Acceptance Criteria

- [ ] Only one handler (webhook or poll) can proceed past the claim check
- [ ] Second handler returns early without downloading the video
- [ ] A completed video is never overwritten with `failed` status

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-12 | Created from PR #109 code review | CAS guard must transition to a DIFFERENT state to be effective |

## Resources

- PR #109: https://github.com/kenooimh/a47-newsroom-platform-andre/pull/109
