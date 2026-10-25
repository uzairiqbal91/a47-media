'use client'

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import Link from 'next/link'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { AlertTriangle, ChevronLeft, ChevronRight, RotateCw } from 'lucide-react'

import { cn } from '@/lib/utils'
import type { ClientCalendarEntry, ClientCalendarResponse } from '@/lib/workspace/client-calendar'
import { ClientPageTitle } from './ClientPageTitle'
import { useClientView } from './ClientViewProvider'
import { CLIENT_STATUS, type ClientPostStatus } from './client-status'
import { StatusChip } from './StatusChip'
import {
  dayKey,
  groupByDay,
  isSameDay,
  monthGrid,
  monthLabel,
  parseDayKey,
  parseView,
  rangeFor,
  shiftAnchor,
  slotLabel,
  timeLabel,
  weekDays,
  weekLabel,
  type CalendarView,
} from './calendar-grid'
import { keepSignedLinks } from '@/lib/storage/keep-signed-links'
import { useSignedLinkRefresh } from '@/hooks/use-signed-link-refresh'

/**
 * ENG-1073 — the client's calendar: a week grid or a month grid on desktop, a day-grouped list on a
 * phone. Read-only: every post opens in Approvals, and posting times are shown, not edited, here.
 *
 * Everything that depends on the viewer's clock or language (today, the month's name, the labels)
 * waits for mount, so the server render and the first client render agree.
 */

const LEGEND: ClientPostStatus[] = ['awaiting', 'scheduled', 'published', 'failed']

const PLATFORM_LABELS: Record<string, string> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  linkedin: 'LinkedIn',
  tiktok: 'TikTok',
  x: 'X',
  twitter: 'X',
  threads: 'Threads',
  youtube: 'YouTube',
  pinterest: 'Pinterest',
  bluesky: 'Bluesky',
}

/** The month item's left edge, by status. */
const EDGE: Record<ClientPostStatus, string> = {
  planned: 'border-l-input',
  awaiting: 'border-l-amber-500',
  changes: 'border-l-muted-foreground',
  scheduled: 'border-l-slate-600',
  published: 'border-l-emerald-700',
  failed: 'border-l-destructive',
}

type Load =
  | { key: string; status: 'ready'; data: ClientCalendarResponse }
  | { key: string; status: 'error' }

const subscribeNothing = () => () => {}

/** False on the server and during hydration, true afterwards. */
function useMounted(): boolean {
  return useSyncExternalStore(subscribeNothing, () => true, () => false)
}

function platformLabel(platform: string | null): string | null {
  if (!platform) return null
  return PLATFORM_LABELS[platform.toLowerCase()] ?? platform
}

