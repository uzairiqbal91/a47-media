'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { isOwner } from '@/lib/auth/owner'
import { SPEND_VENDORS, parseLimitInput } from '@/lib/ops/spend/spend-model'
import { createClient, createServiceClient } from '@/lib/supabase/server'

/**
 * ENG-1242 — save one vendor's alert limits. A server action is a public endpoint, so it re-checks
 * the owner itself rather than trusting that only the owner page renders the form.
 */
export async function saveSpendLimit(formData: FormData): Promise<void> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!isOwner(user)) redirect('/mission-control')

  const vendor = String(formData.get('vendor') ?? '')
  if (!SPEND_VENDORS.some(({ key }) => key === vendor)) return
  const daily = parseLimitInput(formData.get('daily_usd'))
  const monthly = parseLimitInput(formData.get('monthly_usd'))
  if (!daily.ok || !monthly.ok) return

  const service = await createServiceClient()
  const { error } = await service.from('owner_spend_limits').upsert({
    vendor,
    daily_usd: daily.value,
    monthly_usd: monthly.value,
    updated_at: new Date().toISOString(),
    updated_by: user.id,
  })
  if (error) {
    console.error('[mission-control/spend] limit save failed:', error)
    return
  }
  revalidatePath('/mission-control/spend')
}
