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

import { isSubmitIndeterminate } from '@/lib/ai/submit-indeterminate'
import { chargeWorkspaceUsage } from '@/lib/usage/workspace-billing'
import { loadStaffIds, resolveWorkspaceBilling } from '@/lib/usage/workspace-payer'

/** Server-only options of a video start. Never built from a request body, header or tool input. */
export type VideoStartServerOptions = {
  /**
   * A47 pays for this start. Refused unless the account is confirmed staff, or (with `a47PaysWorkspaceId`)
   * that workspace is confirmed A47-paid for this account.
   */
  a47Pays?: boolean
  /**
   * ENG-2470: an automation's brand workspace. With `a47Pays`, the route re-reads who pays for it
   * (`resolveWorkspaceBilling`) and waives the charge only when A47 does, also for a non-staff owner.
   */
  a47PaysWorkspaceId?: string
  /**
   * ENG-2365: the person asked for this themselves, on their own account (the dashboard, or a chat tool with
   * their own key), so a guest may start it when the switch is on. Left out (automations, the automatic
   * remake, the machine Bearer API), a guest is refused: nothing acts for them later.
   */
  guestOwnAccount?: boolean
}

/** On the claim's `settings` (service role writes only): the usage cents A47 paid instead of the person. */
export const A47_PAID_CENTS = 'a47PaidCents'

/** Off unless `AD_REMAKE_A47_PAYS_ENABLED` is `true`: until then a remake is charged like any video. */
export function a47PaysForRemakes(value: string | undefined = process.env.AD_REMAKE_A47_PAYS_ENABLED): boolean {
  return value?.trim().toLowerCase() === 'true'
}

/**
 * ENG-2470: checked where an automation's charge is waived. True only when the workspace's billing, read
 * now with this account as the actor, says A47 pays. Null when it cannot be read: the caller must not start.
 */
export async function workspaceForA47Pays(client: SupabaseClient, workspaceId: string, publisherId: string): Promise<boolean | null> {
  try {
    const billing = await resolveWorkspaceBilling(client, { workspaceId, actorUserId: publisherId })
    return billing.paidBy === 'a47'
  } catch (error) {
    console.error('[ads/a47-pays] workspace payer lookup failed', error instanceof Error ? error.message : 'unknown')
    return null
  }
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

type StartedRow = { media_request_id?: unknown; credit_cost?: unknown }

/**
 * The cents A47 paid for this video, or null when the person was charged. Asked of the video's own row and
 * claim, never of the switch: the switch may have changed since the start. A charged row needs no read.
 */
async function a47PaidCents(client: SupabaseClient, row: StartedRow | null): Promise<number | null> {
  if (typeof row?.media_request_id !== 'string' || row.credit_cost !== 0) return null
  const { data, error } = await client
    .from('media_generation_requests')
    .select('settings')
    .eq('id', row.media_request_id)
    .maybeSingle()
  if (error) throw new Error(error.message)
  const cents = (data?.settings as Record<string, unknown> | null | undefined)?.[A47_PAID_CENTS]
  return typeof cents === 'number' && cents > 0 ? cents : null
}

/** No vendor was ever handed this video. Any sign that one may have been means false. */
function neverSent(row: { external_task_id?: unknown; processing_started_at?: unknown; provider?: unknown; options?: unknown }): boolean {
  return !row.external_task_id
    && !row.processing_started_at
    // Google makes its video while the row is still pending.
    && row.provider !== 'google'
    && !isSubmitIndeterminate(row.options)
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
    const cents = await a47PaidCents(client, remake)
    if (cents === null) return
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

/**
 * A remake that failed, or was cancelled before any vendor had it, cost A47 nothing: its record is marked
 * reversed, once (ENG-2217). A cancelled one that was sent keeps it: it may have been made and billed.
 * Moves no usage. Called only for a clip that did not come; one that was charged stops after its own row.
 */
export async function reverseA47PaidRemake(client: SupabaseClient, remakeGenerationId: string): Promise<void> {
  try {
    const { data: row, error: rowError } = await client
      .from('ai_video_generations')
      .select('status, credit_cost, media_request_id, provider, external_task_id, processing_started_at, options')
      .eq('id', remakeGenerationId)
      .maybeSingle()
    if (rowError) throw new Error(rowError.message)
    if (!row || !(row.status === 'failed' || (row.status === 'cancelled' && neverSent(row)))) return
    if (await a47PaidCents(client, row) === null) return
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
