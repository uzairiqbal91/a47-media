---
title: "feat: Wire Up Automation Wizard, Run Now, and Run History"
type: feat
status: completed
date: 2026-02-22
origin: docs/brainstorms/2026-02-22-automation-wireup-validation-brainstorm.md
---

# Wire Up Automation Wizard, Run Now, and Run History

## Overview

Connect the ScheduleAutomationWizard UI to the existing automation backend so users can create automations that actually persist and execute. Add manual "Run Now" testing, run history viewing, and end-to-end validation.

The backend pipeline (scheduler, article selector, AI angle selection, content generation) is fully built and working. The critical gap is the **broken wizard-to-API bridge**: the wizard collects data that doesn't match the API schema, never calls the API, and shows success prematurely.

## Problem Statement

1. **ScheduleAutomationWizard shows success before validation** — `onComplete` fires on step transition (before API response), confetti shows immediately, and the API call has broken field mapping (missing `format_spec_id`, `lens_id`)
2. **Data schema mismatch** — wizard collects `outputFormats` (generic labels), API expects `format_spec_id` (DB FK)
3. **Missing lens selection** — wizard has no House Lens step, but execution fails without `lens_id`
4. **Broken schedule mapping** — `scheduleType` hardcoded to `'daily'` regardless of selection (line 38 of wizard/page.tsx)
5. **No manual testing** — no "Run Now" button, must wait for Vercel Cron
6. **No run visibility** — no run history on automation detail page

## Proposed Solution

Restructure the wizard from 8 to 5 steps matching the existing DB schema, wire it to the API, extract `executeAutomation()` into a shared module, add a "Run Now" endpoint with async polling, and add run history to the detail page. **No database migrations required.**

(see brainstorm: docs/brainstorms/2026-02-22-automation-wireup-validation-brainstorm.md)

---

## Technical Approach

### Architecture

```
[Wizard UI (5 steps)] → [POST /api/automations] → [DB: automations table]
                                                           ↓
[AutomationCard "Run Now"] → [POST /api/automations/[id]/run] → [executeAutomation()]
                                                                        ↓
[Vercel Cron (*/5 * * * *)] → [GET /api/automation/execute] → [executeAutomation()]
                                                                        ↓
                                                               [runs table + content]
                                                                        ↓
[Detail Page: Run History] ← [SELECT runs WHERE automation_id = id] → [Library link]
```

### Key Refactoring: Extract `executeAutomation()`

Currently defined inline in `/src/app/api/automation/execute/route.ts` (~225 lines). Extract to `/src/lib/automation/executor.ts` so both the cron route and "Run Now" route can import it.

**Extended signature:**
```typescript
// Before (inline, unexported)
async function executeAutomation(automation: any, client: any)
  → { automationId, success, error? }

// After (shared module, exported)
export async function executeAutomation(automation: AutomationWithRelations, client: SupabaseClient)
  → { automationId, runId: string | null, success, error? }
```

---

### Implementation Phases

#### Phase 1: Extract `executeAutomation()` into Shared Module

**Goal:** Make the execution pipeline reusable from both cron and "Run Now" routes.

**Tasks:**
- [x] Create `/src/lib/automation/executor.ts` with `executeAutomation()` extracted from `/src/app/api/automation/execute/route.ts` (lines 69-293)
- [x] Move `updateAutomationStats()` (lines 296-331) and `createNotification()` (lines 333-367) helpers into the same file
- [x] In `executor.ts`, import pipeline functions directly from sibling modules (e.g., `import { selectArticle } from './article-selector'`) — NOT from the barrel `index.ts` — to avoid circular imports
- [x] Extend return type to include `runId: string | null`
- [x] Update `/src/app/api/automation/execute/route.ts` to import from the shared module
- [x] Export from `/src/lib/automation/index.ts` barrel
- [x] Add `maxDuration = 120` to the cron route as well (multi-automation sequential execution can exceed default timeout)
- [x] Verify cron execution still works after refactor

