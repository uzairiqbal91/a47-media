---
title: "BytePlus TOS Video Storage Code Review - P1/P2 Fixes"
category: "code-review"
date: "2026-03-16"
tags:
  - storage
  - byteplus-tos
  - rate-limiting
  - feature-flag
  - ai-videos
  - code-review
  - type-safety
  - error-handling
severity: "P1/P2"
modules:
  - "src/app/api/ai-videos/route.ts"
  - "src/app/api/ai-videos/[id]/route.ts"
  - "src/app/api/webhook/byteplus-video/route.ts"
  - "src/lib/storage/upload-video.ts"
  - "src/lib/storage/tos-client.ts"
  - "src/lib/ai/ai-video-models.ts"
  - "src/components/ai-videos/AiVideoStudio.tsx"
symptoms:
  - "Rate limiter fails open when DB query returns null count or env vars parse to NaN"
  - "~70 lines of download+validate+upload logic duplicated between poll route and webhook handler"
  - "Unsafe `as StorageProvider` cast on untrusted DB data"
  - "storage_provider marked optional in TypeScript but NOT NULL with default in DB"
  - "deleteVideoFromStorage error crashes entire DELETE handler"
  - "Sequential submission loop for quantity=4 risks Vercel function timeout"
  - "TOS credential fallback silently uses BYTEPLUS_AK/SK without warning"
  - "NEXT_PUBLIC_SUPABASE_URL non-null assertion produces broken URL if env var is unset"
---

# BytePlus TOS Video Storage Code Review - P1/P2 Fixes

## Problem

Code review of PR #118 "feat(storage): BytePlus TOS video storage with feature flag" found 7 issues across the AI video generation pipeline: 1 P1 (rate limit bypass) and 6 P2 (duplication, type safety, error handling, performance, credential coupling, env var validation).

PR #118 added dual-backend video storage (TOS + Supabase) with feature flag routing, per-user concurrency and hourly rate limiting, and shared upload/delete functions.

## Root Cause Analysis

1. **Rate limit fail-open (P1)**: `Number(process.env.MAX_USER_CONCURRENT_JOBS ?? 2)` returns NaN for invalid strings like `"abc"`, and `NaN + quantity > NaN` is `false`. Additionally, Supabase count query errors return `null`, which bypasses the `activeCount !== null &&` guard.

2. **Duplicated download logic (P2)**: Poll route and webhook handler independently implemented ~70 lines of identical download, content-type validation, size guard, and upload logic. A file header comment acknowledged this: "Keep in sync if that logic changes" — a red flag for extraction.

3. **Unsafe type cast (P2)**: `row.storage_provider as StorageProvider` on DB data tells TypeScript "trust me" but provides zero runtime validation.

4. **Interface/schema mismatch (P2)**: `storage_provider?: 'supabase' | 'tos'` marked optional in TypeScript while the DB column is `NOT NULL DEFAULT 'supabase'`.

5. **Unhandled storage error (P2)**: `deleteVideoFromStorage` call had a "non-fatal" comment but no try/catch, crashing the DELETE handler on storage errors.

6. **Sequential timeout risk (P2)**: `for` loop submitting quantity=4 jobs sequentially, each with 30s timeout + 3 retries, could exceed 120s `maxDuration`.

7. **Silent credential fallback (P2)**: TOS client falls back from `TOS_ACCESS_KEY` to `BYTEPLUS_AK` without any indication, coupling two services' credentials implicitly.

## Solution

### Fix 1 — Rate Limit Fail-Closed (P1)

**File**: `src/app/api/ai-videos/route.ts`

Added `parseIntEnv()` helper with NaN fallback. Changed both rate limit checks to fail closed (503) on null count. Also parallelized the two independent count queries.

