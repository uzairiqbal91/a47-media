import type { SupabaseClient } from '@supabase/supabase-js'
import { tableRefund, type TableRefundSpec } from '@/lib/credits/table-refund'

const VIDEO: TableRefundSpec = {
  name: 'refundVideoCredits',
  rpc: 'refund_credits',
  table: 'ai_video_generations',
  label: 'AI Video',
  idParam: 'p_video_gen_id',
  noun: 'job',
  description: (_id, amount, reason) => `AI Video refund — ${reason} — ${amount} cents`,
  threwUnit: ' cents',
  // `refund_credits` writes p_related_id into credit_transactions.related_run_id, which FKs
  // to `runs`. An AI-video generation is NOT a run, so passing the gen id here violated the
  // FK and made EVERY video refund silently fail (the { error } was swallowed). Videos
  // aren't part of the runs pipeline — leave the run link null; idempotency uses p_video_gen_id.
  extraParams: { p_related_id: null },
}

/**
 * Refund usage (US cents) for a failed/cancelled AI video generation.
 * Uses the atomic idempotency guard in the Postgres refund_credits() function
 * (via p_video_gen_id) to prevent double-refunds.
 *
 * A FAILED refund (RPC error or throw — NOT the benign -1 already-refunded sentinel) additionally
 * writes a deduplicated staff alert via `reportRefundFailure` (U13). Best-effort: the alert can
 * never mask or change this function's behavior.
 *
 * @returns true if refund was applied, false if already refunded or creditCost <= 0
 */
export async function refundVideoCredits(
  serviceClient: SupabaseClient,
  jobId: string,
  publisherId: string,
  creditCost: number,
  reason: string
): Promise<boolean> {
  return tableRefund(VIDEO, serviceClient, jobId, publisherId, creditCost, reason)
}