**Files:**
| File | Change |
|------|--------|
| `/src/lib/automation/executor.ts` | **NEW** — extracted `executeAutomation()`, `updateAutomationStats()`, `createNotification()` |
| `/src/app/api/automation/execute/route.ts` | Slim down to auth check + loop; import `executeAutomation` from lib |
| `/src/lib/automation/index.ts` | Add `executor` exports to barrel |

**Success criteria:** Cron endpoint works identically after extraction. `executeAutomation` returns `runId`.

---

#### Phase 2: Create "Run Now" API Endpoint

**Goal:** Let users manually trigger an automation execution.

**Tasks:**
- [x] Create `/src/app/api/automations/[id]/run/route.ts` with `POST` handler
- [x] Use standard user session auth (not `CRON_SECRET`) via `createClient()` from `@/lib/supabase/server`
- [x] Verify user owns the automation (`publisher_id = user.id`)
- [x] Validate automation has `format_spec_id` and `lens_id` set (return 400 if missing)
- [x] Check no in-progress run exists for this automation (return 409 if busy)
- [x] Use `createServiceClient()` to call `executeAutomation()` (needs RLS bypass for pipeline operations)
- [x] Return `{ runId }` immediately — but note: execution is **synchronous** within this request since Vercel serverless functions can't fire-and-forget. The response returns after execution completes.
- [x] On success: return `{ success: true, runId, message: 'Content generated successfully' }`
- [x] On failure: return `{ success: false, error: 'descriptive message' }`

**Important: Sync vs Async Reality Check**

The brainstorm proposed async polling, but Vercel serverless functions terminate when the response is sent — there's no way to "fire and forget" within a serverless function. Two options:

**Option A (Recommended — Simple):** Synchronous execution. The frontend shows a loading state on the card while waiting for the response (30-90 seconds). Vercel Pro has a 60s timeout; Hobby has 10s. **If on Hobby plan, this needs `maxDuration` set in route config.**

```typescript
// In route.ts
export const maxDuration = 120; // Allow up to 2 minutes for full pipeline

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  // ... auth, validation ...
  const result = await executeAutomation(automation, serviceClient);
  return NextResponse.json(result);
}
```

**Option B (Complex):** Create the run record, return `runId`, then have a separate mechanism (Edge Function or background job) execute the pipeline. The frontend polls `GET /api/runs/[runId]` for status. This is significantly more complex and requires additional infrastructure.

**Recommendation:** Go with Option A. The existing cron route already runs `executeAutomation()` synchronously and works on Vercel. Add `maxDuration = 120` to the route config.

**Files:**
| File | Change |
|------|--------|
| `/src/app/api/automations/[id]/run/route.ts` | **NEW** — POST handler for manual execution |

---

#### Phase 3: Restructure ScheduleAutomationWizard (8 → 5 Steps)

**Goal:** Simplify the wizard to collect only data the backend supports.

**New Step Structure:**

| Step | Name | Fields | Maps to DB |
|------|------|--------|------------|
| 0 | Schedule | `name` (text input), `schedule_type` (hourly/daily radio), `schedule_time` (time picker, shown if daily), `timezone` (dropdown) | `name`, `schedule_type`, `schedule_time`, `timezone` |
| 1 | Format | Two-level: category cards (Graphic/Audio/Text) → specific format specs from DB | `format_spec_id` |
| 2 | House Lens | Lens card selector (required). If no lenses exist, show message + link to Lens Builder | `lens_id` |
| 3 | Topics | Category pills (from news table), keyword text input, trending velocity slider, recency dropdown | `selection_criteria` JSONB |
| 4 | Confirm | Read-only summary of all selections + "Create Automation" button | Triggers `POST /api/automations` |

