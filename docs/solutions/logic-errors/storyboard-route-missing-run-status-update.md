---
title: Storyboard Approval Gate Failure - Missing Run Status Update
date: 2026-02-23
category: logic-errors
severity: high
tags: [state-management, wizard-flow, api-gate-check]
components: [Step7GenerateContent, storyboard-route, content-route]
symptoms: ["Storyboard must be approved before generating content error on Step 7", "UI shows storyboard as approved but generation blocked", "run.status remains stale after storyboard save"]
root_cause: Storyboard API route saved artifact but did not update run.status to 'complete'
resolution: Added run status update to storyboard route after artifact save
related_docs:
  - docs/solutions/integration-issues/wizard-backend-schema-mismatch-and-execution-flow.md
  - docs/solutions/architecture-decisions/wizard-right-panel-context-redesign.md
---

# Storyboard Approval Gate Failure - Missing Run Status Update

## Problem

In the content creation wizard, Step 7 (Generate Content) fails with:

```
Generation Failed
Storyboard must be approved before generating content.
```

The storyboard shows as "Approved" in the UI, but the API rejects the content generation request.

## Investigation

1. **Error traced to content route gate check** (`src/app/api/runs/[id]/content/route.ts:104`):
   ```typescript
   if (!isTextFormat && !isRegeneration && run.status !== 'complete') {
     return NextResponse.json(
       { error: 'Storyboard must be approved before generating content.' },
       { status: 400 }
     )
   }
   ```

2. **Storyboard route examined** (`src/app/api/runs/[id]/storyboard/route.ts`): The route generates the storyboard via AI, saves the artifact to the `artifacts` table, but **never updates `run.status`**.

3. **State mismatch identified**: The UI displays "Approved" based on artifact existence, but the content API gates on `run.status === 'complete'`. The run status remains at its prior value (e.g., `'generating'` or `'pending'`).

4. **Step 7 flow**: The wizard auto-generates a storyboard (if needed) then immediately calls the content API. Since the storyboard route doesn't update status, the content route's gate check always fails on first generation.

## Root Cause

**State synchronization gap**: The storyboard route wrote to the `artifacts` table but not the `runs` table. Two tables needed to stay in sync — artifact existence and run status — but only one was updated.

This is a classic "forgot to update the other table" bug in multi-table state machines.

## Solution

Added run status update at the end of the storyboard route, after artifact save and before the response:

```typescript
// Mark run as 'complete' (storyboard approved) so content generation is unblocked
const { error: statusError } = await supabase
  .from('runs')
  .update({ status: 'complete' })
  .eq('id', runId)

if (statusError) {
  console.error('[Storyboard API] Failed to update run status:', statusError)
}
```

### Files Changed

| File | Change |
|------|--------|
| `src/app/api/runs/[id]/storyboard/route.ts` | Added `run.status = 'complete'` update after artifact save |

## Prevention Strategies

### 1. Document Route Contracts
Each wizard API route should document its pre/post conditions:
```typescript
/**
 * POST /api/runs/[id]/storyboard
 * Precondition: angles artifact exists
 * Postcondition: storyboard artifact exists AND run.status === 'complete'
 */
```

### 2. Return Run Status in Response
Routes should return the updated run status so clients can verify:
```typescript
return { success: true, data: parsed, run: { status: 'complete' } }
```

### 3. Consider Database Triggers
A Postgres trigger on `artifacts` INSERT (where `artifact_type = 'storyboard'`) could auto-update `runs.status`, making the invariant impossible to violate from application code.

## Key Insight

When two tables must stay in sync (artifacts + runs), prefer updating both in the same route handler. If the relationship is an invariant, enforce it at the database level (triggers or constraints) rather than relying on application code.
