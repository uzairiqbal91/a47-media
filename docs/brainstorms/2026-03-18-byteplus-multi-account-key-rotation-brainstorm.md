---
title: BytePlus Multi-Account API Key Rotation
type: feat
date: 2026-03-18
---

# BytePlus Multi-Account API Key Rotation

## Context

BytePlus confirmed that raising the per-account concurrency limit beyond 10 is challenging. Dylan proposed using multiple separate BytePlus accounts (each with its own API key, each with 10 concurrent task limit) to scale for the hackathon and production.

## What We're Building

A load-balanced multi-account system that rotates BytePlus API keys across N accounts to achieve higher total concurrency. Each job is assigned to the least-loaded account at submission time, and that assignment is persisted so polling and error handling use the correct key.

## Why This Approach

**Least-loaded balancing with DB tracking** was chosen over:

- **Hash by User ID**: Deterministic but causes uneven distribution — heavy users overload one account while others sit idle. Can't rebalance without changing the hash.
- **Separate queues per account**: Over-engineered. Multiple independent drain loops add complexity with no real benefit — a single drain loop reading `account_index` is simpler.

Least-loaded balancing ensures even distribution across accounts and adapts naturally as jobs complete.

## Key Decisions

1. **Account count**: 12-15 accounts (120-150 total concurrent slots) for 600 users with 100+ peak concurrent. Ask Dylan for 12-15 separate accounts.

2. **Storage**: Single env var `ARK_API_KEYS=key1,key2,...,keyN` (comma-separated). Falls back to legacy `ARK_API_KEY` for backwards compatibility.

3. **DB tracking**: New `account_index` column (INTEGER, nullable) on `ai_video_generations`. Nullable for backwards compat with existing rows.

4. **Selection algorithm**: On submit, count active jobs (`processing`/`downloading`) grouped by `account_index`, pick the account with fewest active jobs. Ties broken by lowest index.

5. **Polling**: `pollSeedanceJob()` must receive the correct API key. Read `account_index` from the DB row, look up the key from the env var array.

6. **Webhooks**: No change needed. Webhook matches by `external_task_id` (account-agnostic). After matching the row, drain uses the stored `account_index`.

7. **Drain queue changes**: `drainPendingJobs()` already counts global active jobs. Add per-account counting: don't assign more than 10 jobs to any single account. Pick least-loaded account for each pending row.

8. **Vercel env var**: Set `ARK_API_KEYS` in Vercel environment variables (all environments). Single var, comma-separated. Easy to add/remove accounts.

9. **Production-ready**: This is not a hackathon-only hack. Build it cleanly for long-term use. Backwards compatible — if only `ARK_API_KEY` is set (single key), behaves exactly as today.

## Rotation Sequence

1. Job enters queue (`status: pending`, `account_index: NULL`)
2. Drain picks it up → queries active count per account index
3. Assigns to least-loaded account → sets `account_index` on the row
4. Calls `submitSeedanceJob()` with that account's API key
5. BytePlus returns task ID → stored as `external_task_id`
6. Poll route reads `account_index` from row → uses correct key for `pollSeedanceJob()`
7. Webhook receives callback → matches by `external_task_id` → row already has `account_index`
8. On completion/failure, slot frees up → drain picks next pending job

## Vercel Configuration

```
# Environment Variables (Preview + Production)
ARK_API_KEYS=key1,key2,key3,key4,key5,key6,key7,key8,key9,key10,key11,key12

# Legacy fallback (keep for now, remove later)
ARK_API_KEY=key1
```

## Open Questions

None — all resolved during brainstorm.

## Estimated Effort

- Migration: 1 new column (`account_index`)
- `ai-video-providers.ts`: Accept API key as parameter instead of reading env directly
- `drain-pending-jobs.ts`: Per-account counting + least-loaded selection
- `POST /api/ai-videos/route.ts`: Pass account index on fast-path submit
- `GET /api/ai-videos/[id]/route.ts`: Read account index for polling
- Vercel env var update

~2-3 hours implementation.