export function ClientCalendar() {
  const { workspaceId } = useClientView()
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const mounted = useMounted()

  const locale = mounted ? navigator.language : undefined
  // Day precision is all this needs, so the key (not the Date) is what the memos below depend on.
  const todayKey = mounted ? dayKey(new Date()) : null
  const today = useMemo(() => (todayKey ? parseDayKey(todayKey) : null), [todayKey])

  const view = parseView(searchParams.get('view'))
  const dateParam = searchParams.get('date')
  const anchor = useMemo(() => parseDayKey(dateParam) ?? today, [dateParam, today])

  const range = useMemo(() => (anchor ? rangeFor(view, anchor) : null), [view, anchor])
  const fromIso = range?.from.toISOString() ?? null
  const toIso = range?.to.toISOString() ?? null

  const [reloads, setReloads] = useState(0)
  const [load, setLoad] = useState<Load | null>(null)
  const requestKey = fromIso && toIso ? `${workspaceId}|${fromIso}|${toIso}|${reloads}` : null

  useEffect(() => {
    if (!requestKey || !fromIso || !toIso) return
    const controller = new AbortController()
    const query = new URLSearchParams({ from: fromIso, to: toIso })
    fetch(`/api/w/${encodeURIComponent(workspaceId)}/calendar?${query}`, {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`calendar ${res.status}`)
        return keepSignedLinks(await res.json()) as ClientCalendarResponse
      })
      .then((data) => setLoad({ key: requestKey, status: 'ready', data }))
      .catch(() => {
        if (!controller.signal.aborted) setLoad({ key: requestKey, status: 'error' })
      })
    return () => controller.abort()
  }, [requestKey, workspaceId, fromIso, toIso])

  const current = load && load.key === requestKey ? load : null
  // ENG-588 — the thumbnails' links last an hour: read the same window again, quietly, before they
  // die. The calendar on screen stays (no skeleton, scroll kept), and a failed read changes nothing.
  const refreshLinks = useCallback(async () => {
    if (!requestKey || !fromIso || !toIso) return
    try {
      const query = new URLSearchParams({ from: fromIso, to: toIso })
      const res = await fetch(`/api/w/${encodeURIComponent(workspaceId)}/calendar?${query}`, { cache: 'no-store' })
      if (!res.ok) return
      const data = keepSignedLinks(await res.json()) as ClientCalendarResponse
      setLoad((prev) => (prev && prev.key === requestKey ? { key: requestKey, status: 'ready', data } : prev))
    } catch {
      // The calendar on screen stays; the next visit loads it fresh.
    }
  }, [requestKey, workspaceId, fromIso, toIso])
  useSignedLinkRefresh(current?.status === 'ready' ? current.data : null, refreshLinks)

  const navigate = useCallback(
    (next: { view?: CalendarView; date?: Date }) => {
      const params = new URLSearchParams(searchParams.toString())
      params.set('view', next.view ?? view)
      if (next.date) params.set('date', dayKey(next.date))
      router.replace(`${pathname}?${params.toString()}`, { scroll: false })
    },
    [pathname, router, searchParams, view],
  )

  const isMonth = view === 'month'
  const unit = isMonth ? 'month' : 'week'
  const days = useMemo(() => (anchor ? weekDays(anchor) : []), [anchor])
  const cells = useMemo(() => (anchor && isMonth ? monthGrid(anchor) : []), [anchor, isMonth])

  const title = isMonth
    ? anchor && mounted
      ? `Your ${new Intl.DateTimeFormat(locale, { month: 'long' }).format(anchor)} in review`
      : 'Your month in review'
    : 'Your week in review'
  const navLabel = anchor ? (isMonth ? monthLabel(anchor, locale) : weekLabel(days, locale)) : ''

  const header = (
    <ClientPageTitle
      actions={
        <>
          <div className="flex gap-2" role="group" aria-label="Calendar view">
            <ViewPill pressed={!isMonth} onClick={() => navigate({ view: 'week', date: anchor ?? undefined })}>
              Week
            </ViewPill>
            <ViewPill pressed={isMonth} onClick={() => navigate({ view: 'month', date: anchor ?? undefined })}>
              Month
            </ViewPill>
          </div>
          <div
            className="flex items-center rounded-[var(--radius-control,0.375rem)] border border-border bg-card"
            role="group"
            aria-label={unit === 'month' ? 'Month' : 'Week'}
          >
            <button
              type="button"
              className="grid size-11 place-items-center rounded-md text-foreground hover:bg-muted disabled:opacity-50"
              aria-label={`Previous ${unit}`}
              disabled={!anchor}
              onClick={() => anchor && navigate({ date: shiftAnchor(view, anchor, -1) })}
            >
              <ChevronLeft className="size-[18px]" aria-hidden />
            </button>
            <span className="min-w-[7.5rem] whitespace-nowrap px-2.5 text-center font-medium" aria-live="polite">
              {navLabel}
            </span>
            <button
              type="button"
              className="grid size-11 place-items-center rounded-md text-foreground hover:bg-muted disabled:opacity-50"
              aria-label={`Next ${unit}`}
              disabled={!anchor}
              onClick={() => anchor && navigate({ date: shiftAnchor(view, anchor, 1) })}
            >
              <ChevronRight className="size-[18px]" aria-hidden />
            </button>
          </div>
        </>
      }
    >
      {title}
    </ClientPageTitle>
  )

  if (!anchor || !today || !current) {
    return (
      <div>
        {header}
        <CalendarSkeleton />
      </div>
    )
  }

  if (current.status === 'error') {
    return (
      <div>
        {header}
        <div className="flex items-start gap-3 rounded-lg bg-destructive/10 px-4 py-3.5 text-foreground" role="alert">
          <AlertTriangle className="mt-0.5 size-5 flex-none text-destructive" aria-hidden />
          <div className="min-w-0">
            <p className="font-semibold">We couldn’t load the calendar</p>
            <p>Check your connection and try again. Your scheduled posts are safe.</p>
            <button
              type="button"
              className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-[var(--radius-control,0.375rem)] border border-input bg-card px-[18px] font-medium hover:bg-muted"
              onClick={() => setReloads((n) => n + 1)}
            >
              <RotateCw className="size-4" aria-hidden />
              Try again
            </button>
          </div>
        </div>
      </div>
    )
  }

  const { data } = current
  const byDay = groupByDay(data.entries)
  const postsOn = (day: Date) => byDay.get(dayKey(day)) ?? []
  const visibleDays = isMonth ? cells.filter((cell) => cell.inMonth).map((cell) => cell.date) : days
  const total = visibleDays.reduce((n, day) => n + postsOn(day).length, 0)
  const showWeek = (day: Date) => navigate({ view: 'week', date: day })

  const empty =
    total === 0 ? (
      <div className="mb-4 flex flex-col items-center gap-2.5 rounded-lg border border-border bg-card px-6 py-10 text-center">
        <h2 className="type-heading-sm text-foreground">Nothing planned this {unit}</h2>
        <p className="max-w-[44ch] text-muted-foreground">Your editor-in-chief plans posts a week ahead.</p>
      </div>
    ) : null

  return (
    <div>
      {header}
      {empty}
      {isMonth ? (
        total > 0 ? (
          <>
            <MonthGrid cells={cells} today={today} postsOn={postsOn} workspaceId={workspaceId} locale={locale} onMore={showWeek} />
            <DayList days={visibleDays} today={today} postsOn={postsOn} workspaceId={workspaceId} locale={locale} />
          </>
        ) : null
      ) : (
        <>
          <WeekGrid days={days} today={today} postsOn={postsOn} workspaceId={workspaceId} locale={locale} />
          <DayList days={days} today={today} postsOn={postsOn} workspaceId={workspaceId} locale={locale} />
        </>
      )}
      {!isMonth || total > 0 ? (
        <div className="mt-4 flex flex-wrap gap-2" aria-label="Legend">
          {LEGEND.map((status) => (
            <StatusChip key={status} status={status} />
          ))}
        </div>
      ) : null}
      <PostingTimes postingTimes={data.postingTimes} />
    </div>
  )
}

