/**
 * Scheduler logic for determining which automations are due to run.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { Automation } from '@/types/database'

/**
 * ENG-2438: a daily or weekly slot may start up to this long after its time. A tick that cannot start
 * it (a check could not be read, the minute's time budget ran out) leaves it for the next minute,
 * until the window closes.
 */
export const SCHEDULED_SLOT_WINDOW_MS = 60 * 60 * 1000

/**
 * ENG-2475: a run up to this long before a daily or weekly slot counts as that slot. Only Run now can
 * land there (the cron claims at or after a slot, and the previous slot is a day or more earlier), so
 * Run now at 06:00 for a 06:15 slot makes one video, not two. A run earlier than this is an extra run
 * and the slot still happens (ENG-2438).
 */
export const RUN_BEFORE_SLOT_COUNTS_MS = 60 * 60 * 1000

type ScheduleFields = {
  schedule_type: Automation['schedule_type'] | string
  schedule_time?: string | null
  schedule_days?: number[] | null
  timezone?: string | null
}

function validTimezone(timezone: string | null | undefined): string {
  const zone = timezone || 'UTC'
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone })
    return zone
  } catch {
    console.warn(`[Scheduler] Invalid timezone "${zone}", falling back to UTC`)
    return 'UTC'
  }
}

/** Wall-clock fields of `date` in `timezone`. */
function zonedParts(timezone: string, date: Date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(date)
  const get = (type: string) => parseInt(parts.find((p) => p.type === type)?.value ?? '0', 10)
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
    second: get('second'),
  }
}

/** Local time minus UTC, in ms, at `date`. */
function offsetMs(timezone: string, date: Date): number {
  const p = zonedParts(timezone, date)
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  return asUtc - Math.floor(date.getTime() / 1000) * 1000
}

/**
 * The instant when the wall clock in `timezone` reads this date and time. On a day the clocks go back
 * it is the first of the two; in the hour skipped when they go forward, it is just after the gap.
 */
function zonedTimeToInstant(
  timezone: string,
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute)
  const first = guess - offsetMs(timezone, new Date(guess))
  const second = guess - offsetMs(timezone, new Date(first))
  const candidates = [first, second].sort((a, b) => a - b)
  const exact = candidates.find((instant) => {
    const p = zonedParts(timezone, new Date(instant))
    return p.day === day && p.hour === hour && p.minute === minute
  })
  return new Date(exact ?? candidates[candidates.length - 1])
}

function parseScheduleTime(value: string | null | undefined): { hour: number; minute: number } | null {
  if (!value) return null
  const [hour, minute] = value.split(':').map(Number)
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return null
  }
  return { hour, minute }
}

/**
 * The latest daily or weekly slot at or before `cutoff`, or null (hourly, no time, no days, or a bad time).
 * A slot is the instant the schedule's local time comes round, on an allowed weekday for weekly.
 */
export function latestScheduledSlot(automation: ScheduleFields, cutoff: Date): Date | null {
  if (automation.schedule_type !== 'daily' && automation.schedule_type !== 'weekly') return null
  const time = parseScheduleTime(automation.schedule_time)
  if (!time) return null
  const days = automation.schedule_days ?? []
  if (automation.schedule_type === 'weekly' && days.length === 0) return null

  const timezone = validTimezone(automation.timezone)
  const local = zonedParts(timezone, cutoff)
  for (let back = 0; back <= 8; back += 1) {
    // Date.UTC rolls day 0 and negative days back into the previous month.
    const date = new Date(Date.UTC(local.year, local.month - 1, local.day - back))
    if (automation.schedule_type === 'weekly' && !days.includes(date.getUTCDay())) continue
    const slot = zonedTimeToInstant(
      timezone,
      date.getUTCFullYear(),
      date.getUTCMonth() + 1,
      date.getUTCDate(),
      time.hour,
      time.minute,
    )
    if (slot.getTime() <= cutoff.getTime()) return slot
  }
  return null
}

type SlotState = ScheduleFields & {
  last_run_at?: string | null
  updated_at?: string | null
  created_at?: string | null
}

/**
 * A slot counts only if the row was already set up when it came round, and nothing has run since it
 * began or in the hour before it (ENG-2475). A row created, edited, paused or resumed after the slot
 * waits for the next one, so resuming at 07:05 does not start the 06:15 run (an ad or story would
 * charge for it).
 *
 * A run in the hour before counts only if it came after the row's last change: an hourly run at 05:30
 * before a switch to daily 06:15, or today's 06:15 run before the time was moved to 07:00, belongs to
 * the old schedule and must not silently take the new slot. A claim counts even if its run then fails,
 * as the cron's own claim does: a run that may have started something is never followed by a second
 * paid run on its own (the failure says why on the card).
 */
