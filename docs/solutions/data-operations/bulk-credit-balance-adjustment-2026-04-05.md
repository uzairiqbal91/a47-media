---
title: "Bulk Credit Balance Reset and Override from CSV"
date: "2026-04-05"
category: "data-operations"
module: credits
problem_type: best_practice
component: database
severity: medium
applies_when:
  - "Resetting all user credit balances to a new baseline"
  - "Applying selective credit overrides from a CSV source"
  - "Manual credit balance corrections across many users"
tags:
  - credits
  - bulk-update
  - supabase
  - csv-import
  - manual-adjustment
  - publisher-id
---

# Bulk Credit Balance Reset and Override from CSV

## Context

An operator needed to reset all 340 user credit balances to a baseline of 100, then apply selective overrides for ~38 users from a CSV file (`docs/updated_balances.csv`). The CSV contained tiered allocations: 32 users at 1,900 credits, 1 user at 280, 5 core team users at 10,000, and 1 user (appearing twice in the CSV) whose entries needed to be summed to 11,900.

## Guidance

### 1. Verify the credits table schema first

The `credits` table joins to `auth.users` via `publisher_id` (not `user_id`). Always confirm the FK column before writing queries.

```sql
SELECT column_name, data_type
FROM information_schema.columns
WHERE table_name = 'credits' AND table_schema = 'public';
```

### 2. Export a snapshot before any changes

Always capture a full before-state for auditability. There is no built-in audit log for direct SQL updates.

```sql
SELECT au.email, COALESCE(c.balance, 0) as credit_balance
FROM auth.users au
LEFT JOIN public.credits c ON c.publisher_id = au.id
ORDER BY credit_balance DESC;
```

### 3. Two-step: reset all, then apply overrides

```sql
-- Step 1: Reset all existing credit rows to baseline
UPDATE public.credits SET balance = 100;

-- Step 2: Apply selective overrides using email-to-UUID subqueries
UPDATE public.credits c
SET balance = CASE c.publisher_id
  WHEN (SELECT id FROM auth.users WHERE email = 'user@example.com') THEN 1900
  WHEN (SELECT id FROM auth.users WHERE email = 'admin@example.com') THEN 10000
  -- ... more entries
  ELSE c.balance  -- preserve baseline for everyone else
END;
```

The `ELSE c.balance` clause is critical -- without it, unmatched rows would be set to NULL.

### 4. Handle duplicate CSV entries explicitly

If a user appears multiple times in the source CSV, decide upfront whether to sum, take the last value, or flag for review. In this case, `amirul.ruslan@gmail.com` appeared twice (1,900 + 10,000) and the operator confirmed the values should be summed to 11,900.

### 5. Users without a credits row are silently skipped

`UPDATE` only affects existing rows. Users in `auth.users` with no corresponding row in `credits` will remain at 0 balance. Check for these:

```sql
SELECT au.email
FROM auth.users au
LEFT JOIN public.credits c ON c.publisher_id = au.id
WHERE c.publisher_id IS NULL;
```

If they need credits, use `INSERT` (see [Credits Table Backfill](credits-table-backfill-for-existing-publishers.md)).

### 6. Export and verify the final state

```sql
SELECT au.email, COALESCE(c.balance, 0) as credit_balance
FROM auth.users au
LEFT JOIN public.credits c ON c.publisher_id = au.id
ORDER BY credit_balance DESC;
```

## Why This Matters

- **Irreversibility**: Direct SQL balance changes have no undo. The before-snapshot is your only rollback path.
- **Silent skips**: The UPDATE-only approach silently ignores users without credit rows, which can look like a bug ("why does this user have 0 credits?").
- **No audit trail**: This approach bypasses the `credit_transactions` table. For audited adjustments, use the CTE pattern from [Atomic Credit System](../architecture-decisions/atomic-credit-system-with-postgres-functions.md) to log a `bonus` transaction for each change.
- **Schema gotcha**: The `publisher_id` FK naming (not `user_id`) trips up first-time queries against this table.

## When to Apply

- Manual credit balance corrections or mass resets
- Onboarding a batch of users with custom credit tiers
- Post-event or post-promotion balance adjustments
- Any bulk operation against the `credits` table using direct SQL

## Examples

**This operation's result summary (Apr 5, 2026):**

| Tier | Credits | Users |
|------|---------|-------|
| amirul.ruslan@gmail.com (summed) | 11,900 | 1 |
| Core team (5 users) | 10,000 | 5 |
| CSV override users | 1,900 | 30 |
| chiew.daniel92@gmail.com | 280 | 1 |
| All other users (baseline) | 100 | 291 |
| No credits row | 0 | 12 |

**Safer alternative with audit trail (recommended for future use):**

```sql
-- CTE pattern: update + log in one transaction
WITH updated AS (
  UPDATE public.credits
  SET balance = 100, updated_at = now()
  WHERE balance != 100
  RETURNING publisher_id, balance
)
INSERT INTO credit_transactions (publisher_id, type, amount, description, balance_after)
SELECT publisher_id, 'bonus', balance, 'Bulk reset to baseline (Apr 2026)', balance
FROM updated;
```

## Related

- [Credits Table Backfill for Existing Publishers](credits-table-backfill-for-existing-publishers.md) -- INSERT pattern for users missing credit rows
- [Atomic Credit System Architecture](../architecture-decisions/atomic-credit-system-with-postgres-functions.md) -- CTE audit trail pattern
- [Missing Credits Rows -- Signup Initialization Gap](../database-issues/missing-credits-rows-signup-initialization-gap.md) -- why some users have no credits row
