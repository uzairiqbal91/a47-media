import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { CapacityAutoRefresh } from '@/components/mission-control/CapacityAutoRefresh'
import { HISTORY_DAYS, loadCapacity, usageLevel, type CapacityRow, type DailyPeak } from '@/lib/mission-control/capacity'

/**
 * `/mission-control/capacity` — ENG-1262, staff only: how many videos hold a vendor slot right now
 * against each limit, how many wait, and the busiest point per day. No dollars on this page.
 * Staff-gated like `/mission-control/costs`: the `is_staff` RPC, failing closed to `/dashboard`.
 */
export const dynamic = 'force-dynamic'

const LEVEL_CLASS: Record<ReturnType<typeof usageLevel>, string> = {
  ok: 'bg-primary',
  warn: 'bg-amber-500',
  full: 'bg-destructive',
  unknown: 'bg-muted-foreground/40',
}

function UsageBar({ active, cap, label }: { active: number | null; cap: number | null; label: string }) {
  const level = usageLevel(active, cap)
  const pct = active != null && cap ? Math.min(100, Math.round((active / cap) * 100)) : level === 'full' ? 100 : 0
  return (
    <div
      className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
    >
      <div className={`h-full rounded-full ${LEVEL_CLASS[level]}`} style={{ width: `${pct}%` }} />
    </div>
  )
}

function LiveTable({ rows }: { rows: CapacityRow[] }) {
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-left text-muted-foreground border-b">
          <th className="py-2 pr-4 font-medium">Vendor</th>
          <th className="py-2 pr-4 font-medium text-right">Running / limit</th>
          <th className="py-2 pr-4 font-medium w-1/4">Used</th>
          <th className="py-2 font-medium text-right">Waiting</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.lane} className="border-b last:border-0 align-top">
            <td className="py-2 pr-4">
              {row.label}
              {row.note && <div className="text-xs text-muted-foreground">Limit {row.note}</div>}
            </td>
            <td className="py-2 pr-4 text-right tabular-nums">
              {row.active ?? '?'} / {row.cap ?? (row.lane.startsWith('byteplus-') ? 'stopped' : '–')}
            </td>
            <td className="py-2 pr-4 pt-[0.95rem]">
              <UsageBar active={row.active} cap={row.cap} label={`${row.label} slots used`} />
            </td>
            <td className="py-2 text-right tabular-nums">{row.waiting ?? '–'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function PeakChart({ label, days, cap }: { label: string; days: DailyPeak[]; cap: number | null }) {
  const top = Math.max(1, cap ?? 0, ...days.map((d) => d.peak))
  return (
    <figure className="space-y-2">
      <figcaption className="flex items-baseline justify-between text-sm font-medium text-foreground">
        {label}
        {cap != null && <span className="text-xs font-normal text-muted-foreground">limit {cap}</span>}
      </figcaption>
      <div className="flex h-24 items-end gap-1" role="img" aria-label={`${label}: busiest point per day, last ${HISTORY_DAYS} days`}>
        {days.map((d) => (
          <div key={d.day} className="flex flex-1 flex-col items-center justify-end h-full" title={`${d.day}: ${d.peak} at once`}>
            <span className="text-[10px] tabular-nums text-muted-foreground">{d.peak > 0 ? d.peak : ''}</span>
            <div
              className={`w-full rounded-sm ${LEVEL_CLASS[usageLevel(d.peak, cap)]}`}
              style={{ height: `${Math.max(2, (d.peak / top) * 100)}%` }}
            />
          </div>
        ))}
      </div>
      <div className="flex justify-between text-[10px] text-muted-foreground">
        <span>{days[0]?.day.slice(5)}</span>
        <span>{days[days.length - 1]?.day.slice(5)}</span>
      </div>
    </figure>
  )
}

export default async function MissionControlCapacityPage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    redirect('/auth/login')
  }

  const { data: isStaff, error: staffError } = await supabase.rpc('is_staff', {
    uid: user.id,
  })
  if (staffError) {
    console.error('[mission-control/capacity] is_staff RPC failed:', staffError)
  }
  if (isStaff !== true) {
    redirect('/dashboard')
  }

  const service = await createServiceClient()
  const snapshot = await loadCapacity(service)
  const capByLane = new Map(snapshot.rows.map((row) => [row.lane, row.cap]))
  const readAt = new Date(snapshot.readAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'UTC' })

  return (
    <div className="p-6 lg:p-8">
      <CapacityAutoRefresh />
      <div className="max-w-5xl mx-auto space-y-8">
        <div className="space-y-3">
          <Link
            href="/mission-control"
            className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground transition-colors"
          >
            <ArrowLeft className="h-4 w-4" />
            Mission Control
          </Link>
          <div>
            <h1 className="text-3xl lg:text-4xl font-display font-bold text-foreground">Capacity</h1>
            <p className="text-sm text-muted-foreground mt-1">
              Videos running on each vendor right now against its limit. Amber at 80%, red when full.
              Last updated {readAt} UTC; refreshes every 20 seconds.
            </p>
          </div>
        </div>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-foreground">Right now</h2>
          <LiveTable rows={snapshot.rows} />
          <p className="text-xs text-muted-foreground">
            Each BytePlus account counts videos still rendering. &ldquo;All accounts&rdquo; also counts videos being saved.
            &ldquo;?&rdquo; means the count could not be read.
          </p>
        </section>

        <section className="space-y-4">
          <div>
            <h2 className="text-lg font-semibold text-foreground">Busiest point per day</h2>
            <p className="text-sm text-muted-foreground">
              Most videos running at the same time, last {HISTORY_DAYS} days (UTC). Approximate: a video counts until it finished saving.
            </p>
          </div>
          {snapshot.historyError ? (
            <p className="text-sm text-destructive">The history could not be read. Try again in a minute.</p>
          ) : (
            <div className="grid gap-6 sm:grid-cols-2">
              {snapshot.history.map((lane) => (
                <PeakChart key={lane.lane} label={lane.label} days={lane.days} cap={capByLane.get(lane.lane) ?? null} />
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
