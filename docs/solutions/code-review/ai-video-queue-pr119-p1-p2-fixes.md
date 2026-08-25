---
title: "AI Video Queue System — P1/P2 Code Review Fixes"
category: code-review
date: 2026-03-16
tags:
  - byteplus-api
  - concurrency-limits
  - queue-management
  - security
  - performance
  - code-review
  - pr-119
severity: p1
module:
  - src/app/api/ai-videos/route.ts
  - src/app/api/ai-videos/[id]/route.ts
  - src/app/api/webhook/byteplus-video/route.ts
  - src/app/api/cron/ai-video-queue/route.ts
  - src/app/api/cron/automation/route.ts
  - src/lib/ai/drain-pending-jobs.ts
  - supabase/migrations/20260316_add_status_partial_index.sql
---

# AI Video Queue System — P1/P2 Code Review Fixes

## Context

PR #119 introduced a global AI video queue system for BytePlus concurrent limits. A Postgres-backed queue buffers submissions when BytePlus's concurrent task limit is hit. `drainPendingJobs()` auto-submits pending rows as slots open, triggered by webhook completion, poll completion, and a 60s cron safety net.

An exhaustive multi-agent code review (security-sentinel, performance-oracle, architecture-strategist, kieran-typescript-reviewer, code-simplicity-reviewer) identified 2 P1 and 5 P2 issues. All fixed in commit `7f78dd7`.

## Findings & Fixes

### P1-1: CRON_SECRET Undefined Bypass

**Problem:** If `CRON_SECRET` env var is not set, the auth check `authHeader !== \`Bearer ${process.env.CRON_SECRET}\`` becomes `authHeader !== "Bearer undefined"`. An attacker sending `Authorization: Bearer undefined` bypasses authentication.

**Root Cause:** No explicit guard for undefined env var before string interpolation.

**Fix:** Extract to local const and check truthiness first.

```typescript
// src/app/api/cron/ai-video-queue/route.ts (also automation/route.ts)
const cronSecret = process.env.CRON_SECRET
const authHeader = request.headers.get('authorization')
if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
  return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
}
```

**Prevention:** All env vars used in auth paths must be extracted to a local const and tested for truthiness before comparison.

### P1-2: NaN Bypass on MAX_GLOBAL_CONCURRENT_JOBS

**Problem:** `Number("abc")` produces `NaN`. `NaN - activeCount` is `NaN`, and `NaN <= 0` is `false`, so the drain proceeds with no limit. Similarly, `NaN >= NaN` is `false` so `shouldQueue` is never true in the POST handler.

**Root Cause:** `Number()` without NaN validation on env var.

**Fix:** Safe parseInt with NaN and negative fallback.

```typescript
// src/lib/ai/drain-pending-jobs.ts
const raw = process.env.MAX_GLOBAL_CONCURRENT_JOBS
const parsed = raw ? parseInt(raw, 10) : 10
const maxGlobal = (Number.isNaN(parsed) || parsed < 0) ? 10 : parsed

// src/app/api/ai-videos/route.ts — reuses existing parseIntEnv helper
const maxGlobalConcurrent = parseIntEnv('MAX_GLOBAL_CONCURRENT_JOBS', 10)
```

**History:** This exact pattern was previously fixed in todo #257 (PR #118). Recurred in a new module, suggesting `parseIntEnv` should be a shared utility.

### P2-1: Duplicated SeedanceOptions Reconstruction

**Problem:** `drain-pending-jobs.ts` (25 lines) reconstructed `SeedanceOptions` from stored JSON with its own type guards and defaults. The POST handler built the same object differently. These two paths would silently drift when new options are added.

**Root Cause:** Storing raw user input in DB, then reconstructing provider options in a second code path.

**Fix:** POST handler now stores the fully-built `seedanceOpts` object in the `options` column. Drain reads it directly — single source of truth.

```typescript
// POST handler stores pre-built options
const rows = Array.from({ length: quantity }, () => ({
  options: seedanceOpts,  // fully validated, ready for provider
  ...
}))

// Drain reads directly (was 25 lines, now 3)
const seedanceOpts = (row.options && typeof row.options === 'object')
  ? row.options as SeedanceOptions
  : { ratio: '16:9', duration: 5, resolution: '720p', generate_audio: true, watermark: false } as SeedanceOptions
```

