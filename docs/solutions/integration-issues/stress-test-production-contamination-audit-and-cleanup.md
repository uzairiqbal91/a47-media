---
title: "Production Data Contamination from Stress Tests — Pagination Bug in User Cleanup Script"
category: integration-issues
tags: [stress-testing, supabase, pagination, cleanup, data-contamination, listUsers, mock-provider]
module: AI Video Generator
symptom: "75 test users, 162 video rows, 50 credit rows left in production Supabase after stress testing. 6 mock videos stuck as 'processing' blocking global concurrency slots. Cleanup script fails with 'Database error finding users' on large auth tables."
root_cause: "cleanup-test-users.ts uses single listUsers({ perPage: 1000 }) call which fails when auth table has 300+ users. Same pagination bug previously found and fixed in stress-test-status/route.ts."
date_solved: 2026-03-19
---

# Production Data Contamination from Stress Tests

## Problem

After completing Tier 1-2 stress testing (March 18-19, 2026), production Supabase contained residual test artifacts:

| Artifact | Count | Pattern |
|----------|-------|---------|
| Auth users (stress-test) | 50 | `stress-test-{i}@a47-test.local` |
| Auth users (signup-surge) | 25 | `stress-signup-{i}@a47-test.local` |
| Video generation rows | 162 | Owned by test user IDs |
| Credit rows | 50 | Owned by stress-test users |
| Mock videos stuck processing | 6 | `external_task_id LIKE 'mock-%'` AND `status = 'processing'` |

The cleanup script (`scripts/stress-test/cleanup-test-users.ts`) could not run due to a `listUsers` pagination bug — the same bug previously discovered and fixed in `src/app/api/stress-test-status/route.ts`.

## Root Cause

Supabase's `auth.admin.listUsers()` fails with "Database error finding users" (HTTP 500) when called with `perPage: 1000` on auth tables with 300+ users. The cleanup script used a single unpaginated call:

```typescript
// BROKEN — fails on large auth tables
const { data: { users } } = await supabase.auth.admin.listUsers({ perPage: 1000 });
```

The fix (already applied to `stress-test-status/route.ts`) is to paginate at 100 users per page:

```typescript
// WORKING — paginate at 100/page
let allUsers: User[] = [];
let page = 1;
while (true) {
  const { data: { users } } = await supabase.auth.admin.listUsers({ page, perPage: 100 });
  if (!users || users.length === 0) break;
  allUsers.push(...users);
  page++;
}
```

## Immediate Fix Applied

### 6 Stuck Mock Videos (Fixed March 19)

Six videos with `mock-*` task IDs were stuck as `processing`, occupying global concurrency slots and potentially blocking real video generation:

```sql
UPDATE ai_video_generations
SET status = 'failed', error_message = 'Mock test cleanup — never completed'
WHERE external_task_id LIKE 'mock-%' AND status = 'processing';
-- 6 rows updated
```

All 6 belonged to `stress-test-1@a47-test.local` (publisher `e14f2164-eb08-4908-aa4a-1228c5cb96f3`), balance 70 credits.

## Remaining Cleanup Steps

### 1. Fix cleanup script pagination

Apply the same pagination fix from `stress-test-status/route.ts` to `scripts/stress-test/cleanup-test-users.ts`. Search for `listUsers` and replace with paginated loop (100/page).

### 2. Run cleanup

```bash
npx tsx scripts/stress-test/cleanup-test-users.ts --dry-run  # Preview
npx tsx scripts/stress-test/cleanup-test-users.ts             # Execute
```

### 3. Verify zero artifacts

```sql
SELECT count(*) FROM auth.users WHERE email LIKE 'stress-test-%@a47-test.local';
SELECT count(*) FROM auth.users WHERE email LIKE 'stress-signup-%@a47-test.local';
SELECT count(*) FROM ai_video_generations WHERE publisher_id IN (
  SELECT id FROM auth.users WHERE email LIKE 'stress-%@a47-test.local'
);
```

All should return 0.

### 4. Re-enable production guard

Add back to `src/app/api/stress-test-status/route.ts`:

```typescript
if (process.env.VERCEL_ENV === 'production') {
  return NextResponse.json({ error: 'Not found' }, { status: 404 });
}
```

### 5. Remove mock provider code

Search for `MOCK` in `src/lib/ai/ai-video-providers.ts` and remove all mock-related code (constants, functions, conditional returns).

### 6. Remove mock shortcut in poll route

Remove the `if (row.external_task_id?.startsWith('mock-'))` block (~10 lines) from `src/app/api/ai-videos/[id]/route.ts`.

## Risk Assessment

| Issue | Risk | Reason |
|-------|------|--------|
| 75 test users in auth | LOW | Pattern-matched emails, no real user collision possible |
| 162 video rows | LOW | Owned by test user IDs, invisible to real users via RLS |
| 50 credit rows | LOW | Owned by test user IDs, no billing impact |
| Mock videos stuck processing | **FIXED** | Were blocking concurrency — marked failed |
| stress-test-status endpoint exposed | MEDIUM | Protected by shared secret, but should not be accessible in production |
| Mock provider code in production | LOW | Only activates with `USE_MOCK_PROVIDER=true` (never set in prod) |

## Prevention

1. **Fix cleanup script before any future test runs** — apply pagination fix
2. **Always run cleanup immediately after testing** — don't leave test data overnight
3. **Add post-test verification to runbook** — SQL queries to confirm zero artifacts
4. **Consider separate Supabase project for load testing** — eliminates contamination risk entirely
5. **Mock job lifecycle** — mock provider should auto-expire jobs after 5 minutes to prevent stuck `processing` state

## Related Documentation

- `scripts/stress-test/CHANGES-TO-REVERT.md` — Full revert checklist
- `docs/plans/2026-03-17-stress-test-runbook.md` — Stress test runbook
- `docs/solutions/integration-issues/tier-2-platform-verification-k6-load-testing.md` — Tier 2 test results
- `docs/solutions/integration-issues/byteplus-stress-testing-webhook-concurrency-and-completion-tracking.md` — Tier 1 test results
- `docs/byteplus-readiness-report-march-2026.md` — Hackathon readiness report
