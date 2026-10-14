---
title: "BytePlus Multi-Account API Key Rotation for Concurrency Scaling"
category: integration-issues
tags:
  - byteplus
  - api
  - concurrency
  - load-balancing
  - hackathon
  - account-rotation
module:
  - src/lib/ai/byteplus-accounts.ts
  - src/lib/ai/ai-video-providers.ts
  - src/lib/ai/drain-pending-jobs.ts
  - src/app/api/ai-videos/route.ts
  - src/app/api/ai-videos/[id]/route.ts
symptom: "Single BytePlus account limited to 10 concurrent tasks; insufficient for 600 hackathon users requiring ~120 concurrent slots"
root_cause: "BytePlus enforces per-account concurrency limit (10 tasks max). Scaling requires distributing load across multiple accounts via API key rotation."
date: "2026-03-18"
status: resolved
---

# BytePlus Multi-Account API Key Rotation

## Problem

BytePlus ModelArk API enforces a **10 concurrent task limit per account**. For a hackathon with 600 users, peak demand is ~120 concurrent video generation tasks. A single account is insufficient.

Dylan from BytePlus confirmed raising concurrency to 100 on a single account is challenging — their recommended approach is **multiple separate accounts**, each with its own API key and 10-slot limit.

## Solution

Implemented multi-account key rotation with least-loaded selection, distributing jobs across N BytePlus accounts (N accounts = N*10 concurrent capacity).

### Architecture

```
User Request → POST /api/ai-videos
  → getAccountCounts() — query DB for per-account active jobs
  → pickFillFirstAccount() — lowest account with a free slot (ENG-1241)
  → submitSeedanceJob(prompt, opts, negPrompt, apiKey) — submit with selected key
  → Store account_index in DB row

Poll Request → GET /api/ai-videos/[id]
  → Read account_index from DB row
  → getKeyForAccount(account_index) — get correct key
  → pollSeedanceJob(taskId, apiKey) — poll with correct key
```

### Components

#### 1. Database: `account_index` column

```sql
ALTER TABLE ai_video_generations ADD COLUMN account_index INTEGER;
```

- Nullable (backward compatible — NULL = legacy single-key mode)
- Tracks which BytePlus account submitted each job
- Enables per-account load queries

#### 2. Account Management: `src/lib/ai/byteplus-accounts.ts`

```typescript
// Key functions:
parseApiKeys()              // ARK_API_KEYS (comma-sep) → string[], fallback to BYTEPLUS_API_KEY
getAccountCount()           // Number of configured accounts
getKeyForAccount(index)     // API key for specific account index
pickFillFirstAccount(counts)   // Fill account 0 first, overflow to 1 when full (ENG-1241)
getAccountCounts(client)    // Query DB for per-account active job counts
```

**Configuration:**
```bash
# Multi-account (preferred for scaling)
ARK_API_KEYS=key-account-0,key-account-1,key-account-2,...,key-account-11

# Single-account fallback (backward compatible)
BYTEPLUS_API_KEY=single-key
```

`ARK_API_KEYS` takes priority over `BYTEPLUS_API_KEY`. If both are set, `ARK_API_KEYS` is used.

#### 3. Provider Functions

`submitSeedanceJob()` and `pollSeedanceJob()` accept optional `apiKeyOverride` parameter. Falls back to default key if not provided.

#### 4. POST Route: Account Selection

```typescript
// Get per-account load
const accountCounts = await getAccountCounts(serviceClient)

// For each job in batch:
const accountIndex = pickFillFirstAccount(accountCounts)
const apiKey = getKeyForAccount(accountIndex)
const taskId = await submitSeedanceJob(prompt, opts, negPrompt, apiKey)

// Store in DB
await serviceClient.from('ai_video_generations')
  .update({ status: 'processing', external_task_id: taskId, account_index: accountIndex })
  .eq('id', rowId)

// Update in-memory counts for next iteration
accountCounts.set(accountIndex, (accountCounts.get(accountIndex) || 0) + 1)
```

#### 5. Poll Route: Correct Key Lookup

```typescript
const apiKey = getKeyForAccount(row.account_index ?? null)
const result = await pollSeedanceJob(row.external_task_id, apiKey)
```

#### 6. Global Limit Auto-Derivation

