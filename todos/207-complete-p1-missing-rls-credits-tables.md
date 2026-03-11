---
status: pending
priority: p1
issue_id: "207"
tags: [code-review, security, rls, credits]
---

## Problem Statement

The migration `20260312_ai_video_credits.sql` does not enable RLS on the `credits` or `credit_transactions` tables. Without RLS, any authenticated user can modify their own credit balance directly via the Supabase client (e.g. `supabase.from('credits').update({balance: 999999})`). The `/api/credits/route.ts` GET endpoint uses `createClient()` (user-scoped) which relies on RLS being active.

## Findings

- Neither `credits` nor `credit_transactions` tables have RLS enabled in the migration file.
- The API route uses the user-scoped Supabase client, meaning RLS policies are the only access control layer.
- Without RLS, authenticated users can INSERT, UPDATE, and DELETE rows freely on these tables.
- This effectively allows any user to grant themselves unlimited credits.

## Proposed Solutions

Add RLS policies to both tables. Before adding, check if RLS is already enabled from a prior migration.

```sql
-- Enable RLS
ALTER TABLE credits ENABLE ROW LEVEL SECURITY;
ALTER TABLE credit_transactions ENABLE ROW LEVEL SECURITY;

-- credits: SELECT only for authenticated users (own rows)
CREATE POLICY "Users can view own credits"
  ON credits FOR SELECT
  TO authenticated
  USING (publisher_id = auth.uid());

-- credit_transactions: SELECT only for authenticated users (own rows)
CREATE POLICY "Users can view own transactions"
  ON credit_transactions FOR SELECT
  TO authenticated
  USING (publisher_id = auth.uid());

-- No INSERT/UPDATE/DELETE policies for authenticated role.
-- Only service_role (used by API routes with createServiceClient()) can modify data.
```

## Technical Details

- **File**: `supabase/migrations/20260312_ai_video_credits.sql` (or a new migration)
- **Tables affected**: `credits`, `credit_transactions`
- **Prerequisite check**: Verify RLS is not already enabled on these tables from a prior migration before adding `ENABLE ROW LEVEL SECURITY`
- **Related**: `/api/credits/route.ts` uses `createClient()` (user-scoped), all write operations should use `createServiceClient()`

## Acceptance Criteria

- [ ] RLS is enabled on both `credits` and `credit_transactions` tables
- [ ] Authenticated users can only SELECT their own rows (filtered by `publisher_id = auth.uid()`)
- [ ] No INSERT, UPDATE, or DELETE policies exist for the `authenticated` role
- [ ] Write operations (deduct, refund, top-up) continue to work via `service_role` / `createServiceClient()`
