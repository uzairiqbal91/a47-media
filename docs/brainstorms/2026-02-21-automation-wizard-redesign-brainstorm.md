# Automation Wizard Redesign

**Date**: 2026-02-21
**Status**: Ready for planning
**Author**: Brainstorm session

---

## What We're Building

Redesign the 8-step ScheduleAutomationWizard to produce automations that actually work with the existing backend execution pipeline. The current wizard is missing required fields (House Lens, format spec) and collects data the backend can't use (platforms, notification modes). We're taking a hybrid approach: functional core steps + "coming soon" placeholders for aspirational features.

## Why This Approach

The wizard represents the product vision but currently creates broken automations (no `lens_id`, no `format_spec_id`, schedule bug). Rather than scrapping the wizard or over-building the backend, we align the wizard to what works today while preserving placeholders for future features.

## Key Decisions

### 1. Wizard Step Structure: 5 Functional + Placeholders

**Functional steps (in order):**
1. **Schedule** — Daily or weekly (with day-of-week picker). Time + timezone selection. Remove biweekly/monthly options.
2. **House Lens** — Required. Select from user's lenses (same data source as AutomationForm).
3. **Output Format** — Required. Direct format spec picker from DB (consistent with AutomationForm edit flow).
4. **Topics** — Categories (from DB) + keyword input. Maps to `selection_criteria`.
5. **Confirm** — Summary of all selections. Platforms & Notifications shown as disabled "coming soon" cards.

**Removed/deferred:**
- Platforms step → shown as "coming soon" in Confirm step
- Notifications step → shown as "coming soon" in Confirm step
- Preview step → merged into Confirm step
- Complete step (confetti) → shown after successful save in Confirm step

### 2. Schedule: Add Weekly Support

Extend `scheduler.ts` to support `schedule_type: 'weekly'` with a `schedule_days` field (array of day numbers 0-6). The scheduler checks if today's day-of-week is in `schedule_days` AND the time matches, similar to how daily already works.

**Schema addition:**
- `automations.schedule_days` — integer array (e.g., `[1, 3, 5]` for Mon/Wed/Fri)
- Update `schedule_type` to accept `'hourly' | 'daily' | 'weekly'`

### 3. Format: Direct DB Picker

Use the same format spec fetching as AutomationForm — query `format_specs` table, show as selectable list. No abstraction layer needed. The wizard stores `format_spec_id` directly.

### 4. Completion: Save + Success Only

On confirm, save the automation and show a success animation. No auto-test-run. The automation runs on its next scheduled time. A "Run now" option can be added later if needed.

### 5. Fix the Schedule Bug

The current `wizard/page.tsx` line 38 has:
```typescript
const scheduleType = data.schedule.recurrence === 'daily' ? 'daily' : 'daily' // always 'daily'
```
This must be fixed to properly map the selected schedule type.

## Scope

### In Scope
- Redesign wizard to 5 functional steps + confirm with placeholders
- Add `lens_id` and `format_spec_id` to wizard data flow
- Add weekly schedule support to scheduler (`schedule_days` field)
- Fix the `onComplete` handler in `wizard/page.tsx` to submit correct data
- Ensure wizard-created automations pass the execution pipeline

### Out of Scope
- Platform publishing (Twitter, LinkedIn, etc.)
- Notification mode implementation (auto_proceed, review_first)
- Biweekly/monthly scheduling
- Start/end date support
- Design system updates for RunList/ActivityLog (separate task)
- ARCHITECTURE.md updates (separate task)

## Open Questions

1. **Max automations per user** — Currently capped at 4. Is this still correct?
2. **Weekly schedule UX** — Should day-of-week picker be checkboxes or a visual calendar row?
3. **Lens step** — Should we allow creating a new lens inline, or just link to the House Lens page if they don't have one?

## Technical Notes

- The `AutomationForm.tsx` already has working implementations of lens picker and format spec picker — reuse those data-fetching patterns.
- The `scheduler.ts` `getDueAutomations()` function needs a third branch for `schedule_type === 'weekly'`.
- The `article-selector.ts`, `angle-selector.ts`, and `pipeline.ts` need no changes — they work with whatever `lens_id` and `format_spec_id` are provided.
- Recent uncommitted changes (skipped run tracking, delete dialog, activity log rename) are complementary and should be committed separately.
