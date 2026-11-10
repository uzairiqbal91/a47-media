'use client'

import { useState, useCallback, useEffect, useMemo, useRef } from 'react'
import { toast } from 'sonner'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useActiveRuns, useWorkspace } from './WorkspaceProvider'
import { ACTIVE_RUNS_POLL_MS } from './useActiveRunsPoller'
import { OPEN_PIECE_PARAM } from './open-piece-param'
import { submitAccepted, submitRefused, type SubmitResult } from '@/lib/dashboard/submit-result'
import { ContentFeedItem, type FeedItem } from './ContentFeedItem'
import { expandChatVersions } from './feed-versions'
import {
  IMAGE_STATUS_MAX_IDS,
  type FeedImageStatus,
  type FeedRenderStatus,
} from '@/lib/content/feed-image-status'
import { ContentDetailPanel } from './ContentDetailPanel'
import { RejectDialog } from './RejectDialog'
import { useFixStatusPoll } from './useFixStatusPoll'
import { useSlideEditStatusPoll } from './useSlideEditStatusPoll'
import { MAX_FIXES_PER_PIECE } from '@/lib/content/staff-fix-rules'
import { RetractDialog } from './RetractDialog'
import { PublishDialog } from './PublishDialog'
import { Loader2 } from 'lucide-react'
import { IN_FLIGHT_RUN_STATUSES, RUN_STATUSES_WITHOUT_A_ROW_YET } from '@/lib/content/graphics-queue-status'
import { RENEW_ALL_WITHIN_MS, currentSignedLinks, keepSignedLinks } from '@/lib/storage/keep-signed-links'
import { useSignedLinkRefresh } from '@/hooks/use-signed-link-refresh'

interface ContentFeedProps {
  statusFilter: string
  formatFilter: string
  /** Feed triage (U14/R21): 'all' | 'automation'. Defaults to 'all' when omitted. */
  sourceFilter?: string
  /**
   * When provided (even as null), the feed is scoped to one chat conversation; a null value shows
   * an empty feed (no conversation yet). Omit the prop to show all workspace content.
   */
  conversationId?: string | null
  /**
   * ENG-497 — the chat open beside this feed. Its pieces group under "From this chat" at the top;
   * everything else stays visible under a second heading. Nothing is hidden.
   *
   * Deliberately NOT `conversationId`. That prop FILTERS, and filtering is the original bug.
   */
  pinConversationId?: string | null
  /** 'list' = vertical rows (default); 'grid' = a multi-column card grid (Content Library toggle). */
  viewMode?: 'list' | 'grid'
}

/**
 * Run statuses that mean "a piece is being produced right now" — `IN_FLIGHT_RUN_STATUSES`,
 * imported at the top of this file rather than re-declared here.
 *
 * `draft` is deliberately absent: a storyboard PARKED awaiting human approval is the opposite of a
 * spinner — nothing is happening and nothing will until someone acts.
 *
 * The vocabulary is shared with the queue worker and the stranded-work reaper on purpose (ENG-179
 * KTD4). They have to agree about `awaiting_image` and `rendering`, and a second copy of the list is
 * how a queued graphic ends up with no spinner here, or reaped alive over there.
 */

// Image-status poll shares the in-flight cadence. `/active-runs` lives in `useActiveRunsPoller`.
const ACTIVE_RUN_POLL_MS = ACTIVE_RUNS_POLL_MS
/**
 * ENG-848 — while the server says a watched card is RENDERING, ask every 3 s. The finished deck is
 * already in the database the moment its render completes; at 15 s it sat there for 7.5 s on
 * average before the card showed it. Only confirmed live work gets the fast cadence — an unknown
 * state keeps 15 s (and its poll budget), and a hidden tab drops back to 15 s too. One request at a
 * time either way: the next tick is scheduled only after the answer arrives.
 */
export const RENDERING_IMAGE_STATUS_POLL_MS = 3_000
/**
 * The budget for a carousel whose render state we do not KNOW — ENG-475.
 *
 * ENG-429 bounded this with a ten-minute age window that also gated admission, so a row older than
 * ten minutes was never watched at all, even on a fresh mount. The window existed because
 * `hasCarousel && !hasImages` cannot tell a slow render from a dead one, and something had to stop
 * a dead card polling forever.
 *
 * The route now answers that question directly from `content_render_variants.status`, so the clock
 * is no longer load-bearing and is gone entirely — including from admission, which is what put an
 * operator arriving late back on the hard reload. Measured on prod 2026-09-01: p90 render is 7.8
 * minutes and the slowest was 71.6, so a ten-minute rule was silencing real, healthy work.
 *
 * What each state costs now:
 *   - `rendering` — polled with NO budget. The server says work is happening; a clock must not
 *     overrule it. This is the whole point of the change.
 *   - `failed` / `ready` — retired immediately. Terminal answers need no further asking.
 *   - `unknown` — bounded by this budget, because no record means we are back to guessing. It is
 *     the only state where a bound is honest, and one poll normally resolves it.
 *
 * THE SAME NUMBER OF POLLS ENG-429 ALLOWED, deliberately. `unknown` is where this change knows no
 * more than the old code did, so it must not bound it more tightly — and a shorter budget here
 * would be a REGRESSION dressed as a cleanup: a stale tab polling a pre-ENG-475 route, or one whose
 * variant query is failing, sees `unknown` forever, and prod p90 render is 7.8 minutes. Cutting
 * this to two minutes would blank those cards sooner than today's code does.
 *
 * The improvement is not a tighter bound. It is that `rendering` no longer has one at all.
 */
const UNKNOWN_RENDER_MAX_POLLS = (10 * 60 * 1000) / ACTIVE_RUN_POLL_MS
/**
 * How many pending carousels the feed watches at once — THE SAME CONSTANT the route caps on.
 *
 * Sending more than the route answers is worse than sending fewer: the surplus ids come back
 * absent, are never marked landed, and spend their whole attempt budget on questions that were
 * never asked (review round 2, finding 2). These were two duplicate literals bound only by a
 * comment, which is how that drift happens in the first place — so they are now one value
 * imported by both sides (review round 3, finding 3).
 */
const AWAITING_IMAGE_MAX_WATCHED = IMAGE_STATUS_MAX_IDS
/** ENG-588 — a link refresh fetches at most this many pages (the pages the viewer loaded). */
const MAX_LINK_REFRESH_PAGES = 20
/** ENG-1658 — the open chat's own pieces are fetched in one request of this many (the feed route's page cap). */
export const PINNED_CHAT_LIMIT = 50
const NO_IDS: ReadonlySet<string> = new Set()

/**
 * ENG-1658 — the list with the open chat's own pieces merged in: a piece already loaded takes the
 * pinned copy in place, a piece no loaded page reached goes on the end (it shows under "From this
 * chat", never among the other chats' pieces). PURE.
 */
export function withPinnedPieces(list: readonly FeedItem[], pinned: readonly FeedItem[]): FeedItem[] {
  if (pinned.length === 0) return [...list]
  const byId = new Map(pinned.map((item) => [item.id, item]))
  const merged = list.map((item) => byId.get(item.id) ?? item)
  const present = new Set(list.map((item) => item.id))
  for (const item of pinned) {
    if (present.has(item.id)) continue
    present.add(item.id)
    merged.push(item)
  }
  return merged
}

/**
 * ENG-588 — a fetched copy of the list, with any card the viewer reviewed WHILE it was in flight
 * kept as the viewer's own copy (its picture links swapped for the freshest kept ones): the fetch
 * read the row before the review and would otherwise put the old status back. PURE but for the kept
 * links it reads.
 */
export function preferReviewedLocally(fresh: FeedItem[], local: readonly FeedItem[], reviewedSince: (id: string) => boolean): FeedItem[] {
  const byId = new Map(local.map((item) => [item.id, item]))
  return fresh.map((item) => {
    const mine = reviewedSince(item.id) ? byId.get(item.id) : undefined
    return mine ? currentSignedLinks(mine) : item
  })
}

/** ENG-588 — where a card sits in the feed's order (`created_at` DESC, then `id` DESC — the route's keyset). */
export interface FeedPosition { createdAt: string; id: string }

/** A database timestamp in microseconds (Postgres drops trailing zeros, so the text does not sort). NaN when unreadable. */
function timestampMicros(ts: string): number {
  const m = /^(.*?T\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}(?::?\d{2})?)?$/.exec(ts)
  if (!m) return Number.NaN
  return Date.parse(`${m[1]}${m[3] ?? 'Z'}`) * 1000 + Number((m[2] ?? '').padEnd(6, '0').slice(0, 6))
}

/** True when `card` sorts at or after `target` in the feed's order. PURE. An unreadable time is never "past". */
export function atOrPastPosition(card: FeedPosition, target: FeedPosition): boolean {
  const at = timestampMicros(card.createdAt)
  const to = timestampMicros(target.createdAt)
  if (!Number.isFinite(at) || !Number.isFinite(to)) return false
  return at < to || (at === to && card.id <= target.id)
}

function positionOf(item: FeedItem | undefined): FeedPosition | null {
  return item ? { createdAt: item.createdAt, id: item.id } : null
}

/** WordPress or any social with `connected: true`. Failed reads stay unknown (`null`). */
export function resolveHasConnectedDestination(input: {
  wordpressOk: boolean
  wordpressConnection: unknown
  socialOk: boolean
  socialConnections: unknown
}): boolean | null {
  const wordpressConnected = input.wordpressOk && input.wordpressConnection != null
  const socialList = Array.isArray(input.socialConnections)
    ? (input.socialConnections as Array<{ connected?: boolean }>)
    : []
  const socialConnected =
    input.socialOk && socialList.some((connection) => connection.connected === true)

  if (wordpressConnected || socialConnected) return true
  if (input.wordpressOk && input.socialOk) return false
  return null
}

function partitionPinnedFeedItems(
  items: FeedItem[],
  pinConversationId: string | null | undefined,
): { mine: FeedItem[]; rest: FeedItem[]; grouped: boolean } {
  if (!pinConversationId) return { mine: [], rest: items, grouped: false }
  const mine: FeedItem[] = []
  const rest: FeedItem[] = []
  for (const item of items) {
    if (item.conversationId === pinConversationId) {
      mine.push(item)
    } else {
      rest.push(item)
    }
  }
  // ENG-1658 — newest first: the chat's pieces come from loaded pages AND its own fetch, so list
  // order alone no longer says which is newer.
  mine.sort((a, b) => (timestampMicros(b.createdAt) || 0) - (timestampMicros(a.createdAt) || 0))
  return { mine, rest, grouped: true }
}