```typescript
const defaultMaxGlobal = Math.max(getAccountCount() * 10, 10)
const maxGlobalConcurrent = parseIntEnv('MAX_GLOBAL_CONCURRENT_JOBS', defaultMaxGlobal)
```

No manual `MAX_GLOBAL_CONCURRENT_JOBS` needed — auto-derives from account count.

#### 7. Queue Drain: Per-Account Selection

`drain-pending-jobs.ts` uses the same `pickFillFirstAccount()` algorithm when submitting queued jobs.

## Verification

### Unit Test: `scripts/verify-multi-account.ts`

- **Multi-key mode (9/9 pass):** Key parsing, account count, key-by-index, least-loaded selection, random tie-breaking, global limit derivation
- **Single-key mode (7/7 pass):** Fallback to `BYTEPLUS_API_KEY`, single account selection, correct global limit

### E2E Test: `scripts/test-multi-account-local.ts`

Run against local dev server with mock provider:

```bash
ARK_API_KEYS="mock-key-0,mock-key-1,mock-key-2" USE_MOCK_PROVIDER=true npm run dev
npx tsx scripts/test-multi-account-local.ts
```

**Results (March 18, 2026):**
```
Videos: 6/6 completed
Distribution:
  Account 1: 3 jobs
  Account 2: 3 jobs
Multi-account: PASS
```

Jobs distributed evenly across accounts. Full code path exercised: cookie auth → credit deduction → account selection → mock provider → poll → completion → cleanup.

### Cookie Auth Discovery

Next.js API routes using `@supabase/ssr` require cookie-based auth, not Bearer tokens. The test script builds the cookie:

```typescript
const encoded = 'base64-' + Buffer.from(JSON.stringify(session)).toString('base64url')
const cookie = `sb-${projectRef}-auth-token=${encoded}`
```

Chunking required if session JSON exceeds ~3500 bytes.

## Scale Validation — 600 Video Test (Mar 19, 2026)

The 600-video stress test (`byteplus600`) ran with a **single API account** (50 concurrent limit). Results: 546 submitted, 533 completed, 0 failures. All jobs on `account_0`. With 12 accounts (120 concurrent), queue wait times will drop significantly — the single-account bottleneck (349.6s avg including queue wait) will shrink to near-BytePlus-processing-time (~60-90s).

## Backward Compatibility

- Single-key deployments continue working with `BYTEPLUS_API_KEY`
- `account_index` defaults to NULL for legacy jobs
- Polling with NULL index falls back to default key
- Global limit minimum is 10 (even with 0 configured keys)

## Scaling Guide

| Accounts | Concurrent Capacity | Users Supported (20% ratio) |
|---|---|---|
| 1 | 10 | ~50 |
| 3 | 30 | ~150 |
| 6 | 60 | ~300 |
| 12 | 120 | ~600 (hackathon target) |

**When to add accounts:**
- Peak utilization exceeds 70% of current capacity
- 429 errors appear in logs
- Projected user growth exceeds current capacity

## Prevention & Monitoring

### Key Metrics

```sql
-- Per-account load
SELECT account_index, COUNT(*) as active_jobs
FROM ai_video_generations
WHERE status IN ('processing', 'downloading')
GROUP BY account_index;

-- Distribution fairness (last hour)
SELECT account_index, COUNT(*) as job_count
FROM ai_video_generations
WHERE created_at > now() - interval '1 hour'
GROUP BY account_index;
```

### Alert Thresholds

- Per-account active >= 9: WARN (approaching limit)
- Per-account active = 10: CRITICAL (at limit)
- Queue depth > 50: WARN (backlog forming)
- 429 error rate > 5%: CRITICAL (load balancing failing)

## Related Documentation

- [Queue system](byteplus-queue-buffer-concurrent-limit-management.md) — multi-account augments existing global queue
- [Per-user rate limiting](../security-issues/ai-video-api-concurrency-rate-limiting.md) — per-user fairness across 600 users
- [Webhook idempotency](byteplus-webhook-polling-race-condition-cas-idempotency.md) — CAS guards work with account_index
- [OmniHuman 429 timeout](byteplus-omnihuman-429-client-timeout-mismatch.md) — timeout alignment prevents orphaned slots
- [Hackathon logistics](../../hackathon.md) — full hackathon capacity planning
- [Stress test runbook](../../plans/2026-03-17-stress-test-runbook.md) — Tier 1-3 test procedures