// ─── Pieces ──────────────────────────────────────────────────────────────────────────────────────

function ViewPill({ pressed, onClick, children }: { pressed: boolean; onClick: () => void; children: string }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        'inline-flex min-h-11 items-center rounded-full border px-[18px] font-medium',
        pressed ? 'border-primary bg-primary/[0.08] text-primary' : 'border-input bg-card text-foreground hover:bg-muted',
      )}
    >
      {children}
    </button>
  )
}

interface GridProps {
  today: Date
  postsOn: (day: Date) => ClientCalendarEntry[]
  workspaceId: string
  locale: string | undefined
}

function hrefFor(workspaceId: string, entry: ClientCalendarEntry): string | null {
  return entry.contentOutputId ? `/w/${workspaceId}/approvals/${entry.contentOutputId}?from=calendar` : null
}

function whenLabel(entry: ClientCalendarEntry, locale: string | undefined): string {
  const at = new Date(entry.at)
  const day = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short' }).format(at)
  return `${day}, ${timeLabel(at)}`
}

function ariaLabelFor(entry: ClientCalendarEntry, locale: string | undefined): string {
  return `${entry.title}, ${CLIENT_STATUS[entry.status].label}, ${whenLabel(entry, locale)}`
}

/** A link when the piece exists, a plain block while it is only planned. */
function EntryLink({
  workspaceId,
  entry,
  className,
  children,
  locale,
}: {
  workspaceId: string
  entry: ClientCalendarEntry
  className: string
  children: ReactNode
  locale: string | undefined
}) {
  const href = hrefFor(workspaceId, entry)
  if (!href) {
    return (
      <div className={className} aria-label={ariaLabelFor(entry, locale)} role="group">
        {children}
      </div>
    )
  }
  return (
    <Link href={href} className={className} aria-label={ariaLabelFor(entry, locale)}>
      {children}
    </Link>
  )
}

