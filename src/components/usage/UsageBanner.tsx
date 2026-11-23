'use client'

/**
 * ENG-1142 (b) — the weekly usage banner, mounted once under the header of the dashboard and
 * Mission Control layouts (inside the usage provider). Replaces LowCreditBanner.
 *
 *   ≥ 75%   "You've used 80% of this week" — dismissible; stays dismissed for this week.
 *   100%    "You've used all of this week's usage" + when it resets, and whether extra usage is
 *           now being used. Not dismissible while nothing can run (no extra usage); dismissible
 *           once extra usage is carrying the work.
 * Staff, people without a weekly limit and anyone under 75% see nothing.
 */
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Gauge, X } from 'lucide-react'
import { useOptionalCreditBalance } from '@/components/credits/credit-balance-context'
import { formatUsageDollars } from '@/lib/usage/prices'
import type { UsageSnapshot } from '@/lib/usage/usage-snapshot'
import {
  formatResetMoment,
  formatResetsIn,
  usageBannerLevel,
  weekUsedPercent,
  type UsageBannerLevel,
} from '@/lib/usage/usage-meter'
import { cn } from '@/lib/utils'
import { trackEventOnce } from '@/lib/analytics/gtag'
import { USAGE_BILLING_HREF } from './UsageMeter'
import { PLANS_HREF, wantsPlans } from '@/lib/billing/upgrade'
import { wallOfferTimeLeft } from '@/lib/billing/plans'
import { useMountedNow } from './use-mounted-now'
import { Button } from '@/components/ui/button'

const DISMISS_PREFIX = 'a47-usage-banner-dismissed'

/** One key per level per week, so a new week (or reaching 100%) shows the banner again. */
export function usageBannerDismissKey(level: UsageBannerLevel, resetsAt: string | null): string {
  return `${DISMISS_PREFIX}:${level}:${resetsAt ?? 'unknown'}`
}

function readDismissed(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === '1'
  } catch {
    return false
  }
}

function writeDismissed(key: string): void {
  try {
    window.localStorage.setItem(key, '1')
  } catch {
    // Blocked storage: dismissed for this page view only.
  }
}

export interface UsageBannerCopy {
  title: string
  body: string
  action: string
  dismissible: boolean
}

export function usageBannerCopy(level: UsageBannerLevel, usage: UsageSnapshot, now: number = Date.now()): UsageBannerCopy {
  const resetsIn = formatResetsIn(usage.resetsAt, now)
  const resetsLower = resetsIn ? resetsIn.charAt(0).toLowerCase() + resetsIn.slice(1) : null
  if (level === 'warning') {
    const percent = weekUsedPercent(usage) ?? 75
    return {
      title: `You've used ${percent}% of this week's usage`,
      body: resetsLower
        ? `Your weekly usage ${resetsLower}.${usage.extraCents > 0 ? ` After that, your ${formatUsageDollars(usage.extraCents)} of extra usage is used.` : ''}`
        : 'Most of this week is used.',
      action: 'See usage',
      dismissible: true,
    }
  }
  const moment = formatResetMoment(usage.resetsAt)
  const when = moment ? `It resets ${moment}${resetsLower ? ` (${resetsLower.replace(/^resets /, '')})` : ''}.` : 'It resets next week.'
  // ENG-2275: Free with a little left that no video fits counts as used up.
  const left = usage.weeklyLimitCents - Math.max(0, usage.usedCents)
  if (usage.extraCents > 0) {
    return {
      title: left > 0 ? "You've used this week's free usage" : "You've used all of this week's usage",
      body: left > 0
        ? `${when} What doesn't fit in what's left comes out of your extra usage — ${formatUsageDollars(usage.extraCents)} left.`
        : `${when} Until then, your extra usage is being used — ${formatUsageDollars(usage.extraCents)} left.`,
      action: 'See usage',
      dismissible: true,
    }
  }
  return {
    title: left > 0 ? "You've used this week's free usage" : "You've used all of this week's usage",
    body: left > 0
      ? `${when} What's left isn't enough for a video.`
      : `${when} New work can't start until then.`,
    action: 'See usage',
    dismissible: false,
  }
}

