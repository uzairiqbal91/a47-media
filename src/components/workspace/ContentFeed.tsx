'use client'

import { useState, useCallback, useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { useWorkspace } from './WorkspaceProvider'
import { ContentFeedItem, type FeedItem } from './ContentFeedItem'
import { ContentDetailPanel } from './ContentDetailPanel'
import { RejectDialog } from './RejectDialog'
import { PublishDialog } from './PublishDialog'
import { Loader2 } from 'lucide-react'
import { IN_FLIGHT_RUN_STATUSES, RUN_STATUSES_WITHOUT_A_ROW_YET } from '@/lib/content/graphics-queue-status'

interface ContentFeedProps {
  statusFilter: string
  formatFilter: string
  /** Feed triage (U14/R21): 'all' | 'automation'. Defaults to 'all' when omitted. */
  sourceFilter?: string
  /**
   * When provided (even as null), the feed is scoped to one chat conversation — the Chat+Feed panel
   * passes the active conversation; a null value shows an empty feed (no conversation yet). Omit the
   * prop entirely (Content Library tab) to show ALL workspace content.
   */
  conversationId?: string | null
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

export function ContentFeed({ statusFilter, formatFilter, sourceFilter, conversationId, viewMode = 'list' }: ContentFeedProps) {
  const { workspace, feedRefreshKey, bumpFeedRefresh, pendingGeneration, pendingGenerationConversationId } =
    useWorkspace()
  // Cadence for the workspace-wide in-flight poll. Matches `useInFlightRunWatcher`'s: generation is
  // ~2 minutes, so this is a couple of dozen polls and not a busy loop.
  const ACTIVE_RUN_POLL_MS = 5000
  const scoped = conversationId !== undefined
  const [items, setItems] = useState<FeedItem[]>([])
  // #399: regulated workspaces decide content through the compliance gate — the review route 403s
  // Approve/Reject, so hide those buttons feed-wide. One value for the whole (workspace-scoped) feed.
  const [regulated, setRegulated] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [actioningId, setActioningId] = useState<string | null>(null)
  const [rejectingId, setRejectingId] = useState<string | null>(null)
  const [publishingId, setPublishingId] = useState<string | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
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

  const fetchFeed = useCallback(
    async (cursor?: string) => {
      // Chat-scoped feed with no conversation started yet → nothing to show.
      if (scoped && !conversationId) {
        return { items: [] as FeedItem[], nextCursor: null, hasMore: false, regulated: false }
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
      return res.json() as Promise<{ items: FeedItem[]; nextCursor: string | null; hasMore: boolean; regulated?: boolean }>
    },
    [workspace.id, statusFilter, formatFilter, sourceFilter, scoped, conversationId]
  )

  // Latest fetchFeed for the bump effect, which intentionally does NOT depend on it (below).
  const fetchFeedRef = useRef(fetchFeed)
  useEffect(() => {
    fetchFeedRef.current = fetchFeed
  }, [fetchFeed])

  // Initial load + reload on filter change
  useEffect(() => {
    let cancelled = false
    const gen = ++fetchGeneration.current
    paginatedRef.current = false
    setLoading(true)

    fetchFeed()
      .then((data) => {
        if (cancelled || gen !== fetchGeneration.current) return
        setItems(data.items)
        setNextCursor(data.nextCursor)
        setHasMore(data.hasMore)
        setRegulated(data.regulated ?? false)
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

  // Refetch from the top when the chat signals it finished a turn (feedRefreshKey bump), so
  // agent-generated content appears without a manual page refresh. Skips the initial 0.
  // Deps are [feedRefreshKey] ONLY — a filter change is served by the initial-load effect
  // above; depending on fetchFeed would double-fetch every filter change and let this effect
  // claim the newer generation over the filter's own fetch. The latest fetchFeed is read
  // from the ref instead.
  useEffect(() => {
    if (feedRefreshKey === 0) return
    let cancelled = false
    const gen = ++fetchGeneration.current
    fetchFeedRef.current()
      .then((data) => {
        if (cancelled || gen !== fetchGeneration.current) return
        if (paginatedRef.current) {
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
          setItems((prev) => [...data.items, ...prev.filter((i) => !pageOneIds.has(i.id))])
        } else {
          setItems(data.items)
          setNextCursor(data.nextCursor)
          setHasMore(data.hasMore)
        }
        setRegulated(data.regulated ?? false)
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
  }, [feedRefreshKey])

  // ENG-121 — close the opened piece whenever the SCOPED conversation changes. `openId` short-circuits
  // the whole render below (the `if (openId)` early return), so without this a New Chat or a
  // history-dropdown switch left the previous conversation's piece painted over an already-empty feed.
  //
  // Deps are [conversationId] ONLY, and `feedRefreshKey` is deliberately ABSENT — that omission IS the
  // R4 guarantee: a colleague's or a cron's INSERT bumps the refresh key many times a session, and each
  // bump must leave a reader's open detail exactly where it was. Adding the key here "for consistency"
  // silently turns every live arrival into a panel that slams shut (the R4 test fails if you do).
  //
  // In the Content Library tab the prop is omitted entirely, so `conversationId` is `undefined` and
  // never changes: this fires once at mount against an already-null `openId` — a no-op (R3).
  useEffect(() => {
    setOpenId(null)
  }, [conversationId])

  const loadMore = useCallback(async () => {
    if (!nextCursor || loadingMore) return
    const gen = fetchGeneration.current
    setLoadingMore(true)
    try {
      const data = await fetchFeed(nextCursor)
      // A reset (filter change / refresh bump) started while this append was in flight —
      // its fresh page 1 owns the list now; appending our stale page would duplicate items.
      if (gen !== fetchGeneration.current) return
      setItems((prev) => [...prev, ...data.items])
      setNextCursor(data.nextCursor)
      setHasMore(data.hasMore)
      paginatedRef.current = true
    } catch {
      toast.error('Failed to load more items')
    } finally {
      setLoadingMore(false)
    }
  }, [nextCursor, loadingMore, fetchFeed])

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
  const applyReviewResult = useCallback((id: string, reviewStatus: string, rejectionReason?: string) => {
    setItems((prev) =>
      prev.map((item) =>
        item.id === id
          ? {
              ...item,
              reviewStatus,
              reviewedAt: new Date().toISOString(),
              ...(rejectionReason === undefined ? {} : { rejectionReason }),
            }
          : item,
      ),
    )
  }, [])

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
        toast.success('Content approved')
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

  const handlePublish = useCallback((id: string) => {
    setPublishingId(id)
  }, [])

  /**
   * ENG-179 R7/R11 — put a failed graphic back on the queue.
   *
   * The card flips to "queued" optimistically so the operator sees their click land; the actual
   * render happens on the next cron tick. Exactly-once is the SERVER's CAS on `failed`, not this
   * guard — the local per-id lock only stops the second HTTP request from a double-click.
   */
  //
  // Keyed by item id, NOT a single id: with one shared value, retrying card A disabled card B's
  // button too, and a click on B while A was in flight returned silently — the operator pressed a
  // live-looking button and nothing happened, with no error to explain it. Two failed graphics in one
  // feed is an ordinary situation (a provider outage fails every render in the window).
  // The LOCK is the ref and the rendered disabled-state is the set. They are separate on purpose: a
  // state updater is not guaranteed to run synchronously, so reading "was it already in flight?" out
  // of one would let a fast double-click through — which is the single thing this guard exists to
  // stop. The ref answers that question in the same tick as the click.
  const retryingGraphicIdsRef = useRef<Set<string>>(new Set())
  const [retryingGraphicIds, setRetryingGraphicIds] = useState<ReadonlySet<string>>(new Set())
  const handleRetryGraphic = useCallback(
    async (id: string) => {
      if (retryingGraphicIdsRef.current.has(id)) return
      retryingGraphicIdsRef.current.add(id)
      setRetryingGraphicIds(new Set(retryingGraphicIdsRef.current))
      try {
        const res = await fetch(`/api/content-feed/${id}/retry-graphic`, { method: 'POST' })
        const data = (await res.json().catch(() => ({}))) as { requeued?: boolean; error?: string }
        if (!res.ok) {
          toast.error(data.error || 'Could not retry that graphic')
          return
        }
        setItems((prev) =>
          prev.map((item) =>
            item.id === id ? { ...item, graphicStatus: 'pending', graphicError: null } : item,
          ),
        )
        toast.success(data.requeued ? 'Retrying the image — it will appear here shortly.' : 'That graphic is already queued.')
      } catch {
        toast.error('Could not retry that graphic')
      } finally {
        retryingGraphicIdsRef.current.delete(id)
        setRetryingGraphicIds(new Set(retryingGraphicIdsRef.current))
      }
    },
    [],
  )

  const handleRejectConfirm = useCallback(
    async (reason: string) => {
      if (!rejectingId) return
      const id = rejectingId
      setRejectingId(null)
      setActioningId(id)

      try {
        const res = await fetch(`/api/content-feed/${id}/review`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'reject', rejection_reason: reason }),
        })
        if (!res.ok) {
          const data = await res.json()
          toast.error(data.error || 'Failed to reject')
          return
        }
        applyReviewResult(id, 'rejected', reason)
        toast.success('Content rejected')
      } catch {
        toast.error('Failed to reject')
      } finally {
        setActioningId(null)
      }
    },
    [rejectingId, applyReviewResult]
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
   * `/api/agent/{id}/active-runs` already exists (`useInFlightRunWatcher` polls it to recover a
   * stream lost to a reload) and answers exactly this question, workspace-wide and independent of
   * any stream. Polling it here is also what makes a COUNT possible rather than a single anonymous
   * "creating…" line: the operator asked to know HOW MANY pieces are in the pipeline.
   *
   * Chat-scoped feeds keep their own conversation-scoped placeholder and do NOT poll — a workspace
   * run started elsewhere is not this chat's business, which is the R5 leak that scoping fixed.
   */
  const [activeRunCount, setActiveRunCount] = useState(0)
  // The in-flight run ids the last poll saw. A ref, not state: it is read and written inside the
  // poll and must not restart the interval when it changes.
  const trackedRunIdsRef = useRef<Set<string>>(new Set())
  useEffect(() => {
    // ENG-179 R12/R13 — the chat-scoped feed polls too, and FILTERS on the run's conversation.
    //
    // It used to derive in-flight state from `pendingGeneration` alone, which is this tab's own SSE
    // stream. Reload during a render and the stream dies with the old document: the library still
    // showed the work and the chat feed showed nothing, so the two surfaces disagreed about whether
    // anything was happening. Both now read the server.
    //
    // Filtering is the fix, NOT widening the scope. ENG-117 R5 scoped this feed because a generation
    // in chat A painted a placeholder into chat B and suppressed B's empty state; `conversationId`
    // on the active-runs response restores one source of truth without reopening that leak.
    // A fresh scope watches fresh runs. Carrying the previous conversation's ids across a switch
    // made the first poll see them "finished" — they are simply not this conversation's — and fire a
    // refetch for work that had not landed.
    trackedRunIdsRef.current = new Set()
    if (scoped && !conversationId) {
      setActiveRunCount(0)
      return
    }
    let cancelled = false
    // `setInterval` fires on a fixed cadence regardless of whether the previous request has returned,
    // so two polls overlap whenever one is slower than ACTIVE_RUN_POLL_MS — and then the response
    // that LANDS last wins, not the one that was REQUESTED last. A slow poll resolving after a fast
    // newer one would restore a stale count and put skeletons back under finished work. The sibling
    // `useInFlightRunWatcher` avoids this structurally with a self-rescheduling timeout chain; this
    // one keeps the interval and orders explicitly, which is equivalent for a read-only counter.
    let latest = 0
    const poll = async () => {
      const seq = ++latest
      try {
        const res = await fetch(`/api/agent/${workspace.id}/active-runs`)
        if (!res.ok) return
        const body = (await res.json()) as {
          runs?: { id: string; status?: string; conversationId?: string | null }[]
        }
        if (seq !== latest) return // a newer poll was issued while this one was in flight
        // FILTER BY STATUS. The endpoint deliberately returns every run inside its freshness window
        // "whatever their status", so the watcher can see a run FINISH. Counting them all told the
        // operator four pieces were generating when three chats had already completed — a count that
        // is wrong in the alarming direction. Only genuinely in-flight statuses belong in a spinner.
        const mine = (body.runs ?? []).filter(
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
        // queued-graphic statuses, because the transition out of them is what this poll watches for.
        const trackedIds = new Set(mine.filter((r) => r.status && IN_FLIGHT_RUN_STATUSES.has(r.status)).map((r) => r.id))

        if (!cancelled && seq === latest) {
          setActiveRunCount(withoutARowYet.length)

          // A run we were tracking is no longer in flight → its content changed on the server, so
          // refetch the list.
          //
          // Without this the card's own promise was false. The graphics queue only ever UPDATEs the
          // existing `content_outputs` row, and the workspace realtime channel subscribes to INSERT
          // only (WorkspaceProvider — deliberately, to dodge an UPDATE firehose), so nothing
          // observed the picture landing: the card sat on "Image queued — it will appear here when
          // it is rendered" until an unrelated event or a reload happened to refresh the feed.
          const previouslyTracked = trackedRunIdsRef.current
          const finished = Array.from(previouslyTracked).some((id) => !trackedIds.has(id))
          trackedRunIdsRef.current = trackedIds
          if (finished) bumpFeedRefresh()
        }
      } catch {
        // Transient. Leave the last known count rather than flashing the skeletons away — a blip
        // should not make in-flight work look finished.
      }
    }
    void poll()
    const timer = setInterval(poll, ACTIVE_RUN_POLL_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
    // `feedRefreshKey` is deliberately NOT a dependency. It changes on every realtime INSERT and
    // every completed turn, and each change would tear down the interval and fire an immediate
    // poll — measured 2026-07-26 as a request every 2-3 seconds instead of every 5. The interval
    // already re-reads the server on its own cadence; a refresh signal is not new information to it.
  }, [scoped, conversationId, workspace.id, bumpFeedRefresh])

  /**
   * One skeleton per piece in flight.
   *
   * `showPending` is this tab's optimistic stream signal — it paints instantly, before any run row
   * exists — and `activeRunCount` is the server's answer, which survives a reload. Taking the MAX of
   * the two on both surfaces (ENG-179 R12) is what makes them agree: the optimistic flag covers the
   * first seconds, the server covers everything after, and neither can clear the other's placeholder.
   */
  const skeletonCount = Math.max(activeRunCount, showPending ? 1 : 0)

  // Inline click-to-view: a selected card opens the piece wholesale in its own container, right here
  // in the feed area — no navigation to a separate library/history route.
  if (openId) {
    return (
      <ContentDetailPanel
        contentOutputId={openId}
        onClose={() => setOpenId(null)}
        onReviewChanged={applyReviewResult}
        // The rejection REASON dialog already exists, and it lives in the feed branch below — so a
        // reject from inside the panel closes the panel and opens that dialog rather than growing a
        // second reason-collection surface with its own copy of the same rules.
        onRequestReject={(id) => {
          setOpenId(null)
          setRejectingId(id)
        }}
      />
    )
  }

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    )
  }

  if (items.length === 0 && skeletonCount === 0) {
    return (
      <div className="flex-1 flex items-center justify-center p-8">
        <div className="text-center max-w-[280px]">
          <div className="text-4xl mb-4">📋</div>
          <h4 className="font-display font-semibold text-base mb-2">
            No content yet
          </h4>
          <p className="text-xs text-muted-foreground leading-relaxed">
            Content generated by the agent or automations will appear here for review.
          </p>
        </div>
      </div>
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
                className="bg-card rounded-2xl border border-black/10 p-4 flex gap-4 items-center"
              >
                <div className="w-20 h-20 rounded-lg flex-shrink-0 bg-muted flex items-center justify-center">
                  <Loader2 className="h-5 w-5 animate-spin text-primary" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="font-display font-semibold text-sm mb-1">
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

        <div
          className={
            viewMode === 'grid'
              ? 'grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3'
              : 'space-y-3'
          }
        >
          {items.map((item) => (
            <ContentFeedItem
              key={item.id}
              item={item}
              workspaceId={workspace.id}
              regulated={regulated}
              onApprove={handleApprove}
              onReject={handleReject}
              onPublish={handlePublish}
              onOpen={setOpenId}
              isActioning={actioningId === item.id}
              variant={viewMode}
              onRetryGraphic={handleRetryGraphic}
              isRetryingGraphic={retryingGraphicIds.has(item.id)}
            />
          ))}
        </div>

        {loadingMore && (
          <div className="flex justify-center py-4">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        )}

        {/* Sentinel element for IntersectionObserver */}
        <div ref={sentinelRef} />

        {!hasMore && items.length > 0 && (
          <div className="text-center text-[11px] text-muted-foreground py-4">
            End of feed
          </div>
        )}
      </div>

      <RejectDialog
        open={!!rejectingId}
        onOpenChange={(open) => !open && setRejectingId(null)}
        onConfirm={handleRejectConfirm}
      />

      {publishingId && (
        <PublishDialog
          open={!!publishingId}
          onOpenChange={(open) => !open && setPublishingId(null)}
          contentOutputId={publishingId}
          workspaceId={workspace.id}
          onPublished={() => {
            setItems((prev) =>
              prev.map((item) =>
                item.id === publishingId
                  ? { ...item, reviewStatus: 'published' }
                  : item
              )
            )
            setPublishingId(null)
          }}
        />
      )}
    </>
  )
}
