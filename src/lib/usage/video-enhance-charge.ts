/**
 * Video Enhance charge (ENG-1142): hold {@link VIDEO_ENHANCE_CREDIT_COST} with `deduct_credits`, measure
 * the rewrite, settle down to the exact cost with `settleExactCost`. A failed rewrite gives the whole
 * hold back here, under the hold's own charge ref. Shared by the dashboard Enhance button
 * (`/api/v1/ai-videos/enhance-prompt`) and MCP `plan_ad` (ENG-1945).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { VIDEO_ENHANCE_CREDIT_COST } from '@/lib/ai/text-models'
import { reportRefundFailure } from '@/lib/ops/report-refund-failure'
import { dedupeUsageRef } from '@/lib/usage/usage-ref'

/** Refunds the whole Enhance hold once. Never throws; a failed refund raises a staff alert. */
export async function refundVideoEnhanceCredit(
  serviceClient: SupabaseClient,
  userId: string,
  dedupeId: string,
): Promise<void> {
  try { // rpc-trycatch-ok: best-effort refund — { error } checked below; try guards a network throw
    const { error: refundError } = await serviceClient.rpc('refund_credits', {
      p_publisher_id: userId,
      p_amount: VIDEO_ENHANCE_CREDIT_COST,
      p_description: `Video Enhance refund — rewrite failed — ${VIDEO_ENHANCE_CREDIT_COST} cents`,
      p_related_id: undefined,
      p_video_gen_id: undefined,
      p_media_request_id: undefined,
      p_usage_ref: dedupeUsageRef(dedupeId),
    })
    if (refundError) {
      console.error('[enhance-video] refund failed:', refundError)
      await reportRefundFailure(serviceClient, {
        dedupeKey: dedupeId,
        message: `Video Enhance refund of ${VIDEO_ENHANCE_CREDIT_COST} cents FAILED`,
        context: { rpc: 'refund_credits', publisherId: userId, amount: VIDEO_ENHANCE_CREDIT_COST, error: refundError.message },
      })
    }
  } catch (refundErr) {
    console.error('[enhance-video] refund threw:', refundErr)
    await reportRefundFailure(serviceClient, {
      dedupeKey: dedupeId,
      message: `Video Enhance refund of ${VIDEO_ENHANCE_CREDIT_COST} cents THREW`,
      context: {
        rpc: 'refund_credits',
        publisherId: userId,
        amount: VIDEO_ENHANCE_CREDIT_COST,
        error: refundErr instanceof Error ? refundErr.message : String(refundErr),
      },
    }).catch((alertError) => console.error('[enhance-video] refund alert also failed:', alertError))
  }
}
