import { createServiceClient } from '@/lib/supabase/server'
import { DEFAULT_CREDIT_BALANCE } from '@/lib/credits/constants'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Fetch credit balance for a user, auto-initializing if no row exists.
 * Shared between mission-control and workspace layouts.
 */
export async function getCreditsWithAutoInit(
  userId: string,
  supabase: SupabaseClient
): Promise<number | null> {
  const { data, error } = await supabase
    .from('credits')
    .select('balance')
    .eq('publisher_id', userId)
    .single()

  if (data) return data.balance

  if (error?.code === 'PGRST116') {
    try {
      const serviceClient = await createServiceClient()
      const { data: newCredits } = await serviceClient
        .from('credits')
        .upsert(
          { publisher_id: userId, balance: DEFAULT_CREDIT_BALANCE },
          { onConflict: 'publisher_id', ignoreDuplicates: true }
        )
        .select('balance')
        .single()
      return newCredits?.balance ?? null
    } catch {
      return null
    }
  }

  return null
}
