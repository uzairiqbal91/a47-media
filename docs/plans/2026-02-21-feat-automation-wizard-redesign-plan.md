---
title: Automation Wizard Redesign
type: feat
date: 2026-02-21
brainstorm: docs/brainstorms/2026-02-21-automation-wizard-redesign-brainstorm.md
---

# Automation Wizard Redesign

## Overview

Redesign the 8-step `ScheduleAutomationWizard` into a 5-step functional wizard that produces automations the backend can actually execute. The current wizard is missing required fields (`lens_id`, `format_spec_id`), has a schedule type bug (always `'daily'`), and collects data the backend doesn't support (platforms, notification modes). This plan adds weekly scheduling support and aligns the wizard with the execution pipeline.

## Problem Statement

Automations created via the wizard **always fail** because:
1. `lens_id` is never submitted — the executor immediately bails with "no House Lens configured"
2. `format_spec_id` is never submitted — the run record has no format
3. `schedule_type` is hardcoded to `'daily'` regardless of user selection ([wizard/page.tsx:38](src/app/dashboard/automations/wizard/page.tsx#L38))
4. `selection_criteria` JSONB contains wizard-specific fields (`recurrence`, `platforms`, `notification_mode`) that the article selector ignores

## Proposed Solution

**5 functional steps + "coming soon" placeholders:**

| Step | Name | Required | Maps To |
|------|------|----------|---------|
| 1 | Schedule | Yes | `schedule_type`, `schedule_time`, `timezone`, `schedule_days` |
| 2 | House Lens | Yes | `lens_id` |
| 3 | Output Format | Yes | `format_spec_id` |
| 4 | Topics | Optional | `selection_criteria.categories`, `selection_criteria.keywords` |
| 5 | Confirm | — | Summary view + save. "Coming soon" cards for Platforms & Notifications |

**Backend additions:**
- `'weekly'` schedule type with `schedule_days` (integer array, 0=Sun per JS convention)
- Required `lens_id` and `format_spec_id` in API validation
- Weekly branch in scheduler and stats calculator

---

## Implementation Phases

### Phase 1: Schema & Types

Update TypeScript types and prepare for DB migration.

**File: [database.ts:377](src/types/database.ts#L377)**

```typescript
// Before
export type ScheduleType = 'hourly' | 'daily'

// After
export type ScheduleType = 'hourly' | 'daily' | 'weekly'
```

**File: [database.ts:389-405](src/types/database.ts#L389-L405)**

Add `schedule_days` to the `Automation` interface:

```typescript
export interface Automation {
  // ... existing fields ...
  schedule_type: ScheduleType
  schedule_time?: string
  schedule_days?: number[]  // NEW: [0-6] where 0=Sunday (JS convention)
  timezone: string
  // ...
}
```

**DB migration** (run via Supabase dashboard or migration file):

```sql
ALTER TABLE automations
  ADD COLUMN schedule_days integer[] DEFAULT NULL;

-- Update check constraint to allow 'weekly'
ALTER TABLE automations
  DROP CONSTRAINT IF EXISTS automations_schedule_type_check;

ALTER TABLE automations
  ADD CONSTRAINT automations_schedule_type_check
  CHECK (schedule_type IN ('hourly', 'daily', 'weekly'));
```

#### Acceptance Criteria
- [x] `ScheduleType` includes `'weekly'`
- [x] `Automation` interface has `schedule_days?: number[]`
- [ ] DB migration adds `schedule_days` column and updates constraint

---

### Phase 2: API Validation

Make `lens_id` and `format_spec_id` required. Accept `'weekly'` and validate `schedule_days`.

**File: [automations/route.ts:78-109](src/app/api/automations/route.ts#L78-L109)**

Changes:
1. Update schedule_type validation: `['hourly', 'daily', 'weekly']` (line 78)
2. Require `format_spec_id` — return 400 if missing (currently optional at line 87)
3. Require `lens_id` — return 400 if missing (currently optional at line 100)
4. For `schedule_type === 'weekly'`: require `schedule_time` AND `schedule_days` (non-empty integer array, values 0-6)
5. Store `schedule_days` in the INSERT

```typescript
// New validation block for weekly
if (body.schedule_type === 'weekly') {
  if (!body.schedule_time) {
    return NextResponse.json({ error: 'Schedule time is required for weekly automations' }, { status: 400 })
  }
  if (!Array.isArray(body.schedule_days) || body.schedule_days.length === 0) {
    return NextResponse.json({ error: 'At least one day must be selected for weekly automations' }, { status: 400 })
  }
  const validDays = body.schedule_days.every((d: number) => Number.isInteger(d) && d >= 0 && d <= 6)
  if (!validDays) {
    return NextResponse.json({ error: 'Invalid day values in schedule_days' }, { status: 400 })
  }
}

// Make lens_id required
if (!body.lens_id) {
  return NextResponse.json({ error: 'House Lens is required' }, { status: 400 })
}

// Make format_spec_id required
if (!body.format_spec_id) {
  return NextResponse.json({ error: 'Output format is required' }, { status: 400 })
}
```

#### Acceptance Criteria
- [x] API accepts `schedule_type: 'weekly'` with valid `schedule_days`
- [x] API rejects missing `lens_id` with 400
- [x] API rejects missing `format_spec_id` with 400
- [x] API rejects weekly automations with empty `schedule_days`

---

### Phase 3: Scheduler Logic

Add weekly branch to `getDueAutomations()` and fix `updateAutomationStats()`.

**File: [scheduler.ts:54-105](src/lib/automation/scheduler.ts#L54-L105)**

Add a helper to get current day-of-week in timezone:

```typescript
function getCurrentDayInTimezone(timezone: string): number {
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      weekday: 'short',
      timeZone: timezone,
    })
    const dayStr = formatter.format(new Date()) // "Sun", "Mon", etc.
    const dayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }
    return dayMap[dayStr] ?? 0
  } catch {
    return new Date().getUTCDay()
  }
}
```

Add weekly branch after the daily block (line 101):

```typescript
if (automation.schedule_type === 'weekly') {
  // Check if already run in the last 23 hours (same guard as daily)
  if (lastRun && lastRun >= twentyThreeHoursAgo) {
    return false
  }

  if (!automation.schedule_time || !automation.schedule_days?.length) {
    return false
  }

  // Check if today is a scheduled day
  const currentDayInTz = getCurrentDayInTimezone(automation.timezone || 'UTC')
  if (!automation.schedule_days.includes(currentDayInTz)) {
    return false
  }

  // Check time match (same logic as daily)
  const [scheduledHour, scheduledMinute] = automation.schedule_time.split(':').map(Number)
  const currentHourInTz = getCurrentHourInTimezone(automation.timezone || 'UTC')
  const currentMinuteInTz = getCurrentMinuteInTimezone(automation.timezone || 'UTC')
  return currentHourInTz === scheduledHour && currentMinuteInTz >= scheduledMinute
}
```

**File: [execute/route.ts:329-364](src/app/api/automation/execute/route.ts#L329-L364)**

Update `updateAutomationStats()` to fetch `schedule_days` and compute next run for weekly:

```typescript
// In the select query (line 333):
.select('run_count, schedule_type, schedule_time, timezone, schedule_days')

// Add weekly case after daily (line 352):
} else if (automation.schedule_type === 'weekly' && automation.schedule_days?.length) {
  // Find next scheduled day
  const now = new Date()
  const currentDay = now.getDay() // 0=Sun
  const sortedDays = [...automation.schedule_days].sort((a, b) => a - b)

  // Find the next day that's after today (or wrap around to next week)
  let daysUntilNext = 7 // fallback: same day next week
  for (const day of sortedDays) {
    const diff = (day - currentDay + 7) % 7
    if (diff > 0 && diff < daysUntilNext) {
      daysUntilNext = diff
    }
  }
  // If no future day found this week, use first day next week
  if (daysUntilNext === 7) {
    daysUntilNext = (sortedDays[0] - currentDay + 7) % 7 || 7
  }

  const nextRun = new Date(Date.now() + daysUntilNext * 24 * 60 * 60 * 1000)
  nextRunAt = nextRun.toISOString()
}
```

#### Acceptance Criteria
- [x] Weekly automations only fire on selected days at the scheduled time
- [x] 23-hour guard prevents double-firing on weekly schedules
- [x] `next_run_at` correctly computed for weekly (advances to next scheduled day)
- [x] Invalid timezone falls back to UTC for day-of-week check

---

### Phase 4: Wizard Component Rewrite

Rewrite `ScheduleAutomationWizard.tsx` from 8 steps to 5 functional steps.

**File: [ScheduleAutomationWizard.tsx](src/components/automations/ScheduleAutomationWizard.tsx)**

#### New Data Shape

```typescript
interface AutomationWizardData {
  // Step 1: Schedule
  schedule_type: 'daily' | 'weekly'  // no hourly in wizard
  schedule_time: string              // HH:MM
  timezone: string                   // IANA
  schedule_days: number[]            // only for weekly, 0=Sun

  // Step 2: House Lens
  lens_id: string

  // Step 3: Output Format
  format_spec_id: string

  // Step 4: Topics
  categories: string[]
  keywords: string[]
}
```

#### Step 1: Schedule
- Two-option selector: **Daily** or **Weekly**
- When weekly: show day-of-week checkboxes (Sun-Sat) as toggle buttons
- Time picker (HH:MM, constrain to 5-minute increments to avoid scheduler misses)
- Timezone dropdown (pre-filled from `Intl.DateTimeFormat().resolvedOptions().timeZone`)
- Remove: biweekly/monthly options, start/end dates, `runForever`
- Validation: time required; if weekly, at least one day selected

#### Step 2: House Lens
- Fetch user's lenses from Supabase (reuse pattern from `AutomationForm.tsx`)
- Only show lenses that have a definitive version (join `lens_versions` where `is_current = true AND is_definitive = true`)
- Selectable cards with lens name
- **Empty state**: If no lenses, show message with CTA link to `/dashboard/lens`
- Validation: lens selection required

#### Step 3: Output Format
- Fetch `format_specs` from DB (reuse pattern from `AutomationForm.tsx`)
- Show as selectable cards with format name and type icon
- Single select (one `format_spec_id`)
- Validation: format selection required

#### Step 4: Topics (Optional)
- Category multi-select from predefined list (same as existing wizard)
- Keyword text input with tag-style chips (same as `AutomationForm.tsx`)
- Both are optional — if empty, automation matches any article
- Maps to `selection_criteria: { categories, keywords }`

#### Step 5: Confirm
- Summary of all selections (schedule, lens name, format name, topics)
- "Coming soon" section with greyed-out cards for **Platforms** and **Notifications** (muted styling, "Coming Soon" badge, not interactive)
- Auto-generated name: `"Daily [Format] — [Lens]"` or `"Weekly [Format] — [Lens] (Mon, Wed, Fri)"`
- Editable name field
- Save button with loading state
- **Error handling**: Show inline error banner on API failure, stay on step (do NOT redirect)

#### Design System Compliance
- Use shadcn `Button`, `Input`, `Badge`, `Label`, `Switch`
- Fonts: `font-['Saira_Semi_Condensed',sans-serif]` for step titles, `font-['Montserrat',sans-serif]` for body
- Colors: semantic tokens (`bg-card`, `text-foreground`, `text-muted-foreground`, `bg-primary`, `border`)
- No glassmorphism, no `text-neutral-*`, no `bg-brand`
- Step progress: numbered circles with connecting line (similar to ContentWizard pattern)
- Animations: `motion/react` for step transitions (keep from existing wizard)

#### Acceptance Criteria
- [x] 5 steps render correctly with forward/back navigation
- [x] Step 1 constrains time to 5-minute increments
- [x] Step 2 shows only lenses with definitive versions; empty state if none
- [x] Step 3 shows format specs from DB; single select
- [x] Step 4 categories + keywords are optional
- [x] Step 5 shows summary + editable name + coming soon cards
- [x] Save error shows inline banner, does not redirect
- [x] All styling uses semantic tokens (no glassmorphism)

---

### Phase 5: Wizard Page onComplete

Rewrite the `onComplete` handler in `wizard/page.tsx` to submit correct data.

**File: [wizard/page.tsx:32-74](src/app/dashboard/automations/wizard/page.tsx#L32-L74)**

```typescript
<ScheduleAutomationWizard
  onComplete={async (data) => {
    if (saving) return
    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/automations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: data.name,
          schedule_type: data.schedule_type,
          schedule_time: data.schedule_time + ':00', // HH:MM -> HH:MM:SS
          timezone: data.timezone,
          schedule_days: data.schedule_type === 'weekly' ? data.schedule_days : null,
          format_spec_id: data.format_spec_id,
          lens_id: data.lens_id,
          selection_criteria: {
            categories: data.categories.length > 0 ? data.categories : undefined,
            keywords: data.keywords.length > 0 ? data.keywords : undefined,
          },
        }),
      })

      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        setError(err.error || 'Failed to create automation')
        setSaving(false)
        return  // Do NOT redirect on failure
      }

      router.push('/dashboard/automations')
    } catch (err) {
      setError('Network error. Please try again.')
      setSaving(false)
    }
  }}
/>
```

Key fixes:
- Maps `schedule_type` correctly (no more `'daily' : 'daily'` bug)
- Sends `lens_id` and `format_spec_id` (required)
- Sends `schedule_days` only for weekly
- Maps `selection_criteria` to correct shape (categories + keywords only)
- Shows errors inline instead of redirecting on failure
- Adds `error` state to the page component

#### Acceptance Criteria
- [x] Schedule type correctly maps from wizard selection
- [x] `lens_id` and `format_spec_id` are always sent
- [x] `selection_criteria` only contains `categories` and `keywords`
- [x] API errors are shown to user (not swallowed)
- [x] Redirect only happens on success

---

## Files Modified

| File | Change |
|------|--------|
| `src/types/database.ts` | Add `'weekly'` to `ScheduleType`, add `schedule_days` to `Automation` |
| `src/app/api/automations/route.ts` | Require `lens_id`/`format_spec_id`, accept `'weekly'` + `schedule_days` |
| `src/lib/automation/scheduler.ts` | Add `getCurrentDayInTimezone()`, add weekly branch |
| `src/app/api/automation/execute/route.ts` | Update `updateAutomationStats()` for weekly `next_run_at` |
| `src/components/automations/ScheduleAutomationWizard.tsx` | Full rewrite: 8 steps → 5 steps |
| `src/app/dashboard/automations/wizard/page.tsx` | Fix `onComplete` data mapping, add error state |

## Files NOT Modified

| File | Reason |
|------|--------|
| `src/lib/automation/article-selector.ts` | Already works with any `selection_criteria` |
| `src/lib/automation/angle-selector.ts` | Works with any `lens_id` |
| `src/lib/automation/pipeline.ts` | Works with any `format_spec_id` |
| `src/components/automations/AutomationForm.tsx` | Edit form stays as-is (already functional) |
| `src/components/automations/AutomationCard.tsx` | No changes needed |
| `src/components/automations/AutomationRunList.tsx` | Design system update is separate task |

## Edge Cases

1. **DST spring-forward**: A 2:30 AM automation may be skipped when 2:00-2:59 doesn't exist. Acceptable — the 23-hour guard ensures it catches up the next day.
2. **Schedule time not on 5-min boundary**: Wizard constrains to 5-min increments. Existing automations created via form may have odd times — the scheduler's `>=` logic handles this.
3. **User deletes their lens after creating automation**: Executor already handles this — creates a "no House Lens" notification and skips.
4. **Empty topics**: Article selector queries all editorial articles with no filter. This is valid — "match anything" behavior.
5. **Max 4 automations**: Enforced at API level, unchanged.

## References

- Brainstorm: [2026-02-21-automation-wizard-redesign-brainstorm.md](../brainstorms/2026-02-21-automation-wizard-redesign-brainstorm.md)
- Automation scheduler docs: [AUTOMATION-SCHEDULER.md](../AUTOMATION-SCHEDULER.md)
- Prior implementation plan: [2026-02-12-feat-automation-scheduler-plan.md](../plans/2026-02-12-feat-automation-scheduler-plan.md)
