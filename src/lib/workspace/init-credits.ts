import { createServiceClient } from '@/lib/supabase/server'
import { usageSnapshotFromSummaryRow, type UsageSnapshot } from '@/lib/usage/usage-snapshot'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * ENG-1142: the usage a user has left, creating their rows on first sight.
 *
 * `usage_summary` (service role) runs `ensure_usage_allowance`: it creates the credits row with 0
 * extra usage and the weekly allowance — plan 'free' (100 cents) for a confirmed email, else 'none'
 * — lifts 'none' to 'free' once the email is confirmed, never downgrades a paid plan, and rolls the
 * week. There is no free balance grant any more. Shared by the dashboard, workspace and Mission
 * Control layouts and the API-key route. Null when the read fails.
 *
 * `_supabase` (the caller's user client) is kept for the existing call shape; the summary must be
 * read with the service role because the RPC is service-only.
 */
export async function getCreditsWithAutoInit(
  userId: string,
  _supabase?: SupabaseClient,
): Promise<UsageSnapshot | null> {
  try {
    const serviceClient = await createServiceClient()
    const { data, error } = await serviceClient.rpc('usage_summary', { p_publisher_id: userId })
    if (error) {
      console.error('[usage] summary failed:', error.message)
      return null
    }
    const row = Array.isArray(data) ? data[0] : data
    return usageSnapshotFromSummaryRow(row)
  } catch (error) {
    console.error('[usage] summary threw:', error instanceof Error ? error.message : String(error))
    return null
  }
}
