import { SupabaseClient } from '@supabase/supabase-js'
import { reportRefundFailure } from '@/lib/ops/report-refund-failure'

/** Refunds a failed clone exactly once; creditsCharged must come from the stored clone row. */
export async function refundCloneCredits(
  serviceClient: SupabaseClient,
  cloneId: string,
  publisherId: string,
  creditsCharged: number,
  reason: string,
): Promise<boolean> {
  if (creditsCharged <= 0) return false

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
      return false
    }
    return newBalance !== -1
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
    return false
  }
}