export function UsageBannerView({
  usage,
  now,
  className,
}: {
  usage: UsageSnapshot | null
  now?: number
  className?: string
}) {
  const level = usageBannerLevel(usage)
  const key = level && usage ? usageBannerDismissKey(level, usage.resetsAt) : null
  // Keys dismissed in this page view (covers blocked storage).
  const [dismissedKey, setDismissedKey] = useState<string | null>(null)
  // Nothing renders until mount: the dismissal lives in localStorage and the copy holds the
  // reader's local time, neither of which the server knows. Rendering first and hiding after
  // would flash a dismissed banner and shift the page on every full load.
  const clock = useMountedNow()

  // ENG-2252: the week ran out and nothing can run (no extra usage) — once per week per browser.
  const usedUpWeek = level === 'used-up' && usage && usage.extraCents <= 0 ? usage.resetsAt : null
  const plan = usage?.plan
  useEffect(() => {
    if (usedUpWeek) trackEventOnce('usage_limit_reached', usedUpWeek, plan ? { plan } : {})
  }, [usedUpWeek, plan])

  // ENG-2255: on Free with nothing left, the server may hold a 48-hour Editor offer.
  const offerCheck = Boolean(usedUpWeek && wantsPlans(usage) && usage?.plan === 'free')
  const [offerEndsAt, setOfferEndsAt] = useState<string | null>(null)
  useEffect(() => {
    if (!offerCheck) return
    let live = true
    void fetch('/api/billing')
      .then((res) => (res.ok ? res.json() : null))
      .then((status: { wallOffer?: { endsAt?: string } | null } | null) => {
        if (live) setOfferEndsAt(typeof status?.wallOffer?.endsAt === 'string' ? status.wallOffer.endsAt : null)
      })
      .catch(() => {})
    return () => { live = false }
  }, [offerCheck])

  if (clock === null || !level || !usage || !key) return null
  const copy = usageBannerCopy(level, usage, now ?? clock)
  if (copy.dismissible && (dismissedKey === key || readDismissed(key))) return null

  const usedUp = level === 'used-up'

  return (
    <div
      role={usedUp ? 'alert' : 'status'}
      data-testid="usage-banner"
      data-level={level}
      className={cn(
        'mx-3 mt-2 flex items-start gap-3 rounded-lg border px-4 py-3 sm:mx-4',
        usedUp ? 'border-destructive/30 bg-destructive/10' : 'border-warning/30 bg-warning/10',
        className,
      )}
    >
      <Gauge className={cn('mt-0.5 h-4 w-4 flex-shrink-0', usedUp ? 'text-destructive' : 'text-warning')} aria-hidden="true" />
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-semibold text-foreground">{copy.title}</p>
        <p className="mt-0.5 text-muted-foreground">{copy.body}</p>
        {offerEndsAt && new Date(offerEndsAt).getTime() > (now ?? Date.now()) && (
          <p className="mt-0.5 font-medium text-foreground">
            Your first month of Editor is half price for the next {wallOfferTimeLeft(offerEndsAt, now ?? Date.now())}.
          </p>
        )}
      </div>
      <Link
        href={wantsPlans(usage) ? PLANS_HREF : USAGE_BILLING_HREF}
        className="flex min-h-9 items-center whitespace-nowrap text-sm font-semibold text-primary hover:text-primary/80"
      >
        {wantsPlans(usage) ? 'See plans' : copy.action}
      </Link>
      {copy.dismissible && (
        <Button
          kind="icon-ghost"
          type="button"
          aria-label="Dismiss usage warning"
          onClick={() => {
            writeDismissed(key)
            setDismissedKey(key)
          }}
          className="size-9 text-muted-foreground hover:bg-muted hover:text-foreground [&_svg]:size-4"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      )}
    </div>
  )
}

/** The banner slot: reads the layout's usage provider. Renders nothing outside one. */
export function UsageBanner({ className }: { className?: string }) {
  const ctx = useOptionalCreditBalance()
  return <UsageBannerView usage={ctx?.usage ?? null} className={className} />
}
