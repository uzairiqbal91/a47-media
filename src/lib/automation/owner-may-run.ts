/**
 * ENG-2377: may an automation's owner still make content in its workspace? Asked before every scheduled
 * run, and by Run now when somebody else presses it.
 *
 * The person who created the workspace, or whose account pays for it, always may: the run is their own
 * work, whatever other workspaces they review. `assertCanGenerate` answers for everyone else, and calls
 * anybody allowlisted on ANY workspace review-only.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { assertCanGenerate } from '@/lib/workspace/mc-capability-gates'

/** `unreadable` is never a yes: the caller runs nothing. */
export type OwnerMayRun = 'yes' | 'review_only' | 'unreadable'

export async function ownerMayRun(
  client: SupabaseClient,
  ownerUserId: string,
  workspaceId: string,
): Promise<OwnerMayRun> {
  try {
    const { data, error } = await client
      .from('client_workspaces')
      .select('created_by, billing_publisher_id')
      .eq('id', workspaceId)
      .maybeSingle()
    if (error) {
      console.error('[automation] workspace owner could not be read', workspaceId, error.message)
      return 'unreadable'
    }
    if (data?.created_by === ownerUserId || data?.billing_publisher_id === ownerUserId) return 'yes'
    const denial = await assertCanGenerate(client, ownerUserId)
    if (!denial) return 'yes'
    return denial.status === 403 ? 'review_only' : 'unreadable'
  } catch (error) {
    console.error('[automation] owner access check threw', workspaceId, error instanceof Error ? error.message : error)
    return 'unreadable'
  }
}
