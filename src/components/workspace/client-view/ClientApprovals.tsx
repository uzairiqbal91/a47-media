'use client'

import Link from 'next/link'
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { AlertTriangle, ArrowRight, CheckCircle2, ChevronRight, Clock, Copy, ImageIcon, Info, RotateCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { approvalsDocumentTitle, approvalsPageTitle, approvalsTabFromQuery, type ApprovalsTab } from './approvals-page-title'
import { ClientPageTitle } from './ClientPageTitle'
import { useClientView } from './ClientViewProvider'
import { StatusChip } from './StatusChip'
import { CLIENT_STATUS, statusFromReview, type ClientPostStatus } from './client-status'
import { fetchCalendarEntries, formatDay, formatSlot, slotFor, type CalendarEntryLite } from './post-slot'
import { keepSignedLinks } from '@/lib/storage/keep-signed-links'
import { useSignedLinkRefresh } from '@/hooks/use-signed-link-refresh'

export type { ApprovalsTab }

const TABS: Array<{ id: ApprovalsTab; label: string; short: string; reviewStatus: string }> = [
  { id: 'waiting', label: 'Waiting', short: 'Waiting', reviewStatus: 'pending_review' },
  { id: 'changes', label: 'Changes requested', short: 'Changes', reviewStatus: 'rejected' },
  { id: 'approved', label: 'Approved', short: 'Approved', reviewStatus: 'approved' },
]

const PAGE_LIMIT = 50

/** The fields of a `GET /api/content-feed` item this list reads. */
export interface FeedItemLite {
  id: string
  title: string
  thumbnailUrl: string | null
  formatName: string
  reviewStatus: string
  reviewedAt: string | null
  createdAt: string
  hasCarousel: boolean
  /** ENG-1073 — how many images the piece has (0 on a row without any). */
  imageCount?: number
}

interface FeedPage {
  items: FeedItemLite[]
  hasMore: boolean
  regulated: boolean
}

type LoadState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; pages: Record<ApprovalsTab, FeedPage> }

function isCarouselItem(item: FeedItemLite): boolean {
  return (item.imageCount ?? 0) >= 2
}

/** "Instagram feed · Carousel, 5 slides", or the piece's format. */
export function itemMeta(item: FeedItemLite): string {
  if (isCarouselItem(item)) return `Instagram feed · Carousel, ${item.imageCount} slides`
  return item.formatName
}

/** The row's first line: the slot when the calendar has one, else when it was sent or decided. */
export function itemTimeLine(tab: ApprovalsTab, item: FeedItemLite, slot: string | null): string {
  if (slot) return `Posts ${formatSlot(slot)}`
  if (tab === 'changes') return item.reviewedAt ? `You asked ${formatDay(item.reviewedAt)}` : 'You asked for changes'
  if (tab === 'approved') return item.reviewedAt ? `Approved ${formatDay(item.reviewedAt)}` : 'Approved'
  return `Sent ${formatDay(item.createdAt)}`
}

function countLabel(page: FeedPage | undefined): string {
  if (!page) return ''
  return page.hasMore ? `${PAGE_LIMIT}+` : String(page.items.length)
}

function entryStatus(status: string | null | undefined): ClientPostStatus {
  if (status && status in CLIENT_STATUS) return status as ClientPostStatus
  return statusFromReview(status)
}

async function fetchPage(workspaceId: string, reviewStatus: string): Promise<FeedPage> {
  const res = await fetch(
    `/api/content-feed?workspace_id=${encodeURIComponent(workspaceId)}&status=${reviewStatus}&limit=${PAGE_LIMIT}`,
  )
  if (!res.ok) throw new Error(`content-feed ${res.status}`)
  const body = keepSignedLinks(await res.json()) as Partial<FeedPage>
  return { items: body.items ?? [], hasMore: !!body.hasMore, regulated: !!body.regulated }
}

