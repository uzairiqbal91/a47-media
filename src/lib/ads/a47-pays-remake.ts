/**
 * ENG-2321 (Andre): A47 pays when a staff brand's failed ad is remade automatically. The remake takes
 * nothing from the staff member's week or extra usage, and nothing is ever given back for it.
 *
 * How: `startRemake` (auto-check-live.ts) passes `a47Pays` to `startVideo`, which passes it as a server
 * argument to the video route. The route keeps the claim, its key and the caps, skips `deduct_credits`
 * and stores `credit_cost` 0. Every give-back is at most `credit_cost`, which no code ever raises, so a
 * failed, cancelled or settled remake returns 0. The price is kept on the claim (`A47_PAID_CENTS`).
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { chargeWorkspaceUsage } from '@/lib/usage/workspace-billing'
import { loadStaffIds } from '@/lib/usage/workspace-payer'

/** Server-only options of a video start. Never built from a request body, header or tool input. */
export type VideoStartServerOptions = {
  /** A47 pays for this start. Refused unless the account is confirmed staff. */
  a47Pays?: boolean
}

/** On the claim's `settings` (service role writes only): the usage cents A47 paid instead of the person. */
export const A47_PAID_CENTS = 'a47PaidCents'

/** Off unless `AD_REMAKE_A47_PAYS_ENABLED` is `true`: until then a remake is charged like any video. */
export function a47PaysForRemakes(value: string | undefined = process.env.AD_REMAKE_A47_PAYS_ENABLED): boolean {
  return value?.trim().toLowerCase() === 'true'
}

/** Checked where the charge is waived. Null when it cannot be read: the caller must not start. */
export async function staffForA47Pays(client: SupabaseClient, publisherId: string): Promise<boolean | null> {
  try {
    return (await loadStaffIds(client, [publisherId])).has(publisherId)
  } catch (error) {
    console.error('[ads/a47-pays] staff lookup failed', error instanceof Error ? error.message : 'unknown')
    return null
  }
}

function usageKey(remakeGenerationId: string): string {
  return `ad-remake:${remakeGenerationId}`
}

/**
 * The A47-paid record (`workspace_usage_events`), as A47-paid ad automations have (ENG-2082). Written only
 * when this video's own claim says A47 paid, so a replay of a charged start never records one. Moves no
 * usage (`chargeTo` null). A record, never a gate: a miss is logged. A brand-less ad has no workspace to
 * record against; its claim and its `ad_auto_check_remakes` row still hold the cost.
 */
export async function recordA47PaidRemake(
  client: SupabaseClient,
  input: { publisherId: string; originalGenerationId: string; remakeGenerationId: string },
): Promise<void> {
  try {
    const { data: remake, error } = await client
      .from('ai_video_generations')
      .select('media_request_id, credit_cost')
      .eq('id', input.remakeGenerationId)
      .eq('publisher_id', input.publisherId)
      .maybeSingle()
    if (error) throw new Error(error.message)
    if (!remake?.media_request_id || remake.credit_cost !== 0) return
    const { data: claim, error: claimError } = await client
      .from('media_generation_requests')
      .select('settings')
      .eq('id', remake.media_request_id)
      .eq('publisher_id', input.publisherId)
      .maybeSingle()
    if (claimError) throw new Error(claimError.message)
    const cents = (claim?.settings as Record<string, unknown> | null | undefined)?.[A47_PAID_CENTS]
    if (typeof cents !== 'number' || cents <= 0) return
    const { data: original, error: originalError } = await client
      .from('ai_video_generations')
      .select('client_workspace_id')
      .eq('id', input.originalGenerationId)
      .eq('publisher_id', input.publisherId)
      .maybeSingle()
    if (originalError) throw new Error(originalError.message)
    if (typeof original?.client_workspace_id !== 'string') return
    await chargeWorkspaceUsage(client, {
      billing: {
        workspaceId: original.client_workspace_id,
        paidBy: 'a47',
        a47Reason: 'staff_account',
        billingPublisherId: null,
        chargeTo: null,
        actorUserId: input.publisherId,
        actorIsStaff: true,
        actorHasUnlimitedUsage: false,
      },
      kind: 'media',
      cents,
      dedupeKey: usageKey(input.remakeGenerationId),
      description: 'Automatic ad remake',
    })
  } catch (error) {
    console.error('[ads/a47-pays] remake cost was not recorded', {
      remakeGenerationId: input.remakeGenerationId,
      message: error instanceof Error ? error.message : 'unknown',
    })
  }
}

/** A remake that failed cost A47 nothing: its record is marked reversed, once (ENG-2217). Moves no usage. */
export async function reverseA47PaidRemake(client: SupabaseClient, remakeGenerationId: string): Promise<void> {
  try {
    const { data } = await client.from('ai_video_generations').select('status').eq('id', remakeGenerationId).maybeSingle()
    // A cancelled video may still have been made and billed, so its record stays.
    if (data?.status !== 'failed') return
    const { error } = await client
      .from('workspace_usage_events')
      .update({ reversed_at: new Date().toISOString() })
      .eq('dedupe_key', usageKey(remakeGenerationId))
      .eq('paid_by', 'a47')
      .is('reversed_at', null)
    if (error) throw new Error(error.message)
  } catch (error) {
    console.error('[ads/a47-pays] remake record was not reversed', {
      remakeGenerationId,
      message: error instanceof Error ? error.message : 'unknown',
    })
  }
}
