---
title: "Wizard-Backend Schema Mismatch & Execution Flow Wireup"
date: 2026-02-22
category: integration-issues
type: wireup
status: resolved
module: automations
tags:
  - wizard
  - backend-api
  - schema-mismatch
  - automation-execution
  - dead-code
  - supabase
symptoms:
  - Wizard UI had 8 steps with fields not in DB schema (platforms, notifications, days of week)
  - No API call on wizard completion — confetti fired without persisting data
  - No manual test path (Run Now) for automation execution
  - No run history visible on edit page
  - Toggle allowed activation of incomplete automations (missing format/lens)
root_cause: >
  The ScheduleAutomationWizard was built as a UI prototype with placeholder data
  structures that never matched the automations DB table. The wizard collected
  platforms, notifications, days of week, start/end dates, and other fields that
  had no corresponding columns. The onComplete callback was fire-and-forget with
  no API integration. The executeAutomation pipeline existed but had no manual
  trigger endpoint.
resolution_summary: >
  Rewrote wizard from 8 steps to 5 matching DB schema exactly. Connected wizard
  to POST /api/automations. Added Run Now endpoint reusing shared executor.
  Added run history table to edit page. Added toggle validation for completeness.
origin:
  brainstorm: docs/brainstorms/2026-02-22-automation-wireup-validation-brainstorm.md
  plan: docs/plans/2026-02-22-feat-automation-wireup-validation-plan.md
---

# Wizard-Backend Schema Mismatch & Execution Flow Wireup

## Problem

The automation system had a complete backend (DB schema, CRUD API, cron executor) but the wizard UI was disconnected from it. Specific symptoms:

1. **Schema mismatch**: Wizard collected 8 steps of data including platforms, notifications, days of week, start/end dates — none of which existed in the `automations` table
2. **No API call**: Wizard `onComplete` showed confetti animation without calling any API endpoint
3. **No manual testing**: The `executeAutomation()` function existed but had no manual trigger — only the cron endpoint
4. **No run visibility**: Edit page showed the automation form but no run history
5. **No activation guard**: Toggle switch allowed activating automations missing required fields (format_spec_id, lens_id)

## Root Cause

The wizard was built as a UI-first prototype. The developer created an aspirational 8-step flow with rich configuration options (multi-platform publishing, notification preferences, day-of-week scheduling) before the backend schema was finalized. When the backend was built with a simpler schema, the wizard was never updated to match. The result was a fully-styled wizard that produced data no API could consume.

## Solution

### Phase 1-2: Backend Foundation (Prior Session)

Extracted `executeAutomation()` into a shared module (`/src/lib/automation/executor.ts`) and created the Run Now API endpoint (`/src/app/api/automations/[id]/run/route.ts`) with `maxDuration = 120` for the 30-90s AI pipeline.

### Phase 3: Wizard Rewrite (1193 -> ~627 lines)

Rewrote `ScheduleAutomationWizard.tsx` from 8 steps to 5, each mapping 1:1 to DB columns:

| Step | Fields | DB Columns |
|------|--------|------------|
| 1. Schedule | name, hourly/daily, time, timezone | name, schedule_type, schedule_time, timezone |
| 2. Format | category cards -> specific format | format_spec_id (FK) |
| 3. House Lens | required lens selection | lens_id (FK) |
| 4. Topics | categories, keywords, velocity, recency | selection_criteria (JSONB) |
| 5. Confirm | review + async submit | — |

Key type definition:

```typescript
export interface AutomationWizardData {
  name: string
  scheduleType: ScheduleType  // 'hourly' | 'daily'
  scheduleTime?: string       // HH:MM for daily
  timezone: string
  formatSpecId: string        // FK to format_specs
  lensId: string              // FK to lenses
  selectionCriteria: SelectionCriteria
}
```

Removed all dead code: `Platform`, `NotificationMode`, `DayOfWeek`, `Recurrence`, `OutputFormat` types and their associated UI (confetti, platform toggles, notification config, preview step).

### Phase 4: Wizard Page Wiring

Rewrote `wizard/page.tsx` with `useEffect` data fetching (matching the existing edit page pattern) and async `handleComplete`:

