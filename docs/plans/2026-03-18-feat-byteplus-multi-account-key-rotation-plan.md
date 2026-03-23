---
title: "feat: BytePlus Multi-Account API Key Rotation"
type: feat
status: active
date: 2026-03-18
---

# feat: BytePlus Multi-Account API Key Rotation

## Overview

BytePlus has a per-account concurrency limit of 10 concurrent video generation tasks. For 600 hackathon users with 100+ peak concurrent jobs, we need multiple BytePlus accounts. This plan adds least-loaded API key rotation across N accounts, tracked per-job in the database.

## Problem Statement

- Single BytePlus account = 10 concurrent slots max
- Hackathon needs 100+ concurrent slots
- BytePlus cannot raise per-account limits
- Dylan proposed using multiple separate accounts (each with own API key, each with 10 slots)

## Proposed Solution

1. Store N API keys in a single env var `ARK_API_KEYS=key1,key2,...`
2. New `account_index` column on `ai_video_generations`
3. On submit: pick account with fewest active (`processing`) jobs, store index
4. On poll: read index from row, use correct key
5. Webhooks: unchanged (match by `external_task_id`)
6. Backwards compatible: falls back to `ARK_API_KEY` if `ARK_API_KEYS` not set

## Technical Approach

### Key Design Decisions

| Decision | Choice | Rationale |
|---|---|---|
| Account selection | Least-loaded (fewest `processing` rows) | Even distribution, adapts as jobs complete |
| Per-account status counting | `processing` only | `pending` = not yet at BytePlus. `downloading` = BytePlus slot already freed |
| Tie-breaking | Random among tied accounts | Prevents load concentration on account 0 |
| Key storage | Single comma-separated env var | Simple to manage in Vercel, easy to add/remove accounts |
| NULL fallback | `keys[0]` for pre-migration rows | Original single key must be at index 0 |
| Global limit | Raise `MAX_GLOBAL_CONCURRENT_JOBS` to `num_accounts * 10` | Otherwise multi-account provides no throughput benefit |
| Atomicity | CAS-style: count → pick → submit → on 429 revert to pending | Matches existing drain pattern. Occasional over-limit (11th job) is handled by BytePlus 429 + existing retry logic |
| API response | Exclude `account_index` from client responses | Internal implementation detail |

### Race Condition Handling

The account selection is NOT fully atomic — two concurrent submits could pick the same account and push it to 11. This is acceptable because:

1. BytePlus returns 429 when over limit (existing retry handles this)
2. The drain's existing 429 handler reverts the row to `pending` and stops draining
3. With 12-15 accounts, the probability of collision is low
4. The existing CAS guard prevents double-submission of the same row

This matches the existing pattern — the current single-account system already handles 429s gracefully.

### Files to Modify

#### 1. New migration: `supabase/migrations/20260318_add_account_index.sql`

```sql
-- Add account_index to track which BytePlus account submitted each job
ALTER TABLE ai_video_generations
ADD COLUMN account_index INTEGER;

-- Index for per-account concurrency counting
CREATE INDEX idx_ai_videos_account_active
ON ai_video_generations (account_index, status)
WHERE status = 'processing';
```

- Nullable (backwards compat with existing rows)
- Partial index covers the drain/count query

#### 2. New module: `src/lib/ai/byteplus-accounts.ts`

Single source of truth for key resolution. Parsed once at module load, not per-request.

```typescript
// Parse and validate ARK_API_KEYS (comma-separated) or fall back to ARK_API_KEY
const keys: string[] = parseKeys()

export function getAccountCount(): number
export function getKeyForAccount(index: number | null): string
export function getAccountCounts(client: SupabaseClient): Promise<Map<number, number>>
export function pickLeastLoadedAccount(counts: Map<number, number>, maxPerAccount: number): number | null
```

- `getKeyForAccount(null)` → returns `keys[0]` (pre-migration fallback)
- `getKeyForAccount(N)` where N >= keys.length → throws (fail loud, not silent)
- `parseKeys()` trims whitespace, rejects empty strings, logs count at parse time
- `pickLeastLoadedAccount()` returns null if ALL accounts are at max → caller leaves job pending

