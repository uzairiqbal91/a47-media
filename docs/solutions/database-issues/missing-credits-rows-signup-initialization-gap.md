---
title: "Missing credits rows for new users due to signup initialization gap"
category: "database-issues"
severity: "high"
component: "credits-system, dashboard-layout"
tags:
  - credits
  - user-registration
  - initialization
  - data-consistency
  - backfill
date: "2026-03-02"
status: "resolved"
---

# Missing Credits Rows — Signup Initialization Gap

## Problem

New registered users had no rows in the `credits` table. The `publishers` table had 34 rows but `credits` only had 31 — a mismatch of 3 users. Affected users (e.g., `333e6984-4f64-412e-a2df-64a5f33a1538` / "Jes Min") could not generate content because the `deduct_credit()` Postgres function fails with "Insufficient credits" when no credits row exists.

**Symptom**: HTTP 402 "Insufficient credits" on content generation for users who registered after Feb 23, 2026.

## Root Cause

The credits initialization system had a structural gap with four contributing factors:

1. **Missing trigger on signup**: The `handle_new_user()` Supabase trigger creates a `publishers` row when users register, but does NOT create a corresponding `credits` row.

2. **Lazy initialization unreachable**: The `GET /api/credits` route (`src/app/api/credits/route.ts`) contains lazy initialization logic that creates a credits row with 1000 balance when it encounters a PGRST116 error (no rows found), but **nothing in the normal user flow ever calls this endpoint**.

3. **Dashboard bypasses lazy init**: The dashboard layout (`src/app/dashboard/layout.tsx`) queries credits directly from Supabase:
   ```ts
   supabase.from('credits').select('balance').eq('publisher_id', user.id).single()
   ```
   If no row exists, it returns `null` via `creditsResult.data?.balance ?? null`. It never triggers the lazy init in `/api/credits`.

4. **One-time backfill was insufficient**: A previous backfill on Feb 23, 2026 created credits rows for 31 existing publishers, but any users registering after that date fell back into the same gap.

**Key insight**: The lazy init in `GET /api/credits` was a false safety net — it only protects code paths that actually call it, and no UI path did.

## Solution

### Fix 1: Dashboard Layout Auto-Initialization (Code Change)

**File**: `src/app/dashboard/layout.tsx`

Added automatic credits initialization when the dashboard detects a missing credits row:

```typescript
import { createClient, createServiceClient } from '@/lib/supabase/server'

// After the credits query...
let creditBalance = creditsResult.data?.balance ?? null
if (creditsResult.error?.code === 'PGRST116') {
  try {
    const serviceClient = await createServiceClient()
    const { data: newCredits } = await serviceClient
      .from('credits')
      .insert({ publisher_id: user.id, balance: 1000 })
      .select('balance')
      .single()
    if (newCredits) creditBalance = newCredits.balance
  } catch {
    // Silently fail — header will show null balance
  }
}
```

**Why service role**: The `credits` table has RLS enabled. `createServiceClient()` bypasses RLS to insert the row on behalf of the new user.

### Fix 2: SQL Backfill for Existing Users

Executed in Supabase SQL editor:

```sql
-- Step 1: Create credits rows for publishers missing them
INSERT INTO credits (publisher_id, balance)
SELECT id, 1000
FROM publishers
WHERE id NOT IN (SELECT publisher_id FROM credits)
ON CONFLICT (publisher_id) DO NOTHING;

-- Step 2: Audit trail for new rows
INSERT INTO credit_transactions (publisher_id, type, amount, description, balance_after)
SELECT publisher_id, 'bonus', 1000, 'Initial credit allocation (backfill Mar 2026)', 1000
FROM credits
WHERE publisher_id NOT IN (
  SELECT DISTINCT publisher_id FROM credit_transactions
);
```

**Result**: 3 users backfilled (Afshan Azeem, Rafia, Jes Min). 34 publishers = 34 credits rows.

## Verification

```sql
SELECT
  (SELECT COUNT(*) FROM publishers) as publisher_count,
  (SELECT COUNT(*) FROM credits) as credits_count;
-- Expected: both 34, matching

SELECT balance FROM credits
WHERE publisher_id = '333e6984-4f64-412e-a2df-64a5f33a1538';
-- Expected: 1000
```

Both verified passing after fix.

## Prevention Strategies

### 1. Lazy Init in Unused Code Paths is a False Safety Net

Never treat "we have an initialization route" as equivalent to "initialization happens automatically." If no code path calls the route, it provides zero protection. The dashboard layout queried Supabase directly, bypassing the `/api/credits` route entirely.

**Rule**: If you can't enumerate all callers of a lazy-init endpoint, assume it's dead code.

### 2. One-Time Backfills Without Structural Fixes Leave Gaps

A backfill fixes existing data but doesn't fix *how data gets created*. Before backfilling, always fix the registration process itself. Test by creating a new account and verifying all dependent rows exist.

**Rule**: A backfill is a band-aid, not a solution. Fix the signup flow first, then backfill.

### 3. Trigger Chains — Cascade Dependent Row Creation

When table A's INSERT triggers dependent row creation (e.g., `publishers` → `credits`), use a database trigger rather than relying on app code. Triggers survive code refactors, new entry points, and developer memory lapses.

**Recommended**: A Postgres trigger on `publishers` INSERT to auto-create `credits` row would be even more robust than the app-level fix applied here.

### 4. Row Count Verification

After any signup-related deployment, verify parent-dependent table row counts match:

```sql
SELECT
  (SELECT COUNT(*) FROM publishers) as publishers,
  (SELECT COUNT(*) FROM credits) as credits,
  COUNT(*) FILTER (WHERE c.publisher_id IS NULL) as orphaned
FROM publishers p
LEFT JOIN credits c ON p.id = c.publisher_id;
```

`orphaned > 0` = structural problem still exists.

## Related Documentation

- [Credits Table Backfill (Feb 2026)](../data-operations/credits-table-backfill-for-existing-publishers.md) — Previous backfill for 31 publishers
- [Atomic Credit System Architecture](../architecture-decisions/atomic-credit-system-with-postgres-functions.md) — `deduct_credit()` and `refund_credit()` Postgres functions
- [Publishers Column Mismatch](../logic-errors/publishers-table-column-mismatch-silent-failure.md) — Related publisher initialization issue
- [Supabase Table Name Mismatch](../database-issues/supabase-table-name-mismatch-content-runs-vs-runs.md) — Another silent Supabase query failure
