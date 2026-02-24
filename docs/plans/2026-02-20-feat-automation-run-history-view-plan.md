---
title: "feat: Automation run history detail page with status indicators"
type: feat
date: 2026-02-20
---

# Automation Run History Detail Page

## Overview

Transform `/dashboard/automations/[id]` from a standalone edit form into a detail page with **Runs** and **Settings** tabs. The Runs tab shows all execution history for that automation with status badges (completed, failed, generating). Completed runs link to `/dashboard/history/[runId]` for viewing generated content. A separate Activity Log section shows skipped executions sourced from the notifications table.

## Problem Statement / Motivation

Currently, automation cards show `run_count` and `last_run_at` but provide no way to drill into individual runs. Users cannot:
- See which articles were processed by an automation
- Identify why an automation is producing no content (skips vs failures)
- Navigate from an automation to its generated content
- Distinguish a stuck "generating" run from an active one

Additionally, the execution route has a bug: mid-pipeline failures leave runs stuck at `status='generating'` forever, which also blocks future executions via the in-progress guard.

## Proposed Solution

### 1. Fix stuck run status bug (prerequisite)

**File**: `src/app/api/automation/execute/route.ts:277`

In the `executeAutomation` catch block, update the run status to `'failed'` if a run record was created before the error occurred. Currently, failed runs stay at `'generating'` forever, which:
- Shows misleading status in the UI
- Blocks the automation's next execution (the in-progress guard at line 78 detects it)

```typescript
// In the catch block (line 277), before creating the failure notification:
if (run?.id) {
  await client
    .from('runs')
    .update({ status: 'failed' })
    .eq('id', run.id)
}
```

Move `let run` declaration outside the try block so it is accessible in catch scope.

### 2. New API route: `GET /api/automations/[id]/runs`

Returns paginated runs for an automation, with joined article and format data.

**Query**:
```typescript
const { data: runs } = await supabase
  .from('runs')
  .select(`
    id, status, created_at, completed_at, selected_angle_index,
    news ( news_id, title, category, region ),
    format_specs ( id, name, format ),
    content_outputs ( id, status )
  `)
  .eq('automation_id', automationId)
  .order('created_at', { ascending: false })
  .range(offset, offset + limit - 1)
```

**Also return**: Activity log from notifications table:
```typescript
const { data: notifications } = await supabase
  .from('notifications')
  .select('id, type, title, message, created_at, related_run_id')
  .eq('related_automation_id', automationId)
  .in('type', ['system', 'automation_failed'])
  .order('created_at', { ascending: false })
  .range(0, 9) // Last 10 activity log entries
```

**Response shape**:
```json
{
  "runs": [...],
  "activity_log": [...],
  "total_runs": 42,
  "automation": { "id", "name", "status", "run_count" }
}
```

### 3. Repurpose `/dashboard/automations/[id]/page.tsx` as detail page

Convert from `EditAutomationPage` to `AutomationDetailPage` with two tabs:

**Runs tab** (default):
- Run list using glassmorphism card pattern from library page
- Each run card shows: article title, format badge, status badge, timestamp
- Completed runs are clickable links to `/dashboard/history/[runId]`
- Failed runs show error reason inline (from notification message)
- Generating runs show animated `.status-dot-pulse` spinner
- "Load More" pagination (9 items per page, matching library pattern)
- Activity Log section below the runs list (collapsible, showing recent skips/failures from notifications)
- Empty state when no runs exist yet

**Settings tab**:
- Contains the existing `AutomationForm` component (moved here)
- No changes to form logic

**Status badge mapping** (follow library page conventions):
| Status | Badge | Clickable |
|--------|-------|-----------|
| `completed` | `bg-emerald-100 text-emerald-700` "Completed" | Yes -> `/dashboard/history/[runId]` |
| `failed` | `bg-red-100 text-red-700` "Failed" | No (show reason) |
| `generating` | `bg-amber-100 text-amber-700` + `.status-dot-pulse` "Generating" | No |
| `pending` | `bg-neutral-100 text-neutral-600` "Pending" | No |

**Stale generating heuristic**: If a run has been `generating` for more than 10 minutes, display as "Failed (timed out)" with the red badge instead.