```typescript
function parseIntEnv(name: string, fallback: number): number {
  const raw = process.env[name]
  if (!raw) return fallback
  const n = parseInt(raw, 10)
  if (Number.isNaN(n) || n < 0) return fallback
  return n
}

const maxConcurrent = parseIntEnv('MAX_USER_CONCURRENT_JOBS', 2)
const maxHourly = parseIntEnv('MAX_USER_HOURLY_VIDEOS', 50)

const [{ count: activeCount }, { count: recentCount }] = await Promise.all([
  serviceClient.from('ai_video_generations').select('*', { count: 'exact', head: true })
    .eq('publisher_id', user.id).in('status', ['pending', 'processing', 'downloading']),
  serviceClient.from('ai_video_generations').select('*', { count: 'exact', head: true })
    .eq('publisher_id', user.id).gte('created_at', oneHourAgo),
])

if (activeCount === null || recentCount === null) {
  return NextResponse.json(
    { error: 'Unable to verify rate limits. Please try again.' },
    { status: 503 }
  )
}
```

### Fix 2 — Extract Shared Download+Validate+Upload (P2)

**File**: `src/lib/storage/upload-video.ts`

Created `downloadAndUploadVideo()` with a discriminated union return type. Eliminated ~100 lines of duplication between poll and webhook routes.

```typescript
export type DownloadAndUploadResult =
  | { ok: true; storagePath: string; videoUrl: string; storageProvider: StorageProvider }
  | { ok: false; reason: string }

export async function downloadAndUploadVideo(
  params: DownloadAndUploadParams,
): Promise<DownloadAndUploadResult> {
  const { videoUrl, publisherId, rowId, serviceClient } = params

  const videoResponse = await fetch(videoUrl, {
    signal: AbortSignal.timeout(120_000),
  })
  if (!videoResponse.ok) {
    return { ok: false, reason: `Failed to download video (HTTP ${videoResponse.status})` }
  }

  const contentType = videoResponse.headers.get('content-type') ?? ''
  if (!contentType.startsWith('video/')) {
    return { ok: false, reason: 'Provider returned non-video content' }
  }

  // Size guards (Content-Length header + post-download buffer check)
  const contentLength = Number(videoResponse.headers.get('content-length') ?? 0)
  if (contentLength > MAX_VIDEO_SIZE) {
    return { ok: false, reason: 'Video file too large (>100MB)' }
  }

  const videoBuffer = Buffer.from(await videoResponse.arrayBuffer())
  if (videoBuffer.byteLength > MAX_VIDEO_SIZE) {
    return { ok: false, reason: 'Video file too large (>100MB)' }
  }

  const result = await uploadVideoToStorage(videoBuffer, publisherId, rowId, serviceClient)
  return { ok: true, ...result }
}
```

Callers become simple:
```typescript
const dlResult = await downloadAndUploadVideo({ videoUrl, publisherId: row.publisher_id, rowId: row.id, serviceClient })
if (!dlResult.ok) {
  await serviceClient.from('ai_video_generations').update({ status: 'failed', error_message: dlResult.reason }).eq('id', row.id)
  await refundVideoCredits(serviceClient, row.id, row.publisher_id, row.credit_cost, dlResult.reason)
  return NextResponse.json({ received: true })
}
```

### Fix 3 — Type Guard for StorageProvider (P2)

**File**: `src/app/api/ai-videos/[id]/route.ts`

```typescript
function isStorageProvider(v: unknown): v is StorageProvider {
  return v === 'supabase' || v === 'tos'
}

// Usage in DELETE handler:
const provider: StorageProvider = isStorageProvider(row.storage_provider)
  ? row.storage_provider : 'supabase'
```

Also made `storage_provider` non-optional in `AiVideoGeneration` interface to match DB `NOT NULL DEFAULT`.

### Fix 4 — DELETE Handler Crash Guard (P2)

**File**: `src/app/api/ai-videos/[id]/route.ts`

```typescript
if (row.storage_path) {
  try {
    const provider: StorageProvider = isStorageProvider(row.storage_provider)
      ? row.storage_provider : 'supabase'
    await deleteVideoFromStorage(row.storage_path, provider, serviceClient)
  } catch (err) {
    console.error('[ai-videos] Storage delete failed (non-fatal):', err instanceof Error ? err.message : err)
  }
}
```

### Fix 5 — Parallel Submissions (P2)

**File**: `src/app/api/ai-videos/route.ts`

