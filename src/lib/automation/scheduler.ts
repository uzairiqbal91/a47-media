/**
 * Scheduler logic for determining which automations are due to run.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { Automation } from '@/types/database'

/**
 * Get the current hour (0-23) in a given IANA timezone.
 */
function getCurrentHourInTimezone(timezone: string): number {
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      hour12: false,
      timeZone: timezone,
    })
    const parts = formatter.formatToParts(new Date())
    const hourPart = parts.find(p => p.type === 'hour')
    return parseInt(hourPart?.value || '0', 10)
  } catch {
    // Fallback to UTC if timezone is invalid
    console.warn(`[Scheduler] Invalid timezone "${timezone}", falling back to UTC`)
    return new Date().getUTCHours()
  }
}

/**
 * Get the current day of week (0=Sunday, 6=Saturday) in a given IANA timezone.
 */
function getCurrentDayInTimezone(timezone: string): number {
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      weekday: 'short',
      timeZone: timezone,
    })
    const dayStr = formatter.format(new Date())
    const dayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }
    return dayMap[dayStr] ?? 0
  } catch {
    console.warn(`[Scheduler] Invalid timezone "${timezone}", falling back to UTC`)
    return new Date().getUTCDay()
  }
}

/**
 * Get the current minute (0-59) in a given IANA timezone.
 */
function getCurrentMinuteInTimezone(timezone: string): number {
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      minute: 'numeric',
      timeZone: timezone,
    })
    const parts = formatter.formatToParts(new Date())
    const minutePart = parts.find(p => p.type === 'minute')
    return parseInt(minutePart?.value || '0', 10)
  } catch {
    // Fallback to UTC if timezone is invalid
    console.warn(`[Scheduler] Invalid timezone "${timezone}", falling back to UTC`)
    return new Date().getUTCMinutes()
  }
}

/**
 * Query active automations that are due to execute.
 *
 * For hourly: run if last_run_at is NULL or > 1 hour ago
 * For daily: run if current hour AND minute (in user's timezone) match schedule_time
 *            AND last_run_at is NULL or > 23 hours ago
 */
export async function getDueAutomations(
  client: SupabaseClient
): Promise<Automation[]> {
  const { data: automations, error } = await client
    .from('automations')
    .select('*')
    .eq('status', 'active')

  if (error) {
    console.error('[Scheduler] Failed to fetch automations:', error)
    throw new Error(`Failed to fetch automations: ${error.message}`)
  }

  if (!automations || automations.length === 0) {
    return []
  }

  const now = new Date()
  const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000)
  const twentyThreeHoursAgo = new Date(now.getTime() - 23 * 60 * 60 * 1000)

  return automations.filter((automation: Automation) => {
    const lastRun = automation.last_run_at ? new Date(automation.last_run_at) : null

    if (automation.schedule_type === 'hourly') {
      // Run if never run before, or last run was > 1 hour ago
      return !lastRun || lastRun < oneHourAgo
    }

    if (automation.schedule_type === 'daily') {
      // Check if already run in the last 23 hours
      if (lastRun && lastRun >= twentyThreeHoursAgo) {
        return false
      }

      // Check if current time matches schedule_time in user's timezone
      if (!automation.schedule_time) {
        return false
      }

      const [scheduledHour, scheduledMinute] = automation.schedule_time.split(':').map(Number)
      const currentHourInTz = getCurrentHourInTimezone(automation.timezone || 'UTC')
      const currentMinuteInTz = getCurrentMinuteInTimezone(automation.timezone || 'UTC')

      // Run if current hour matches AND current minute >= scheduled minute
      // This allows a 5-minute window (e.g., 03:30 automation runs between 03:30-03:34)
      return currentHourInTz === scheduledHour && currentMinuteInTz >= scheduledMinute
    }

    if (automation.schedule_type === 'weekly') {
      // Check if already run in the last 23 hours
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

    return false
  })
}