export function ClientApprovals() {
  const { workspaceId, ownBrand } = useClientView()
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const tab = approvalsTabFromQuery(searchParams.get('tab'))
  const [state, setState] = useState<LoadState>({ status: 'loading' })
  const [calendar, setCalendar] = useState<CalendarEntryLite[] | null>(null)
  const tabRefs = useRef<Record<ApprovalsTab, HTMLButtonElement | null>>({ waiting: null, changes: null, approved: null })

  const load = useCallback(async () => {
    setState({ status: 'loading' })
    try {
      const [waiting, changes, approved] = await Promise.all(
        TABS.map((t) => fetchPage(workspaceId, t.reviewStatus)),
      )
      setState({ status: 'ready', pages: { waiting, changes, approved } })
    } catch {
      setState({ status: 'error' })
    }
  }, [workspaceId])

  useEffect(() => {
    void load()
  }, [load])

  // ENG-588 — the cards' picture links last an hour: fetch the pages again, quietly, before they die.
  const refreshLinks = useCallback(async () => {
    try {
      const [waiting, changes, approved] = await Promise.all(TABS.map((t) => fetchPage(workspaceId, t.reviewStatus)))
      setState({ status: 'ready', pages: { waiting, changes, approved } })
    } catch {
      // The cards on screen stay; the next visit loads them fresh.
    }
  }, [workspaceId])
  useSignedLinkRefresh(state.status === 'ready' ? state.pages : null, refreshLinks)

  useEffect(() => {
    document.title = approvalsDocumentTitle(tab)
  }, [tab])

  useEffect(() => {
    let cancelled = false
    void fetchCalendarEntries(workspaceId).then((entries) => {
      if (!cancelled) setCalendar(entries)
    })
    return () => {
      cancelled = true
    }
  }, [workspaceId])

  const selectTab = (next: ApprovalsTab, focus = false) => {
    const params = new URLSearchParams(searchParams.toString())
    if (next === 'waiting') params.delete('tab')
    else params.set('tab', next)
    const query = params.toString()
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false })
    if (focus) tabRefs.current[next]?.focus()
  }

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const index = TABS.findIndex((t) => t.id === tab)
    let next = -1
    if (event.key === 'ArrowRight') next = (index + 1) % TABS.length
    else if (event.key === 'ArrowLeft') next = (index - 1 + TABS.length) % TABS.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = TABS.length - 1
    if (next < 0) return
    event.preventDefault()
    selectTab(TABS[next].id, true)
  }

  const pages = state.status === 'ready' ? state.pages : null
  const regulated = !!pages && (pages.waiting.regulated || pages.changes.regulated || pages.approved.regulated)

  const tabList = (
    <div role="tablist" aria-label="Filter posts" className="flex flex-wrap gap-2">
      {TABS.map((t) => {
        const selected = t.id === tab
        const count = countLabel(pages?.[t.id])
        return (
          <button
            key={t.id}
            ref={(el) => {
              tabRefs.current[t.id] = el
            }}
            type="button"
            role="tab"
            id={`approvals-tab-${t.id}`}
            aria-selected={selected}
            aria-controls="approvals-panel"
            tabIndex={selected ? 0 : -1}
            onClick={() => selectTab(t.id)}
            onKeyDown={onTabKeyDown}
            className={cn(
              'inline-flex min-h-11 items-center rounded-pill border px-[18px] type-body-md transition-colors',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
              selected ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-card text-foreground hover:bg-muted',
            )}
          >
            <span className="max-md:hidden">{t.label}</span>
            <span className="md:hidden">{t.short}</span>
            {count ? <span>&nbsp;·&nbsp;{count}</span> : null}
          </button>
        )
      })}
    </div>
  )

  let body
  if (state.status === 'loading') {
    body = (
      <div className="flex flex-col gap-3" aria-busy="true" aria-label="Loading posts">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex items-center gap-4 rounded-card border border-border bg-card p-4">
            <Skeleton className="size-[72px] shrink-0 md:size-[88px]" />
            <div className="flex-1 space-y-2.5">
              <Skeleton className="h-3.5 w-2/5" />
              <Skeleton className="h-[18px] w-4/5" />
              <Skeleton className="h-3.5 w-1/2" />
            </div>
          </div>
        ))}
      </div>
    )
  } else if (state.status === 'error') {
    body = (
      <div role="alert" className="flex items-start gap-3 rounded-card bg-destructive/10 px-4 py-3.5 text-foreground">
        <AlertTriangle className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden />
        <div className="min-w-0">
          <b className="block font-semibold">We couldn&apos;t load your posts</b>
          Check your connection and try again. Nothing was approved or posted while this was down.
          <div className="mt-3">
            <Button variant="outline" onClick={() => void load()} className="h-11 rounded-control border-input">
              <RotateCw aria-hidden /> Try again
            </Button>
          </div>
        </div>
      </div>
    )
  } else {
    const items = state.pages[tab].items
    body =
      items.length > 0 ? (
        <ul className="flex flex-col gap-3">
          {items.map((item) => (
            <ApprovalRow
              key={item.id}
              item={item}
              tab={tab}
              slot={slotFor(calendar, item.id)}
              href={`/w/${workspaceId}/approvals/${item.id}?from=approvals`}
            />
          ))}
        </ul>
      ) : tab === 'waiting' ? (
        <div className="flex flex-col items-center gap-2.5 rounded-card border border-border bg-card px-6 py-16 text-center">
          <span className="mb-1.5 grid size-16 place-items-center rounded-full bg-primary/[0.08] text-primary" aria-hidden>
            <CheckCircle2 className="size-[30px]" />
          </span>
          <h2 className="font-heading text-lg font-normal text-foreground">You&apos;re all caught up</h2>
          <p className="max-w-[44ch] text-muted-foreground">
            {ownBrand ? 'Posts you make for this brand in chat show up here.' : 'Your editor-in-chief is drafting the next posts.'}
          </p>
          <Button asChild variant="outline" className="mt-2 h-11 rounded-control border-input">
            <Link href={`/w/${workspaceId}/calendar`}>Open calendar</Link>
          </Button>
        </div>
      ) : (
        <div className="rounded-card border border-border bg-card px-6 py-12 text-center text-muted-foreground">
          Nothing here yet.
        </div>
      )
  }

  const upcoming = (calendar ?? [])
    .filter((entry) => Date.parse(entry.at) >= Date.now())
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .slice(0, 4)

  return (
    <div>
      <ClientPageTitle actions={tabList}>{approvalsPageTitle(tab)}</ClientPageTitle>
      <div className={cn('grid gap-8', upcoming.length > 0 && 'lg:grid-cols-[minmax(0,1fr)_344px]')}>
        <div className="min-w-0">
          {regulated ? (
            <p role="note" className="mb-4 flex items-start gap-2.5 rounded-card bg-muted px-3.5 py-3 text-sm text-foreground">
              <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              Posts here are approved through A47&apos;s compliance review. You can read every post, but approving
              happens there, not on this page.
            </p>
          ) : null}
          <div role="tabpanel" id="approvals-panel" aria-labelledby={`approvals-tab-${tab}`}>
            {body}
          </div>
        </div>
        {upcoming.length > 0 ? (
          <aside className="max-lg:hidden" aria-labelledby="coming-up-h">
            <div className="rounded-card border border-border bg-card p-5">
              <h2 id="coming-up-h" className="type-eyebrow mb-3 text-primary">
                Coming up
              </h2>
              <ul className="flex flex-col gap-2.5">
                {upcoming.map((entry, i) => (
                  <li key={`${entry.contentOutputId ?? 'slot'}-${entry.at}-${i}`} className="flex items-center justify-between gap-2 text-sm">
                    <span className="whitespace-nowrap">{formatSlot(entry.at)}</span>
                    <StatusChip status={entryStatus(entry.status)} />
                  </li>
                ))}
              </ul>
              <p className="mt-3.5">
                <Link
                  href={`/w/${workspaceId}/calendar`}
                  className="inline-flex min-h-6 items-center gap-1.5 font-medium text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  Open calendar <ArrowRight className="size-4" aria-hidden />
                </Link>
              </p>
            </div>
          </aside>
        ) : null}
      </div>
    </div>
  )
}

