/**
 * U13 (R16) — best-effort refund-failure alerting into `ops_alerts`.
 *
 * The motivating incident: every AI-video refund silently failed for months (an FK-violating
 * p_related_id made refund_credits error on every call, the error was logged and swallowed) — 616
 * unrefunded generations before anyone noticed. Logs are not a surface anyone watches; this writes a
 * DEDUPLICATED, staff-visible alert instead.
 *
 * The dedupe-upsert + CAS-reopen mechanics now live in {@link reportOpsAlert} (shared with the
 * slide/graphic render-failure reporter and any future alert class). This file is the refund-specific
 * façade: the `kind`, the contract callers rely on, and the invariant that callers invoke it only
 * from their error paths — NEVER on the `-1` already-refunded sentinel (the helpers' documented benign
 * idempotent result; alerting on it would flood staff with false alarms the dedupe keeps "fresh").
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { reportOpsAlert } from './report-ops-alert'
import { dedupeUsageRef } from '@/lib/usage/usage-ref'

export const REFUND_FAILURE_KIND = 'refund_failure'

export interface RefundFailureReport {
  /** The generation/shot/job id the refund was for — the dedupe key. */
  dedupeKey: string
  /** Human-readable summary shown in the Mission Control panel. */
  message: string
  /** Structured context: amount, user, table/RPC, error text — whatever helps the operator act. */
  context?: Record<string, unknown>
}

export async function reportRefundFailure(
  serviceClient: SupabaseClient,
  report: RefundFailureReport,
): Promise<void> {
  await reportOpsAlert(serviceClient, {
    kind: REFUND_FAILURE_KIND,
    dedupeKey: report.dedupeKey,
    message: report.message,
    context: report.context,
  })
}

/**
 * ENG-1041 (ENG-575 item 1) — `refund_credits`, and a deduplicated staff alert when it errors. The video paths used to `console.error` a failed refund and move on, which is exactly the
 * shape of the incident above. `dedupeKey` should be the charge's own dedupe id, so a retried
 * failure bumps one alert instead of opening several.
 */
export async function refundCreditsOrReport(
  serviceClient: SupabaseClient,
  refund: {
    publisherId: string
    amount: number
    description: string
    dedupeKey: string
    /** ENG-1142: the charge ref the deduction used (default: `dd:<dedupeKey>`), so the refund goes back to its bucket. */
    usageRef?: string | null
  },
): Promise<void> {
  const { error } = await serviceClient.rpc('refund_credits', {
    p_publisher_id: refund.publisherId,
    p_amount: refund.amount,
    p_description: refund.description,
    p_related_id: null,
    p_video_gen_id: null,
    p_usage_ref: refund.usageRef ?? dedupeUsageRef(refund.dedupeKey),
  })
  if (!error) return
  const failure = error.message
  console.error(`[refund] ${refund.description} — refund of ${refund.amount} credits FAILED:`, failure)
  await reportRefundFailure(serviceClient, {
    dedupeKey: refund.dedupeKey,
    message: `${refund.description} — refund of ${refund.amount} credits FAILED`,
    context: { rpc: 'refund_credits', publisherId: refund.publisherId, amount: refund.amount, error: failure },
  })
}