**Prevention:** When an object is built once and consumed later, store the built form — never reconstruct from raw inputs in a second code path.

### P2-2: drainPendingJobs Blocks User-Facing Responses

**Problem:** After video completion, `await drainPendingJobs()` ran before returning the HTTP response. The drain function does N × (CAS claim + BytePlus API call) sequentially, adding 5-20+ seconds to poll/webhook responses.

**Root Cause:** Synchronous await on background work in the response path.

**Fix:** Fire-and-forget with `.catch()` error handler. The 60s cron is the reliable safety net.

```typescript
// src/app/api/ai-videos/[id]/route.ts and webhook/byteplus-video/route.ts
drainPendingJobs(serviceClient).catch(err =>
  console.error('[ai-videos] Background drain failed:', err)
)
return NextResponse.json(completedRow)
```

**Prevention:** Ask "If this `await` fails silently, does the user-facing request still succeed?" If yes, fire-and-forget.

### P2-3: Missing Partial Index for Queue Queries

**Problem:** Drain and POST handler query `status IN ('processing', 'downloading')` globally (no `publisher_id`). Existing indexes are on `(publisher_id, ...)` — no help for global filters. Every drain call runs sequential scans.

**Root Cause:** New query pattern added without corresponding index.

**Fix:** Partial index covering only active statuses (stays small as most rows are completed/failed).

```sql
-- supabase/migrations/20260316_add_status_partial_index.sql
CREATE INDEX IF NOT EXISTS idx_ai_video_gens_status_active
  ON ai_video_generations(status, created_at ASC)
  WHERE status IN ('pending', 'processing', 'downloading');
```

**Prevention:** When adding a new query pattern, run EXPLAIN ANALYZE and check for Seq Scan. Add index in same PR.

### P2-4: Global Count Query Not Parallelized

**Problem:** POST handler ran 3 COUNT queries: user active + user hourly (parallel) then global active (sequential). One unnecessary round-trip.

**Fix:** Added global count to existing `Promise.all`:

```typescript
const [{ count: activeCount }, { count: recentCount }, { count: globalActiveCount }] = await Promise.all([
  // user active count
  // user hourly count
  // global active count (was sequential, now parallel)
])
```

### P2-5: Drain Missing Model Filter

**Problem:** `drainPendingJobs` fetched all pending rows regardless of `model` and submitted them all via `submitSeedanceJob`. Would break if a non-BytePlus model is re-added.

**Fix:** One-line filter:

```typescript
.eq('model', 'seedance-1-5')
```

**Prevention:** When submitting to a specific provider, explicitly filter on that model in the queue query.

## Recurring Patterns

| Pattern | Occurrences | Prevention |
|---------|-------------|------------|
| NaN env var bypass | Todo #257 (PR #118), Finding #2 (PR #119) | Extract shared `parseIntEnv` to `src/lib/utils/env.ts` |
| Duplicated object construction | SeedanceOptions (drain vs POST), webhook URL (drain vs POST) | Store built form in DB; single source of truth |
| Missing index for new queries | This PR, prior carousel queries | EXPLAIN ANALYZE checklist in PR template |
| Blocking await on background work | This PR (drain), prior n8n webhook | Default to fire-and-forget for non-response-critical work |

## Related Documents

- `docs/solutions/security-issues/video-generator-code-review-p1-p2-fixes.md` — Prior AI video P1/P2 fixes
- `docs/solutions/security-issues/ai-video-api-concurrency-rate-limiting.md` — Per-user rate limiting
- `docs/solutions/security-issues/byteplus-webhook-p1-fixes-credit-refund-idempotency-size-guard.md` — Webhook credit/CAS fixes
- `docs/solutions/integration-issues/byteplus-webhook-polling-race-condition-cas-idempotency.md` — CAS idempotency pattern
- `docs/solutions/architecture-issues/credit-based-billing-ai-video-generation.md` — Credit billing architecture
- `docs/solutions/code-review/byteplus-tos-video-storage-pr118-p1-p2-fixes.md` — PR #118 review (NaN pattern origin)
