/**
 * U13 (R16) — best-effort refund-failure alerting into `ops_alerts`.
 *
 * The motivating incident: every AI-video refund silently failed for months (an FK-violating
 * p_related_id made refund_credits error on every call, the error was logged and swallowed) — 616
 * unrefunded generations before anyone noticed. Logs are not a surface anyone watches; this writes a
 * DEDUPLICATED, staff-visible alert instead.
 *
 * Contract:
 *   - BEST-EFFORT, ALWAYS. This function never throws and never changes the caller's behavior — the
 *     money path's semantics (console.error + `false` return) are untouched. A missing table (the
 *     pre-DDL deploy window) is swallowed after a log line.
 *   - Alert on RPC error and thrown error ONLY. The `-1` already-refunded sentinel is the helpers'
 *     documented benign idempotent result (webhook+poll races produce it legitimately) — alerting on
 *     it would flood staff with false alarms the dedupe-upsert keeps permanently "fresh". Callers
 *     therefore only invoke this from their error paths, never on `-1`.
 *   - Dedupe on (kind='refund_failure', dedupe_key=the generation/shot id): a still-failing refund
 *     increments `occurrence_count` and refreshes `last_seen_at` on ONE row instead of stacking rows —
 *     staleness stays visible without noise.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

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
  try {
    const nowIso = new Date().toISOString()

    // Dedupe-upsert without a custom RPC: try the increment first (the common steady-state for a
    // still-failing refund), insert when no row matched. The insert can lose a race to a concurrent
    // reporter — its unique-violation is retried once as an increment. Every arm is best-effort.
    const bumpExisting = async (existing: { id: string; occurrence_count: number | null; status?: string | null }) => {
      const { error: updateError } = await serviceClient
        .from('ops_alerts')
        .update({
          occurrence_count: (existing.occurrence_count ?? 1) + 1,
          last_seen_at: nowIso,
          message: report.message,
          context: report.context ?? {},
          // Review F1 — a RECURRENCE of a resolved failure is a live problem again: REOPEN it (an
          // operator who resolved it believes it fixed; a quietly-incrementing resolved row is
          // invisible). An 'acked' row stays acked — it is already in the actionable lane.
          ...(existing.status === 'resolved' ? { status: 'open', resolved_by: null, resolved_at: null } : {}),
        })
        .eq('id', existing.id)
      if (updateError) console.error('[reportRefundFailure] alert update failed:', updateError.message)
    }

    const readExisting = () =>
      serviceClient
        .from('ops_alerts')
        .select('id, occurrence_count, status')
        .eq('kind', REFUND_FAILURE_KIND)
        .eq('dedupe_key', report.dedupeKey)
        .maybeSingle()

    const { data: existing, error: readError } = await readExisting()
    if (readError) {
      // Missing table (pre-DDL) lands here too — one log line, never a throw.
      console.error('[reportRefundFailure] alert read failed (alert dropped):', readError.message)
      return
    }

    if (existing) {
      await bumpExisting(existing)
      return
    }

    const { error: insertError } = await serviceClient.from('ops_alerts').insert({
      kind: REFUND_FAILURE_KIND,
      dedupe_key: report.dedupeKey,
      message: report.message,
      context: report.context ?? {},
    })
    if (insertError) {
      // Unique-violation = a concurrent reporter won the insert — re-read and fold into its row
      // (through the same bump, so even a just-resolved row reopens correctly).
      if (insertError.code === '23505') {
        const { data: winner, error: retryError } = await readExisting()
        if (retryError || !winner) {
          console.error('[reportRefundFailure] alert race-retry failed:', retryError?.message ?? 'row vanished')
        } else {
          await bumpExisting(winner)
        }
      } else {
        console.error('[reportRefundFailure] alert insert failed (alert dropped):', insertError.message)
      }
    }
  } catch (err) {
    // Absolute backstop: alerting must never break (or mask) the refund path.
    console.error('[reportRefundFailure] threw (alert dropped):', err instanceof Error ? err.message : err)
  }
}
