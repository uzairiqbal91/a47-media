/**
 * Generic best-effort dedupe-upsert into `ops_alerts` — the shared core behind every alert reporter
 * (refund failures via {@link reportRefundFailure}, slide/graphic render failures via
 * reportSlideRenderFailure, and future classes). Extracted from the original refund reporter so the
 * subtle CAS-reopen semantics live in ONE place.
 *
 * Contract (unchanged from the refund reporter it generalizes):
 *   - BEST-EFFORT, ALWAYS. Never throws, never changes the caller's behavior. A missing table (the
 *     pre-DDL deploy window) is swallowed after a log line.
 *   - Dedupe on (kind, dedupe_key): a still-recurring problem increments `occurrence_count` and
 *     refreshes `last_seen_at` on ONE row instead of stacking rows.
 *   - A recurrence of a RESOLVED alert REOPENS it (an operator who resolved it believed it fixed; a
 *     quietly-incrementing resolved row is invisible). An 'acked' row stays acked. The reopen is
 *     CAS'd on `status` so a concurrent ack/resolve between the read and the write can't be lost;
 *     a persistent flip-storm force-reopens after bounded retries — a live problem MUST be visible.
 *   - Returns whether an alert write durably landed. Existing fire-and-forget callers may ignore it;
 *     leased callers use false to release their claim for retry.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

/** Bounded CAS retries for the reopen before falling back to an unconditional force-reopen. */
const CAS_REOPEN_RETRIES = 3

export interface OpsAlertReport {
  /** Alert class — `refund_failure`, `slide_render_failure`, … (no DB CHECK; evolving vocabulary). */
  kind: string
  /** The stable id the alert dedupes on within its kind (a generation/shot/run:slide id). */
  dedupeKey: string
  /** Human-readable summary shown in the Mission Control panel. */
  message: string
  /** Structured context: whatever helps the operator act. */
  context?: Record<string, unknown>
}

export async function reportOpsAlert(
  serviceClient: SupabaseClient,
  report: OpsAlertReport,
): Promise<boolean> {
  try {
    const nowIso = new Date().toISOString()

    const reopenPatch = (status?: string | null) =>
      status === 'resolved' ? { status: 'open', resolved_by: null, resolved_at: null } : {}

    const bumpExisting = async (
      existing: { id: string; occurrence_count: number | null; status?: string | null },
      depth = 0,
    ): Promise<boolean> => {
      const { data: updated, error: updateError } = await serviceClient
        .from('ops_alerts')
        .update({
          occurrence_count: (existing.occurrence_count ?? 1) + 1,
          last_seen_at: nowIso,
          message: report.message,
          context: report.context ?? {},
          ...reopenPatch(existing.status),
        })
        .eq('id', existing.id)
        .eq('status', existing.status ?? 'open')
        .select('id')
      if (updateError) {
        console.error('[reportOpsAlert] alert update failed:', updateError.message)
        return false
      }
      if ((updated?.length ?? 0) === 0) {
        // Status changed under us. Re-read + re-apply against the fresh snapshot, bounded. On a
        // pathological flip-storm that keeps beating the CAS, FORCE the recurrence to land
        // (unconditional by id): a still-live problem MUST be visible.
        if (depth < CAS_REOPEN_RETRIES) {
          const { data: fresh } = await readExisting()
          return fresh ? bumpExisting(fresh, depth + 1) : false
        } else {
          const { error: forceError } = await serviceClient
            .from('ops_alerts')
            .update({
              occurrence_count: (existing.occurrence_count ?? 1) + 1,
              last_seen_at: nowIso,
              message: report.message,
              context: report.context ?? {},
              ...reopenPatch(existing.status),
            })
            .eq('id', existing.id)
          if (forceError) console.error('[reportOpsAlert] alert force-reopen failed:', forceError.message)
          return !forceError
        }
      }
      return true
    }

    const readExisting = () =>
      serviceClient
        .from('ops_alerts')
        .select('id, occurrence_count, status')
        .eq('kind', report.kind)
        .eq('dedupe_key', report.dedupeKey)
        .maybeSingle()

    const { data: existing, error: readError } = await readExisting()
    if (readError) {
      // Missing table (pre-DDL) lands here too — one log line, never a throw.
      console.error('[reportOpsAlert] alert read failed (alert dropped):', readError.message)
      return false
    }

    if (existing) {
      return bumpExisting(existing)
    }

    const { error: insertError } = await serviceClient.from('ops_alerts').insert({
      kind: report.kind,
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
          console.error('[reportOpsAlert] alert race-retry failed:', retryError?.message ?? 'row vanished')
          return false
        } else {
          return bumpExisting(winner)
        }
      } else {
        console.error('[reportOpsAlert] alert insert failed (alert dropped):', insertError.message)
        return false
      }
    }
    return true
  } catch (err) {
    // Absolute backstop: alerting must never break (or mask) the calling path.
    console.error('[reportOpsAlert] threw (alert dropped):', err instanceof Error ? err.message : err)
    return false
  }
}
