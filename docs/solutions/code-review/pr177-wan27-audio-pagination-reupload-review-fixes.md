---
title: "PR #177 Wan 2.7 Audio/Pagination/Reupload – Code Review Fixes (6 Issues)"
date: 2026-04-08
category: code-review
severity: P2
modules:
  - src/app/api/ai-videos/enhance-prompt/route.ts
  - src/lib/ai/dashscope-video-provider.ts
  - src/app/api/ai-videos/upload-audio/route.ts
  - src/app/api/cron/ai-video-reupload/route.ts
  - src/components/ai-videos/AiVideoStudio.tsx
  - src/lib/ai/ai-video-models.ts
tags:
  - wan2.7
  - audio-upload
  - pagination
  - reupload-cron
  - debug-logging
  - timeout
  - cas-guard
  - maxDuration
  - code-review
symptoms:
  - Full user prompts logged to production console in enhance-prompt and dashscope-video-provider
  - upload-audio route missing maxDuration — 15MB uploads at risk of Vercel timeout
  - Reupload cron retry recovery could push past 120s maxDuration
  - Retry recovery lacked CAS guard and null check, risking duplicate processing
  - Pagination offset drifted when optimistic state diverged from server video count
  - audioMinDuration/audioMaxDuration config never validated server-side
root_cause: >
  Six independent issues across a 6-feature PR: debug console.log statements left in
  production paths, missing maxDuration on upload route, no time budget guard on cron
  retry phase, missing CAS on recovery path, optimistic UI state used as pagination
  offset source-of-truth, and dead model config with no validation implementation.
resolution_summary: >
  All fixed in commit 2a755d7f: removed 4 debug logs, added maxDuration=30,
  added 90s time budget guard, added CAS + null check + reset-on-failure to retry
  recovery, tracked serverVideoCount separately for pagination, added TODO for
  audio duration validation.
---

# PR #177 Code Review: 6 Hardening Fixes

## Context

PR #177 by @kenooimh added 6 features: Wan 2.7 audio upload, video pagination, lightbox black frame fix, DashScope reupload retry recovery, prompt_extend default change, and metadata badges. A 7-agent code review (security sentinel, performance oracle, architecture strategist, TypeScript reviewer, simplicity reviewer, agent-native reviewer, learnings researcher) identified 6 issues — 5 P2, 1 P3. All fixed before merge.

## Root Cause

The issues fell into 5 categories:
1. **Debug hygiene** — console.log of user content left in production
2. **Route config** — missing maxDuration on file upload endpoint
3. **Cron safety** — retry phase could exceed function timeout
4. **Concurrency** — retry recovery lacked CAS idempotency guard
5. **UI state** — optimistic inserts polluted pagination offset

## Fixes

### Fix 1: Debug Logs Removed

**Files**: `enhance-prompt/route.ts`, `dashscope-video-provider.ts`

Removed 3 `console.log` calls from enhance-prompt that dumped raw/enhanced prompts. Restored `NODE_ENV !== 'production'` guard on DashScope request body log:

```ts
// Before — unconditional in production
console.log('[dashscope] submitWanJob request:', JSON.stringify(requestBody, null, 2))

// After — dev only
if (process.env.NODE_ENV !== 'production') {
  console.log('[dashscope] submitWanJob request:', JSON.stringify(requestBody, null, 2))
}
```

### Fix 2: maxDuration on Upload-Audio

**File**: `upload-audio/route.ts`

Added `export const maxDuration = 30` — 15MB audio upload over slow connections could exceed Vercel's default 10-15s timeout.

### Fix 3: Cron Time Budget Guard

**File**: `ai-video-reupload/route.ts`

Captured `cronStartMs = Date.now()` at handler start. Before retry recovery phase, check elapsed time against 90s budget:

```ts
const elapsedMs = Date.now() - cronStartMs
const RETRY_TIME_BUDGET_MS = 90_000

if (elapsedMs < RETRY_TIME_BUDGET_MS) {
  // ... DashScope retry recovery ...
} else {
  console.log(`[reupload] skipping retry recovery — main batch took ${elapsedMs}ms`)
}
```

### Fix 4: Retry Recovery CAS + Null Guard

**File**: `ai-video-reupload/route.ts`

Three additions to the retry recovery loop:

1. **Null guard**: `if (!row.external_task_id) continue`
2. **CAS claim**: `failed → uploading` before re-polling (prevents duplicate work)
3. **Reset on failure**: All error paths reset row back to `failed`

```ts
// CAS: claim row before re-polling
const { data: claimed } = await serviceClient
  .from('ai_video_generations')
  .update({ reupload_status: REUPLOAD_UPLOADING })
  .eq('id', row.id)
  .eq('reupload_status', 'failed')
  .select('id')
  .maybeSingle()

if (!claimed) continue

try {
  // ... poll + download ...
} catch (err) {
  // Reset back to failed for next cycle
  await serviceClient.from('ai_video_generations')
    .update({ reupload_status: 'failed' }).eq('id', row.id)
}
```

### Fix 5: Pagination Offset Fix

**File**: `AiVideoStudio.tsx`

Added `serverVideoCount` state separate from `videos.length`. Optimistic inserts no longer pollute the offset:

```ts
const [serverVideoCount, setServerVideoCount] = useState(initialVideos.length)

async function handleLoadMore() {
  const res = await fetch(`/api/ai-videos?offset=${serverVideoCount}`)
  // ...
  setServerVideoCount(prev => prev + newVideos.length)
}
```

### Fix 6: Audio Duration TODO

**File**: `ai-video-models.ts`

Added TODO comment on `audioMinDuration` — config exists but neither upload endpoint nor POST handler validates audio duration against bounds.

## Verification

- TypeScript: clean (no errors)
- Production build: successful
- Commit `2a755d7f` pushed to PR branch, PR merged to main

## Prevention Checklist

### Debug Log Hygiene
- [ ] Search diff for `console.log` and `JSON.stringify` inside `src/app/api/` — hard block
- [ ] Gate debug output with `NODE_ENV !== 'production'` or remove before merge

### maxDuration on Upload/I/O Routes
- [ ] Every new `route.ts` that does file upload, CDN fetch, or multi-step AI calls must export `maxDuration`
- [ ] Default Vercel timeout is 10-15s — any file >5MB needs explicit `maxDuration`

### Cron Time Budgets
- [ ] Size batch so `N × per-item-time < 90s`, leaving 30s safety margin
- [ ] Retry/recovery blocks appended to existing crons must have per-cycle caps AND time budget guards

### CAS on Retry/Recovery Paths
- [ ] `UPDATE ... SET status='X' WHERE status='X'` is a no-op CAS — update value must differ from WHERE value
- [ ] Chain `.select('id').maybeSingle()` after CAS — null = another handler won, bail
- [ ] Wrap all post-CAS work in try-catch; reset to pre-claim state on failure

### Pagination with Optimistic UI
- [ ] Track server-confirmed count separately from optimistic local state
- [ ] Never use `array.length` as offset when the array includes optimistic/pending items

## Related Documentation

### CAS Idempotency
- [`byteplus-webhook-polling-race-condition-cas-idempotency.md`](../integration-issues/byteplus-webhook-polling-race-condition-cas-idempotency.md) — Canonical CAS reference
- [`dashscope-failed-reupload-retry-recovery.md`](../integration-issues/dashscope-failed-reupload-retry-recovery.md) — CAS applied to reupload retry

### maxDuration
- [`video-generator-code-review-p1-p2-fixes.md`](../security-issues/video-generator-code-review-p1-p2-fixes.md) — "Does it do I/O? Add maxDuration"
- [`podcast-audio-wizard-merge-code-review-fixes.md`](podcast-audio-wizard-merge-code-review-fixes.md) — Missing maxDuration caused guaranteed timeouts

### Cron Time Budgets
- [`ai-video-immediate-cdn-serve-background-reupload.md`](../performance-issues/ai-video-immediate-cdn-serve-background-reupload.md) — Reupload cron architecture

### Debug Logging
- [`figma-templates-pr147-review-fixes.md`](figma-templates-pr147-review-fixes.md) — "No console.log in production" rule
- [`pr95-rag-feature-restore-multi-issue-review.md`](pr95-rag-feature-restore-multi-issue-review.md) — Debug JSON.stringify left in production

### Pagination
- [`postgrest-filter-injection-unsanitized-interests-2026-04-06.md`](../security-issues/postgrest-filter-injection-unsanitized-interests-2026-04-06.md) — Offset drift when WHERE clause changes during processing
