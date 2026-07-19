import { createServiceClient } from '@/lib/supabase/server'

/**
 * U14 (R16) — the ops-alerts loader for Mission Control.
 *
 * A SEPARATE panel below the exception queue, not a fourth exception lane (KTD12): exceptions are
 * workspace-attributable "a client needs a human" items; ops alerts are platform-operational ("a
 * refund failed") and often carry no workspace at all. Mirrors `exceptions.ts`'s posture: staff
 * re-check via the `is_staff` RPC, service-role reads, a per-status cap with the TRUE total reported
 * so truncation is never silent, and an empty result (not an error) for non-staff. Tolerates the
 * table not existing yet (the pre-DDL deploy window) — an empty panel, one log line.
 */

export type OpsAlertStatus = 'open' | 'acked' | 'resolved'

export interface OpsAlert {
  id: string
  kind: string
  dedupeKey: string
  message: string
  context: Record<string, unknown>
  occurrenceCount: number
  firstSeenAt: string
  lastSeenAt: string
  status: OpsAlertStatus
  resolvedBy: string | null
  resolvedAt: string | null
}

export interface OpsAlertList {
  alerts: OpsAlert[]
  /** True totals per status BEFORE the cap — a truncated panel must say so. */
  totals: { open: number; acked: number; resolved: number }
}

/** Per-status cap — the panel is a triage surface, not an archive browser. */
const STATUS_LIMIT = 50

const EMPTY: OpsAlertList = { alerts: [], totals: { open: 0, acked: 0, resolved: 0 } }

const STATUS_ORDER: OpsAlertStatus[] = ['open', 'acked', 'resolved']

export async function listOpsAlerts(userId: string): Promise<OpsAlertList> {
  const service = await createServiceClient()

  const { data: isStaff, error: staffErr } = await service.rpc('is_staff', { uid: userId })
  if (staffErr) {
    console.error('[ops-alerts] is_staff RPC failed:', staffErr)
    return EMPTY
  }
  if (isStaff !== true) return EMPTY

  const results = await Promise.all(
    STATUS_ORDER.map((status) =>
      service
        .from('ops_alerts')
        .select('id, kind, dedupe_key, message, context, occurrence_count, first_seen_at, last_seen_at, status, resolved_by, resolved_at', { count: 'exact' })
        .eq('status', status)
        .order('last_seen_at', { ascending: false })
        .limit(STATUS_LIMIT),
    ),
  )

  // Pre-DDL window (or any read failure): an empty panel, never a crashed Mission Control page.
  const failed = results.find((r) => r.error)
  if (failed?.error) {
    console.error('[ops-alerts] query failed (table missing pre-DDL?):', failed.error.message)
    return EMPTY
  }

  const alerts: OpsAlert[] = results.flatMap((r) =>
    ((r.data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id),
      kind: String(row.kind),
      dedupeKey: String(row.dedupe_key),
      message: String(row.message),
      context: (row.context ?? {}) as Record<string, unknown>,
      occurrenceCount: Number(row.occurrence_count ?? 1),
      firstSeenAt: String(row.first_seen_at),
      lastSeenAt: String(row.last_seen_at),
      status: row.status as OpsAlertStatus,
      resolvedBy: (row.resolved_by as string | null) ?? null,
      resolvedAt: (row.resolved_at as string | null) ?? null,
    })),
  )

  return {
    // Open-first (the Promise.all order), newest last_seen_at first inside each status.
    alerts,
    totals: {
      open: results[0].count ?? 0,
      acked: results[1].count ?? 0,
      resolved: results[2].count ?? 0,
    },
  }
}