### 4. Update AutomationCard to be clickable

**File**: `src/components/automations/AutomationCard.tsx`

- Wrap card in a `<Link href={/dashboard/automations/${automation.id}}>`
- Add `e.stopPropagation()` on edit, delete, and toggle controls to prevent navigation
- Fix grammar: `{count} ${count === 1 ? 'run' : 'runs'}` (line 127)

### 5. Update create page route

Move the create page to `/dashboard/automations/create/page.tsx` (already exists there). No changes needed.

## Technical Considerations

- **RLS**: The runs API route uses cookie-based Supabase client (user is authenticated in browser). Verify that the user owns the automation before returning runs (check `automations.publisher_id = user.id`).
- **Index**: Confirm `idx_runs_automation_id ON runs(automation_id) WHERE automation_id IS NOT NULL` exists in the DB. This is needed for performant queries.
- **Status type**: Handle both `'complete'` and `'completed'` in display logic. `'complete'` is an intermediate state (storyboard approved, pre-content-gen) — display it as "Generating" since content generation follows immediately.
- **`run_count` discrepancy**: The card's `run_count` includes skips (via `updateAutomationStats`). The actual number of run records will be lower. The Activity Log section makes this transparent.

## Acceptance Criteria

- [x] Mid-pipeline failures update run status to `'failed'` (not stuck at `'generating'`)
- [x] `/dashboard/automations/[id]` shows a detail page with Runs and Settings tabs
- [x] Runs tab lists all runs for that automation with status badges
- [x] Completed runs link to `/dashboard/history/[runId]`
- [x] Failed runs show error reason inline
- [x] Generating runs (< 10 min old) show animated spinner; stale ones show "Failed (timed out)"
- [x] Activity Log section shows recent skip/failure notifications
- [x] Settings tab contains the existing automation edit form
- [x] AutomationCard is clickable and navigates to the detail page
- [x] Edit/delete/toggle controls on card don't trigger navigation (stopPropagation)
- [x] "1 runs" grammar issue fixed
- [x] Load More pagination on runs list (9 per page)
- [x] Empty state for automations with no runs

## Files to Create/Modify

| File | Action | Description |
|------|--------|-------------|
| `src/app/api/automation/execute/route.ts` | Modify | Fix: update run status to `'failed'` in catch block |
| `src/app/api/automations/[id]/runs/route.ts` | Create | New API route for paginated runs + activity log |
| `src/app/dashboard/automations/[id]/page.tsx` | Modify | Replace edit-only page with tabbed detail page (Runs + Settings) |
| `src/components/automations/AutomationRunList.tsx` | Create | Run list with status badges, click-through, and Load More |
| `src/components/automations/AutomationActivityLog.tsx` | Create | Collapsible notification-based activity log |
| `src/components/automations/AutomationCard.tsx` | Modify | Make card clickable, fix grammar |
| `src/types/database.ts` | Modify | Ensure `Run.status` includes all needed values |

## Dependencies & Risks

- **Stuck runs in DB**: There may already be runs stuck at `'generating'` from past failures. Consider a one-time cleanup query: `UPDATE runs SET status = 'failed' WHERE status = 'generating' AND created_at < NOW() - INTERVAL '1 hour'`.
- **Notification data quality**: Skip notifications use `type='system'` which may overlap with non-automation system notifications. The `related_automation_id` filter mitigates this.
- **`run_count` semantics**: No code change proposed — the Activity Log makes skip history visible, which explains the count.

## References

- Existing library page pattern: `src/app/dashboard/library/page.tsx:400-465`
- History detail page: `src/app/dashboard/history/[id]/page.tsx`
- AutomationCard: `src/components/automations/AutomationCard.tsx`
- Execute route: `src/app/api/automation/execute/route.ts`
- Database types: `src/types/database.ts:88-126` (Run, Artifact, ContentOutput)
- Automation scheduler brainstorm: `docs/brainstorms/2026-02-12-automation-scheduler-brainstorm.md`
- Automation scheduler plan: `docs/plans/2026-02-12-feat-automation-scheduler-plan.md`
