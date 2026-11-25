import type { SupabaseClient } from '@supabase/supabase-js'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'
import { reportRefundFailure } from '@/lib/ops/report-refund-failure'
import { mediaRequestUsageRef } from '@/lib/usage/usage-ref'

export const FOREIGN_FILE_MESSAGE = 'This video uses a file that is not in your account, so it was not made.'

type QueuedRow = { id: string; publisher_id: string; media_request_id?: string | null; credit_cost: number }

/**
 * The cents the server's own charge record holds for this generation: 0 for none, null when it cannot be read.
 * `usage_charges`, not the row: only the service writes it, and `usage_give_back` caps a refund at it only when
 * it exists. A request another generation also names is not this generation's charge.
 */
async function recordedChargeCents(client: SupabaseClient, row: QueuedRow): Promise<number | null> {
  if (!row.media_request_id) return 0
  const [charges, sharers] = await Promise.all([
    client
      .from('usage_charges')
      .select('weekly_cents, extra_cents')
      .eq('publisher_id', row.publisher_id)
      .eq('ref', mediaRequestUsageRef(row.media_request_id)),
    client
      .from('ai_video_generations')
      .select('id')
      .eq('media_request_id', row.media_request_id)
      .neq('id', row.id)
      .limit(1),
  ])
  if (charges.error || sharers.error || !charges.data || !sharers.data) return null
  if (sharers.data.length > 0) return 0
  return (charges.data as Array<{ weekly_cents: number; extra_cents: number }>)
    .reduce((sum, charge) => sum + charge.weekly_cents + charge.extra_cents, 0)
}

/**
 * ENG-2367 — ends a queued video that names somebody else's file. It was never sent. Its row is its owner's to
 * edit, `credit_cost` too, and a refund with no recorded charge becomes extra usage: so usage goes back only
 * when the charge is recorded, and never more than it took. An unreadable record gives nothing back and
 * raises the staff refund alert. Returns whether this call ended the row.
 */
export async function refuseForeignFileRow(client: SupabaseClient, row: QueuedRow): Promise<boolean> {
  const { data: failed } = await client
    .from('ai_video_generations')
    .update({ status: 'failed', error_message: FOREIGN_FILE_MESSAGE })
    .eq('id', row.id)
    .eq('status', 'pending')
    .is('external_task_id', null)
    .select('id')
    .maybeSingle()
  if (!failed) return false
  const charged = await recordedChargeCents(client, row)
  if (charged === null) {
    await reportRefundFailure(client, {
      dedupeKey: row.id,
      message: 'A queued video was refused for naming a file outside its account; its charge could not be read, so nothing was given back',
      context: { table: 'ai_video_generations', publisherId: row.publisher_id, amount: row.credit_cost },
    })
  } else if (charged > 0) {
    await refundVideoCredits(client, row.id, row.publisher_id, Math.min(row.credit_cost, charged), 'a file is not in this account')
  }
  return true
}
