---
status: pending
priority: p1
issue_id: "208"
tags: [code-review, typescript, reliability]
---

## Problem Statement

In `src/app/api/ai-videos/route.ts` line 151, the code matches `error.message.includes('Insufficient credits')` to detect the Postgres `RAISE EXCEPTION`. If the SQL error text ever changes, this silently breaks and returns a 500 instead of the expected 402 response, giving users no actionable feedback.

## Findings

- The error detection relies on string matching against a Postgres exception message.
- The string `'Insufficient credits'` appears in the SQL function (`deduct_credits`) and is matched verbatim in TypeScript.
- There is no shared constant or cross-reference linking the two.
- If the SQL message is modified (e.g. localized, reworded, or extended), the TypeScript match fails silently.
- Users would see a generic 500 error instead of a 402 "insufficient credits" response.

## Proposed Solutions

**Option A (minimal):** Extract the error string to a shared constant and add cross-referencing comments.

```typescript
// src/app/api/ai-videos/route.ts
const INSUFFICIENT_CREDITS_MSG = 'Insufficient credits';
// NOTE: This string must match the RAISE EXCEPTION text in
// supabase/migrations/20260312_ai_video_credits.sql deduct_credits()
```

**Option B (preferred):** Refactor `deduct_credits` to return a structured result instead of raising an exception.

```sql
-- Return -1 sentinel for insufficient balance instead of RAISE EXCEPTION
IF current_balance < p_amount THEN
  RETURN -1;
END IF;
```

Then in TypeScript, check the return value rather than catching an exception:

```typescript
if (result === -1) {
  return NextResponse.json({ error: 'Insufficient credits' }, { status: 402 });
}
```

## Technical Details

- **Files**: `src/app/api/ai-videos/route.ts`, `supabase/migrations/20260312_ai_video_credits.sql`
- **Line**: 151 in route.ts (error catch block)
- **SQL function**: `deduct_credits` uses `RAISE EXCEPTION 'Insufficient credits'`
- **Impact**: Silent degradation from 402 to 500 if strings diverge

## Acceptance Criteria

- [ ] Error detection does not rely on fragile string matching, OR the string is a named constant with a comment linking to the SQL source
- [ ] Insufficient credits condition returns HTTP 402 reliably
- [ ] A change to the SQL error text does not silently break the TypeScript error handler
- [ ] Unit/integration test covers the insufficient credits path (if test infrastructure exists)