**Tasks:**
- [x] Update `STEPS` array in `ScheduleAutomationWizard.tsx` from 8 to 5 entries
- [x] Rewrite Step 0 (Schedule): Add name input field, keep hourly/daily radio (remove weekly/biweekly/monthly), keep time picker + timezone
- [x] Rewrite Step 1 (Format): Two-level selection — show format category cards first, then format specs from DB filtered by selected category. Component receives `formatSpecs: FormatSpec[]` as prop.
- [x] Create Step 2 (House Lens): New lens selector component. Receives `lenses: Array<{id: string; name: string}>` as prop. Required — disable "Next" if no lens selected. Show empty state with link to `/dashboard/lens` if no lenses exist.
- [x] Rewrite Step 3 (Topics): Keep category pills + keyword input from current wizard. Add trending velocity and recency selectors (match AutomationForm's controls).
- [x] Rewrite Step 4 (Confirm): Summary view of all selections. "Create Automation" button calls `onComplete(data)` which returns a `Promise`. Show loading spinner on button while waiting. If the Promise rejects or returns an error, show error banner on the confirm step. Do NOT auto-advance to a success screen.
- [x] Update `ScheduleAutomationWizardProps.onComplete` signature to: `onComplete?: (data: AutomationWizardData) => Promise<void>` (async callback)
- [x] Remove the "Complete" step entirely — on success, the parent page handles redirect
- [x] Remove all code for: platforms, notification mode, days of week, start/end date, run_forever, preview step, complete/confetti step
- [ ] Update `AutomationData` type to match new structure:

```typescript
interface AutomationWizardData {
  name: string;
  scheduleType: ScheduleType; // 'hourly' | 'daily'
  scheduleTime?: string;      // HH:MM (for daily)
  timezone: string;
  formatSpecId: string;       // FK to format_specs
  lensId: string;             // FK to lenses
  selectionCriteria: SelectionCriteria;
}
```

- [x] Remove old `AutomationData` type and all unused sub-types (`Recurrence`, `DayOfWeek`, `OutputFormat`, `NotificationMode`, `Platform`)

**Files:**
| File | Change |
|------|--------|
| `/src/components/automations/ScheduleAutomationWizard.tsx` | Major rewrite — 8 steps → 5 steps, new type, new props |

---

#### Phase 4: Wire Wizard to API

**Goal:** Make the wizard page wrapper correctly map data and call the API.

**Tasks:**
- [x] Update `/src/app/dashboard/automations/wizard/page.tsx`:
  - Fetch `formatSpecs`, `lenses`, and `categories` in a `useEffect` on mount (same pattern as `/dashboard/automations/[id]/page.tsx` lines 20-68 — this is a `'use client'` page, cannot use server-side data loading)
  - Pass `formatSpecs`, `lenses`, and `categories` as props to `ScheduleAutomationWizard`
  - Rewrite `onComplete` to map `AutomationWizardData` → API payload:

```typescript
const handleComplete = async (data: AutomationWizardData) => {
  try {
    const response = await fetch('/api/automations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: data.name,
        schedule_type: data.scheduleType,
        schedule_time: data.scheduleType === 'daily' ? `${data.scheduleTime}:00` : undefined,
        timezone: data.timezone,
        format_spec_id: data.formatSpecId,
        lens_id: data.lensId,
        selection_criteria: data.selectionCriteria,
      }),
    });

    if (!response.ok) {
      const error = await response.json();
      // Show error toast, stay on confirm step
      return;
    }

    // Success — redirect to automations list
    router.push('/dashboard/automations');
  } catch (error) {
    console.error('[wizard] Failed to create automation:', error);
    // Show error toast
  }
};
```

  - Fix the broken `scheduleType` mapping (line 38: `'daily' : 'daily'`)
  - Show loading state on the Confirm step's "Create" button during API call
  - Show error banner on failure instead of silently redirecting (no toast library installed — use state-based banner matching existing pattern in automations list page lines 118-128)
  - Do NOT show confetti/success before API call completes (wizard's async `onComplete` handles this)

**Files:**
| File | Change |
|------|--------|
| `/src/app/dashboard/automations/wizard/page.tsx` | Rewrite `onComplete`, add `useEffect` data fetching, pass props |

---

#### Phase 5: Add "Run Now" Button to AutomationCard

**Goal:** Let users trigger and see automation execution from the card.

**Tasks:**
- [x] Add "Run Now" button to `AutomationCard.tsx` (next to Edit/Delete actions)
- [x] Add `onRunNow: (id: string) => void` and `isRunning?: boolean` props to `AutomationCard`
- [x] `isRunning` passed from parent: `runningId === automation.id`
- [x] Button disabled states: disabled while `isRunning`, disabled if automation status is not `'active'` or `'paused'` (both should work — users may want to test before activating)
- [x] Show loading spinner overlay on the card when `isRunning` is true, disable interactions
- [x] In the automations list page (`page.tsx`), implement `handleRunNow`:

```typescript
const handleRunNow = async (id: string) => {
  setRunningId(id); // Track which card is running
  try {
    const response = await fetch(`/api/automations/${id}/run`, { method: 'POST' });
    const result = await response.json();
    if (result.success) {
      setSuccessMessage(`Content generated! View in Library.`);
      // Refresh automations list to update run_count and last_run_at
      fetchAutomations();
    } else {
      setErrorMessage(result.error || 'Automation run failed');
    }
  } catch (error) {
    setErrorMessage('Failed to run automation');
  } finally {
    setRunningId(null);
  }
};
```

- [x] Use state-based success/error banners (matching existing pattern in automations list page lines 118-128) since no toast library is installed. Show dismissible banners for "Run Now" results.

**Files:**
| File | Change |
|------|--------|
| `/src/components/automations/AutomationCard.tsx` | Add "Run Now" button + `onRunNow` prop + loading state |
| `/src/app/dashboard/automations/page.tsx` | Add `handleRunNow` handler, `runningId` state, pass to cards |

---

#### Phase 6: Add Run History to Detail Page

**Goal:** Show past automation runs on the edit/detail page.

**Tasks:**
- [x] Update `/src/app/dashboard/automations/[id]/page.tsx` to query runs:

```typescript
const { data: runs } = await supabase
  .from('runs')
  .select('id, created_at, status, news!runs_news_id_fkey(title), format_specs!runs_format_spec_id_fkey(spec_name, format)')
  .eq('automation_id', id)
  .order('created_at', { ascending: false })
  .limit(20);
```

- [x] Create a `RunHistoryTable` section below the `AutomationForm`:
  - Columns: Date (formatted), Article Title, Format, Status (badge), Action (link to Library)
  - Empty state: "No runs yet. Use 'Run Now' on the automations page to test."
  - Status badges: `pending` (gray), `generating` (yellow), `complete`/`completed` (green), `failed` (red) — handle both `complete` and `completed` values since both exist in codebase
  - "View Content" link navigates to `/dashboard/library` (or the specific run's content view)
- [x] Consider: inline component in the page vs. separate `RunHistory.tsx` component. Since this is a simple table, inline in the page is fine for V1.

**Files:**
| File | Change |
|------|--------|
| `/src/app/dashboard/automations/[id]/page.tsx` | Add runs query + RunHistory table section below AutomationForm |

---

#### Phase 7: Validation & Edge Cases

**Goal:** Handle error states and edge cases identified in SpecFlow analysis.

**Tasks:**
- [x] **Toggle validation**: Update `/src/app/api/automations/[id]/toggle/route.ts` to check `format_spec_id` and `lens_id` are set before allowing activation. Return 400 with message: "Cannot activate: missing House Lens" or "Cannot activate: missing format"
- [x] **Wizard lens gate**: If user has no lenses, show message on Step 2 (Lens) directing them to create one. Block "Next" button.
- [x] **Wizard format gate**: If no active format specs exist (unlikely but possible), show appropriate message.
- [x] **Run Now ownership**: Verify the automation belongs to the authenticated user in the "Run Now" endpoint.
- [x] **Concurrent run guard**: "Run Now" endpoint checks for in-progress run before starting (reuse existing guard from `executeAutomation`).

**Files:**
| File | Change |
|------|--------|
| `/src/app/api/automations/[id]/toggle/route.ts` | Add completeness validation before activation |
| `/src/app/api/automations/[id]/run/route.ts` | Ownership check + in-progress guard (already in Phase 2) |

---

## System-Wide Impact

### Interaction Graph
- **Wizard → API → DB**: New creation flow. Wizard calls `POST /api/automations`, which validates and inserts.
- **"Run Now" → executeAutomation → AI pipeline → runs table → notifications**: Manual trigger uses same pipeline as cron.
- **Cron → executeAutomation (shared) → same pipeline**: Cron route imports from shared module instead of having inline function.

### Error Propagation
- **Wizard creation failure**: API returns error JSON → wizard shows toast, stays on confirm step
- **"Run Now" failure**: `executeAutomation` catches per-step, creates error notification, returns `{ success: false, error }` → card shows error toast
- **Cron failure**: Same as above but no UI feedback (notification only)

### State Lifecycle Risks
- **Run orphaning**: If `executeAutomation` crashes mid-pipeline, a run record with `status: 'generating'` is left in DB. The in-progress guard would then block future runs. Mitigation: the guard in `executeAutomation` already checks for `status = 'generating'` runs and the 23-hour cooldown prevents indefinite blocking.
- **Lens deletion**: If a referenced lens is deleted after automation creation, execution fails gracefully with a notification. No cascade needed for V1.

### API Surface Parity
- **New endpoint**: `POST /api/automations/[id]/run` (user-facing manual trigger)
- **Modified endpoint**: `GET /api/automation/execute` (cron trigger — now imports from shared module)
- **Unchanged**: All other automation CRUD endpoints

---

## Acceptance Criteria

### Functional Requirements
- [ ] User creates automation via 5-step wizard → automation persists in DB, appears in list with status "paused"
- [ ] User clicks "Run Now" on card → content generated, appears in Library, card shows result
- [ ] Hourly schedule in wizard → `schedule_type: 'hourly'` in DB (not always 'daily')
- [ ] Daily schedule with time → `schedule_type: 'daily'`, `schedule_time: 'HH:MM:00'` in DB
- [ ] Wizard requires House Lens selection → blocks progress without one
- [ ] Wizard format selection: pick category → pick specific format spec → stored as `format_spec_id`
- [ ] Wizard persists `selection_criteria` matching the `SelectionCriteria` TypeScript interface (categories, keywords, min_trending_velocity, recency_hours) — no extraneous fields
- [ ] Automation detail page shows run history table with dates, articles, statuses, Library links
- [ ] Toggle rejects activation if `format_spec_id` or `lens_id` missing → returns descriptive error
- [ ] `executeAutomation()` returns `{ automationId, runId, success, error? }` — `runId` is populated for successful runs

### Error Handling
- [ ] Wizard creation failure → error toast shown, user stays on confirm step
- [ ] "Run Now" with no matching articles → clear error message (not generic failure)
- [ ] "Run Now" while already running → returns "A run is already in progress"
- [ ] No lenses exist → wizard Step 2 shows message directing to Lens Builder, blocks progress

### Quality Gates
- [ ] No TypeScript errors (`npm run build` passes)
- [ ] Existing cron execution works identically after `executeAutomation` extraction
- [ ] End-to-end: create automation via wizard → run now → content appears in Library

---

## Dependencies & Prerequisites

| Dependency | Status | Notes |
|------------|--------|-------|
| `automations` table | ✅ Exists | Has all needed columns |
| `runs.automation_id` FK | ✅ Exists | Added in 2026-02-12 migration |
| `notifications` table | ✅ Exists | Used by execution pipeline |
| `format_specs` table | ✅ Exists | Queried for format selection |
| `lenses` table | ✅ Exists | Queried for lens selection |
| `CRON_SECRET` env var | ✅ Set | Confirmed by user |
| Vercel Cron config | ✅ Set | `*/5 * * * *` in vercel.json |
| `executeAutomation()` | Needs extraction | Currently inline in route |

---

## Risk Analysis & Mitigation

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| "Run Now" times out on Vercel Hobby (10s limit) | Medium | High | Add `maxDuration = 120` to route config. If on Hobby, may need Vercel Pro or alternative approach. |
| Cron breaks after `executeAutomation` extraction | Low | High | Extract carefully, test cron manually before deploying. |
| Format specs query returns empty | Very Low | Medium | Wizard shows "No formats available" message. |
| User deletes lens after creating automation | Low | Low | Execution fails gracefully with notification. Toggle validation catches on reactivation. |
| Cron route timeout with multiple automations | Medium | High | Cron route runs `executeAutomation` sequentially. 4 automations × 90s = 6 min. Add `maxDuration = 120` to cron route as well. |
| Race between "Run Now" and cron trigger | Very Low | Low | Both could pass in-progress guard simultaneously. Results in duplicate run (wasteful but not harmful). Acceptable for V1. |

---

## Implementation Order

Phases should be implemented sequentially:

1. **Phase 1** (Extract executor) — foundational, unblocks Phase 2
2. **Phase 2** (Run Now endpoint) — uses extracted executor
3. **Phase 3** (Wizard restructure) — UI changes, independent of Phase 2
4. **Phase 4** (Wire wizard to API) — depends on Phase 3
5. **Phase 5** (Run Now button on card) — depends on Phase 2
6. **Phase 6** (Run history) — independent, can run after Phase 1
7. **Phase 7** (Validation) — polish pass, run last

Phases 3+4 (wizard) and 5+6 (Run Now + history) can run in parallel after Phase 1 completes.

---

## Sources & References

### Origin
- **Brainstorm document:** [docs/brainstorms/2026-02-22-automation-wireup-validation-brainstorm.md](../brainstorms/2026-02-22-automation-wireup-validation-brainstorm.md) — Key decisions: 5-step wizard, two-level format selection, required lens, sync "Run Now", extract executor to shared module
- **Original brainstorm:** [docs/brainstorms/2026-02-12-automation-scheduler-brainstorm.md](../brainstorms/2026-02-12-automation-scheduler-brainstorm.md) — Architecture: sequential execution, pg_cron (superseded by Vercel Cron)

### Internal References
- Execution pipeline: `/src/app/api/automation/execute/route.ts` (lines 69-293) — `executeAutomation()` to extract
- Wizard (current): `/src/components/automations/ScheduleAutomationWizard.tsx` (1193 lines)
- Wizard page wrapper: `/src/app/dashboard/automations/wizard/page.tsx` (broken `scheduleType` mapping at line 38)
- Working edit form: `/src/components/automations/AutomationForm.tsx` (reference for correct field handling)
- Automation card: `/src/components/automations/AutomationCard.tsx` (needs "Run Now" button)
- Detail page: `/src/app/dashboard/automations/[id]/page.tsx` (needs run history section)
- Toggle endpoint: `/src/app/api/automations/[id]/toggle/route.ts` (needs activation validation)
- Database types: `/src/types/database.ts` (lines 380-409 — `Automation`, `SelectionCriteria`, `FormatSpec`)
- Automation lib: `/src/lib/automation/` — `scheduler.ts`, `article-selector.ts`, `angle-selector.ts`, `pipeline.ts`

### Key Patterns to Follow
- **Lens query pattern**: `.eq('publisher_id', user.id).eq('lens_versions.is_current', true).eq('lens_versions.is_definitive', true)`
- **Format specs query**: `.eq('is_active', true).order('format')` with grouping by `format` column
- **Service client**: `createServiceClient()` from `/src/lib/supabase/server.ts` for RLS bypass
- **Privacy filter**: `.or('source_type.eq.editorial,publisher_id.eq.${publisherId}')` on article queries
- **Error pattern**: `console.error` server-side, sanitized message to client
