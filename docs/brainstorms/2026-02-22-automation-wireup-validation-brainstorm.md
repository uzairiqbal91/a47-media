# Automation Wire-Up & Validation

**Date**: February 22, 2026
**Status**: Brainstorm complete
**Scope**: Connect ScheduleAutomationWizard to backend, add "Run Now" testing, verify end-to-end execution
**Builds on**: [2026-02-12 Automation Scheduler Brainstorm](./2026-02-12-automation-scheduler-brainstorm.md)

---

## What We're Building

Wire the existing ScheduleAutomationWizard UI to the existing automation backend so users can:
1. **Create** automations through a restructured 5-step wizard (down from 8 steps: 4 removed, 1 new Lens step added)
2. **Test** automations immediately via a "Run Now" button on automation cards
3. **View** automation run history on the detail page with links to generated content in Library
4. **Edit** existing automations via the existing AutomationForm (already working)
5. **Verify** that scheduled execution works end-to-end via Vercel Cron

### Success Criteria
- User creates an automation via wizard -> it persists in DB and appears in list
- User clicks "Run Now" -> execution starts, card shows progress, content appears in Library on completion
- Vercel Cron fires -> due automations execute automatically
- Automation detail page shows run history with links to generated content
- Hourly schedule in wizard -> `schedule_type: 'hourly'` in DB (current code has a bug: always maps to 'daily')
- User with no matching articles clicks "Run Now" -> sees clear "no matching articles" message
- User cannot create automation without selecting a House Lens (prevents silent execution failures)

### Architecture Note
The original Feb 12 brainstorm proposed pg_cron + pg_net for scheduling. The implementation uses **Vercel Cron** instead (`vercel.json` with `*/5 * * * *`), which is simpler and already configured. This document treats Vercel Cron as the canonical approach.

---

## Why This Approach

### Simplify Wizard to Match Existing DB (no migrations)

The ScheduleAutomationWizard currently collects 8 steps of data, but much of it has no DB backing. Instead of extending the schema, we restructure the wizard to 5 steps that map directly to existing columns:

| Wizard Step | DB Field(s) | Notes |
|-------------|-------------|-------|
| 1. Schedule | `name`, `schedule_type` (hourly/daily), `schedule_time`, `timezone` | Name input field added (required by API) |
| 2. Format | `format_spec_id` | Two-level selection: pick category (graphics/audio/text) then specific format spec from DB |
| 3. House Lens | `lens_id` | **Required** — execution fails without it. Query user's lenses, block progress if none exist |
| 4. Topics | `selection_criteria` JSONB: categories, keywords, min_trending_velocity, recency_hours | |
| 5. Confirm | Review all selections, call `POST /api/automations` | |

**Removed from wizard** (not supported by backend yet):
- Platforms (Twitter, LinkedIn, etc.) — future feature
- Notification mode (auto_proceed vs review_first) — future feature
- Weekly/biweekly/monthly recurrence — schema only supports hourly/daily
- Days of week — no DB column
- Preview step — unnecessary for V1

**Why not extend the DB instead?** Extending would require migrations for platforms, notification_mode, days_of_week, start_date, end_date — all features without backend execution support. YAGNI.

### "Run Now" with Async Polling

New endpoint: `POST /api/automations/[id]/run`
- Uses standard user session auth (not CRON_SECRET) + verifies user owns the automation
- Extracts `executeAutomation()` from the cron route into a shared module (currently unexported in `/api/automation/execute/route.ts`)
- Returns `run_id` immediately, card polls `GET /api/runs/[id]` for status
- Extended return type: `executeAutomation()` must return `{ automationId, runId, success, error? }` (currently missing `runId`)
- If a run is already in progress for this automation, returns error "A run is already in progress"
- Button lives on AutomationCard for quick access

### Run History via Existing `runs` Table

The `runs` table already has an `automation_id` FK column (added in 2026-02-12 migration). Generated content already links to runs. So:
- Automation detail page queries `runs WHERE automation_id = [id]` ordered by created_at desc
- Columns: date, article title, format, status, link to content in Library
- Empty state: "No runs yet. Click 'Run Now' on this automation to test it."
- No pagination needed for V1 (max ~30 runs/month at daily frequency)
- No new tables needed