function FeedGroupHeading({ label, count }: { label: string; count: number }) {
  return (
    <h4 className="text-xs font-semibold text-foreground mb-2">
      {label}
      <span className="ml-1.5 font-sans font-medium text-muted-foreground tabular-nums">
        {count}
      </span>
    </h4>
  )
}

export function ContentFeed({ statusFilter, formatFilter, sourceFilter, conversationId, pinConversationId, viewMode = 'list' }: ContentFeedProps) {
  const { workspace, feedRefreshKey, bumpFeedRefresh, pendingGeneration, pendingGenerationConversationId, refreshWorkspaceStats, canReview, isExternalUser, takeChatOpenOrigin } =
    useWorkspace()
  const { runs: activeRuns } = useActiveRuns()
  const scoped = conversationId !== undefined
  const [items, setItems] = useState<FeedItem[]>([])
  // #399: regulated workspaces decide content through the compliance gate — the review route 403s
  // Approve/Reject, so hide those buttons feed-wide. One value for the whole (workspace-scoped) feed.
  const [regulated, setRegulated] = useState(false)
  const [canRetract, setCanRetract] = useState(false)
  // ENG-2009 — the server says whether this viewer may "Reject & fix it" (the team only).
  const [canFixWithNote, setCanFixWithNote] = useState(false)
  const [retractingId, setRetractingId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const loadingMoreRef = useRef(false)
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [actioningId, setActioningId] = useState<string | null>(null)
  const [rejectingId, setRejectingId] = useState<string | null>(null)
  const [publishingId, setPublishingId] = useState<string | null>(null)
  /**
   * ENG-496 — WordPress or any social connected for this workspace.
   *
   * `null` means we have not proven zero destinations (still loading, or a connector read failed).
   * Disable Publish only on an explicit `false`. A failed read is not "not connected".
   */
  const [hasConnectedDestination, setHasConnectedDestination] = useState<boolean | null>(null)
  /**
   * Which piece is open — in the URL, not in state (ENG-439 U17, R24a).
   *
   * It was `useState`, which meant an open piece had no address: it could not be linked to, opened
   * on another device, or returned to, and the browser's own Back had nothing to go back TO. The
   * product owner asked for the addressing half of the deferred U12 so the phone excerpt could
   * offer a real "open this at my desk" link.
   *
   * Opening PUSHES, so Back returns to the feed rather than leaving the workspace. Closing pushes
   * the paramless URL rather than calling `router.back()`: a viewer who arrived by deep link has no
   * feed behind them, and `back()` would take them out of the app entirely.
   *
   * NOT in this unit: the unsaved-edit guard on the OS back gesture. `popstate` is not cancelable,
   * and delivering it needs the dirty flag lifted out of `ContentDetailPanel` and the history entry
   * re-pushed when the viewer declines. That stays deferred.
   */
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const openId = searchParams.get(OPEN_PIECE_PARAM)

  const setOpenId = useCallback(
    (id: string | null, variantId?: string) => {
      // A no-op close is the common case, not an edge one: rejecting from the FEED LIST runs the
      // same accepted-rejection path as rejecting from an open piece, with nothing open. Pushing
      // the URL you are already on is not free in the App Router — it scrolls to top, refetches the
      // route's RSC payload, and adds a history entry identical to the current one, so Back has to
      // be pressed twice.
      const nextVariant = variantId?.trim() || null
      if (
        (searchParams.get(OPEN_PIECE_PARAM) ?? null) === id
        && (searchParams.get('variant') ?? null) === nextVariant
      ) return
      const next = new URLSearchParams(searchParams.toString())
      if (id) next.set(OPEN_PIECE_PARAM, id)
      else next.delete(OPEN_PIECE_PARAM)
      if (nextVariant) next.set('variant', nextVariant)
      else next.delete('variant')
      const query = next.toString()
      router.push(query ? `${pathname}?${query}` : pathname)
    },
    [router, pathname, searchParams],
  )
  const scrollRef = useRef<HTMLDivElement>(null)
  // Stale-response guard shared by every feed fetch: each RESET fetch (initial/filter change/
  // refresh bump) captures a new generation; a response that resolves after a newer fetch
  // started is discarded instead of clobbering fresher state (mount-vs-bump race). A fetch
  // that FAILS relinquishes its generation claim (see the bump catch below) so it cannot
  // cause an in-flight older fetch's good response to be discarded. Appends (loadMore)
  // capture but never advance the generation — an append that started before a reset is
  // dropped, since the reset's fresh page 1 already covers it.
  const fetchGeneration = useRef(0)
  // True once the viewer has paged beyond page 1 — a live bump must then MERGE the fresh
  // page 1 into the loaded list (keeping the tail and its cursor), never wholesale-replace
  // it. Reset whenever the feed is re-anchored (mount / filter change).
  const paginatedRef = useRef(false)
  /**
   * ENG-588 — where the last page the viewer loaded ended: a link refresh fetches down to that POSITION
   * again. Not "until the last card comes back" (a card that left the filter never does, and the walk
   * went to the end of the feed every time), nor a page count (new posts at the top push the oldest
   * loaded cards past it).
   */
  const tailPositionRef = useRef<FeedPosition | null>(null)
  /** ENG-588 — bumped by every page appended, so a link refresh can tell the viewer paged on while it ran. */
  const pagesAppendedRef = useRef(0)
  /** ENG-588 — a link refresh was cut short (a newer fetch started): the next refetch walks instead. */
  const linkWalkOwedRef = useRef(false)
  /**
   * ENG-588 — loaded cards the last link refresh did not return: they left the filter, or sit past
   * `MAX_LINK_REFRESH_PAGES`. A refresh cannot renew their links, so they do not set when the next one
   * runs (or every refresh would be followed by another, for nothing).
   */
  const [unrenewableIds, setUnrenewableIds] = useState<ReadonlySet<string>>(NO_IDS)

  /**
   * Bumped by every LOCAL review decision, so an in-flight image poll can tell whether its snapshot
   * of the review fields is still current — review round 4, finding 1.
   *
   * The race: the poll GETs the row (`review_status: 'draft'`), the operator confirms Reject,
   * `applyReviewResult` paints `rejected` with their reason, and the older response lands and
   * resets the card to `draft` with `rejectionReason: null`. The card would then contradict the
   * database until a reload, and the reason they had just typed would vanish.
   *
   * A status check is NOT enough here: the same poll legitimately CLEARS a stale rejection when the
   * server itself reset the row (round 3, finding 2), and that reset also leaves it at `draft`. The
   * two cases are distinguishable only by which happened later, which is what this counts — the
   * same shape as the sibling active-run poll's `latest` guard.
   */
  const reviewEpochRef = useRef<Map<string, number>>(new Map())

  /**
   * How far this browser's clock runs ahead of the SERVER's, in ms — taken from the feed response's
   * own `Date` header, which every HTTP response carries.
   *
   * The age window below compares a server-generated `created_at` against `Date.now()`, so it was
   * only ever as good as the viewer's clock. A machine running 15 minutes fast reported every
   * freshly-created row as already past the window: `awaitingImageIds` stayed empty, the watcher
   * never started, and ENG-429 reproduced exactly as before — silently, with no warning and no
   * failing test, on the one machine that could not tell (review round 7, finding 4). Running slow
   * was the milder inverse: both age filters passed forever and only the attempt budget bounded the
   * poll, so the 10-minute bound the constant advertises did not hold.
   *
   * Sub-second precision and ~one round trip of latency are both irrelevant against a 10-minute
   * window. Zero until the first feed response lands, which is also before any item exists to
   * admit.
   */
  const clockSkewMsRef = useRef(0)
  /** ENG-588 — bumped when the loaded cards' signed picture links near expiry (see the refetch below). */
  const [linkRefreshTick, setLinkRefreshTick] = useState(0)
  const lastLinkRefreshTick = useRef(0)
  const itemsRef = useRef<FeedItem[]>([])
  useEffect(() => {
    itemsRef.current = items
  }, [items])
  /** Server-corrected now. Use this, never `Date.now()`, against anything the database stamped. */
  const serverNow = useCallback(() => Date.now() - clockSkewMsRef.current, [])

  const fetchFeed = useCallback(
    async (cursor?: string, renewLinks = false) => {
      // Chat-scoped feed with no conversation started yet → nothing to show.
      if (scoped && !conversationId) {
        return { items: [] as FeedItem[], nextCursor: null, hasMore: false, regulated: false, canRetract: false }
      }
      const params = new URLSearchParams({ workspace_id: workspace.id })
      if (statusFilter && statusFilter !== 'all') params.set('status', statusFilter)
      if (formatFilter && formatFilter !== 'all') params.set('format', formatFilter)
      if (sourceFilter && sourceFilter !== 'all') params.set('source', sourceFilter)
      if (scoped && conversationId) params.set('conversation_id', conversationId)
      if (cursor) params.set('cursor', cursor)

      const res = await fetch(`/api/content-feed?${params}`)
      if (!res.ok) {
        throw new Error('Failed to fetch feed')
      }
      const serverDate = Date.parse(res.headers.get('date') ?? '')
      if (Number.isFinite(serverDate)) clockSkewMsRef.current = Date.now() - serverDate
      // ENG-588 — one signed link per picture across refreshes, so cards do not re-download. A link
      // refresh takes every fresh link, so all loaded pages then share one expiry.
      return keepSignedLinks(await res.json(), Date.now() - clockSkewMsRef.current, renewLinks ? RENEW_ALL_WITHIN_MS : undefined) as { items: FeedItem[]; nextCursor: string | null; hasMore: boolean; regulated?: boolean; canRetract?: boolean; canFixWithNote?: boolean }
    },
    [workspace.id, statusFilter, formatFilter, sourceFilter, scoped, conversationId]
  )

  // Latest fetchFeed for the bump effect, which intentionally does NOT depend on it (below).
  const fetchFeedRef = useRef(fetchFeed)
  useEffect(() => {
    fetchFeedRef.current = fetchFeed
  }, [fetchFeed])

  /**
   * ENG-1658 — the open chat's own pieces, however old, in one request (the route's
   * `conversation_id` filter, with the feed's own filters). Grouping only the loaded pages left an
   * older chat's pieces out of "From this chat" until the viewer scrolled down to them.
   */
  const pinId = !scoped && pinConversationId ? pinConversationId : null
  const fetchPinned = useCallback(
    async (renewLinks = false): Promise<FeedItem[]> => {
      if (!pinId) return []
      const params = new URLSearchParams({ workspace_id: workspace.id, conversation_id: pinId, limit: String(PINNED_CHAT_LIMIT) })
      if (statusFilter && statusFilter !== 'all') params.set('status', statusFilter)
      if (formatFilter && formatFilter !== 'all') params.set('format', formatFilter)
      if (sourceFilter && sourceFilter !== 'all') params.set('source', sourceFilter)
      const res = await fetch(`/api/content-feed?${params}`)
      if (!res.ok) throw new Error('Failed to fetch this chat’s pieces')
      const data = keepSignedLinks(await res.json(), Date.now() - clockSkewMsRef.current, renewLinks ? RENEW_ALL_WITHIN_MS : undefined) as { items?: FeedItem[] }
      return (data.items ?? []).filter((item) => item.conversationId === pinId)
    },
    [workspace.id, statusFilter, formatFilter, sourceFilter, pinId],
  )
  const fetchPinnedRef = useRef(fetchPinned)
  useEffect(() => {
    fetchPinnedRef.current = fetchPinned
  }, [fetchPinned])
  /** ENG-1658 — loaded pieces that only the chat's own fetch brought in (no loaded page returned them). */
  const pinnedOnlyRef = useRef<Set<string>>(new Set())
  /** The list with the chat's own pieces merged in; the ones it adds are recorded as pinned-only. */
  const mergePinned = useCallback((base: FeedItem[], pinned: readonly FeedItem[]): FeedItem[] => {
    const present = new Set(base.map((item) => item.id))
    pinnedOnlyRef.current = new Set([
      ...[...pinnedOnlyRef.current].filter((id) => present.has(id)),
      ...pinned.filter((item) => !present.has(item.id)).map((item) => item.id),
    ])
    return withPinnedPieces(base, pinned)
  }, [])
  /** ENG-1658 — the last answer of the chat's own fetch, and which fetch (chat + filters) gave it. */
  const pinnedRef = useRef<{ source: typeof fetchPinned | null; items: FeedItem[] }>({ source: null, items: [] })

  /**
   * ENG-588 — page 1, then (with a `target`) the pages after it until the last card fetched sits at or
   * past `target`, at most `MAX_LINK_REFRESH_PAGES` pages, so a link refresh renews every loaded page.
   * `coversTail` says it reached `target` or the end of the feed; `tail` is where its last page ended.
   * Null when `stopped()` (a newer fetch, a filter or chat switch) between pages: the rest is never fetched.
   */
  const fetchFeedThrough = useCallback(async (target: FeedPosition | null, renewLinks: boolean, stopped: () => boolean) => {
    const first = await fetchFeedRef.current(undefined, renewLinks)
    const items = [...first.items]
    const seen = new Set(items.map((item) => item.id))
    let page = first
    let pages = 1
    let tail = positionOf(first.items.at(-1))
    const reached = () => target !== null && tail !== null && atOrPastPosition(tail, target)
    while (target && !reached() && page.hasMore && page.nextCursor && pages < MAX_LINK_REFRESH_PAGES) {
      if (stopped()) return null
      page = await fetchFeedRef.current(page.nextCursor, renewLinks)
      pages += 1
      tail = positionOf(page.items.at(-1)) ?? tail
      for (const item of page.items) {
        if (seen.has(item.id)) continue
        seen.add(item.id)
        items.push(item)
      }
    }
    return {
      items,
      nextCursor: page.nextCursor,
      hasMore: page.hasMore,
      regulated: first.regulated,
      canRetract: first.canRetract,
      canFixWithNote: first.canFixWithNote,
      tail,
      coversTail: target !== null && (reached() || !page.hasMore),
    }
  }, [])
  const fetchFeedThroughRef = useRef(fetchFeedThrough)

  // Initial load + reload on filter change
  useEffect(() => {
    let cancelled = false
    const gen = ++fetchGeneration.current
    paginatedRef.current = false
    tailPositionRef.current = null
    linkWalkOwedRef.current = false
    setUnrenewableIds(NO_IDS)
    setLoading(true)

    fetchFeed()
      .then((data) => {
        if (cancelled || gen !== fetchGeneration.current) return
        // ENG-1658 — the chat's own pieces, when their fetch (for these filters) landed first.
        // The page's copy is the fresher one, so only the pieces no page returned are added.
        const pinned = pinnedRef.current.source === fetchPinnedRef.current ? pinnedRef.current.items : []
        const pageIds = new Set(data.items.map((item) => item.id))
        pinnedOnlyRef.current = new Set()
        setItems(mergePinned(data.items, pinned.filter((item) => !pageIds.has(item.id))))
        setNextCursor(data.nextCursor)
        setHasMore(data.hasMore)
        tailPositionRef.current = positionOf(data.items.at(-1))
        setRegulated(data.regulated ?? false)
        setCanRetract(data.canRetract ?? false)
        setCanFixWithNote(data.canFixWithNote ?? false)
      })
      .catch(() => {
        if (!cancelled) toast.error('Failed to load content feed')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [fetchFeed])

  // ENG-1658 — the open chat's own pieces, fetched when the chat (or a filter) changes. A chat switch
  // first drops the last chat's pieces that only its own fetch brought in: they belong to no loaded
  // page, so they would otherwise sit among the other chats' pieces out of date order.
  useEffect(() => {
    let cancelled = false
    const source = fetchPinned
    pinnedRef.current = { source, items: [] }
    const leaving = pinnedOnlyRef.current
    pinnedOnlyRef.current = new Set()
    if (leaving.size) setItems((prev) => prev.filter((item) => !leaving.has(item.id)))
    if (!pinId) return
    const epochsAtStart = new Map(reviewEpochRef.current)
    const reviewedSince = (id: string) => (reviewEpochRef.current.get(id) ?? 0) !== (epochsAtStart.get(id) ?? 0)
    source()
      .then((pinned) => {
        if (cancelled) return
        pinnedRef.current = { source, items: pinned }
        setItems((prev) => mergePinned(prev, preferReviewedLocally(pinned, prev, reviewedSince)))
      })
      // The chat's pieces on the loaded pages still show under "From this chat".
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [fetchPinned, pinId, mergePinned])

  // Refetch from the top when the chat signals it finished a turn (feedRefreshKey bump), so
  // agent-generated content appears without a manual page refresh. Skips the initial 0.
  // ENG-588: the same refetch runs when the loaded cards' picture links near expiry (linkRefreshTick).
  // Deps are [feedRefreshKey, linkRefreshTick] ONLY — a filter change is served by the initial-load effect
  // above; depending on fetchFeed would double-fetch every filter change and let this effect
  // claim the newer generation over the filter's own fetch. The latest fetchFeed is read
  // from the ref instead.
  useEffect(() => {
    if (feedRefreshKey === 0 && linkRefreshTick === 0) return
    let cancelled = false
    const gen = ++fetchGeneration.current
    // ENG-588 — a link refresh after the viewer paged on fetches every loaded page again (down to where
    // the last loaded page ended), so pages 2+ get fresh links too, and takes every fresh link. A
    // chat-turn bump fetches page 1 only, unless it cut a link refresh short.
    const linksDue = linkRefreshTick !== lastLinkRefreshTick.current || linkWalkOwedRef.current
    lastLinkRefreshTick.current = linkRefreshTick
    if (linksDue) linkWalkOwedRef.current = true
    const target = linksDue && paginatedRef.current ? tailPositionRef.current : null
    // A page the viewer appends while this runs owns the cursor; only cards loaded now can be "not returned".
    const appendsAtStart = pagesAppendedRef.current
    const loadedAtStart = new Set(itemsRef.current.map((i) => i.id))
    // ENG-1658 — the pieces only the chat's own fetch brought in; that fetch, run alongside, renews them.
    const pinnedOnlyAtStart = new Set(pinnedOnlyRef.current)
    const notReturned = (returned: ReadonlySet<string>) =>
      new Set(itemsRef.current.filter((i) => loadedAtStart.has(i.id) && !returned.has(i.id)).map((i) => i.id))
    // A card the viewer reviews while this is in flight keeps their copy (the fetch read it before).
    const epochsAtStart = new Map(reviewEpochRef.current)
    const reviewedSince = (id: string) => (reviewEpochRef.current.get(id) ?? 0) !== (epochsAtStart.get(id) ?? 0)
    // ENG-1658 — the chat's own pieces are fetched alongside but merged on their own when they land:
    // the end-of-turn piece on page 1 never waits for them. When that fetch answers, the pieces only
    // it brought in are what it returned (a piece that left the chat or the filter goes).
    const pinnedSource = fetchPinnedRef.current
    pinnedSource(linksDue)
      .then((pinned) => {
        if (cancelled || gen !== fetchGeneration.current || pinnedSource !== fetchPinnedRef.current) return
        pinnedRef.current = { source: pinnedSource, items: pinned }
        const answered = new Set(pinned.map((i) => i.id))
        const gone = new Set([...pinnedOnlyRef.current].filter((id) => !answered.has(id)))
        setItems((prev) => mergePinned(
          gone.size ? prev.filter((i) => !gone.has(i.id)) : prev,
          preferReviewedLocally(pinned, prev, reviewedSince),
        ))
      })
      // A failed read leaves the chat's pieces as they are; their links set the next refresh.
      .catch(() => {})
    fetchFeedThroughRef.current(target, linksDue, () => cancelled || gen !== fetchGeneration.current)
      .then((data) => {
        if (!data || cancelled || gen !== fetchGeneration.current) return
        if (linksDue) linkWalkOwedRef.current = false
        // A piece a page returned is no longer pinned-only.
        for (const item of data.items) pinnedOnlyRef.current.delete(item.id)
        // The pieces only the chat's own fetch brought in are renewed by that fetch, not these pages.
        const returnedWith = (freshIds: ReadonlySet<string>) => new Set([...freshIds, ...pinnedOnlyAtStart])
        if (data.coversTail) {
          // Every loaded page came back: the fresh list replaces it, with the cursor after its end.
          // Cards that left the filter since stay below it, as the merge keeps them, but no longer set
          // when links are next refreshed (the server will not renew theirs).
          const freshIds = new Set(data.items.map((i) => i.id))
          setUnrenewableIds(notReturned(returnedWith(freshIds)))
          setItems((prev) => [...preferReviewedLocally(data.items, prev, reviewedSince), ...prev.filter((i) => !freshIds.has(i.id))])
          if (pagesAppendedRef.current === appendsAtStart) {
            setNextCursor(data.nextCursor)
            setHasMore(data.hasMore)
            tailPositionRef.current = data.tail
          }
        } else if (paginatedRef.current) {
          // A link refresh that stopped at MAX_LINK_REFRESH_PAGES: the cards past it keep their links.
          if (target !== null) setUnrenewableIds(notReturned(returnedWith(new Set(data.items.map((i) => i.id)))))
          // The viewer has loaded pages 2+ — merge instead of replace: refresh page 1 (review
          // statuses move) but keep the already-loaded tail and ITS cursor, or every colleague/
          // cron INSERT would collapse the viewer's scrollback to page 1. Page-1 versions win
          // on id overlap (they are fresher). Functional update so a same-tick append or
          // pessimistic review update is never clobbered by a stale snapshot.
          // Known trade-off: the merge cannot SHRINK the tail — an item that left the active
          // filter server-side (e.g. approved on another device) stays visible with its old
          // status until the next filter change/remount, and acting on it just errors
          // server-side. Accepted: bounding refetches is the point of the merge.
          const pageOneIds = new Set(data.items.map((i) => i.id))
          setItems((prev) => [...preferReviewedLocally(data.items, prev, reviewedSince), ...prev.filter((i) => !pageOneIds.has(i.id))])
        } else {
          // Page 1 replaces page 1; the chat's own pieces that no page returned stay with it (read
          // now, not at the start: a chat switch meanwhile has already dropped the last chat's).
          const pageOneIds = new Set(data.items.map((i) => i.id))
          setItems((prev) => [
            ...preferReviewedLocally(data.items, prev, reviewedSince),
            ...prev.filter((i) => pinnedOnlyRef.current.has(i.id) && !pageOneIds.has(i.id)),
          ])
          setNextCursor(data.nextCursor)
          setHasMore(data.hasMore)
          tailPositionRef.current = data.tail
        }
        setRegulated(data.regulated ?? false)
        setCanRetract(data.canRetract ?? false)
        setCanFixWithNote(data.canFixWithNote ?? false)
      })
      .catch(() => {
        // Relinquish this fetch's generation claim: had it kept it, a still-in-flight older
        // fetch's GOOD response would be discarded on arrival — leaving the feed wrongly
        // empty (no data, no error) until the next trigger. The next bump refetches anyway.
        if (fetchGeneration.current === gen) fetchGeneration.current = gen - 1
      })
    return () => {
      cancelled = true
    }
  }, [feedRefreshKey, linkRefreshTick])

  // ENG-588 — the loaded cards' picture links last an hour: fetch them again (above) before they die.
  const renewableItems = useMemo(() => (unrenewableIds.size ? items.filter((item) => !unrenewableIds.has(item.id)) : items), [items, unrenewableIds])
  useSignedLinkRefresh(renewableItems, () => setLinkRefreshTick((tick) => tick + 1), () => clockSkewMsRef.current)

  // ENG-121 — close the opened piece whenever the chat this feed is attached to changes.
  // `openId` short-circuits the whole render below, so without this a New Chat or a history
  // switch left the previous conversation's piece painted over the feed.
  //
  // Chat+Feed passes `pinConversationId` (ENG-497). The leftover `conversationId` FILTER still
  // exists for tests. Production identity is pin when it is passed, otherwise the filter.
  // `feedRefreshKey` is deliberately ABSENT — a colleague INSERT must not slam the panel shut.
  //
  // Content Library omits both props, so the key stays `undefined` and this is a no-op (R3).
  //
  // ENG-439 U17 — the MOUNT run is skipped. Seeded with the CURRENT value rather than a "have I
  // run yet" flag, because StrictMode would otherwise clear a deep-linked `?piece=` in dev.
  const feedConversationKey = pinConversationId !== undefined ? pinConversationId : conversationId
  const lastFeedConversationKey = useRef(feedConversationKey)
  useEffect(() => {
    if (lastFeedConversationKey.current === feedConversationKey) return
    lastFeedConversationKey.current = feedConversationKey
    // ENG-1002 — the open piece's own "Made in chat" switched the chat: keep the piece beside it.
    const origin = takeChatOpenOrigin?.()
    if (origin && origin.pieceId === openId && origin.conversationId === feedConversationKey) return
    setOpenId(null)
    // `setOpenId` is deliberately absent: it changes identity with every `searchParams` object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feedConversationKey])

  const loadMore = useCallback(async () => {
    // IntersectionObserver can fire again before the loading state has rendered. The ref closes
    // that same-tick gap so one cursor cannot start two concurrent page requests.
    if (!nextCursor || loadingMoreRef.current) return
    const gen = fetchGeneration.current
    loadingMoreRef.current = true
    setLoadingMore(true)
    try {
      const data = await fetchFeed(nextCursor)
      // A reset (filter change / refresh bump) started while this append was in flight —
      // its fresh page 1 owns the list now; appending our stale page would duplicate items.
      if (gen !== fetchGeneration.current) return
      // ENG-1658 — a piece the chat's own fetch already brought in moves to its place in this page,
      // keeping its loaded copy (a review made meanwhile stays).
      const pinnedOnly = new Set(pinnedOnlyRef.current)
      const pageIds = new Set(data.items.map((item) => item.id))
      for (const id of pageIds) pinnedOnlyRef.current.delete(id)
      setItems((prev) => {
        const moving = new Map(prev.filter((item) => pinnedOnly.has(item.id) && pageIds.has(item.id)).map((item) => [item.id, item]))
        const base = moving.size ? prev.filter((item) => !moving.has(item.id)) : prev
        const seen = new Set(base.map((item) => item.id))
        return [
          ...base,
          ...data.items.flatMap((item) => {
            if (seen.has(item.id)) return []
            seen.add(item.id)
            return [moving.get(item.id) ?? item]
          }),
        ]
      })
      setNextCursor(data.nextCursor)
      setHasMore(data.hasMore)
      paginatedRef.current = true
      pagesAppendedRef.current += 1
      tailPositionRef.current = positionOf(data.items.at(-1)) ?? tailPositionRef.current
    } catch {
      toast.error('Failed to load more items')
    } finally {
      loadingMoreRef.current = false
      setLoadingMore(false)
    }
  }, [nextCursor, fetchFeed])

  /**
   * ENG-497 — partition, never filter. Chat+Feed groups the open chat's pieces under their own
   * heading and leaves everything else visible under a second heading. Content Library passes no
   * pin, so `grouped` is false and the list stays a flat date order.
   *
   * ENG-1658 — the open chat's pieces are fetched on their own as well (`fetchPinned`), so an old
   * chat's pieces are in the group however many newer pieces sit above them.
   */
  const { mine, rest, grouped } = useMemo(
    () => partitionPinnedFeedItems(items, pinConversationId),
    [items, pinConversationId],
  )
  const mineCards = useMemo(() => expandChatVersions(mine), [mine])

  // Infinite scroll via IntersectionObserver (replaces scroll event listener)
  const sentinelRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const sentinel = sentinelRef.current
    if (!sentinel) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && hasMore && !loadingMore) {
          loadMore()
        }
      },
      { rootMargin: '200px' }
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [hasMore, loadingMore, loadMore])

  /**
   * ENG-370 KTD3 — the ONE place a review outcome becomes card state.
   *
   * The approve button now exists in two places (the card and the detail panel's attention panel)
   * and both call the same endpoint, so both must land in the same local update. Two copies of this
   * updater is how the panel's approve and the card's approve start disagreeing about the same
   * piece.
   */
  /**
   * `stampsReviewedAt` mirrors what the SERVER actually wrote. Approve and reject both set
   * `reviewed_at`; publish (`content-feed/[id]/publish/route.ts`) updates `review_status` alone. So
   * routing publish through here — correct, and what closes the epoch hole — also began stamping a
   * browser-clock timestamp the database never held, which the epoch guard then actively prevents a
   * poll from correcting. Inert on today's card, which renders `reviewedAt` only when rejected, and
   * a fabricated timestamp waiting for the next surface that reads it (round 7, finding 12).
   */
  const applyReviewResult = useCallback((
    id: string,
    reviewStatus: string,
    rejectionReason?: string,
    { stampsReviewedAt = true }: { stampsReviewedAt?: boolean } = {},
  ) => {
    // PER ITEM. A single global counter meant any review anywhere invalidated every in-flight
    // snapshot — and because the picture still applied, the card left the pending set and was never
    // polled again, leaving a fresh image under a stale "Rejected" badge. That is round 3's bug
    // re-entered through a different door (review round 5, finding 1).
    reviewEpochRef.current.set(id, (reviewEpochRef.current.get(id) ?? 0) + 1)
    // The one seam every review outcome passes through, which is why the count is refreshed HERE
    // rather than in each of approve / reject / publish (R4). The server number is the displayed
    // number, so this is what makes the pill's badge fall. Publish does not change
    // `pending_review_count`, and refreshing anyway is a no-op rather than a special case.
    refreshWorkspaceStats()
    setItems((prev) =>
      prev.map((item) =>
        item.id === id
          ? {
              ...item,
              reviewStatus,
              ...(stampsReviewedAt ? { reviewedAt: new Date().toISOString() } : {}),
              ...(rejectionReason === undefined ? {} : { rejectionReason }),
            }
          : item,
      ),
    )
  }, [refreshWorkspaceStats])

  // ENG-2009 — cards showing "Fixing…" are asked about on their own until the fix is done.
  useFixStatusPoll({
    workspaceId: workspace.id,
    items,
    setItems,
    reviewEpochRef,
    onSettled: refreshWorkspaceStats,
  })

  // ENG-2010 — cards saying "Changing slide …" are asked about on their own until the edit is done.
  useSlideEditStatusPoll({
    workspaceId: workspace.id,
    items,
    setItems,
    reviewEpochRef,
    onSettled: refreshWorkspaceStats,
  })

  const handleApprove = useCallback(
    async (id: string) => {
      setActioningId(id)
      try {
        const res = await fetch(`/api/content-feed/${id}/review`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'approve' }),
        })
        if (!res.ok) {
          const data = await res.json()
          toast.error(data.error || 'Failed to approve')
          return
        }
        // Pessimistic update — update local state after server confirms
        applyReviewResult(id, 'approved')
        // ENG-1215 — approving a video carousel can approve its waiting carousel too.
        const { alsoApproved } = (await res.json().catch(() => ({}))) as { alsoApproved?: string[] }
        for (const other of alsoApproved ?? []) applyReviewResult(other, 'approved')
        toast.success(alsoApproved?.length ? 'Approved, with the carousel it was made from' : 'Content approved')
      } catch {
        toast.error('Failed to approve')
      } finally {
        setActioningId(null)
      }
    },
    [applyReviewResult]
  )

  const handleReject = useCallback((id: string) => {
    setRejectingId(id)
  }, [])

  // ENG-1862 — "Take back approval": the card waits for a decision again (the button showed its toast).
  const handleTakenBack = useCallback((id: string) => {
    applyReviewResult(id, 'pending_review', undefined, { stampsReviewedAt: false })
  }, [applyReviewResult])

  const handleRetract = useCallback((id: string) => {
    setRetractingId(id)
  }, [])

  const applyRetractResult = useCallback((id: string, stillLive: string[]) => {
    reviewEpochRef.current.set(id, (reviewEpochRef.current.get(id) ?? 0) + 1)
    setItems((prev) =>
      prev.map((item) =>
        item.id === id
          ? {
              ...item,
              compliancePieceStatus: 'retracted',
              sociallyPublished: stillLive.length > 0 ? true : false,
            }
          : item,
      ),
    )
  }, [])

  const handleRetractConfirm = useCallback(
    async (reason: string): Promise<SubmitResult> => {
      if (!retractingId) return submitRefused('Nothing is selected to retract.')
      const item = items.find((entry) => entry.id === retractingId)
      const pieceId = item?.compliancePieceId
      if (!pieceId) return submitRefused('This piece has no compliance record to retract.')
      const id = retractingId
      setActioningId(id)

      try {
        const res = await fetch(`/api/compliance/${pieceId}/retract`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason }),
        })
        const data = (await res.json().catch(() => ({}))) as {
          error?: string
          retracted?: boolean
          channelOutcomes?: Array<{ platform: string; deleted: boolean; error?: string }>
          stillLive?: string[]
        }
        if (!res.ok) {
          return submitRefused(data.error || 'Failed to retract')
        }
        const stillLive = data.stillLive ?? []
        const outcomes = data.channelOutcomes ?? []
        const removed = outcomes.filter((channel) => channel.deleted).map((channel) => channel.platform)
        setRetractingId(null)
        applyRetractResult(id, stillLive)
        if (stillLive.length > 0) {
          toast.warning('Still live — remove these posts by hand', {
            description: [
              stillLive.join(', '),
              removed.length > 0 ? `Removed: ${removed.join(', ')}` : null,
            ]
              .filter(Boolean)
              .join('. '),
            duration: 12_000,
          })
        } else {
          toast.success('Retracted', {
            description: removed.length > 0
              ? `Removed from ${removed.join(', ')}.`
              : 'No live posts needed deleting.',
          })
        }
        return submitAccepted()
      } catch {
        return submitRefused('Could not reach the server. Check your connection and try again.')
      } finally {
        setActioningId(null)
      }
    },
    [retractingId, items, applyRetractResult],
  )

  const handlePublish = useCallback((id: string) => {
    if (hasConnectedDestination === false) return
    setPublishingId(id)
  }, [hasConnectedDestination])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const [wpRes, socialRes] = await Promise.all([
          fetch(`/api/w/${workspace.id}/connectors/wordpress`),
          fetch(`/api/w/${workspace.id}/connectors/social`),
        ])
        const [wpData, socialData] = await Promise.all([
          wpRes.json().catch(() => ({})),
          socialRes.json().catch(() => ({})),
        ])
        if (cancelled) return
        setHasConnectedDestination(
          resolveHasConnectedDestination({
            wordpressOk: wpRes.ok,
            wordpressConnection: wpData.connection ?? null,
            socialOk: socialRes.ok,
            socialConnections: socialData.connections,
          }),
        )
      } catch {
        if (!cancelled) setHasConnectedDestination(null)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [workspace.id])

  /**
   * ENG-439 U11 (R19) — answers with a RESULT, and the sheet decides whether to close.
   *
   * This used to clear `rejectingId` as its FIRST statement, before the fetch. The dialog is mounted
   * `open={!!rejectingId}`, so it was already gone by the time a 400 or 403 came back — which is why
   * a refused rejection could only ever be a toast. Now the reason travels back and renders inside
   * the sheet, and only an accepted rejection closes it.
   */
  const handleRejectConfirm = useCallback(
    async (reason: string, options?: { fix: boolean }): Promise<SubmitResult> => {
      if (!rejectingId) return submitRefused('Nothing is selected to reject.')
      const id = rejectingId
      const wantsFix = options?.fix === true
      setActioningId(id)

      try {
        const res = await fetch(`/api/content-feed/${id}/review`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'reject', rejection_reason: reason, ...(wantsFix ? { fix: true } : {}) }),
        })
        if (!res.ok) {
          const data = await res.json().catch(() => ({}))
          return submitRefused(data.error || 'Failed to reject')
        }
        const accepted = (await res.json().catch(() => ({}))) as { fix?: { started?: boolean; conversationId?: string } }
        setRejectingId(null)
        // The sheet can be opened from INSIDE an open piece (the pinned phone decision bar), and a
        // rejected piece has nothing left to show there — so an accepted rejection returns to the
        // feed. Only on the accepted path: a refusal must leave the piece exactly where it was.
        setOpenId(null)
        applyReviewResult(id, 'rejected', reason)
        // ENG-2009 — the card says "Fixing…" at once; the poll below brings it back when it is done.
        const started = wantsFix && accepted.fix?.started === true && typeof accepted.fix.conversationId === 'string'
        if (started) {
          const conversationId = accepted.fix!.conversationId as string
          setItems((prev) => prev.map((item) => (item.id === id
            ? { ...item, fix: { state: 'fixing', note: reason, reply: null, conversationId, count: (item.fix?.count ?? 0) + 1 } }
            : item)))
          toast.success('Fixing it from your note. It comes back for review when it’s done.')
        } else if (wantsFix) {
          toast.error('Rejected, but the fix could not start. Ask for it in chat instead.')
        } else {
          toast.success('Content rejected')
        }
        return submitAccepted()
      } catch {
        return submitRefused('Could not reach the server. Check your connection and try again.')
      } finally {
        setActioningId(null)
      }
    },
    [rejectingId, applyReviewResult, setOpenId]
  )

  // ENG-117 R5 — whether THIS feed should paint the "Creating content…" placeholder.
  //
  // `pendingGeneration` is workspace-level, so on its own it leaked across sessions: a generation
  // started in chat A painted its placeholder into chat B's (or a fresh chat's) feed, and — because
  // the empty-state branch below reads the same flag — it also suppressed B's "No content yet".
  // A chat-scoped feed therefore shows it only for its OWN conversation; the unscoped Content
  // Library keeps today's behavior, where a workspace-wide generation SHOULD be visible.
  //
  // One boolean, two call sites (placeholder + empty state) on purpose — they were the same
  // condition before and drifting apart is exactly what produced the suppressed empty state.
  //
  // The id has THREE meanings, and the difference matters: a real conversation id (a chat's own
  // generation), `null` (a send from a fresh chat whose row is not minted yet — which SHOULD match
  // that fresh chat's own null id), and `ADOPTED_RUN_GENERATION` (a run recovered after a reload,
  // attributable to no chat, so it matches only the `!scoped` arm). That third case is why the
  // watcher never keys `null`: it would be indistinguishable from the fresh-chat send.
  const showPending =
    pendingGeneration && (!scoped || pendingGenerationConversationId === conversationId)

  /**
   * How many pieces are ACTUALLY generating right now, from the server (2026-07-26).
   *
   * `pendingGeneration` above is client state set by this tab's own SSE stream, which is why the
   * Content Library showed nothing at all: open it in a new tab, navigate to it, or reload during a
   * run and there is no stream, so no signal, so no indication that anything is in flight. The
   * operator's report was "there's nothing to tell me content is being generated" — and on that
   * surface there genuinely was not.
   *
   * `/api/agent/{id}/active-runs` answers this workspace-wide. ENG-625: ContentFeed does not fetch
   * it. `useActiveRunsPoller` is the only client; we filter the shared snapshot. Chat-scoped feeds
   * still FILTER on conversation — a workspace run started elsewhere is not this chat's business
   * (the R5 leak that scoping fixed).
   */
  const [activeRunCount, setActiveRunCount] = useState(0)
  // The in-flight run ids the last snapshot saw. A ref: it must not restart the effect when it changes.
  const trackedRunIdsRef = useRef<Set<string>>(new Set())
  useEffect(() => {
    // A fresh scope watches fresh runs. Carrying the previous conversation's ids across a switch
    // made the first snapshot see them "finished" — they are simply not this conversation's — and
    // fire a refetch for work that had not landed.
    trackedRunIdsRef.current = new Set()
    if (scoped && !conversationId) setActiveRunCount(0)
  }, [scoped, conversationId])
  useEffect(() => {
    // ENG-179 R12/R13 — the chat-scoped feed reads the same snapshot and FILTERS on conversation.
    //
    // It used to derive in-flight state from `pendingGeneration` alone, which is this tab's own SSE
    // stream. Reload during a render and the stream dies with the old document: the library still
    // showed the work and the chat feed showed nothing, so the two surfaces disagreed about whether
    // anything was happening. Both now read the server.
    //
    // Filtering is the fix, NOT widening the scope. ENG-117 R5 scoped this feed because a generation
    // in chat A painted a placeholder into chat B and suppressed B's empty state; `conversationId`
    // on the active-runs response restores one source of truth without reopening that leak.
    if (activeRuns === null) return
    if (scoped && !conversationId) {
      setActiveRunCount(0)
      return
    }
    const mine = activeRuns.filter(
      (r) =>
        r.status &&
        // …and, on a chat-scoped feed, only THIS conversation's work (R13). A run belonging to
        // another chat — or to an automation, which belongs to no chat — stays in the library.
        (!scoped || r.conversationId === conversationId),
    )
    // A SKELETON stands in for a piece that has no card yet, so it counts only the runs with no
    // row: a graphic parked at `awaiting_image` already has its card (that is the point of
    // ENG-179 U1), and counting it as in-flight drew a second, empty "Creating content…" tile
    // directly above the real one.
    const withoutARowYet = mine.filter((r) => r.status && RUN_STATUSES_WITHOUT_A_ROW_YET.has(r.status))
    // TRACKED is the wider question — "is any of my work still moving?" — and it includes the
    // queued-graphic statuses, because the transition out of them is what this snapshot watches for.
    const trackedIds = new Set(mine.filter((r) => r.status && IN_FLIGHT_RUN_STATUSES.has(r.status)).map((r) => r.id))

    setActiveRunCount(withoutARowYet.length)

    // A run we were tracking is no longer in flight → its content changed on the server, so
    // refetch the list.
    //
    // Without this the card's own promise was false. The graphics queue only ever UPDATEs the
    // existing `content_outputs` row, and the workspace realtime channel subscribes to INSERT
    // beacons on `content_output_feed_signals` only (WorkspaceProvider / ENG-619 — deliberately,
    // to keep content_outputs UPDATEs out of the Realtime WAL reader), so nothing observed the
    // picture landing: the card sat on "Image queued — it will appear here when it is rendered"
    // until an unrelated event or a reload happened to refresh the feed.
    const previouslyTracked = trackedRunIdsRef.current
    const finished = Array.from(previouslyTracked).some((id) => !trackedIds.has(id))
    trackedRunIdsRef.current = trackedIds
    if (finished) bumpFeedRefresh()
  }, [activeRuns, scoped, conversationId, bumpFeedRefresh])

  /**
   * ENG-429 — keep refetching while a carousel card is still waiting for its pictures.
   *
   * A carousel's images are written LONG after its run is terminal. Measured on prod 2026-08-28 for
   * `content_outputs.8cbfa17d…`: the row was INSERTed at 04:14:17, `runs.aaea9d40…` went `completed`
   * at 04:14:18, and the selected `content_render_variants` row carrying all thirteen images landed
   * at 04:18:07 — 3m49s later, as an UPDATE to a row that already existed.
   *
   * Neither existing refresh trigger can see that:
   *   - `WorkspaceProvider` subscribes to INSERT only, deliberately, to dodge an UPDATE firehose —
   *     so the image write is invisible by construction.
   *   - the active-run poll above bumps when a TRACKED run leaves the in-flight set, which happened
   *     at 04:14:18. By the time the images exist the run is `completed`, no longer tracked, and no
   *     further bump can ever fire.
   *
   * So the last refetch happened four minutes before the data it was meant to fetch, and the card
   * sat blank until a hard reload. That is indistinguishable from the ENG-427 outage in which
   * carousels genuinely produced nothing, which is what made a healthy run read as a failure.
   *
   * This watches the RENDERED STATE rather than the run, which is what makes it correct where the
   * run-tracking bump is not: it does not care when or by whom the images are written, only that a
   * card on screen is still missing them. That also covers arriving at a page whose carousel was
   * already pending before this component mounted — a case no run-transition watcher can catch,
   * because the transition happened before it existed.
   *
   * ── Why it asks a NARROW question instead of bumping the feed ──
   * The first version drove `bumpFeedRefresh()` on an interval. Review found four defects that all
   * came from reusing the general refresh signal, and they are the reason for the shape below:
   *
   *   - `bumpFeedRefresh` is NOT private. `ChatPanel` reads every `feedRefreshKey` change as "a
   *     piece landed" and settles the oldest RUNNING tool part as done — so a 5s heartbeat would
   *     mark a live `generate_video`, or an approval-gated step, complete while it was still going.
   *   - A paginated feed merges a fresh PAGE 1 over its tail and cannot shrink it, so a pending
   *     carousel the operator had scrolled past could never update however many refetches landed.
   *   - Each refetch is a heavy multi-join over runs/news/format_specs/publishers, to answer one
   *     boolean.
   *   - Interval bumps superseded their own in-flight requests through `fetchGeneration`, so a slow
   *     feed query could poll for minutes and apply nothing.
   *
   * So this polls a dedicated endpoint, patches `items` BY ID (which reaches the tail), awaits each
   * response before scheduling the next, and never touches `feedRefreshKey`.
   */
  /**
   * ── KNOWN LIMITS, deliberately left standing (review round 7) ──
   *
   * 1. The epoch counts THIS TAB's decisions only. A colleague approving on another device inside
   *    the ~1s a request is in flight can still be overwritten by a snapshot that predates them.
   *    Distinguishing that from the legitimate server reset to `draft` needs a row VERSION to order
   *    by — `updated_at` carried on the feed item and compared here — which means widening the feed
   *    route, its response type and the item shape. It is not the same defect as finding 2 above:
   *    that one is single-device and reachable in ordinary use, this one needs two operators and a
   *    refetch fired by an unrelated cause in the same second, and it self-heals on the next
   *    refetch. Worth doing; not worth doing inside a production hotfix at round seven.
   *
   * 2. Each poll costs `auth.getUser()` plus a `client_workspaces` read plus, for staff, an
   *    `is_staff` RPC before the select — three or four round trips, twelve times a minute per tab.
   *    That is the same per-poll cost the sibling `/active-runs` watcher already pays at the same
   *    cadence, so this doubles a load the app was already carrying rather than introducing a new
   *    class of it. Folding the two polls into one request would halve it and is the obvious next
   *    step, but it changes a surface this PR does not otherwise touch.
   *
   * 3. The right long-term shape is to OBSERVE the write instead of polling for it. ENG-619 moved
   *    Realtime off `content_outputs` onto `content_output_feed_signals` (INSERT beacon only) so
   *    an UPDATE subscription on content_outputs is no longer free — it would re-introduce the WAL
   *    firehose this ticket removed. A dedicated progress channel or polling stays the safer path
   *    for carousel/image completion until a scoped signal exists.
   *
   * 4. `awaitingAttemptsRef` is never pruned, so an id exhausted under one filter is still
   *    exhausted after switching filters and back, and both Maps grow for the life of the mount.
   *    Left ALONE deliberately: pruning on absence from `items` is precisely how a permanently
   *    stuck row buys itself fresh bursts — scroll it out, scroll it back, full budget again —
   *    which is the unbounded behaviour the per-item counter replaced. A few hundred
   *    UUID→number entries is not a leak worth trading that bound for.
   *
   * ENG-475 retired the old items 4 and 5 from this list: the feed now reads
   * `content_render_variants.status` (so a failed render is no longer indistinguishable from a
   * slow one), and the detail panel polls while `rendering`.
   */
  const awaitingImageIds = useMemo(
    () =>
      items
        .filter((item) => item.hasCarousel && !item.hasImages)
        // A FAILED render is a terminal answer, so stop asking (ENG-475). Previously nothing here
        // was terminal except the clock, which is why a dead carousel and a slow one were polled
        // identically and then both abandoned in silence. The card keeps its failure state and its
        // retry; it just stops consuming a watch slot that a live render could use.
        .filter((item) => item.renderState?.state !== 'failed')
        // `createdAt` parsed ONCE per item, not four times — twice in the comparator alone, on
        // every render, over the whole paginated list (review round 8, finding 10).
        .map((item) => ({ id: item.id, createdAtMs: new Date(item.createdAt).getTime() }))
        // NO AGE GATE (ENG-475). The clock used to decide admission here, so a card older than ten
        // minutes was never watched even on a fresh mount — the single line that put an operator
        // arriving late, or looking at a slow render, back on the hard reload. Retirement is now
        // decided by what the route SAYS about the row, below, and `createdAtMs` survives only to
        // order the batch.
        // NEWEST FIRST, then capped — review round 2, finding 2. The route answers about at most
        // `AWAITING_IMAGE_MAX_WATCHED` ids, and the client used to sort lexicographically by UUID
        // and send them all: ids past the cap were never in the answer, so they were never marked
        // landed, yet their attempt counter ticked on every poll until it was spent. The same UUID
        // tail was starved on every request, deterministically. Ordering by recency means the cap
        // drops the pieces LEAST likely to be mid-render, and the tick only charges what it asks.
        .sort((a, b) => b.createdAtMs - a.createdAtMs)
        // DE-DUPLICATED ABOVE THE CAP (review round 8, finding 6). Round 7 collapsed duplicates
        // inside the tick, which stopped the double CHARGE but not the double SLOT: with N
        // duplicated pending carousels the client watched 50−N distinct pieces and simply never
        // asked about the surplus — not starved, not retired, just absent from the request the
        // route would happily have answered.
        .filter((item, i, all) => all.findIndex((other) => other.id === item.id) === i)
        .slice(0, AWAITING_IMAGE_MAX_WATCHED)
        .map((item) => `${item.id}:${item.createdAtMs}`)
        .sort()
        .join(','),
    [items, serverNow],
  )
  /**
   * Attempts counted PER ITEM, not per set. Keyed on the set, one permanently-pending carousel plus
   * ordinary traffic restarts the budget every time any other card enters or leaves it — so the
   * stuck row buys itself fresh bursts indefinitely, which is not a bound at all.
   */
  const awaitingAttemptsRef = useRef<Map<string, number>>(new Map())
  /**
   * The last render state the route reported per id (ENG-475).
   *
   * A ref, not state, for the same reason `awaitingAttemptsRef` is one: it is read and written
   * inside the poll, and re-rendering on every answer would restart the timer chain. The copy that
   * DRAWS lives on the item itself — this one only decides whether to keep asking.
   */
  const renderStatesRef = useRef<Map<string, FeedRenderStatus>>(new Map())
  /** One warning per mount: a refused poll repeats every 5s and must not become its own firehose. */
  const loggedImageStatusFailureRef = useRef(false)
  /**
   * One toast per mount when the UNKNOWN budget is spent (ENG-475 review).
   *
   * A `rendering` row is never retired by this budget. An `unknown` one still is — and before this
   * latch the card simply went quiet, which is Cause 5 of the ticket: giving up watching also erased
   * the explanation. Same shape as `useInFlightRunWatcher`'s fifteen-minute toast.
   */
  const warnedUnknownBudgetRef = useRef(false)
  /**
   * A WORKSPACE SWITCH clears the budgets. Not a contradiction of KNOWN LIMIT 4, which refuses to
   * prune on absence from `items`: that is how a permanently stuck row buys itself fresh bursts by
   * scrolling out and back. This is a different boundary — different rows entirely.
   *
   * Without it the watcher re-ran with the NEW workspace id and the OLD workspace's pending ids
   * (the feed refetch had not landed, and if it failed it never would), the route correctly said
   * nothing about them, and round 7's retirement rule set every one to exhausted. Because the map
   * is deliberately never pruned, switching back left those carousels never polled again — the
   * operator returned to the hard reload this PR exists to remove (round 9, finding 10).
   */
  useEffect(() => {
    awaitingAttemptsRef.current.clear()
    reviewEpochRef.current.clear()
    renderStatesRef.current.clear()
    warnedUnknownBudgetRef.current = false
    loggedImageStatusFailureRef.current = false
  }, [workspace.id])
  useEffect(() => {
    if (!awaitingImageIds) return
    const watched = awaitingImageIds.split(',').map((entry) => {
      const [id, createdAtMs] = entry.split(':')
      return { id, createdAtMs: Number(createdAtMs) }
    })
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined

    const tick = async () => {
      const attempts = awaitingAttemptsRef.current
      const charged = watched
        /**
         * THE BUDGET APPLIES ONLY WHILE THE STATE IS UNKNOWN (ENG-475).
         *
         * A row the route has told us is `rendering` is never charged and never retired: the server
         * is reporting live work, and a client-side counter that overrules it recreates the exact
         * bug this change removes — a healthy 20-minute render going quiet at ten.
         *
         * A row we know nothing about keeps a bound, because there we are still guessing. Terminal
         * states (`failed`, `ready`) leave the pending set below and never reach here.
         */
        .filter((entry) => {
          if (renderStatesRef.current.get(entry.id)?.state === 'rendering') return true
          return (attempts.get(entry.id) ?? 0) < UNKNOWN_RENDER_MAX_POLLS
        })
        .map((entry) => entry.id)
      // Already distinct: `awaitingImageIds` de-duplicates ABOVE its cap, which is what stops a
      // duplicate both consuming a watch slot and being charged twice. Round 7 collapsed them here
      // instead, and round 8 moved the guarantee up to where it also fixes the slot — leaving this
      // a second de-dupe whose comment named the wrong place as the one that holds (round 9,
      // finding 9).
      const live = charged
      if (cancelled || live.length === 0) return
      // Only a guess is charged (ENG-475): a row the server calls `rendering` polls unbudgeted, so
      // counting its faster ticks (ENG-848) would only pre-spend a budget it may never need.
      for (const id of live) {
        if (renderStatesRef.current.get(id)?.state === 'rendering') continue
        attempts.set(id, (attempts.get(id) ?? 0) + 1)
      }
      // Tell the operator when we stop guessing — not when a live `rendering` answer keeps us going.
      for (const id of live) {
        if (renderStatesRef.current.get(id)?.state === 'rendering') continue
        if ((attempts.get(id) ?? 0) < UNKNOWN_RENDER_MAX_POLLS) continue
        if (warnedUnknownBudgetRef.current) break
        warnedUnknownBudgetRef.current = true
        toast.error('Still waiting on images after 10 minutes — reload to check on it.')
        break
      }

      // Captured BEFORE the request, per id: a review decision on THIS card while the request is
      // in flight makes its review fields stale, whichever way the row happened to move. A decision
      // on a different card says nothing about this one.
      const reviewEpochAtRequest = new Map(live.map((id) => [id, reviewEpochRef.current.get(id) ?? 0]))
      try {
        const params = new URLSearchParams({ workspace_id: workspace.id, ids: live.join(',') })
        const res = await fetch(`/api/content-feed/image-status?${params}`)
        /**
         * ONE failure path for every way this poll can fail to answer, latched once.
         *
         * Say it once, because a refused poll repeats every 5s and must not become its own
         * firehose. Say it AT ALL, because a non-ok answer is indistinguishable from "not ready
         * yet" to everything downstream while the attempt is already charged — so a persistent
         * refusal drained the budget in silence and left the card blank with no trace on either
         * side, which is the "arriving with no signal at all" outcome this route exists to prevent
         * (round 6, finding 4).
         *
         * `permanent` decides whether the OPERATOR hears about it, not just a console nobody has
         * open. Anything below 500 will not heal on its own — a rotated session, a revoked staff
         * grant, a workspace archived mid-session, a tab left open across a deploy that lowered the
         * id cap — and every one of them leaves a card identical to one still rendering. Round 8
         * routed only 401/403 here and left the rest console-only (round 9, finding 4). Transient
         * 5xx stay quiet: the budget outlives them and a toast per blip is its own firehose.
         */
        const reportFailure = (detail: string, permanent: boolean) => {
          if (loggedImageStatusFailureRef.current) return
          loggedImageStatusFailureRef.current = true
          console.warn('[content-feed] image-status poll failed:', detail)
          if (permanent) toast.error('Lost track of rendering images — reload to see the latest.')
        }

        if (!res.ok) reportFailure(`HTTP ${res.status}`, res.status < 500)
        if (res.ok) {
          const { ready, render } = keepSignedLinks(await res.json(), serverNow()) as {
            ready?: Record<string, FeedImageStatus | null>
            render?: Record<string, FeedRenderStatus>
          }
          /**
           * A 200 WITHOUT `ready` IS A FAILURE, not an empty answer (review round 8, finding 1).
           *
           * Round 7 made an unmentioned id mean "this row is gone", so `ready ?? {}` on a body that
           * never contained the field retired EVERY watched card on the first poll — and `res.ok`
           * had already suppressed the warning, so it happened in silence. An interception by a
           * proxy, a stale tab polling a renamed field after a redeploy, a refactor of the route:
           * any of them blank the whole feed for the life of the mount. Treated as a refusal, the
           * budget still bounds it and the warning still fires.
           */
          if (!ready) {
            reportFailure('200 without a `ready` body', true)
            if (!cancelled) timer = setTimeout(tick, nextDelay())
            return
          }
          // RE-ARMED only once an answer has actually PARSED, so the latch silences a repeating
          // failure and nothing else. Round 8 re-armed on `res.ok` alone, one line above the check
          // below — so the 200-without-`ready` branch cleared the latch and then immediately took
          // it, warning once every 5s for the life of the mount: the firehose the latch exists to
          // prevent, in the branch round 8 had just added (round 9, finding 3).
          loggedImageStatusFailureRef.current = false
          // The ENTRY, not the URL. Readiness and drawability are separate questions on the wire
          // now (round 7, finding 3): a row whose slides landed but from which no URL string could
          // be read used to answer "not ready" and poll its whole budget out, while the feed route
          // reported `hasImages: true` for the same row.
          const landed = Object.entries(ready).filter(
            (entry): entry is [string, FeedImageStatus] => !!entry[1],
          )
          // AN ID THE ROUTE DID NOT MENTION AT ALL has no row: hard-deleted, or a stale entry left
          // by the page-1 merge that structurally cannot shrink its tail. "No row" and "not ready"
          // were indistinguishable, so it kept its place in the pending set and burned all 120
          // attempts on a question that can never be answered (round 7, finding 6).
          const answered = new Set(Object.keys(ready))
          for (const id of live) {
            if (!answered.has(id)) {
              attempts.set(id, UNKNOWN_RENDER_MAX_POLLS)
              // Retired by STATE as well as by budget (ENG-475): the budget alone no longer stops a
              // row the ref still calls `rendering`, and a row with no server record must not keep
              // its old live state forever on the strength of one earlier answer.
              renderStatesRef.current.delete(id)
            }
          }

          /**
           * The recorded render state, learned before anything is drawn or retired (ENG-475).
           *
           * Stored for EVERY answered id, including the ones whose pictures just landed: the ref is
           * what the charge filter reads, so a stale `rendering` left behind would keep polling a
           * finished row for the life of the mount.
           *
           * An absent `render` map is not an error the way an absent `ready` is. It is what a
           * pre-ENG-475 route, or one whose auxiliary variant query failed, legitimately answers —
           * and the fallback is the old bounded-guess behaviour, which is exactly right for a state
           * we could not learn.
           */
          if (render) {
            for (const [id, state] of Object.entries(render)) renderStatesRef.current.set(id, state)
            // Patched onto the ITEM as well, because the ref cannot draw. This is what turns a grey
            // card into "rendering 3 of 5" or "render failed" — and a `failed` state is also what
            // takes the row out of `awaitingImageIds`, so retirement and the visible explanation
            // arrive together rather than the card going quiet with nothing said.
            setItems((prev) =>
              prev.map((item) => {
                const state = render[item.id]
                if (!state) return item
                // Compare the WHOLE answer, not just `.state`. Progress (`renderedSlides`) advances
                // while status stays `rendering` — skipping on state alone froze the chip at
                // "Drawing 0/5" for the life of the render (ENG-475 review F1).
                const prev = item.renderState
                if (
                  prev &&
                  prev.state === state.state &&
                  prev.renderedSlides === state.renderedSlides &&
                  prev.expectedSlides === state.expectedSlides
                ) {
                  return item
                }
                return { ...item, renderState: state }
              }),
            )
          }
          // Applied even if the effect was torn down mid-flight (review round 5, finding 3). The
          // set key changes for reasons unrelated to this request — another carousel appearing, a
          // sibling crossing the age line — and discarding a response that already cost every id in
          // the batch an attempt throws away images that genuinely landed. A patch by id is always
          // safe to apply; only the RESCHEDULE below needs the `cancelled` check.
          if (landed.length > 0) {
            const statusById = new Map(landed)
            // The OPEN piece is looked at, not glanced at, so tell the panel to re-read itself.
            // Read through a ref because `openId` is deliberately not a dependency of this effect:
            // opening or closing a card must not restart the poll's timer (round 8, finding 2).
            // Patched BY ID, so an item in the paginated tail is reached too — the case a page-1
            // merge structurally cannot serve.
            //
            // `thumbnailUrl` is the field that MATTERS: it is the only thing the card draws its
            // picture from (`ContentFeedItem.tsx:398` and `:462`). The first version patched
            // `hasImages`, which is written by the feed route and read by nothing that renders — so
            // the poll worked, the state updated, and the card stayed grey. `hasImages` is still
            // set, because it is what removes the id from the pending set above.
            setItems((prev) =>
              prev.map((item) => {
                const landedStatus = statusById.get(item.id)
                if (!landedStatus) return item
                // The review fields come along because the SAME server write that lands the images
                // resets them — `select_content_render_variant` sets `review_status='draft'` and
                // nulls the rest. An operator can reject a carousel while its render is pending
                // (reject is not QA-gated, only approve is), so patching the picture alone would
                // draw a fresh image under a stale "Rejected" badge (round 3, finding 2).
                // The picture always applies — it cannot be stale, an image only ever appears.
                // The REVIEW fields apply only if no local decision was made while this request was
                // in flight (round 4, finding 1); otherwise the operator's newer choice stands.
                const reviewFresh =
                  (reviewEpochAtRequest.get(item.id) ?? 0) === (reviewEpochRef.current.get(item.id) ?? 0)
                return {
                  ...item,
                  // `hasImages` RIDES WITH THE REVIEW FIELDS, because it is what removes the id from
                  // the pending set — and retiring the watcher while the review half was suppressed
                  // stranded the card on a state the server had already moved past (round 7,
                  // finding 2). The reachable case: approve lands, then the render write resets the
                  // row to `draft`; this response predates the approve, the epoch guard correctly
                  // refuses its stale review fields, and nothing would ever ask again — the card
                  // reads "Approved" while the row is `draft`, and the operator's next Publish is
                  // refused with an unexplained 400. Deferring costs one more poll.
                  ...(reviewFresh
                    ? {
                        hasImages: true,
                        reviewStatus: landedStatus.reviewStatus,
                        rejectionReason: landedStatus.rejectionReason,
                        reviewedAt: landedStatus.reviewedAt,
                        reviewedBy: landedStatus.reviewedBy,
                      }
                    : {}),
                  // The picture applies either way and can never be stale — an image only ever
                  // appears. Guarded only against overwriting a real thumbnail with a null one.
                  ...(landedStatus.thumbnailUrl ? { thumbnailUrl: landedStatus.thumbnailUrl } : {}),
                }
              }),
            )
          }
        }
      } catch {
        // Transient. The attempt is already counted, so a flapping network cannot buy extra polls.
      }
      // Self-rescheduling AFTER the response: a fixed interval stacks requests and lets a slow one
      // supersede a newer one on arrival.
      if (!cancelled) timer = setTimeout(tick, nextDelay())
    }
    const nextDelay = () => {
      const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden'
      const rendering = watched.some((entry) => renderStatesRef.current.get(entry.id)?.state === 'rendering')
      return !hidden && rendering ? RENDERING_IMAGE_STATUS_POLL_MS : ACTIVE_RUN_POLL_MS
    }

    timer = setTimeout(tick, ACTIVE_RUN_POLL_MS)
    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
    // Keyed on the pending SET rather than on `items`, which is a fresh array every refetch —
    // depending on it would tear this down and rebuild it constantly. The per-id attempt map lives
    // in a ref, so a rebuild no longer resets anybody's budget.
  }, [awaitingImageIds, workspace.id, serverNow])

  /**
   * One skeleton per piece in flight.
   *
   * `showPending` is this tab's optimistic stream signal — it paints instantly, before any run row
   * exists — and `activeRunCount` is the server's answer, which survives a reload. Taking the MAX of
   * the two on both surfaces (ENG-179 R12) is what makes them agree: the optimistic flag covers the
   * first seconds, the server covers everything after, and neither can clear the other's placeholder.
   */
  const skeletonCount = Math.max(activeRunCount, showPending ? 1 : 0)

  /**
   * ENG-439 U11 (R19) — ONE reject sheet, rendered in BOTH branches.
   *
   * It used to live only in the feed branch below the `if (openId)` early return, so `onRequestReject`
   * had to close the piece first just to make the sheet reachable — a router navigation the operator
   * waited on before the sheet appeared. Dropping that close without ALSO rendering the sheet up here
   * made the phone decision bar's Reject a dead control: the piece stayed open, the early return
   * fired, and nothing mounted. The sheet has to exist on the branch the button is on.
   */
  const rejectSheet = (
    <RejectDialog
      open={!!rejectingId}
      onOpenChange={(open) => !open && setRejectingId(null)}
      onConfirm={handleRejectConfirm}
      fixOption={canFixWithNote
        ? { usedUp: (items.find((item) => item.id === rejectingId)?.fix?.count ?? 0) >= MAX_FIXES_PER_PIECE }
        : null}
    />
  )

  const retractSheet = (
    <RetractDialog
      open={!!retractingId}
      onOpenChange={(open) => !open && setRetractingId(null)}
      onConfirm={handleRetractConfirm}
    />
  )

  const publishDialog = publishingId && (
      <PublishDialog
        open={!!publishingId}
        onOpenChange={(open) => !open && setPublishingId(null)}
        contentOutputId={publishingId}
        workspaceId={workspace.id}
        onPublished={(nextStatus = 'published') => {
          // Through `applyReviewResult`, so this bumps the review epoch like every other local
          // decision. It was the ONE call site that wrote `reviewStatus` directly, which left an
          // in-flight image-status snapshot able to revert a just-published card to `approved`
          // (review round 6, finding 1) — round 4's race surviving in the last door left open.
          //
          // Reachable: `carouselRequiresQaEvidence` is false while `render_metadata.renderer` is
          // unset, which is exactly an imageless carousel, so one CAN be approved and published
          // before its pictures land.
          if (publishingId) applyReviewResult(publishingId, nextStatus, undefined, { stampsReviewedAt: false })
          setPublishingId(null)
        }}
      />
  )

  /**
   * Both modals, rendered from EVERY branch below.
   *
   * The reject sheet used to live only in the final return, which put it under three early returns.
   * That is what made the phone decision bar's Reject a dead control, and rendering it in the
   * `openId` branch fixed only the branch that was reported: a feed that goes empty underneath an
   * open sheet (a `feedRefreshKey` bump on a status-filtered feed whose last item was decided
   * elsewhere) takes the same escape, unmounting the sheet mid-decision with `rejectingId` still
   * set. A modal is not part of any one branch's content, so it is not returned from one.
   */
  const overlays = (
    <>
      {rejectSheet}
      {retractSheet}
      {publishDialog}
    </>
  )

  const listClass =
    viewMode === 'grid'
      ? 'grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3'
      : 'space-y-3'

  const renderCards = (list: FeedItem[]) => (
    <div className={listClass}>
      {list.map((item) => {
        const actionable = item.currentVersion !== false
        return (
        <ContentFeedItem
          key={item.versionChip != null ? `${item.id}-v${item.versionChip}` : item.id}
          item={item}
          workspaceId={workspace.id}
          fromThisChat={!!pinConversationId && item.conversationId === pinConversationId}
          regulated={regulated}
          canRetract={canRetract}
          onApprove={actionable && canReview ? handleApprove : undefined}
          onReject={actionable && canReview ? handleReject : undefined}
          onRetract={actionable && !isExternalUser && canReview ? handleRetract : undefined}
          onPublish={actionable && !isExternalUser && canReview ? handlePublish : undefined}
          onTakenBack={actionable && canReview ? handleTakenBack : undefined}
          hasConnectedDestination={hasConnectedDestination}
          onOpen={setOpenId}
          isActioning={actioningId === item.id}
          variant={viewMode}
          viewOnly={isExternalUser}
        />
        )
      })}
    </div>
  )

  // Inline click-to-view: a selected card opens the piece wholesale in its own container, right here
  // in the feed area — no navigation to a separate library/history route.
  if (openId) {
    return (
      <>
        <ContentDetailPanel
          contentOutputId={openId}
          workspaceId={workspace.id}
          onClose={() => setOpenId(null)}
          onReviewChanged={applyReviewResult}
          // The rejection REASON dialog already exists — a reject from inside the panel opens that
          // same sheet over the piece rather than growing a second reason-collection surface with
          // its own copy of the same rules. `handleRejectConfirm` closes the piece once the
          // rejection is ACCEPTED; a refusal leaves it open with the reason showing.
          onRequestReject={canReview ? (id) => setRejectingId(id) : undefined}
          onRequestRetract={!isExternalUser && canReview ? (id) => setRetractingId(id) : undefined}
          retracted={items.find((entry) => entry.id === openId)?.compliancePieceStatus === 'retracted'}
          canReview={canReview}
          viewOnly={isExternalUser}
        />
        {overlays}
      </>
    )
  }

  if (loading) {
    return (
      <>
        <div className="flex-1 flex items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
        {overlays}
      </>
    )
  }

  if (items.length === 0 && skeletonCount === 0) {
    return (
      <>
        <div className="flex-1 flex items-center justify-center p-8">
        <div className="text-center max-w-[280px]">
          <div className="text-4xl mb-4">📋</div>
          <h4 className="font-semibold text-base mb-2">
            No content yet
          </h4>
          <p className="text-xs text-muted-foreground leading-relaxed">
            Content generated by the agent or automations will appear here for review.
            </p>
          </div>
        </div>
        {overlays}
      </>
    )
  }

  return (
    <>
      <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto px-5 py-4">
        {skeletonCount > 0 && (
          <div className="mb-3 space-y-3">
            {/* One card per piece in flight. The count is what the operator asked for — a single
                anonymous "creating…" line does not say whether one piece or six are queued. */}
            {Array.from({ length: skeletonCount }).map((_, i) => (
              <div
                key={`pending-${i}`}
                className="bg-card rounded-2xl border border-border p-4 flex gap-4 items-center"
              >
                <div className="w-20 h-20 rounded-lg flex-shrink-0 bg-muted flex items-center justify-center">
                  <Loader2 className="h-5 w-5 animate-spin text-primary" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="font-semibold text-sm mb-1">
                    {skeletonCount > 1 ? `Creating content… (${i + 1} of ${skeletonCount})` : 'Creating content…'}
                  </div>
                  {/* Skeleton bars rather than a sentence: they read as "a card is coming here",
                      which is what the operator is actually waiting to see. */}
                  <div className="space-y-2" aria-hidden>
                    <div className="h-2.5 rounded bg-muted animate-pulse w-3/4" />
                    <div className="h-2.5 rounded bg-muted animate-pulse w-1/2" />
                  </div>
                  <div className="sr-only">
                    The agent is producing a piece. It will appear here when it is ready.
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {grouped ? (
          <div className="space-y-6">
            {mineCards.length > 0 && (
              <section aria-label={`From this chat, ${mineCards.length}`}>
                <FeedGroupHeading label="From this chat" count={mineCards.length} />
                {renderCards(mineCards)}
              </section>
            )}
            {rest.length > 0 && (
              <section aria-label={`From other chats and automations, ${rest.length}`}>
                <FeedGroupHeading label="From other chats and automations" count={rest.length} />
                {renderCards(rest)}
              </section>
            )}
          </div>
        ) : (
          renderCards(rest)
        )}

        {loadingMore && (
          <div className="flex justify-center py-4">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        )}

        {/* Sentinel element for IntersectionObserver */}
        <div ref={sentinelRef} />

        {!hasMore && items.length > 0 && (
          <div className="text-center type-micro text-muted-foreground py-4">
            End of feed
          </div>
        )}
      </div>

      {overlays}

    </>
  )
}