function Thumb({ url, className }: { url: string | null; className: string }) {
  return (
    <div className={cn('overflow-hidden bg-muted', className)}>
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="" className="size-full object-cover" loading="lazy" decoding="async" />
      ) : null}
    </div>
  )
}

function WeekGrid({ days, today, postsOn, workspaceId, locale }: GridProps & { days: Date[] }) {
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short' })
  return (
    <div className="hidden grid-cols-7 overflow-hidden rounded-lg border border-border bg-card lg:grid" data-testid="calendar-week">
      {days.map((day) => {
        const isToday = isSameDay(day, today)
        return (
          <div key={dayKey(day)} className="flex min-h-[340px] min-w-0 flex-col gap-2 border-r border-border px-2.5 py-3 last:border-r-0">
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              {weekday.format(day)}
              <span
                className={cn(
                  'grid h-7 min-w-7 place-items-center rounded-full font-medium',
                  isToday ? 'bg-primary text-primary-foreground' : 'text-foreground',
                )}
                aria-current={isToday ? 'date' : undefined}
              >
                {day.getDate()}
              </span>
            </div>
            {postsOn(day).map((entry) => {
              const platform = platformLabel(entry.platform)
              return (
                <EntryLink
                  key={entry.key}
                  workspaceId={workspaceId}
                  entry={entry}
                  locale={locale}
                  className={cn(
                    'block w-full rounded-md border bg-card p-2 text-left text-[13px] leading-[1.35] hover:border-input',
                    entry.status === 'failed' ? 'border-destructive' : 'border-border',
                  )}
                >
                  <Thumb url={entry.thumbnailUrl} className="mb-2 aspect-square rounded" />
                  <StatusChip
                    status={entry.status}
                    className="mb-1.5 h-auto min-h-6 max-w-full whitespace-normal px-2 py-[3px] leading-tight"
                  />
                  <span className="mb-0.5 block text-muted-foreground">
                    {timeLabel(new Date(entry.at))}
                    {platform ? ` · ${platform}` : ''}
                  </span>
                  <span className="block font-medium">{entry.title}</span>
                </EntryLink>
              )
            })}
          </div>
        )
      })}
    </div>
  )
}

