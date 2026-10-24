'use client'

/**
 * ENG-1637 — this week as Claude-style rows (Andre's pick, 24 Oct 2026): "This week" + bar +
 * "40% used", the reset moment under it, then extra usage in dollars. Never the week in dollars.
 * Settings → Plan & usage and Settings → Usage both show it.
 */
import { formatUsageDollars } from '@/lib/usage/prices'
import type { UsageSnapshot } from '@/lib/usage/usage-snapshot'
import { formatResetMoment, usageMeterView } from '@/lib/usage/usage-meter'
import { UsageBar } from './UsageMeter'
import { useMountedNow } from './use-mounted-now'

export function WeekUsageRows({ usage, extraCents }: { usage: UsageSnapshot | null; extraCents: number }) {
  const now = useMountedNow()
  const view = usageMeterView(usage)
  const resets = now === null ? null : formatResetMoment(usage?.resetsAt)
  return (
    <div className="flex flex-col divide-y divide-border">
      <div className="flex flex-col gap-3 pb-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
        <div className="min-w-0">
          <p className="text-sm font-medium text-foreground">This week</p>
          {view.kind === 'metered' && resets && <p className="text-xs text-muted-foreground">Resets {resets}</p>}
        </div>
        {view.kind === 'metered' ? (
          <div className="flex items-center gap-3 sm:w-1/2">
            <UsageBar percent={view.percent} className="flex-1" />
            <span className="shrink-0 text-sm tabular-nums text-muted-foreground">{view.percent}% used</span>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{view.label}</p>
        )}
      </div>
      <div className="flex items-start justify-between gap-6 pt-4">
        <div className="min-w-0">
          <p className="text-sm font-medium text-foreground">Extra usage</p>
          {view.kind === 'metered' && <p className="text-xs text-muted-foreground">Used only after this week runs out.</p>}
        </div>
        <p className="shrink-0 text-sm tabular-nums text-foreground">{formatUsageDollars(extraCents)} left</p>
      </div>
    </div>
  )
}
