/**
 * Scheduler logic for determining which automations are due to run.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { Automation } from '@/types/database'

/**
 * Query active automations that are due to execute.
 *
 * For hourly: run if last_run_at is NULL or > 1 hour ago
 * For daily: run if current hour (in user's timezone) matches schedule_time hour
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

      // Check if current hour matches schedule_time in user's timezone
      if (!automation.schedule_time) {
        return false
      }

      const scheduledHour = parseInt(automation.schedule_time.split(':')[0], 10)
      const currentHourInTz = getCurrentHourInTimezone(automation.timezone || 'UTC')

      return currentHourInTz === scheduledHour
    }

    return false
  })
}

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
