---
title: Supabase CHECK constraint missing 'downloading' status causes silent webhook failure
type: bug_fix
category: database-issues
severity: high
date: 2026-03-13
status: resolved
tags: [supabase, check-constraint, postgresql, webhook, cas, downloading, ai-video-generation, silent-failure]
components: [ai-video-generations-table, byteplus-video-webhook, ai-video-polling]
symptoms:
  - Video stuck loading in UI after webhook returns 200
  - Vercel function detail shows PATCH 400 to Supabase (157ms — too fast for download)
  - Webhook try-catch resets row to processing, masking the real error
  - Polling fallback eventually completes the video (60s cycle)
  - No explicit error in Vercel function logs (caught and swallowed)
root_cause: PostgreSQL CHECK constraint on ai_video_generations.status did not include 'downloading', causing PATCH to fail with error 23514 when CAS guard attempted processing→downloading transition
resolution: Added 'downloading' to CHECK constraint via ALTER TABLE in Supabase SQL editor
pr: "#111"
migration: "20260313_ai_video_add_downloading_status.sql"
---

# Supabase CHECK Constraint Missing CAS Status (`downloading`)

## Problem

After merging PR #111 (CAS idempotency fix for webhook/polling race condition), the webhook endpoint appeared to work — returned HTTP 200 to BytePlus — but videos still required the polling fallback to complete. The webhook silently failed on every `succeeded` callback.

**Observable symptoms:**
- Video stuck on spinner in UI for 60+ seconds after BytePlus reported `succeeded`
- Vercel function detail showed PATCH to Supabase returned **400** in **157ms** (far too fast for a download attempt)
- Webhook logs showed callback received but no "Claimed row" or "Downloaded" messages
- Polling fallback completed the video on the next 60s cycle
- No error visible in standard Vercel function logs — only in function detail view

## Investigation Steps

1. **Submitted test video** ("Guy happily walking down the street") on production after PR #111 merge
2. **Waited 2+ minutes** — video still showing spinner, not completed
3. **Checked Vercel function logs** — Webhook received `succeeded` callback, returned 200, but no download/upload log lines
4. **Opened Vercel function detail** — PATCH request to Supabase returned **400** with **157ms** execution time
5. **Key insight**: 157ms is impossibly fast for a video download — the CAS guard itself was failing, not the download step
6. **Tested PATCH directly against Supabase** — Setting `status: 'downloading'` returned PostgreSQL error **23514** (check constraint violation)
7. **Verified constraint values** — `ai_video_generations_status_check` allowed: `pending`, `processing`, `completing`, `completed`, `failed`, `cancelled` — no `downloading`
8. **Confirmed `completing` was accepted** — Andre had added `completing` in an earlier migration, but PR #111 introduced `downloading` as a new intermediate status

## Root Cause

The `ai_video_generations` table has a PostgreSQL CHECK constraint that restricts the `status` column to a whitelist of allowed values:

```sql
-- Original constraint (from migration + Andre's update)
CHECK (status IN ('pending', 'processing', 'completing', 'completed', 'failed', 'cancelled'))
```

PR #111 introduced `downloading` as a new CAS intermediate status (replacing the broken no-op `processing→processing` guard), but **only updated the application layer** — TypeScript types, UI components, webhook/polling handlers. The database constraint was never updated.

When the webhook handler attempted the CAS transition:

```typescript
// This PATCH fails with PostgreSQL error 23514
await serviceClient
  .from('ai_video_generations')
  .update({ status: 'downloading' })  // 'downloading' not in CHECK constraint
  .eq('id', row.id)
  .eq('status', 'processing')
  .select('id')
  .maybeSingle()
```

The PATCH returned 400, `claimed` was null (falsy), and the webhook handler returned `{ received: true, ignored: true }` — treating it as "another handler already claimed this row" rather than a constraint violation.

**Why it was silent**: The try-catch in the webhook handler caught the error and reset the row to `processing`. The handler returned HTTP 200 to BytePlus. No error appeared in standard logs. Only the Vercel function detail view revealed the PATCH 400.

**Why polling still worked**: Polling uses the same CAS guard but runs on a 60s cycle. After the constraint was fixed, the next poll cycle claimed the row successfully.

## Working Solution

Added `downloading` to the CHECK constraint via Supabase SQL editor:

```sql
ALTER TABLE ai_video_generations
  DROP CONSTRAINT ai_video_generations_status_check;

ALTER TABLE ai_video_generations
  ADD CONSTRAINT ai_video_generations_status_check
  CHECK (status IN ('pending', 'processing', 'completing', 'downloading', 'completed', 'failed', 'cancelled'));
```

Migration file created at `supabase/migrations/20260313_ai_video_add_downloading_status.sql` (now archived at `supabase/migrations-archive/20260313_ai_video_add_downloading_status.sql` — the 2026-07-14 baseline recapture absorbed it).

## Verification

Two end-to-end tests confirmed the fix:

**Video 1** (pre-fix polling fallback):
- Webhook failed silently (PATCH 400), row reset to `processing`
- Polling completed video on next 60s cycle after constraint was fixed

**Video 2** (post-fix full webhook pipeline):
- 13:32:43 — POST /api/ai-videos → 202
- 13:32:44-45 — BytePlus callbacks: `queued` → `running`
- 13:33:22 — Webhook: `succeeded` → Claimed row → Downloaded video → Uploaded to storage → Completed
- 13:33:27 — Duplicate callback correctly rejected ("Row already claimed")
- **Total: ~45s** (38s generation + 5s download/upload)