#### 3. Modify: `src/lib/ai/ai-video-providers.ts`

**`submitSeedanceJob()`** — add optional `apiKey` parameter:

```typescript
export async function submitSeedanceJob(
  prompt: string,
  options: SeedanceOptions,
  negativePrompt?: string | null,
  apiKey?: string  // NEW — if provided, use this instead of env lookup
): Promise<string>
```

- If `apiKey` provided, use it directly
- If not provided, fall back to current env var resolution (backwards compat)

**`pollSeedanceJob()`** — add optional `apiKey` parameter:

```typescript
export async function pollSeedanceJob(
  taskId: string,
  apiKey?: string  // NEW
): Promise<{ status: ..., videoUrl?: string, errorMessage?: string }>
```

Same pattern — optional override, falls back to env var.

#### 4. Modify: `src/lib/ai/drain-pending-jobs.ts`

**Before claiming rows**, count active per account:

```typescript
import { getAccountCounts, pickLeastLoadedAccount, getKeyForAccount } from './byteplus-accounts'

const accountCounts = await getAccountCounts(client)
```

**For each pending row**:

```typescript
const accountIndex = pickLeastLoadedAccount(accountCounts, 10)
if (accountIndex === null) {
  // All accounts full — stop draining
  break
}
const apiKey = getKeyForAccount(accountIndex)

// CAS claim (existing pattern)
const { data: claimed } = await client
  .from('ai_video_generations')
  .update({ status: 'processing', account_index: accountIndex })
  .eq('id', row.id)
  .eq('status', 'pending')
  .select('id')
  .maybeSingle()

if (!claimed) continue // lost race

const taskId = await submitSeedanceJob(row.prompt, seedanceOpts, row.negative_prompt, apiKey)

// Update account counts in memory (avoid re-querying)
accountCounts.set(accountIndex, (accountCounts.get(accountIndex) || 0) + 1)
```

**On 429**: revert row to `pending` AND clear `account_index` (so next drain picks a different account):

```typescript
await client
  .from('ai_video_generations')
  .update({ status: 'pending', account_index: null })
  .eq('id', row.id)
```

#### 5. Modify: `src/app/api/ai-videos/route.ts` (POST — fast path)

Same pattern as drain — before submitting:

```typescript
import { getAccountCounts, pickLeastLoadedAccount, getKeyForAccount } from '@/lib/ai/byteplus-accounts'

const accountCounts = await getAccountCounts(serviceClient)

// For each row in batch:
const accountIndex = pickLeastLoadedAccount(accountCounts, 10)
if (accountIndex === null) {
  // All accounts full — leave as pending, queue will handle
  continue
}
const apiKey = getKeyForAccount(accountIndex)
const taskId = await submitSeedanceJob(prompt, seedanceOpts, negativePromptStr, apiKey)

await serviceClient
  .from('ai_video_generations')
  .update({ status: 'processing', external_task_id: taskId, account_index: accountIndex })
  .eq('id', rowId)
```

#### 6. Modify: `src/app/api/ai-videos/[id]/route.ts` (GET — poll)

Read `account_index` from the row select, pass correct key to poll:

```typescript
import { getKeyForAccount } from '@/lib/ai/byteplus-accounts'

// Add account_index to the select
const { data: row } = await serviceClient
  .from('ai_video_generations')
  .select('id, ..., account_index')  // ADD account_index
  ...

const apiKey = getKeyForAccount(row.account_index)
const result = await pollSeedanceJob(row.external_task_id, apiKey)
```

#### 7. Webhook route: `src/app/api/webhook/byteplus-video/route.ts`

**No changes needed** for the webhook lookup (matches by `external_task_id`).

The `drainPendingJobs()` call at the end already handles account selection in the drain function.

#### 8. Modify: `src/app/api/ai-videos/route.ts` (POST — global limit check)

Raise `MAX_GLOBAL_CONCURRENT_JOBS` default to match account capacity:

```typescript
import { getAccountCount } from '@/lib/ai/byteplus-accounts'

const defaultMax = getAccountCount() * 10  // auto-derives from key count
const maxGlobal = parseInt(process.env.MAX_GLOBAL_CONCURRENT_JOBS || String(defaultMax), 10)
```

### Env Var Changes

| Variable | Current | New |
|---|---|---|
| `ARK_API_KEYS` | _(doesn't exist)_ | `key1,key2,...,key12` (comma-separated, 12-15 keys) |
| `ARK_API_KEY` | single key | Keep as fallback (backwards compat) |
| `MAX_GLOBAL_CONCURRENT_JOBS` | `10` | Auto-derives: `num_accounts * 10`. Override with env var if needed. |

### Vercel Configuration

In Vercel → Project Settings → Environment Variables:
- Add `ARK_API_KEYS` for Preview + Production environments
- Update `MAX_GLOBAL_CONCURRENT_JOBS` to `100` (or appropriate value)
- Keep `ARK_API_KEY` as fallback

### Assumptions

- All BytePlus accounts use the same base URL (`ark.ap-southeast.bytepluses.com`) and model (`seedance-1-5-pro-251215`)
- All accounts have the same 10-slot concurrency limit
- The shared `callbackUrl` (webhook) works identically across all accounts — BytePlus routes callbacks by task, not by account
- No BytePlus cancel endpoint exists — stale cleanup only marks DB rows, doesn't free BytePlus slots

## Account Count

| Accounts | Total Concurrent Slots | Fits 100+ Peak? | Cost |
|---|---|---|---|
| 10 | 100 | Barely — no headroom | Ask Dylan |
| 12 | 120 | Yes — 20% buffer | Ask Dylan |
| 15 | 150 | Comfortable | Ask Dylan |

**Recommendation**: Ask Dylan for 12 accounts. Some slots will be in `downloading` state (not consuming BytePlus capacity but we count them conservatively). 12 gives us 120 theoretical, ~100 usable.

### Scaling Capacity at Runtime

To increase concurrency, just add more account keys to the env var — **no code change or deploy needed**:

1. Get a new BytePlus account + API key from Dylan
2. In Vercel → Environment Variables → append the new key to `ARK_API_KEYS`: `key1,key2,...,key12,key13`
3. Next serverless invocation automatically picks it up
4. Global limit auto-derives: `getAccountCount() * 10` → now 130

This means capacity is operationally scalable. If hackathon load exceeds expectations, add accounts on the fly.

**To reduce capacity**: Remove a key from `ARK_API_KEYS`. But wait until all in-flight jobs on that account complete first (check DB: `SELECT count(*) FROM ai_video_generations WHERE account_index = N AND status = 'processing'`). Otherwise those jobs become unpollable.

## Overload Handling (1000+ simultaneous jobs)

The queue absorbs any burst. No jobs are cancelled.

```
1000 requests → auth + credits + per-user checks
                    │
                    ▼
              1000 rows inserted (status: pending)
                    │
                    ▼
              Global limit check (e.g. 120 slots)
                    │
         ┌──────────┴──────────┐
    First 120              Remaining 880
    Submit immediately      Stay pending
    (least-loaded account)  User sees queue position
         │                       │
         ▼                       ▼
    BytePlus processes      Drain triggers on each
    (~60-120s each)         completion, fills slot
         │                  with next pending job
         ▼                       │
    Complete → drain ────────────┘
```

**Protection layers (all already exist):**

| Layer | Limit | On exceed |
|---|---|---|
| Per-user concurrent | 2 jobs | 429 — user must wait |
| Per-user hourly | 50/hr | 429 — hourly limit |
| Global concurrent | `accounts × 10` | Jobs queue as `pending` |
| Per-account BytePlus | 10 | 429 → revert to pending, try different account |
| Credits | Varies | 402 — insufficient credits |

**Webhook does NOT need API keys** — BytePlus pushes results to us. We match by `external_task_id` in DB. No outbound BytePlus call needed for webhook processing.

## Stress Test Strategy for Multi-Account

### Test 1: Account Distribution (Mock — Tier 1-2)

Even with mock provider, account selection logic runs before the mock intercept. Verify distribution:

```sql
-- After 50-VU mock test run
SELECT account_index, COUNT(*) as jobs
FROM ai_video_generations
WHERE publisher_id IN (SELECT id FROM auth.users WHERE email LIKE 'stress-test-%')
GROUP BY account_index
ORDER BY account_index;
-- Expect: roughly even distribution across all account indexes
```

### Test 2: Queue Drain Under Load (Mock)

Submit 200+ jobs with mock provider (50 VUs). Verify:
- All jobs eventually complete (none stuck in `pending`)
- Queue position counts down for waiting users
- `account_index` populated on all completed rows

### Test 3: Real BytePlus Distribution (Tier 3)

With 2-3 real accounts, submit 30 jobs. Verify:
- Jobs distribute across accounts (not all on account 0)
- Each account stays at or below 10 concurrent
- Webhook callbacks work across all accounts
- Poll uses correct key per row

```sql
-- Monitor during Tier 3
SELECT account_index, status, COUNT(*)
FROM ai_video_generations
WHERE created_at > now() - interval '1 hour'
GROUP BY account_index, status
ORDER BY account_index, status;
```

### Test 4: Unit Test `pickLeastLoadedAccount()`

Test the selection function directly with various count maps — even distribution, all-full, single account, tie-breaking.

## Acceptance Criteria

- [ ] New `account_index` column on `ai_video_generations` (nullable INTEGER)
- [ ] `byteplus-accounts.ts` module: parse keys, validate, `getKeyForAccount()`, `pickLeastLoadedAccount()`
- [ ] `submitSeedanceJob()` accepts optional `apiKey` parameter
- [ ] `pollSeedanceJob()` accepts optional `apiKey` parameter
- [ ] `drain-pending-jobs.ts` picks least-loaded account per job
- [ ] POST fast-path picks least-loaded account per job
- [ ] GET poll reads `account_index` from row and uses correct key
- [ ] `MAX_GLOBAL_CONCURRENT_JOBS` auto-derives from `getAccountCount() * 10`
- [ ] Backwards compat: single `ARK_API_KEY` still works if `ARK_API_KEYS` not set
- [ ] Pre-migration rows (NULL `account_index`) fall back to `keys[0]`
- [ ] `account_index` excluded from API response body
- [ ] Startup validation: parse keys, reject empty strings, log count
- [ ] Index on `(account_index, status)` for count query performance

## Dependencies & Risks

| Risk | Mitigation |
|---|---|
| Race condition: two submits pick same account, push to 11 | BytePlus 429 + existing retry/revert handles this gracefully |
| Bad key at one index (revoked/suspended) | Jobs fail after 3 retries. Operator must fix env var. Add logging for repeated failures per account. |
| ARK_API_KEYS shrinks after rows written | `getKeyForAccount()` throws on out-of-range. Operator must keep old keys until in-flight jobs complete. |
| Pre-migration in-flight jobs | NULL fallback to `keys[0]`. Original key MUST be at index 0. |
| Stale job cleanup (>30min) | No change needed — cleanup only marks DB rows `failed` and refunds credits. Does NOT call BytePlus cancel (no cancel endpoint exists). `account_index` is irrelevant for this path. |

## References

- Brainstorm: `docs/brainstorms/2026-03-18-byteplus-multi-account-key-rotation-brainstorm.md`
- Queue system: `docs/solutions/integration-issues/byteplus-queue-buffer-concurrent-limit-management.md`
- Rate limiting: `docs/solutions/security-issues/ai-video-api-concurrency-rate-limiting.md`
- Existing code:
  - `src/lib/ai/ai-video-providers.ts` (submit/poll functions)
  - `src/lib/ai/drain-pending-jobs.ts` (queue drain)
  - `src/app/api/ai-videos/route.ts` (POST handler)
  - `src/app/api/ai-videos/[id]/route.ts` (poll handler)
  - `src/app/api/webhook/byteplus-video/route.ts` (webhook handler)
