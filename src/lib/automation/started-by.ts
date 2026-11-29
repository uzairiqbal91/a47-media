/**
 * ENG-2451: how an automation run was started, kept on its agent task (`agent_tasks.input.startedBy`).
 *
 * A run is always attributed to the automation's owner (ENG-2377), so `triggered_by` and the usage
 * rows never say who pressed Run now or called `run_automation`. This is the one place that does.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

export type AutomationStartedBy =
  | { via: 'schedule' }
  | { via: 'run_now' | 'mcp'; userId: string }

export const SCHEDULED_LABEL = 'Scheduled'

export function readStartedBy(value: unknown): AutomationStartedBy | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  if (row.via === 'schedule') return { via: 'schedule' }
  if ((row.via === 'run_now' || row.via === 'mcp') && typeof row.userId === 'string' && row.userId) {
    return { via: row.via, userId: row.userId }
  }
  return null
}

async function userLabel(client: SupabaseClient, userId: string): Promise<string> {
  const [profile, account] = await Promise.all([
    client.from('publishers').select('display_name').eq('id', userId).maybeSingle()
      .then((result) => result, () => null),
    client.auth.admin.getUserById(userId).then((result) => result, () => null),
  ])
  const name = typeof profile?.data?.display_name === 'string' ? profile.data.display_name.trim() : ''
  const email = account?.data?.user?.email?.trim() ?? ''
  if (name && email) return `${name} (${email})`
  return name || email || `user ${userId} (name could not be read)`
}

/** "Scheduled", "Run now by Fish (fish@a47.ae)" or "MCP run_automation by …". */
export async function startedByLabel(client: SupabaseClient, startedBy: AutomationStartedBy): Promise<string> {
  if (startedBy.via === 'schedule') return SCHEDULED_LABEL
  const who = await userLabel(client, startedBy.userId)
  return startedBy.via === 'run_now' ? `Run now by ${who}` : `MCP run_automation by ${who}`
}
