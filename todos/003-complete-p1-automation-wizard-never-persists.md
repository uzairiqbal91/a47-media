---
status: pending
priority: p1
issue_id: "003"
tags: [code-review, functional-bug, agent-native]
dependencies: []
---

# ScheduleAutomationWizard Never Persists Data

## Problem Statement

The 8-step ScheduleAutomation wizard collects schedule, formats, topics, notification mode, and platforms, but the `onComplete` callback only does `console.log('Automation created:', data)` followed by `router.push('/dashboard/automations')`. No API call is made -- all collected data is lost on redirect. Users think they created an automation but nothing was saved.

Additionally, the wizard's data model does not match the existing `/api/automations` POST schema, so even wiring the API call would fail without schema alignment.

## Findings

- **Source**: Agent-Native Reviewer (CRITICAL-1, WARNING-5), Code Simplicity Reviewer (#7)
- **Files**:
  - `src/components/automations/ScheduleAutomationWizard.tsx` (line 322) -- `onComplete` only logs
  - `src/app/dashboard/automations/wizard/page.tsx` (line 31) -- `onComplete` callback
- **Schema mismatch**: Wizard collects `{recurrence, daysOfWeek, outputFormats, platforms, notificationMode}` but API expects `{name, schedule_type, schedule_time, timezone, format_spec_id, lens_id, selection_criteria}`

## Proposed Solutions

### Option A: Align wizard to existing API
- Add `name` and `lens_id` fields to wizard
- Map wizard fields to API schema (`recurrence` -> `schedule_type`, etc.)
- Call `POST /api/automations` in `onComplete`
- Remove wizard fields the API cannot accept (platforms, notification mode) or make them UI-only
- **Pros**: Uses existing tested API, minimal backend changes
- **Cons**: Loses some wizard features that have no backend support
- **Effort**: Medium (2-3 hrs)
- **Risk**: Low

### Option B: Extend API to accept wizard's richer schema
- Extend automation DB schema with new columns (recurrence, platforms, etc.)
- Update API to accept the wizard's data model
- **Pros**: Full feature support
- **Cons**: Requires DB migration, more testing, scope creep
- **Effort**: Large (4-6 hrs)
- **Risk**: Medium

## Recommended Action

Option A for immediate fix, Option B as follow-up if richer scheduling is needed.

## Technical Details

- **Affected files**:
  - `src/components/automations/ScheduleAutomationWizard.tsx`
  - `src/app/dashboard/automations/wizard/page.tsx`
  - `src/app/api/automations/route.ts` (POST handler)
- **Also noted**: Steps 5 (Preview) and 7 (Confirm) show nearly identical content -- could merge

## Acceptance Criteria

- [ ] Wizard completion actually creates an automation via API
- [ ] Created automation appears in automation list
- [ ] Wizard fields map correctly to API schema
- [ ] Error handling for API failures shown to user

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-20 | Created from PR #24 code review | Wizard and API were built independently with mismatched schemas |

## Resources

- PR: #24
- API: `src/app/api/automations/route.ts`
