'use client'

/**
 * ENG-1142 (b) — the weekly usage bar that replaces every credit chip.
 *
 *   panel    sidebar / expanded nav: "40% of this week used", the bar, "Resets in 3 days",
 *            "$12.40 extra usage left".
 *   inline   Mission Control header: bar + "40% of this week used · Resets in 3 days" (details
 *            from `sm` up; the bar and % always).
 *   compact  rail, collapsed nav, phone header: bar + "40%". The full sentence is the
 *            accessible name and the tooltip.
 *
 * Staff read "Staff — unlimited". A free user without a confirmed email (plan 'none', no weekly
 * limit) reads "Verify your email to get free usage every week"; a confirmed account on plan
 * 'none' (paused or ended plan) reads "No active plan — …". An account the free-plan gate turns
 * away reads why (ENG-1417): "Free usage needs Google sign-in…" or "This email already has free
 * usage on another account…". Every state links to billing.
 * "Resets in …" appears only after mount (see useMountedNow) so server and browser HTML match.
 * (There is no in-app "resend verification email" flow yet, so 'verify' links to billing too.)
 */
import Link from 'next/link'
import { cn } from '@/lib/utils'
import { useMountedNow } from './use-mounted-now'
import type { UsageSnapshot } from '@/lib/usage/usage-snapshot'
import {
  USAGE_WARNING_PERCENT,
  usageMeterSentence,
  usageMeterView,
  type UsageMeterView,
} from '@/lib/usage/usage-meter'

export const USAGE_BILLING_HREF = '/dashboard/settings?tab=billing'

export type UsageMeterVariant = 'panel' | 'inline' | 'compact'

function fillClass(percent: number): string {
  if (percent >= 100) return 'bg-destructive'
  if (percent >= USAGE_WARNING_PERCENT) return 'bg-amber-500'
  return 'bg-primary'
}

export function UsageBar({ percent, className }: { percent: number; className?: string }) {
  const clamped = Math.min(100, Math.max(0, percent))
  return (
    <div
      role="progressbar"
      aria-label="Weekly usage"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={clamped}
      className={cn('h-1.5 w-full overflow-hidden rounded-full bg-muted', className)}
    >
      <div
        data-testid="usage-bar-fill"
        className={cn('h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none', fillClass(clamped))}
        style={{ width: `${clamped}%` }}
      />
    </div>
  )
}

function shortLabel(view: UsageMeterView): string {
  switch (view.kind) {
    case 'loading':
      return '—'
    case 'staff':
      return 'Unlimited'
    case 'verify':
      return 'Verify email'
    case 'no-plan':
      return 'No plan'
    case 'free-blocked':
      return 'No free usage'
    case 'metered':
      return `${view.percent}%`
  }
}

export function UsageMeter({
  usage,
  variant,
  align = 'left',
  now,
  className,
  onNavigate,
}: {
  usage: UsageSnapshot | null
  variant: UsageMeterVariant
  align?: 'left' | 'center'
  /** Tests pin the clock; the app uses the current time. */
  now?: number
  className?: string
  onNavigate?: () => void
}) {
  const clock = useMountedNow()
  const view = usageMeterView(usage, now ?? clock)
  const sentence = usageMeterSentence(view)
  const href = USAGE_BILLING_HREF
  const centered = align === 'center'

  if (variant === 'compact') {
    return (
      <Link
        href={href}
        aria-label={sentence}
        title={sentence}
        onClick={onNavigate}
        data-testid="usage-meter"
        className={cn(
          'flex min-h-11 shrink-0 flex-col justify-center gap-1 rounded-control px-1 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          centered ? 'items-center' : 'items-start',
          className,
        )}
      >
        <span className="text-xs font-semibold tabular-nums text-foreground">{shortLabel(view)}</span>
        {view.kind === 'metered' && <UsageBar percent={view.percent} className="w-12" />}
      </Link>
    )
  }

  if (variant === 'inline') {
    return (
      <Link
        href={href}
        aria-label={sentence}
        title={sentence}
        onClick={onNavigate}
        data-testid="usage-meter"
        className={cn(
          'flex min-h-9 shrink-0 items-center gap-2 rounded-lg bg-background px-3 py-1.5 text-xs transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          className,
        )}
      >
        {view.kind === 'metered' ? (
          <>
            <UsageBar percent={view.percent} className="w-14" />
            <span className="font-semibold tabular-nums text-foreground">{view.percent}%</span>
            <span className="hidden text-muted-foreground sm:inline">
              of this week used{view.resetsLabel ? ` · ${view.resetsLabel}` : ''}
            </span>
          </>
        ) : (
          <span className="font-semibold text-foreground">
            <span className="sm:hidden">{shortLabel(view)}</span>
            <span className="hidden sm:inline">{view.label}</span>
          </span>
        )}
      </Link>
    )
  }

  return (
    <Link
      href={href}
      aria-label={sentence}
      onClick={onNavigate}
      data-testid="usage-meter"
      className={cn(
        'flex w-full shrink-0 flex-col gap-1.5 rounded-control px-1 py-1 transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        centered ? 'items-center text-center' : 'items-start text-left',
        className,
      )}
    >
      <span className="text-sm font-semibold text-foreground">{view.label}</span>
      {view.kind === 'metered' && (
        <>
          <UsageBar percent={view.percent} />
          {view.resetsLabel && <span className="text-xs text-muted-foreground">{view.resetsLabel}</span>}
        </>
      )}
      {view.kind !== 'loading' && view.kind !== 'staff' && view.extraLabel && (
        <span className="text-xs text-muted-foreground">{view.extraLabel}</span>
      )}
    </Link>
  )
}