```typescript
const handleComplete = async (data: AutomationWizardData) => {
  const response = await fetch('/api/automations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: data.name,
      schedule_type: data.scheduleType,
      schedule_time: data.scheduleType === 'daily' ? `${data.scheduleTime}:00` : null,
      timezone: data.timezone,
      format_spec_id: data.formatSpecId,
      lens_id: data.lensId,
      selection_criteria: data.selectionCriteria,
    }),
  })
  if (!response.ok) {
    const err = await response.json().catch(() => ({}))
    throw new Error(err.error || 'Failed to create automation')
  }
  router.push('/dashboard/automations')
}
```

The wizard's confirm step catches thrown errors and displays them in a banner — no premature navigation.

### Phase 5: Run Now Button

Added Play icon button to `AutomationCard` with loading overlay. The automations list page manages `runningId` state and calls `POST /api/automations/${id}/run`, showing success/error banners.

### Phase 6: Run History Table

Added run history query to the edit page using Supabase FK hint syntax:

```typescript
const { data: runData } = await supabase
  .from('runs')
  .select('id, created_at, status, news!runs_news_id_fkey(title), format_specs!runs_format_spec_id_fkey(spec_name, format)')
  .eq('automation_id', id)
  .order('created_at', { ascending: false })
  .limit(20)
```

Includes `RunStatusBadge` component handling both `complete` and `completed` status values (both exist in DB).

### Phase 7: Toggle Validation

Added completeness checks in `toggle/route.ts` before allowing activation:

```typescript
if (newStatus === 'active') {
  if (!existing.format_spec_id) {
    return NextResponse.json(
      { error: 'Cannot activate: no content format selected.' },
      { status: 400 }
    )
  }
  if (!existing.lens_id) {
    return NextResponse.json(
      { error: 'Cannot activate: no House Lens selected.' },
      { status: 400 }
    )
  }
}
```

## Files Changed

| File | Change |
|------|--------|
| `src/components/automations/ScheduleAutomationWizard.tsx` | Major rewrite: 8 steps -> 5, new types, DB-aligned fields |
| `src/app/dashboard/automations/wizard/page.tsx` | Rewrite: useEffect data fetch + async handleComplete |
| `src/components/automations/AutomationCard.tsx` | Added Run Now button + loading overlay |
| `src/app/dashboard/automations/page.tsx` | Added handleRunNow, runningId state, success/error banners |
| `src/app/dashboard/automations/[id]/page.tsx` | Added run history table with RunStatusBadge |
| `src/app/api/automations/[id]/toggle/route.ts` | Added format_spec_id + lens_id validation |
| `src/lib/automation/executor.ts` | (Prior session) Shared executeAutomation module |
| `src/app/api/automations/[id]/run/route.ts` | (Prior session) Run Now endpoint |

## Prevention Strategies

### 1. Schema-First Development
Define the DB schema before building wizard UI. Use TypeScript types derived from the schema (or generated via Supabase CLI) as the source of truth for form fields.

### 2. Async Completion Verification
Never show success UI (confetti, redirects) before the API call completes. Pattern: `onComplete` returns `Promise<void>`, component catches errors and shows them inline.

### 3. Required Field Validation at Toggle
When a record has a state machine (draft -> active), validate all required fields at the transition point, not just at creation. This catches records created before validation was added.

### 4. Shared Executor Pattern
When both scheduled (cron) and manual (Run Now) paths need the same logic, extract to a shared module immediately. Don't duplicate pipeline code across endpoints.

### 5. Dead Code Detection
When a UI component defines types that don't appear in any API route or DB type file, that's a signal the UI is disconnected. Periodic grep for unused type exports catches this early.

### 6. FK Hint Syntax for Supabase Joins
When a table has multiple FKs to the same target, Supabase requires explicit FK hints: `news!runs_news_id_fkey(title)`. Without hints, ambiguous relationship errors occur at runtime.

## Related Documentation

- **Origin brainstorm**: [docs/brainstorms/2026-02-22-automation-wireup-validation-brainstorm.md](../../brainstorms/2026-02-22-automation-wireup-validation-brainstorm.md)
- **Implementation plan**: [docs/plans/2026-02-22-feat-automation-wireup-validation-plan.md](../../plans/2026-02-22-feat-automation-wireup-validation-plan.md)
- **Original scheduler brainstorm**: [docs/brainstorms/2026-02-12-scheduler-system-brainstorm.md](../../brainstorms/2026-02-12-scheduler-system-brainstorm.md)
- **Original scheduler plan**: [docs/plans/2026-02-12-feat-scheduler-cron-automation-plan.md](../../plans/2026-02-12-feat-scheduler-cron-automation-plan.md)