function ApprovalRow({
  item,
  tab,
  slot,
  href,
}: {
  item: FeedItemLite
  tab: ApprovalsTab
  slot: string | null
  href: string
}) {
  const router = useRouter()
  const carousel = isCarouselItem(item)
  const actionLabel = tab === 'waiting' ? 'Review' : 'View'
  // ENG-1226 — no prefetch on sight. Every row in view prefetched its post (about 3 requests each,
  // each through the login check), so a list of 5 cost about 15 hidden page loads before anyone
  // clicked. The post is fetched when the reader points at, focuses or touches its row instead.
  const prefetchPost = () => router.prefetch(href)
  return (
    <li className="relative flex items-center gap-4 rounded-card border border-border bg-card p-4 transition-colors hover:border-input max-md:items-start max-md:gap-3 max-md:p-3">
      <div className="relative size-[88px] shrink-0 overflow-hidden rounded-control bg-muted max-md:size-[72px]">
        {item.thumbnailUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={item.thumbnailUrl} alt="" className="size-full object-cover" loading="lazy" />
        ) : (
          <span className="grid size-full place-items-center text-muted-foreground" aria-hidden>
            <ImageIcon className="size-6" />
          </span>
        )}
        {carousel ? (
          <span
            className="absolute right-1 top-1 flex rounded-[4px] bg-[#242424]/70 p-0.5 text-white"
            role="img"
            aria-label="Carousel"
          >
            <Copy className="size-3.5" aria-hidden />
          </span>
        ) : null}
      </div>
      <div className="min-w-0 flex-1">
        {tab === 'waiting' ? (
          <p className="flex items-center gap-1.5 text-sm font-medium text-foreground">
            <Clock className="size-4 shrink-0" aria-hidden />
            {itemTimeLine(tab, item, slot)}
          </p>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <StatusChip status={tab === 'changes' ? 'changes' : statusFromReview(item.reviewStatus)} />
            <span className="text-sm font-medium text-foreground">{itemTimeLine(tab, item, slot)}</span>
          </div>
        )}
        <h3 className="mb-0.5 mt-1 text-base font-semibold text-foreground">{item.title}</h3>
        <p className="text-sm text-muted-foreground">{itemMeta(item)}</p>
      </div>
      <Link
        href={href}
        prefetch={false}
        onMouseEnter={prefetchPost}
        onFocus={prefetchPost}
        onTouchStart={prefetchPost}
        aria-label={`${actionLabel}: ${item.title}`}
        className={cn(
          'shrink-0 rounded-control font-medium text-foreground after:absolute after:inset-0 after:rounded-card',
          'focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring',
          'md:inline-flex md:h-11 md:items-center md:border md:border-input md:bg-card md:px-[18px] md:type-body-md md:hover:bg-muted',
          'max-md:grid max-md:size-11 max-md:place-items-center max-md:self-center',
        )}
      >
        <span className="max-md:hidden">{actionLabel}</span>
        <ChevronRight className="size-5 text-muted-foreground md:hidden" aria-hidden />
      </Link>
    </li>
  )
}
