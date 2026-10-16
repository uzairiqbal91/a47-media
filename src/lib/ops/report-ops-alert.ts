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
 *
 * ENG-298 (KTD4) adds two things a caller that must ACT on the alert needs, and neither changes the
 * contract above:
 *   - The return value NAMES the outcome (inserted / bumped / reopened / dropped). Every caller
 *     before this ignored it, and "did this alert already exist?" was unanswerable — which is
 *     exactly the question a reconciler ("has a ticket been filed for this yet?") has to ask.
 *   - Bump and reopen MERGE the new context over the stored one instead of replacing it. Replacing
 *     was harmless while nothing but the reporter wrote context; the moment a caller stores a
 *     durable fact there (the filed Linear issue id), a wholesale replace silently forgets it on
 *     the next recurrence and files a duplicate ticket every day.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { noticeAfterReport } from '@/lib/ops/notify-urgent-alert'

/** Bounded CAS retries for the reopen before falling back to an unconditional force-reopen. */
const CAS_REOPEN_RETRIES = 3

/**
 * What the upsert actually did. `dropped` covers every best-effort swallow (missing table, read
 * failure, insert failure) — a caller must never read it as "the alert is live".
 */
export type OpsAlertOutcome = 'inserted' | 'bumped' | 'reopened' | 'dropped'

export interface OpsAlertResult {
  outcome: OpsAlertOutcome
  /** The alert row's id, when one is known. Null on a drop. */
  alertId: string | null
  /** The context AS STORED after this call — the merge result, so a caller can read its own keys back. */
  context: Record<string, unknown>
  /** The row's status after this call (`open` after an insert or reopen). Null on a drop. */
  status: string | null
  /** The row's occurrence count after this call. 0 on a drop. */
  occurrenceCount: number
}

export interface OpsAlertReport {
  /** Alert class — `refund_failure`, `slide_render_failure`, … (no DB CHECK; evolving vocabulary). */
  kind: string
  /** The stable id the alert dedupes on within its kind (a generation/shot/run:slide id). */
  dedupeKey: string
  /** Human-readable summary shown in the Mission Control panel. */
  message: string
  /** Structured context: whatever helps the operator act. */
  context?: Record<string, unknown>
  signal?: AbortSignal
}

const DROPPED: OpsAlertResult = { outcome: 'dropped', alertId: null, context: {}, status: null, occurrenceCount: 0 }