function MonthGrid({
  cells,
  today,
  postsOn,
  workspaceId,
  locale,
  onMore,
}: GridProps & { cells: ReturnType<typeof monthGrid>; onMore: (day: Date) => void }) {
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short' })
  const lastRowStart = cells.length - 7
  return (
    <div className="hidden grid-cols-7 overflow-hidden rounded-lg border border-border bg-card lg:grid" data-testid="calendar-month">
      {cells.slice(0, 7).map((cell, i) => (
        <div
          key={`h-${i}`}
          className={cn('border-b border-border p-2.5 text-[13px] text-muted-foreground', i < 6 && 'border-r')}
        >
          {weekday.format(cell.date)}
        </div>
      ))}
      {cells.map((cell, i) => {
        const posts = cell.inMonth ? postsOn(cell.date) : []
        const isToday = isSameDay(cell.date, today)
        return (
          <div
            key={cell.key}
            className={cn(
              'flex min-h-[112px] min-w-0 flex-col gap-1 border-border p-2',
              i % 7 < 6 && 'border-r',
              i < lastRowStart && 'border-b',
              !cell.inMonth && 'bg-muted/40',
            )}
          >
            <span
              className={cn(
                'grid size-[26px] place-items-center rounded-full text-[13px] font-medium',
                isToday ? 'bg-primary text-primary-foreground' : cell.inMonth ? 'text-foreground' : 'text-muted-foreground/70',
              )}
              aria-current={isToday ? 'date' : undefined}
            >
              {cell.date.getDate()}
            </span>
            {posts.slice(0, 2).map((entry) => (
              <EntryLink
                key={entry.key}
                workspaceId={workspaceId}
                entry={entry}
                locale={locale}
                className={cn(
                  'flex min-h-7 w-full items-center gap-1.5 rounded border-l-[3px] bg-muted py-[3px] pl-1 pr-1.5 text-left text-xs hover:bg-border',
                  EDGE[entry.status],
                )}
              >
                <Thumb url={entry.thumbnailUrl} className="size-5 flex-none rounded-[3px]" />
                <span className="truncate">
                  {timeLabel(new Date(entry.at))} {entry.title}
                </span>
              </EntryLink>
            ))}
            {posts.length > 2 ? (
              <button
                type="button"
                className="px-1 py-0.5 text-left text-xs font-medium text-primary hover:underline"
                onClick={() => onMore(cell.date)}
              >
                +{posts.length - 2} more
              </button>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}

/** Phone: one list, grouped by day, for both views. Days with nothing are left out. */
function DayList({ days, today, postsOn, workspaceId, locale }: GridProps & { days: Date[] }) {
  const heading = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short' })
  return (
    <div className="lg:hidden" data-testid="calendar-list">
      {days.map((day) => {
        const posts = postsOn(day)
        if (posts.length === 0) return null
        const isToday = isSameDay(day, today)
        return (
          <section key={dayKey(day)} aria-label={heading.format(day)}>
            <h3
              className={cn(
                'mb-2 mt-[18px] text-xs font-semibold uppercase tracking-[0.08em]',
                isToday ? 'text-primary' : 'text-muted-foreground',
              )}
            >
              {heading.format(day).replace(/,/g, '')}
              {isToday ? ' · Today' : ''}
            </h3>
            <div className="flex flex-col gap-2">
              {posts.map((entry) => (
                <EntryLink
                  key={entry.key}
                  workspaceId={workspaceId}
                  entry={entry}
                  locale={locale}
                  className={cn(
                    'flex min-h-[72px] w-full items-center gap-3 rounded-lg border bg-card p-3 text-left',
                    entry.status === 'failed' ? 'border-destructive' : 'border-border',
                  )}
                >
                  <Thumb url={entry.thumbnailUrl} className="size-14 flex-none rounded-md" />
                  <div className="min-w-0">
                    <StatusChip status={entry.status} className="mb-1" />
                    <div className="font-medium">
                      {timeLabel(new Date(entry.at))} · {entry.title}
                    </div>
                  </div>
                </EntryLink>
              ))}
            </div>
          </section>
        )
      })}
    </div>
  )
}

function PostingTimes({ postingTimes }: { postingTimes: ClientCalendarResponse['postingTimes'] }) {
  if (!postingTimes) return null
  if (postingTimes.paused) return <p className="mt-3 text-sm text-muted-foreground">Posting is paused.</p>
  if (postingTimes.slotTimes.length === 0) return null
  return (
    <p className="mt-3 text-sm text-muted-foreground">
      Posts go out at {postingTimes.slotTimes.map(slotLabel).join(', ')} ({postingTimes.timezone}).
    </p>
  )
}

function CalendarSkeleton() {
  const bar = 'animate-pulse rounded-md bg-muted motion-reduce:animate-none'
  return (
    <div aria-busy="true" aria-label="Loading the calendar">
      <div className="hidden grid-cols-7 overflow-hidden rounded-lg border border-border bg-card lg:grid">
        {Array.from({ length: 7 }, (_, i) => (
          <div key={i} className="flex min-h-[340px] flex-col gap-2 border-r border-border px-2.5 py-3 last:border-r-0">
            <div className={cn(bar, 'h-5 w-3/5')} />
            <div className={cn(bar, 'h-[150px]')} />
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-2 lg:hidden">
        {Array.from({ length: 3 }, (_, i) => (
          <div key={i} className={cn(bar, 'h-[72px] rounded-lg')} />
        ))}
      </div>
    </div>
  )
}
