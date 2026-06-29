import type { SupabaseClient } from '@supabase/supabase-js'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'

// Bounded auto-retry for TRANSIENT generation-time failures. A DashScope R2V task
// can fail with InvalidParameter ("Field required: input.media") when it can't
// fetch the reference images mid-generation — the payload is valid and the same
// job succeeds on a fresh attempt (verified). So on a retryable code we re-queue
// the SAME generation row (keeping the charge) for drainPendingJobs to re-submit,
// up to MAX_GEN_RETRIES, before finalizing as failed + refunding.
//
// Only codes we KNOW are transient are retried — never content-moderation /
// copyright / auth (those are deterministic and would just waste attempts).
const RETRYABLE_GEN_CODES = new Set(['InvalidParameter', 'InternalError'])
const MAX_GEN_RETRIES = 2

export type FailureOutcome = 'retried' | 'failed'

/**
 * Decide whether a failed generation should be re-queued for another attempt or
 * finalized + refunded. CAS-guarded on `status='processing'` so it never races a
 * concurrent reconciler. Returns 'retried' (back to pending, no refund) or
 * 'failed' (terminal, refunded).
 */
export async function reconcileGenerationFailure(
  client: SupabaseClient,
  row: { id: string; credit_cost: number; gen_retry_count?: number | null },
  userId: string,
  errorCode: string | undefined,
  errMsg: string,
): Promise<FailureOutcome> {
  const retries = row.gen_retry_count ?? 0
  const retryable = !!errorCode && RETRYABLE_GEN_CODES.has(errorCode)

  if (retryable && retries < MAX_GEN_RETRIES) {
    // re-queue the same row (charge kept) for a fresh submit by drainPendingJobs
    const { data: requeued } = await client
      .from('ai_video_generations')
      .update({ status: 'pending', external_task_id: null, error_message: null, gen_retry_count: retries + 1 })
      .eq('id', row.id)
      .eq('status', 'processing') // CAS: lose to a concurrent reconcile
      .select('id')
      .maybeSingle()
    if (requeued) return 'retried'
    // CAS lost — another handler already moved it; fall through to finalize.
  }

  const { data: finalized } = await client
    .from('ai_video_generations')
    .update({ status: 'failed', error_message: errMsg })
    .eq('id', row.id)
    .eq('status', 'processing') // CAS
    .select('id')
    .maybeSingle()
  if (finalized) {
    await refundVideoCredits(client, row.id, userId, row.credit_cost, errMsg)
  }
  return 'failed'
}
