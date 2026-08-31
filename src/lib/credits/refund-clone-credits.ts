import { SupabaseClient } from '@supabase/supabase-js'
import { reportRefundFailure } from '@/lib/ops/report-refund-failure'

export type CloneRefundOutcome = 'refunded' | 'already_refunded' | 'not_chargeable' | 'failed'

/** Refunds a failed clone exactly once; creditsCharged must come from the stored clone row. */
export async function refundCloneCredits(
  serviceClient: SupabaseClient,
  cloneId: string,
  publisherId: string,
  creditsCharged: number,
  reason: string,
): Promise<CloneRefundOutcome> {
  if (creditsCharged <= 0) return 'not_chargeable'

  try { // rpc-trycatch-ok: { error } is checked below; try guards a network throw
    const { data: newBalance, error } = await serviceClient.rpc('refund_clone_credits', {
      p_publisher_id: publisherId,
      p_amount: creditsCharged,
      p_description: `Voice clone refund — ${reason} — ${creditsCharged} credits — clone ${cloneId}`,
      p_clone_id: cloneId,
    })

    if (error) {
      console.error(`[refundCloneCredits] refund_clone_credits error for clone ${cloneId}:`, error)
      await reportRefundFailure(serviceClient, {
        dedupeKey: cloneId,
        message: `Voice clone refund of ${creditsCharged} credits failed — ${reason}`,
        context: {
          table: 'cloned_voices',
          rpc: 'refund_clone_credits',
          publisherId,
          amount: creditsCharged,
          reason,
          error: error.message,
        },
      })
      return 'failed'
    }
    if (newBalance !== -1) return 'refunded'

    // `-1` means either another caller already completed the idempotent refund or the row was not
    // eligible. Reload the server-owned flag so only the first case is treated as success.
    const { data: clone, error: reloadError } = await serviceClient
      .from('cloned_voices')
      .select('credits_refunded, status')
      .eq('id', cloneId)
      .eq('publisher_id', publisherId)
      .maybeSingle()
    if (!reloadError && clone?.credits_refunded === true) return 'already_refunded'

    console.error(`[refundCloneCredits] refund sentinel was not a completed refund for clone ${cloneId}:`, reloadError)
    await reportRefundFailure(serviceClient, {
      dedupeKey: cloneId,
      message: `Voice clone refund of ${creditsCharged} credits remains incomplete — ${reason}`,
      context: {
        table: 'cloned_voices',
        rpc: 'refund_clone_credits',
        publisherId,
        amount: creditsCharged,
        reason,
        status: clone?.status,
        error: reloadError?.message ?? 'refund RPC returned ineligible sentinel',
      },
    })
    return 'failed'
  } catch (error) {
    console.error(`[refundCloneCredits] refund of ${creditsCharged} for clone ${cloneId} threw:`, error)
    await reportRefundFailure(serviceClient, {
      dedupeKey: cloneId,
      message: `Voice clone refund of ${creditsCharged} credits threw — ${reason}`,
      context: {
        table: 'cloned_voices',
        rpc: 'refund_clone_credits',
        publisherId,
        amount: creditsCharged,
        reason,
        error: error instanceof Error ? error.message : String(error),
      },
    })
    return 'failed'
  }
}
