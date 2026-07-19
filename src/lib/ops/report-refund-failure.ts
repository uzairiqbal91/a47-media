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
