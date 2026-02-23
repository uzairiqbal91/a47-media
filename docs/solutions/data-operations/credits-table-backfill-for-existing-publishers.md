---
title: "Credits Table Backfill for Existing Publishers"
category: "data-operations"
severity: "high"
component: "credits-system"
tags:
  - credits
  - database-integrity
  - backfill
  - atomic-transactions
date: "2026-02-23"
status: "resolved"
---

# Credits Table Backfill for Existing Publishers

## Problem

The `credits` table was completely empty (0 rows) despite 31 active publishers in the `publishers` table. This meant no users had credit balance records. Content generation and refinement each cost 1 credit via the atomic `deduct_credit()` Postgres function, which would fail with "Insufficient credits" when trying to UPDATE a non-existent row.

The `GET /api/credits` route includes lazy initialization (auto-creates a row with 1000 credits on first access), but this only triggers when a user actively visits the app. Publishers who hadn't logged in since the credits feature was deployed had no row.

## Root Cause

The credits feature was added after users already existed. No migration or backfill was run during deployment to seed initial credit balances for existing publishers.

## Solution

Two SQL statements executed against production:

**Step 1: Backfill initial credit balances**

```sql
INSERT INTO credits (publisher_id, balance)
SELECT id, 1000
FROM publishers
ON CONFLICT (publisher_id) DO NOTHING;
```

**Step 2: Log audit trail**

```sql
INSERT INTO credit_transactions (publisher_id, type, amount, description, balance_after)
SELECT publisher_id, 'bonus', 1000, 'Initial credit allocation (backfill)', 1000
FROM credits;
```

**Result:** 31 rows created in `credits` (all balance=1000), 31 bonus transactions logged.

## Key Design Decisions

- **`ON CONFLICT DO NOTHING`**: Ensures idempotency. Safe to re-run without duplicates or overwriting existing balances.
- **`bonus` transaction type**: Clearly distinguishes backfill entries from user-facing operations (purchase, deduction, refund) in audit logs.
- **Audit trail**: Every backfill allocation is recorded in `credit_transactions` with `balance_after` snapshot, maintaining full traceability.

## Verification

```sql
SELECT COUNT(*) as credit_rows, MIN(balance) as min_bal, MAX(balance) as max_bal FROM credits;
-- Expected: 31 rows, min=1000, max=1000

SELECT COUNT(*) FROM credit_transactions WHERE type = 'bonus' AND description LIKE '%backfill%';
-- Expected: 31
```

## Prevention Strategies

- **Backfill migrations for new tables**: When introducing a table that depends on existing users, include a backfill script in the same deployment. Track expected row counts in migration comments.
- **Postgres trigger on publisher creation**: A trigger on `publishers` INSERT to auto-create a `credits` row would provide a structural guarantee rather than relying on application-level lazy init.
- **Deploy-time validation**: Compare `credits` row count against `publishers` row count after deployment to catch backfill gaps early.

The existing lazy init in `GET /api/credits` (`src/app/api/credits/route.ts:20-30`) remains a good safety net but should not be the primary strategy.

## Related Documentation

- [Atomic Credit System Architecture](../architecture-decisions/atomic-credit-system-with-postgres-functions.md)
- [Credits Feature Plan](../../plans/2026-02-22-feat-help-onboarding-credits-plan.md)
- [Credits Brainstorm](../../brainstorms/2026-02-22-help-onboarding-credits-brainstorm.md)
