/**
 * ENG-1142 — when this database switched to usage cents (null = not yet: rows are old credits).
 * Server-side; pass a service client (usage_conversions is service-role only). A failed read
 * answers null, which shows old rows as credits — never a wrong dollar figure.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { USAGE_CONVERSION_ID } from '@/lib/usage/prices'

export async function readUsageSwitchedAt(serviceClient: SupabaseClient): Promise<string | null> {
  try {
    const { data, error } = await serviceClient
      .from('usage_conversions')
      .select('ran_at')
      .eq('id', USAGE_CONVERSION_ID)
      .maybeSingle()
    if (error || !data) return null
    return typeof (data as { ran_at?: unknown }).ran_at === 'string' ? (data as { ran_at: string }).ran_at : null
  } catch {
    return null
  }
}
