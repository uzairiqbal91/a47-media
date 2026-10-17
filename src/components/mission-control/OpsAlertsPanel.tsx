'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { Siren, Check, CheckCheck, Loader2 } from 'lucide-react'
import type { OpsAlert, OpsAlertList } from '@/lib/mission-control/ops-alerts'
import { isUrgentAlert } from '@/lib/ops/urgent-alerts'

/**
 * U14 (R16) — platform-operational alerts (first class: refund failures), a SEPARATE panel below the
 * exception queue. Exceptions are "a client needs a human"; these are "the platform dropped money on
 * the floor" — often with no workspace to attribute. Manual ack/resolve in v1; a still-firing alert's
 * `last_seen_at` keeps refreshing via the dedupe upsert, so an acked-but-unfixed alert visibly stays
 * fresh instead of quietly aging out.
 */

const STATUS_META: Record<OpsAlert['status'], { label: string; className: string }> = {
  open: { label: 'Open', className: 'bg-destructive/10 text-destructive' },
  acked: { label: 'Noted', className: 'bg-amber-500/10 text-amber-600' },
  resolved: { label: 'Resolved', className: 'bg-muted text-muted-foreground' },
}

/** ENG-1321 — an unresolved urgent alert (emails + bell) is listed first and marked red. */
function isUrgentUnresolved(alert: OpsAlert): boolean {
  return alert.status !== 'resolved' && isUrgentAlert(alert)
}

function formatWhen(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString()
}

export function OpsAlertsPanel({
  initial,
  alerts,
  onAlertsChange,
}: {
  initial: OpsAlertList
  /**
   * ENG-436 — the alert list, owned by the CALLER.
   *
   * It has to live above this component because the launchpad mounts the panel inside a Radix
   * accordion, and Radix unmounts closed content. With the list in local state, collapsing the fold
   * threw away every ack and resolve the operator had just made and re-seeded from the page-load
   * snapshot: reopening the fold showed resolved alerts as Open again.
   *
   * `initial` is still passed because `initial.totals` carries the pre-cap counts, which the live
   * list cannot reconstruct.
   */
  alerts: OpsAlert[]
  onAlertsChange: (next: OpsAlert[]) => void
}) {
  const [busyId, setBusyId] = useState<string | null>(null)
  const totals = initial.totals

  const act = async (alert: OpsAlert, action: 'ack' | 'resolve') => {
    if (busyId) return
    setBusyId(alert.id)
    try {
      const res = await fetch(`/api/mission-control/ops-alerts/${alert.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data.error || 'Failed to update the alert')
        return
      }
      onAlertsChange(alerts.map((a) => (a.id === alert.id ? { ...a, status: data.status } : a)))
      toast.success(action === 'ack' ? 'Noted' : 'Resolved')
    } catch {
      // A rejected fetch (offline, aborted) must surface, not vanish with the button stuck busy.
      toast.error('Network error — the alert was not updated. Try again.')
    } finally {
      setBusyId(null)
    }
  }

  const shownTotal = totals.open + totals.acked + totals.resolved
  if (alerts.length === 0) return null // nothing operational is broken — say nothing, not "0 alerts"
  const ordered = [...alerts].sort((a, b) => Number(isUrgentUnresolved(b)) - Number(isUrgentUnresolved(a)))

  return (
    <section className="rounded-lg border border-editorial-rule bg-card">
      <div className="flex items-baseline justify-between px-6 py-4 border-b border-editorial-rule">
        <h2 className="font-display text-lg font-semibold text-foreground flex items-center gap-2">
          <Siren className="h-4 w-4 text-destructive" /> Ops alerts
          {initial.environment === 'preview' && (
            <span className="text-[11px] font-sans font-semibold tracking-wide px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-600">
              STAGING
            </span>
          )}
        </h2>
        <span className="font-sans text-sm text-muted-foreground tabular-nums">
          {shownTotal > alerts.length
            ? `showing ${alerts.length} of ${shownTotal}`
            : `${totals.open} open`}
        </span>
      </div>
      <ul className="divide-y divide-editorial-rule">
        {ordered.map((alert) => (
          <li
            key={alert.id}
            className={cn(
              'px-6 py-3 flex items-start gap-4',
              isUrgentUnresolved(alert) && // `!` — the list's `divide-editorial-rule` colours every row after the first and would
              // otherwise win over the red edge.
              'border-l-2 !border-l-destructive bg-destructive/5',
            )}
          >
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className={cn('text-[11px] font-semibold px-1.5 py-0.5 rounded', STATUS_META[alert.status].className)}>
                  {STATUS_META[alert.status].label}
                </span>
                {isUrgentUnresolved(alert) && (
                  <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-destructive text-destructive-foreground">
                    Urgent
                  </span>
                )}
                <span className="text-[11px] font-mono text-muted-foreground">{alert.kind}</span>
                {alert.occurrenceCount > 1 && (
                  <span className="text-[11px] text-muted-foreground tabular-nums">×{alert.occurrenceCount}</span>
                )}
              </div>
              <p className="font-sans text-sm text-foreground mt-1 break-words">{alert.message}</p>
              <p className="font-sans text-[11px] text-muted-foreground mt-0.5">
                first {formatWhen(alert.firstSeenAt)} · last {formatWhen(alert.lastSeenAt)}
              </p>
            </div>
            {alert.status !== 'resolved' && (
              <div className="flex gap-2 flex-shrink-0">
                {alert.status === 'open' && (
                  <button
                    className="inline-flex items-center gap-1 text-[12px] font-semibold border border-editorial-rule rounded px-2 py-1 hover:border-foreground disabled:opacity-50"
                    onClick={() => void act(alert, 'ack')}
                    disabled={busyId !== null}
                  >
                    {busyId === alert.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />} Noted
                  </button>
                )}
                <button
                  className="inline-flex items-center gap-1 text-[12px] font-semibold border border-editorial-rule rounded px-2 py-1 hover:border-foreground disabled:opacity-50"
                  onClick={() => void act(alert, 'resolve')}
                  disabled={busyId !== null}
                >
                  {busyId === alert.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <CheckCheck className="h-3 w-3" />} Resolve
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