### Create vs Edit UX
- **Wizard** = create flow (5 steps, guided)
- **AutomationForm** = edit flow (single page, all fields)
- Known UX gap: create wizard has two-level format selection while edit form has a flat dropdown. Acceptable for V1 — can align later.

---

## Key Decisions

### 1. Restructure wizard to 5 steps (don't extend DB)
- YAGNI: platforms/notification-mode are future features
- Keeps scope tight and shippable
- Wizard fields map 1:1 to existing API schema
- Can extend later when those features are actually built

### 2. Two-level format selection in wizard
- Step 2 shows categories first (Graphics, Audio, Text)
- Then shows specific format specs from DB within that category
- Maps to a single `format_spec_id` for the API

### 3. Lens is required at creation
- `lens_id` must be selected in wizard Step 3
- Execution pipeline fails without it (creates error notification, wastes a run)
- If user has no lenses, show message directing them to create one first

### 4. "Run Now" with async polling
- `POST /api/automations/[id]/run` starts execution, returns `run_id` immediately
- Card shows progress indicator, polls for completion
- Avoids HTTP timeout risk (pipeline takes 30-90 seconds)
- Reuses existing in-progress guard (blocks concurrent runs on same automation)

### 5. Run history on detail page + Library linking
- `runs.automation_id` FK already exists
- Detail page shows table: date, article used, format, status, link to content
- Library page tags automation-generated content

### 6. Keep AutomationForm for editing
- AutomationForm already works and is wired to PATCH API
- No need to rebuild edit flow in the wizard
- Wizard = create, Form = edit (clear separation)

### 7. Vercel Cron for scheduling (already configured)
- `vercel.json` has 5-minute cron configured
- CRON_SECRET env var confirmed set
- Backend scheduler logic handles timezone-aware due checking

### 8. Extract `executeAutomation()` into shared module
- Currently lives as unexported function in `/api/automation/execute/route.ts`
- Move to `/src/lib/automation/executor.ts` (or add to existing `pipeline.ts`)
- Both the cron route and "Run Now" route import from the shared module
- Return type extended to include `runId`

---

## Resolved Questions

1. **How to handle wizard schema mismatch?** — Simplify wizard to match DB. Extra fields removed.
2. **Where does "Run Now" live?** — On AutomationCard in list view.
3. **Where do results appear?** — Both Library (content) and automation detail page (run history) with linking.
4. **How many wizard steps?** — 5: Schedule, Format, Lens, Topics, Confirm.
5. **Is CRON_SECRET configured?** — Yes, already set in Vercel.
6. **Format selection model?** — Two-level: category (graphics/audio/text) then specific format spec from DB.
7. **Run Now async model?** — Fire and poll. Returns `run_id` immediately, card polls for status.
8. **Automation naming?** — Name field on Step 1 (Schedule step). Required by API.
9. **Is lens required?** — Yes. Wizard blocks creation without a lens. Prevents silent execution failures.
10. **pg_cron vs Vercel Cron?** — Vercel Cron (already implemented and configured). Original brainstorm's pg_cron approach was superseded.
11. **Wizard data-to-API mapping?** — Needs careful implementation. Current wizard page has a bug (`scheduleType` always maps to 'daily'). New mapping must correctly handle hourly/daily.

---

## Implementation Scope

### Must Do (this iteration)
1. Restructure ScheduleAutomationWizard from 8 to 5 steps (remove 4, add Lens step)
2. Add name input to Step 1, two-level format selection to Step 2, lens picker to Step 3
3. Wire wizard `onComplete` to `POST /api/automations` with correct data mapping
4. Extract `executeAutomation()` into shared module with extended return type
5. Create `POST /api/automations/[id]/run` endpoint (user auth, async execution)
6. Add "Run Now" button to AutomationCard with polling progress indicator
7. Add run history section to automation detail page
8. Fix the broken `scheduleType` mapping in wizard page (always maps to 'daily')
9. End-to-end test: create automation -> run now -> verify content in Library

### Won't Do (future iterations)
- Platform distribution (Twitter, LinkedIn posting)
- Notification mode preferences (auto_proceed, review_first)
- Weekly/biweekly/monthly scheduling
- Notification bell UI
- Email notifications
- Parallel execution of multiple automations
- Aligning create wizard UX with edit form UX