All 5 webhook log points confirmed:
```
[byteplus-webhook] Callback received: { taskId, status: succeeded, hasVideoUrl: true }
[byteplus-webhook] Claimed row, starting download: { rowId, videoUrl }
[byteplus-webhook] Downloaded, uploading to storage: { rowId, bytes }
[byteplus-webhook] Video completed: { rowId, publicUrl }
[byteplus-webhook] Row already claimed by another handler: <rowId>  (duplicate callback)
```

## Files Changed

| File | Change |
|------|--------|
| Supabase SQL editor | Added `downloading` to CHECK constraint |
| `supabase/migrations-archive/20260313_ai_video_add_downloading_status.sql` | Migration file for the constraint change (pre-baseline; archived 2026-07-14) |

## Key Pattern: Schema-First Development for Status Machines

When adding new statuses to a state machine backed by a database CHECK constraint:

```
1. Update the CHECK constraint FIRST (migration)
2. Then update application code (types, handlers, UI)
3. Apply the migration to prod BEFORE the code merges
```

The reverse order (code first, DB later) creates a window where the application tries to write values the database rejects.

### Checklist for New Status Values

- [ ] CHECK constraint updated in migration file
- [ ] TypeScript type union updated
- [ ] UI components handle new status (spinner, labels, etc.)
- [ ] All handlers that write the new status are covered
- [ ] Migration applied to prod BEFORE the code merges — not "simultaneously". On this repo the two are structurally decoupled: migrations are hand-run in the Supabase SQL Editor / via `psql "$SUPABASE_DB_URL"`, while pushing to `main` auto-deploys the code. Nothing lands them together, so "simultaneously" is the code-first race wearing a safer name.

## Prevention Strategies

### 1. Schema-First Status Changes

Always start with the database when adding status values:

```sql
-- Migration runs BEFORE code deployment
ALTER TABLE ai_video_generations
  DROP CONSTRAINT ai_video_generations_status_check;
ALTER TABLE ai_video_generations
  ADD CONSTRAINT ai_video_generations_status_check
  CHECK (status IN ('pending', 'processing', 'completing', 'downloading', 'completed', 'failed', 'cancelled'));
```

### 2. CI Enum Validation

Add a build-time check that compares TypeScript status unions against migration files:

```typescript
// In a test or build script
const tsStatuses = ['pending', 'processing', 'completing', 'downloading', 'completed', 'failed', 'cancelled'];
const dbStatuses = parseCheckConstraintFromMigration('ai_video_generations');
expect(tsStatuses.sort()).toEqual(dbStatuses.sort());
```

### 3. Structured Error Logging for Supabase PATCH Failures

The CAS guard should distinguish between "lost the race" (expected) and "constraint violation" (bug):

```typescript
const { data: claimed, error } = await serviceClient
  .from('ai_video_generations')
  .update({ status: 'downloading' })
  .eq('id', row.id)
  .eq('status', 'processing')
  .select('id')
  .maybeSingle()

if (error) {
  // Log the actual Supabase error — don't treat all failures as race losses
  console.error('[byteplus-webhook] CAS update failed:', {
    rowId: row.id, code: error.code, message: error.message
  })
  return NextResponse.json({ received: true, error: true }, { status: 500 })
}

if (!claimed) {
  // This is the expected "lost the race" case
  console.log('[byteplus-webhook] Row already claimed:', row.id)
  return NextResponse.json({ received: true, ignored: true })
}
```

### 4. Test CAS Transitions Against Real Database

Integration tests should verify CAS transitions work against the actual Supabase instance (or a local PostgreSQL with matching constraints):

```typescript
test('CAS guard transitions processing → downloading', async () => {
  // Insert row in processing state
  const { data: row } = await serviceClient
    .from('ai_video_generations')
    .insert({ status: 'processing', /* ... */ })
    .select('id')
    .single()

  // Attempt CAS transition
  const { data: claimed, error } = await serviceClient
    .from('ai_video_generations')
    .update({ status: 'downloading' })
    .eq('id', row.id)
    .eq('status', 'processing')
    .select('id')
    .maybeSingle()

  expect(error).toBeNull()
  expect(claimed).not.toBeNull()
})
```

## Related Documentation

- [BytePlus webhook CAS race condition fix](../integration-issues/byteplus-webhook-polling-race-condition-cas-idempotency.md) — The PR #111 fix that introduced `downloading` status
- [Supabase table name mismatch](supabase-table-name-mismatch-content-runs-vs-runs.md) — Similar Supabase schema issue pattern
- [Video generator P1/P2 security fixes](../security-issues/video-generator-code-review-p1-p2-fixes.md) — Original `maxDuration`, RLS, stale cleanup
- [Webhook P1 fixes](../security-issues/byteplus-webhook-p1-fixes-credit-refund-idempotency-size-guard.md) — Earlier webhook hardening
- [Credit-based billing architecture](../architecture-issues/credit-based-billing-ai-video-generation.md) — Credit system context
- [Hackathon prep doc](../../hackathon.md) — Event context and load projections
- [Hackathon stress test brainstorm](../../brainstorms/2026-03-13-hackathon-stress-test-brainstorm.md) — Stress testing plan that would have caught this