function slotStillOpen(automation: SlotState, slot: Date): boolean {
  const slotAt = slot.getTime()
  const lastRun = automation.last_run_at ? Date.parse(automation.last_run_at) : NaN
  const changedAt = Date.parse(automation.updated_at || automation.created_at || '')
  if (Number.isFinite(lastRun)) {
    if (lastRun >= slotAt) return false
    const ranForThisSchedule = !Number.isFinite(changedAt) || lastRun >= changedAt
    if (lastRun >= slotAt - RUN_BEFORE_SLOT_COUNTS_MS && ranForThisSchedule) return false
  }
  if (Number.isFinite(changedAt) && changedAt >= slotAt) return false
  return true
}

/**
 * ENG-2438: the slot this daily or weekly row is due for now, or null.
 *
 * Due while the slot's window is open and nothing has run since the slot began. Before ENG-2438 a
 * row was skipped if it had run in the last 23 hours, so a Run now at 09:00 UTC silently cancelled
 * that evening's 22:15 UTC slot (Proof & Crumb, Lick & Purr, Hush Patch on 27 Nov). A run more than
 * an hour before the slot does not count: that Run now is an extra run. A run in the hour before it
 * (ENG-2475) or after it began (the cron's claim, or Run now) does.
 */
export function dueScheduledSlot(automation: SlotState, now: Date): Date | null {
  const slot = latestScheduledSlot(automation, now)
  if (!slot) return null
  if (now.getTime() - slot.getTime() >= SCHEDULED_SLOT_WINDOW_MS) return null
  return slotStillOpen(automation, slot) ? slot : null
}

/**
 * ENG-2438: the latest slot whose window closed with nothing run since it began, or null.
 * A slot from before the row was last changed (created, edited, paused or resumed) is not counted.
 */
export function missedScheduledSlot(automation: SlotState & { status?: string | null }, now: Date): Date | null {
  if (automation.status !== 'active') return null
  const slot = latestScheduledSlot(automation, new Date(now.getTime() - SCHEDULED_SLOT_WINDOW_MS))
  if (!slot) return null
  return slotStillOpen(automation, slot) ? slot : null
}

/** "06:15 on 27 Nov (Asia/Kuala_Lumpur)": a time in the automation's own time zone. */
export function describeSlot(instant: Date, timezone: string | null | undefined): string {
  const zone = validTimezone(timezone)
  const p = zonedParts(zone, instant)
  const month = new Intl.DateTimeFormat('en-GB', { timeZone: zone, month: 'short' }).format(instant)
  const hh = String(p.hour).padStart(2, '0')
  const mm = String(p.minute).padStart(2, '0')
  return `${hh}:${mm} on ${p.day} ${month} (${zone})`
}

/**
 * Query active automations that are due to execute.
 *
 * For hourly: run if last_run_at is NULL or > 1 hour ago
 * For daily/weekly: run within SCHEDULED_SLOT_WINDOW_MS of the slot (the schedule's local time, on an
 *                   allowed weekday for weekly) if nothing has run since RUN_BEFORE_SLOT_COUNTS_MS
 *                   before the slot.
 */
export async function getDueAutomations(
  client: SupabaseClient,
  now: Date = new Date(),
): Promise<Automation[]> {
  // An ARCHIVED workspace never runs, whatever an automation's own status says. The DB trigger
  // (20260830_01) pauses these at the moment of archiving, but it fires only on that TRANSITION —
  // an automation toggled back on afterwards, or one created against an already-archived workspace,
  // would otherwise be due again. This is the fail-closed backstop at the point of execution: the
  // workspace, not the automation row, is the authority on whether the client is still live.
  //
  // `client_workspaces!inner` makes the join a FILTER: an automation whose workspace is archived
  // drops out of the result. It also drops legacy rows with a NULL `client_workspace_id`, which is
  // correct and deliberate — the agent-driven engine cannot run them at all (the cron's own
  // `no_workspace` branch already refuses them), so selecting them only bought a pointless claim
  // write every minute.
  const { data: automations, error } = await client
    .from('automations')
    .select('*, client_workspaces!inner(archived_at)')
    .eq('status', 'active')
    .is('client_workspaces.archived_at', null)

  if (error) {
    console.error('[Scheduler] Failed to fetch automations:', error)
    throw new Error(`Failed to fetch automations: ${error.message}`)
  }

  if (!automations || automations.length === 0) {
    return []
  }

  const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000)

  return automations.filter((automation: Automation) => {
    if (automation.schedule_type === 'hourly') {
      const lastRun = automation.last_run_at ? new Date(automation.last_run_at) : null
      // Run if never run before, or last run was > 1 hour ago
      return !lastRun || lastRun < oneHourAgo
    }
    return dueScheduledSlot(automation, now) !== null
  })
}