```typescript
await Promise.allSettled(
  rowIds.map(async (rowId) => {
    try {
      const taskId = await submitSeedanceJob(prompt.trim(), seedanceOpts, negativePromptStr)
      await serviceClient.from('ai_video_generations')
        .update({ status: 'processing', external_task_id: taskId }).eq('id', rowId)
    } catch (err) {
      await serviceClient.from('ai_video_generations')
        .update({ status: 'failed', error_message: 'Failed to submit to model API' }).eq('id', rowId)
      await refundVideoCredits(serviceClient, rowId, user.id, perVideoCost, 'submission failed')
    }
  })
)
```

### Fix 6 — Credential Fallback Warning (P2)

**File**: `src/lib/storage/tos-client.ts`

```typescript
if (!process.env.TOS_ACCESS_KEY && process.env.BYTEPLUS_AK) {
  console.warn('[tos-client] Using BYTEPLUS_AK/SK fallback — set TOS_ACCESS_KEY/TOS_SECRET_KEY for independent credential rotation')
}
```

### Fix 7 — URL Validation (P2)

**File**: `src/lib/storage/upload-video.ts`

```typescript
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL
if (!SUPABASE_URL) throw new Error('NEXT_PUBLIC_SUPABASE_URL is not configured')
```

## Prevention Strategies

### PR Review Checklist for Rate Limiting, Storage, and Webhook Handlers

**Rate Limiting:**
- [ ] Does the rate limit check **deny** when the DB count is null or the query fails?
- [ ] Are all numeric thresholds parsed from env vars with explicit NaN/undefined handling?
- [ ] Does the rate limit use a "fail closed" pattern (deny on error, not allow)?

**Storage (Download / Upload):**
- [ ] Is download+validate+upload logic in a **single shared function**, not duplicated?
- [ ] Does each `fetch()` call have an explicit timeout via `AbortSignal.timeout()`?
- [ ] Is the URL validated against the SSRF allowlist **before** any fetch?

**Webhook Handlers:**
- [ ] Are all `catch` blocks logging with structured context (job ID, user ID, operation)?
- [ ] Do "non-fatal" catch blocks at minimum log the error?
- [ ] Are DB query results validated at runtime, not just cast with `as T`?

**General:**
- [ ] Are sequential external API calls justified, or can any be parallelized?
- [ ] Is `maxDuration` set and sufficient for the worst-case path?
- [ ] Are credit refund/cleanup paths tested for failure?

## Related Documentation

- [AI Video Generator — P1/P2 Code Review Fixes](../security-issues/video-generator-code-review-p1-p2-fixes.md) — Infrastructure baseline (maxDuration, storage RLS, stale cleanup)
- [BytePlus Webhook P1 Fixes](../security-issues/byteplus-webhook-p1-fixes-credit-refund-idempotency-size-guard.md) — Missing credit refunds, broken CAS guard
- [Webhook/Poll Race Condition (CAS Idempotency)](../integration-issues/byteplus-webhook-polling-race-condition-cas-idempotency.md) — `downloading` intermediate status pattern
- [BytePlus TOS Endpoint Mismatch](../integration-issues/byteplus-tos-video-storage-endpoint-mismatch.md) — `bytepluses.com` vs `volces.com`
- [Per-User Concurrency and Rate Limiting](../security-issues/ai-video-api-concurrency-rate-limiting.md) — DB-backed rate limit pattern
- [Credit-Based Billing](../architecture-issues/credit-based-billing-ai-video-generation.md) — Upfront deduct, idempotent refund
- [Supabase CHECK Constraint Missing Status](../database-issues/supabase-check-constraint-missing-cas-status.md) — `downloading` status migration

## Files Changed

| File | Change |
|------|--------|
| `src/app/api/ai-videos/route.ts` | `parseIntEnv()`, fail-closed rate limits, `Promise.all` queries, `Promise.allSettled` submissions |
| `src/lib/storage/upload-video.ts` | New `downloadAndUploadVideo()` shared function |
| `src/app/api/ai-videos/[id]/route.ts` | Uses shared download function, `isStorageProvider()` guard, try/catch on delete |
| `src/app/api/webhook/byteplus-video/route.ts` | Uses shared download function, removed stale sync comment |
| `src/lib/storage/tos-client.ts` | Credential fallback warning |
| `src/lib/ai/ai-video-models.ts` | `storage_provider` made non-optional |
| `src/components/ai-videos/AiVideoStudio.tsx` | Added `storage_provider` to optimistic UI objects |
