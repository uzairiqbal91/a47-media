/**
 * ENG-2115 (Andre, 15 Nov) — a customer setting up their own brand's voice in chat.
 *
 * - Free drafts: a customer gets {@link FREE_DRAFTS_PER_DAY} voice drafts a day per brand, and that many for each
 *   live brand in all (ENG-2384), so archiving a brand and adding it again gives none. The AI step is A47's
 *   cost, so this stops endless redrafting. Staff are not limited.
 * - Approval: the customer's own yes makes the voice live (`promote_master_to_definitive` lets a
 *   self-serve brand's creator past the account-manager check). Staff then get a bell notice so they
 *   can look at it later. It never blocks the customer.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

export const FREE_DRAFTS_PER_DAY = 5

/** `draftWaiting`: this brand has a draft to approve. The refusal also reaches a brand that never had one. */
export function draftLimitText(name: string, draftWaiting: boolean): string {
  return `No free voice draft can be made for ${name} right now. Each brand gets ${FREE_DRAFTS_PER_DAY} in 24 hours, and drafts used on a brand you archived still count. The next one opens within 24 hours.${draftWaiting ? ` You can approve the draft ${name} already has.` : ''} Nothing was charged.`
}

/**
 * Claim one free draft slot for this brand and person, before the website read and the AI call. Atomic per
 * person and per brand (`claim_brand_voice_draft` locks and counts attempts, not saved drafts), so parallel
 * calls and failed drafts both count. True: go ahead. False: the brand or the person has none left today.
 * 'error': it could not be checked (or the brand is no longer theirs to draft for), so nothing runs. Until `20261125_06` is applied, the database counts per
 * brand only, as before.
 */
export async function claimFreeDraft(
  service: SupabaseClient,
  workspaceId: string,
  publisherId: string,
): Promise<boolean | 'error'> {
  const { data, error } = await service.rpc('claim_brand_voice_draft', {
    p_workspace_id: workspaceId,
    p_publisher_id: publisherId,
    p_limit: FREE_DRAFTS_PER_DAY,
  })
  if (error || typeof data !== 'boolean') return 'error'
  return data
}

/**
 * Bell notice to every A47 staff account: a customer brand approved its own voice. Best effort: a
 * failure is logged and never changes the customer's result.
 */
export async function notifyStaffOfSelfApprovedVoice(
  service: SupabaseClient,
  brand: { id: string; name: string },
): Promise<void> {
  try {
    const { data, error } = await service.from('publishers').select('id').eq('is_staff', true)
    if (error) throw new Error(error.message)
    const staff = ((data ?? []) as Array<{ id: string }>).map((row) => row.id)
    if (staff.length === 0) return
    const { error: insertError } = await service.from('notifications').insert(
      staff.map((publisherId) => ({
        publisher_id: publisherId,
        type: 'system',
        title: 'A customer brand approved its own voice',
        message: `${brand.name} approved its own brand voice in chat. Look it over when you can.`,
        preview_data: { href: `/w/${brand.id}`, workspaceId: brand.id },
      })),
    )
    if (insertError) throw new Error(insertError.message)
  } catch (error) {
    console.error('[mcp/brand-voice] staff notice not sent', error instanceof Error ? error.message : 'unknown')
  }
}
