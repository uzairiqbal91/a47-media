'use client'

/**
 * Settings → Usage (ENG-1637, Andre 24 Oct 2026): where your limits go.
 *
 *   This week              the bar, the reset moment, extra usage left (WeekUsageRows)
 *   Where this week went   one bar split by type, a row per type: jobs and share of the week
 *   Activity               one row per job with its final cost (holds and refunds folded in),
 *                          filter by type, Download CSV, open the result, request details
 *
 * The weekly part of a cost is a share of the week, never dollars; extra usage is in dollars.
 * Shares use this person's current weekly limit. Data: GET /api/usage/activity.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { CircleAlert, Download } from 'lucide-react'
import { imageModelDisplay } from '@/lib/ai/ai-image-models'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useOptionalCreditBalance } from '@/components/credits/credit-balance-context'
import { WeekUsageRows } from '@/components/usage/WeekUsageRows'
import { formatUsageDollars } from '@/lib/usage/prices'
import {
  activityCostLabel,
  formatWeekShare,
  USAGE_CATEGORIES,
  USAGE_CATEGORY_LABELS,
  splitBarWidths,
  type UsageActivityItem,
  type UsageActivityPage,
  type UsageCategory,
  type UsageWeekBreakdown,
} from '@/lib/usage/usage-activity'
import { PlainButton } from '@/components/ui/plain-button'

const CATEGORY_DOT: Record<UsageCategory, string> = {
  video: 'bg-chart-1',
  image: 'bg-chart-2',
  voice: 'bg-chart-3',
  music: 'bg-chart-4',
  prompt: 'bg-chart-5',
  agent: 'bg-chart-6',
  other: 'bg-chart-other',
}

type RequestDetails = {
  kind: string
  prompt: string
  negativePrompt: string | null
  settings: Record<string, unknown>
}

function formatWhen(value: string, now: Date): string {
  const at = new Date(value)
  const time = at.toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true })
  if (at.toDateString() === now.toDateString()) return `Today ${time}`
  return `${at.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}, ${time}`
}

function formatRequestSettings(settings: Record<string, unknown>) {
  return Object.entries(settings)
    .filter(([, value]) => typeof value === 'string' || typeof value === 'number')
    .map(([key, value]) => {
      const displayValue = key === 'model' && typeof value === 'string'
        ? imageModelDisplay(value)?.label ?? value
        : value
      return `${key.replace(/([A-Z])/g, ' $1').replace(/^./, char => char.toUpperCase())}: ${displayValue}`
    })
    .join(' · ')
}

function WeekBreakdown({ week, limitCents }: { week: UsageWeekBreakdown | null; limitCents: number | null }) {
  if (!week || !limitCents) return null
  const used = week.rows.reduce((sum, row) => sum + row.weeklyCents, 0)
  const widths = splitBarWidths(week.rows.map((row) => row.weeklyCents), limitCents)
  return (
    <section aria-labelledby="week-breakdown-heading">
      <h3 id="week-breakdown-heading" className="font-heading text-2xl font-medium text-foreground">Where this week went</h3>
      <div className="mt-4 rounded-xl border border-border bg-card p-4 sm:p-5">
        {used === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing has used this week&apos;s usage yet.</p>
        ) : (
          <>
            <div className="flex h-2 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
              {week.rows.map((row, index) => (
                <div key={row.category} className={CATEGORY_DOT[row.category]} style={{ width: `${widths[index]}%` }} />
              ))}
            </div>
            <ul role="list" aria-label="This week by type" className="mt-4 flex flex-col gap-3">
              {week.rows.map((row) => (
                <li key={row.category} className="flex items-center justify-between gap-4 text-sm">
                  <span className="flex min-w-0 items-center gap-2 text-foreground">
                    <span className={cn('size-2.5 shrink-0 rounded-full', CATEGORY_DOT[row.category])} aria-hidden="true" />
                    {USAGE_CATEGORY_LABELS[row.category]}
                  </span>
                  <span className="flex shrink-0 items-center gap-4 tabular-nums text-muted-foreground">
                    <span>{row.jobs} {row.jobs === 1 ? 'job' : 'jobs'}</span>
                    <span className="w-24 text-right text-foreground">{formatWeekShare(row.weeklyCents, limitCents)}</span>
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
        {week.extraSpentCents > 0 && (
          <p className="mt-4 border-t border-border pt-3 text-sm text-muted-foreground">
            Extra usage spent this week: <span className="tabular-nums text-foreground">{formatUsageDollars(week.extraSpentCents)}</span>
          </p>
        )}
      </div>
    </section>
  )
}

export function UsageTab() {
  const usage = useOptionalCreditBalance()?.usage ?? null
  const limitCents = usage && !usage.isStaff && usage.weeklyLimitCents > 0 ? usage.weeklyLimitCents : null
  const [category, setCategory] = useState<UsageCategory | null>(null)
  const [items, setItems] = useState<UsageActivityItem[]>([])
  const [week, setWeek] = useState<UsageWeekBreakdown | null>(null)
  const [hasAgent, setHasAgent] = useState(false)
  const [nextBefore, setNextBefore] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [requestDetails, setRequestDetails] = useState<Record<string, RequestDetails | null>>({})
  const [loadingRequestId, setLoadingRequestId] = useState<string | null>(null)
  const [requestDetailErrors, setRequestDetailErrors] = useState<Record<string, string>>({})
  // Every list request takes a number; a reply that is no longer the latest (the filter changed,
  // or a newer load started) is dropped, so a slow reply never overwrites the list on screen.
  const latestRequest = useRef(0)
  // Rows render only after the browser fetch, so the clock never differs between server and browser.
  const now = new Date()

  const fetchPage = useCallback(async (before: string | null) => {
    const params = new URLSearchParams()
    if (before) params.set('before', before)
    if (category) params.set('type', category)
    const query = params.toString()
    const response = await fetch(`/api/usage/activity${query ? `?${query}` : ''}`)
    const data = await response.json().catch(() => ({})) as Partial<UsageActivityPage> & { error?: string }
    if (!response.ok) throw new Error(data.error ?? 'Usage activity could not be loaded.')
    return data
  }, [category])

  const loadFirst = useCallback(async () => {
    const request = ++latestRequest.current
    setLoading(true)
    setLoadingMore(false)
    setError(null)
    try {
      const data = await fetchPage(null)
      if (request !== latestRequest.current) return
      setItems(data.items ?? [])
      setNextBefore(data.nextBefore ?? null)
      if (!category) {
        setWeek(data.week ?? null)
        setHasAgent(data.hasAgentActivity ?? false)
      }
    } catch (err) {
      if (request !== latestRequest.current) return
      setError(err instanceof Error ? err.message : 'Usage activity could not be loaded.')
    } finally {
      if (request === latestRequest.current) setLoading(false)
    }
  }, [fetchPage, category])

  const loadMore = async () => {
    if (!nextBefore || loadingMore) return
    const request = ++latestRequest.current
    setLoadingMore(true)
    try {
      // A job can straddle two pages; the first copy already has its full total. A page made only
      // of repeats would add nothing, so keep reading (a few pages at most) until something is new.
      const seen = new Set(items.map((item) => item.id))
      let cursor: string | null = nextBefore
      const fresh: UsageActivityItem[] = []
      for (let tries = 0; cursor && fresh.length === 0 && tries < 3; tries++) {
        const data = await fetchPage(cursor)
        if (request !== latestRequest.current) return
        fresh.push(...(data.items ?? []).filter((item) => !seen.has(item.id)))
        cursor = data.nextBefore ?? null
      }
      setItems((current) => [...current, ...fresh.filter((item) => !current.some((existing) => existing.id === item.id))])
      setNextBefore(cursor)
    } catch (err) {
      if (request !== latestRequest.current) return
      setError(err instanceof Error ? err.message : 'Usage activity could not be loaded.')
    } finally {
      if (request === latestRequest.current) setLoadingMore(false)
    }
  }

  const loadRequestDetails = useCallback(async (ledgerId: string) => {
    if (ledgerId in requestDetails) {
      setRequestDetails(current => {
        const next = { ...current }
        delete next[ledgerId]
        return next
      })
      return
    }
    setLoadingRequestId(ledgerId)
    setRequestDetailErrors(current => {
      const next = { ...current }
      delete next[ledgerId]
      return next
    })
    try {
      const response = await fetch(`/api/credits/transactions/${ledgerId}`)
      const data = await response.json().catch(() => ({})) as { request?: RequestDetails | null; error?: string }
      if (!response.ok) {
        setRequestDetailErrors(current => ({ ...current, [ledgerId]: data.error ?? 'Request details could not be loaded.' }))
        return
      }
      setRequestDetails(current => ({ ...current, [ledgerId]: data.request ?? null }))
    } catch {
      setRequestDetailErrors(current => ({ ...current, [ledgerId]: 'Request details could not be loaded.' }))
    } finally {
      setLoadingRequestId(null)
    }
  }, [requestDetails])

  useEffect(() => {
    void loadFirst()
  }, [loadFirst])

  const filters = USAGE_CATEGORIES.filter((c) => c !== 'agent' || hasAgent || week?.rows.some((row) => row.category === 'agent') || category === 'agent')
  const csvHref = `/api/usage/activity?format=csv${category ? `&type=${category}` : ''}`

  return (
    <div className="space-y-8">
      <section aria-labelledby="weekly-usage-heading">
        <h3 id="weekly-usage-heading" className="font-heading text-2xl font-medium text-foreground">This week</h3>
        <div className="mt-4 rounded-xl border border-border bg-card p-4 sm:p-5">
          <WeekUsageRows usage={usage} extraCents={usage?.extraCents ?? 0} />
        </div>
      </section>

      <WeekBreakdown week={week} limitCents={limitCents} />

      <section aria-labelledby="credit-activity-heading">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 id="credit-activity-heading" className="font-heading text-2xl font-medium text-foreground">Activity</h3>
          <Button asChild variant="outline" size="sm" className="min-h-11">
            <a href={csvHref} download>
              <Download className="mr-2 size-4" aria-hidden="true" />Download CSV
            </a>
          </Button>
        </div>
        <div role="group" aria-label="Filter by type" className="mt-4 flex flex-wrap gap-2">
          {[null, ...filters].map((value) => (
            <PlainButton
              key={value ?? 'all'}
              type="button"
              aria-pressed={category === value}
              onClick={() => setCategory(value)}
              className={cn(
                'min-h-9 rounded-full border px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                category === value ? 'border-primary bg-accent text-foreground' : 'border-border text-muted-foreground hover:text-foreground',
              )}
            >
              {value ? USAGE_CATEGORY_LABELS[value] : 'All'}
            </PlainButton>
          ))}
        </div>

        {error ? (
          <div role="alert" className="mt-4 flex flex-col items-center justify-center gap-3 rounded-xl border border-border bg-card p-6 text-center">
            <CircleAlert className="h-7 w-7 text-destructive" aria-hidden="true" />
            <div>
              <h4 className="text-sm font-medium text-foreground">Usage activity unavailable</h4>
              <p className="mt-1 max-w-md text-sm text-muted-foreground">{error}</p>
            </div>
            <Button type="button" variant="outline" className="min-h-11" onClick={() => void loadFirst()}>Retry activity</Button>
          </div>
        ) : (
          <div
            {...(!loading && items.length > 0 ? { role: 'list', 'aria-label': 'Usage activity' } : {})}
            className="mt-4 overflow-hidden rounded-xl border border-border bg-card"
          >
            {loading ? (
              <p role="status" className="px-5 py-8 text-sm text-muted-foreground">Loading activity…</p>
            ) : items.length === 0 ? (
              <p className="px-5 py-8 text-sm text-muted-foreground">No usage activity yet.</p>
            ) : (
              items.map((item) => {
                const ledgerId = item.ledgerId
                const details = ledgerId ? requestDetails[ledgerId] : undefined
                const isDetailsExpanded = details !== undefined
                const detailsPanelId = `request-details-${item.id}`
                const settingsText = details ? formatRequestSettings(details.settings) : ''
                return (
                  <div
                    role="listitem"
                    key={item.id}
                    className="relative px-5 py-4 after:absolute after:bottom-0 after:left-5 after:right-5 after:border-b after:border-border/70 last:after:hidden"
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex min-w-0 items-start gap-3">
                        <span
                          className={cn('mt-1.5 size-2.5 shrink-0 rounded-full', item.kind === 'added' ? 'bg-primary/40' : CATEGORY_DOT[item.category ?? 'other'])}
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-foreground">{item.title}</p>
                          <p className="text-xs text-muted-foreground">
                            {item.kind === 'added' ? 'Extra usage added' : USAGE_CATEGORY_LABELS[item.category ?? 'other']}
                            {item.detail ? ` · ${item.detail}` : ''} · {formatWhen(item.at, now)}
                          </p>
                          {(item.resultHref || (item.hasRequestDetails && ledgerId)) && (
                            <div className="mt-1 flex flex-wrap gap-x-4">
                              {item.resultHref && (
                                <Link href={item.resultHref} className="inline-flex min-h-11 items-center text-xs font-medium text-primary underline-offset-4 hover:underline">
                                  Open result
                                </Link>
                              )}
                              {item.hasRequestDetails && ledgerId && (
                                <PlainButton
                                  type="button"
                                  className="min-h-11 text-xs font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                  aria-controls={isDetailsExpanded ? detailsPanelId : undefined}
                                  aria-expanded={isDetailsExpanded}
                                  aria-busy={loadingRequestId === ledgerId}
                                  disabled={loadingRequestId !== null}
                                  onClick={() => void loadRequestDetails(ledgerId)}
                                >
                                  {loadingRequestId === ledgerId ? 'Loading request details…' : isDetailsExpanded ? 'Hide request details' : 'View request details'}
                                </PlainButton>
                              )}
                            </div>
                          )}
                          {ledgerId && requestDetailErrors[ledgerId] && details === undefined && (
                            <p role="alert" className="mt-1 text-xs text-destructive">{requestDetailErrors[ledgerId]}</p>
                          )}
                        </div>
                      </div>
                      <p className={cn(
                        'shrink-0 text-right text-sm font-semibold tabular-nums',
                        item.kind === 'added' ? 'text-primary' : item.returnedInFull ? 'text-muted-foreground' : 'text-foreground',
                      )}>
                        {activityCostLabel(item, limitCents)}
                      </p>
                    </div>
                    {isDetailsExpanded && (
                      <div id={detailsPanelId} className="ml-5 mt-3 border-t border-border/70 pt-3">
                        {details ? (
                          <>
                            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Original request</p>
                            <p className="mt-1 text-sm text-foreground">{details.prompt}</p>
                            {details.negativePrompt && <p className="mt-2 text-xs text-muted-foreground">Negative prompt: {details.negativePrompt}</p>}
                            {settingsText && <p className="mt-2 text-xs text-muted-foreground">{settingsText}</p>}
                          </>
                        ) : (
                          <p className="text-sm text-muted-foreground">No request details are available for this activity.</p>
                        )}
                      </div>
                    )}
                  </div>
                )
              })
            )}
          </div>
        )}
        {!loading && !error && !nextBefore && items.length > 0 && (
          <p className="mt-3 text-xs text-muted-foreground">Activity from before weekly usage started (7 Oct 2026, in old credits) isn&apos;t listed here.</p>
        )}
        {!loading && !error && nextBefore && (
          <div className="mt-4 flex justify-center">
            <Button type="button" variant="outline" className="min-h-11" disabled={loadingMore} onClick={() => void loadMore()}>
              {loadingMore ? 'Loading…' : 'Show more'}
            </Button>
          </div>
        )}
      </section>
    </div>
  )
}
