---
status: pending
priority: p3
issue_id: "218"
tags: [code-review, security, defense-in-depth]
---

## Problem Statement

The `refund_credits` function adds to the user's balance without any ceiling. Combined with any double-refund bug, the balance can grow unbounded. No CHECK constraint exists on the credits table to prevent this.

## Findings

- The `refund_credits` database function increments the user's credit balance without checking an upper bound.
- If a double-refund bug occurs (e.g., duplicate webhook, retry logic), the balance can inflate beyond any reasonable amount.
- No CHECK constraint on the `credits` table prevents unreasonable balances.
- This is a defense-in-depth concern: the ceiling catches bugs before they become exploitable.

## Proposed Solutions

Add a CHECK constraint to the credits table that enforces a reasonable upper bound on the balance column:

```sql
ALTER TABLE credits ADD CONSTRAINT credits_balance_ceiling CHECK (balance <= 100000);
```

This prevents any single bug from inflating a user's balance catastrophically while still allowing a generous ceiling for legitimate use.

## Technical Details

### Files

- `supabase/migrations/` (new migration file)

### Implementation

Create a new migration that adds the CHECK constraint. The value of 100000 is a reasonable ceiling that should be well above any legitimate balance while catching runaway refund bugs.

## Acceptance Criteria

- [ ] A CHECK constraint exists on the `credits` table enforcing `balance <= 100000`.
- [ ] The constraint is applied via a Supabase migration.
- [ ] Attempts to set balance above the ceiling fail with a constraint violation error.
- [ ] Normal credit operations (purchase, deduction, legitimate refund) are unaffected.