/** The stored context, narrowed. A non-object jsonb value is treated as absent, never spread. */
function storedContext(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

export async function reportOpsAlert(
  serviceClient: SupabaseClient,
  report: OpsAlertReport,
): Promise<OpsAlertResult> {
  const result = await upsertOpsAlert(serviceClient, report)
  // ENG-1321 — urgent kinds email and ring the bell. Best-effort; a failure leaves `result` as the
  // upsert stored it. When the notice lands, its bookkeeping is part of the stored context: the
  // editorial watchdog writes that object back, and dropping `urgent` there would email every day.
  if (result.outcome !== 'dropped' && result.alertId) {
    const urgent = await noticeAfterReport(serviceClient, {
      id: result.alertId,
      kind: report.kind,
      dedupeKey: report.dedupeKey,
      message: report.message,
      context: result.context,
      status: result.status,
      outcome: result.outcome,
      occurrenceCount: result.occurrenceCount,
    })
    if (urgent) return { ...result, context: { ...result.context, urgent } }
  }
  return result
}

async function upsertOpsAlert(
  serviceClient: SupabaseClient,
  report: OpsAlertReport,
): Promise<OpsAlertResult> {
  try {
    const nowIso = new Date().toISOString()
    const bounded = <T extends { abortSignal(signal: AbortSignal): unknown }>(query: T): T => {
      if (report.signal) query.abortSignal(report.signal)
      return query
    }

    const reopenPatch = (status?: string | null) =>
      status === 'resolved' ? { status: 'open', resolved_by: null, resolved_at: null } : {}

    const bumpExisting = async (
      existing: { id: string; occurrence_count: number | null; status?: string | null; context?: unknown },
      depth = 0,
    ): Promise<OpsAlertResult> => {
      // MERGE, never replace (ENG-298 KTD4): the incoming keys win, and anything a caller stored on
      // an earlier firing — the Linear issue id, its last filing failure — survives the recurrence.
      // Replacing here would make the reconciler file a fresh ticket every single day.
      const mergedContext = { ...storedContext(existing.context), ...(report.context ?? {}) }
      const reopened = (existing.status ?? 'open') === 'resolved'
      const { data: updated, error: updateError } = await bounded(serviceClient
        .from('ops_alerts')
        .update({
          occurrence_count: (existing.occurrence_count ?? 1) + 1,
          last_seen_at: nowIso,
          message: report.message,
          context: mergedContext,
          ...reopenPatch(existing.status),
        })
        .eq('id', existing.id)
        .eq('status', existing.status ?? 'open')
        .select('id'))
      if (updateError) {
        console.error('[reportOpsAlert] alert update failed:', updateError.message)
        return DROPPED
      }
      if ((updated?.length ?? 0) === 0) {
        // Status changed under us. Re-read + re-apply against the fresh snapshot, bounded. On a
        // pathological flip-storm that keeps beating the CAS, FORCE the recurrence to land
        // (unconditional by id): a still-live problem MUST be visible.
        if (depth < CAS_REOPEN_RETRIES) {
          const { data: fresh } = await readExisting()
          if (fresh) return await bumpExisting(fresh, depth + 1)
          return DROPPED
        }
        const { error: forceError } = await bounded(serviceClient
          .from('ops_alerts')
          .update({
            occurrence_count: (existing.occurrence_count ?? 1) + 1,
            last_seen_at: nowIso,
            message: report.message,
            context: mergedContext,
            ...reopenPatch(existing.status),
          })
          .eq('id', existing.id))
        if (forceError) {
          console.error('[reportOpsAlert] alert force-reopen failed:', forceError.message)
          return DROPPED
        }
      }
      return {
        outcome: reopened ? 'reopened' : 'bumped',
        alertId: existing.id,
        context: mergedContext,
        status: reopened ? 'open' : (existing.status ?? 'open'),
        occurrenceCount: (existing.occurrence_count ?? 1) + 1,
      }
    }

    const readExisting = () =>
      bounded(serviceClient
        .from('ops_alerts')
        .select('id, occurrence_count, status, context')
        .eq('kind', report.kind)
        .eq('dedupe_key', report.dedupeKey)).maybeSingle()

    const { data: existing, error: readError } = await readExisting()
    if (readError) {
      // Missing table (pre-DDL) lands here too — one log line, never a throw.
      console.error('[reportOpsAlert] alert read failed (alert dropped):', readError.message)
      return DROPPED
    }

    if (existing) {
      return await bumpExisting(existing)
    }

    const insertContext = report.context ?? {}
    const { data: insertedRows, error: insertError } = await bounded(serviceClient.from('ops_alerts').insert({
      kind: report.kind,
      dedupe_key: report.dedupeKey,
      message: report.message,
      context: insertContext,
    }).select('id'))
    if (insertError) {
      // Unique-violation = a concurrent reporter won the insert — re-read and fold into its row
      // (through the same bump, so even a just-resolved row reopens correctly).
      if (insertError.code === '23505') {
        const { data: winner, error: retryError } = await readExisting()
        if (retryError || !winner) {
          console.error('[reportOpsAlert] alert race-retry failed:', retryError?.message ?? 'row vanished')
          return DROPPED
        }
        return await bumpExisting(winner)
      }
      console.error('[reportOpsAlert] alert insert failed (alert dropped):', insertError.message)
      return DROPPED
    }
    return {
      outcome: 'inserted',
      alertId: (insertedRows?.[0] as { id?: string } | undefined)?.id ?? null,
      context: insertContext,
      status: 'open',
      occurrenceCount: 1,
    }
  } catch (err) {
    // Absolute backstop: alerting must never break (or mask) the calling path.
    console.error('[reportOpsAlert] threw (alert dropped):', err instanceof Error ? err.message : err)
    return DROPPED
  }
}
