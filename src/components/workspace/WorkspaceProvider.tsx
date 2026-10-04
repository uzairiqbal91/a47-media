'use client'

import { createContext, useContext, useState, useCallback, useEffect, useMemo, useRef } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import type { WorkspaceWithRelations, WorkspaceContentStats } from '@/lib/workspace/workspace-types'
import { useActiveRunsPoller, type ActiveRun } from './useActiveRunsPoller'
import { useInFlightRunWatcher } from './useInFlightRunWatcher'

export interface WorkspaceContextValue {
  workspace: WorkspaceWithRelations
  stats: WorkspaceContentStats | null
  /** The current viewer's display name — labels their own optimistic chat bubble (R11). */
  viewerName?: string | null
  /**
   * Is this viewer staff? Resolved once by the workspace layout's `is_staff` RPC.
   *
   * Required rather than optional on purpose: the layout admits a workspace OWNER through the
   * owner-bound RLS fast path, and an owner is frequently not staff. An optional flag reads as
   * `undefined` at any call site that forgets it, which is falsy here but silently unchecked at the
   * type level — a required boolean makes every render site state the answer.
   */
  isStaffViewer: boolean
  /**
   * Is this viewer an external user (allowlist-only)? ENG-885.
   *
   * External users may look at Mission Control. Approve/reject is gated by `canReview`.
   */
  isExternalUser: boolean
  /**
   * Staff, or an external user on an allowlisted workspace. Hide approve/reject when false.
   */
  canReview: boolean
  /** Bumped by the chat when the agent finishes a turn so the feed refetches without a page refresh. */
  feedRefreshKey: number
  bumpFeedRefresh: () => void
  /** True while the agent is producing content — the feed shows a "generating…" placeholder. */
  pendingGeneration: boolean
  setPendingGeneration: (v: boolean) => void
  /**
   * Which conversation the pending generation belongs to (ENG-117 R5). `pendingGeneration` alone is
   * workspace-level, so without this a generation started in chat A painted its placeholder into
   * chat B's freshly-scoped feed — and suppressed B's "No content yet" empty state. A chat-scoped
   * feed renders the placeholder only when this matches its own conversation; the unscoped Content
   * Library shows it regardless (a workspace-wide generation SHOULD be visible there).
   *
   * Null means "not attributable to a conversation": either nothing is pending, or a send from a
   * fresh chat whose row has not been minted yet (re-keyed by the first SSE `status` event).
   */
  pendingGenerationConversationId: string | null
  setPendingGenerationConversationId: (id: string | null) => void
  /** The open chat conversation — the Chat+Feed panel scopes to it; null until one exists. */
  activeConversationId: string | null
  setActiveConversationId: (id: string | null) => void
  /**
   * Pieces awaiting review in this workspace — the number on the phone pill's Feed segment (R3).
   *
   * Read straight from the server's `stats` rather than held as local state that a decision
   * decrements. A local delta has to be reconciled against every later server value, and the
   * reconciliation is wrong in exactly the case that matters: a new piece landing in the window
   * between a decision and the server reflecting it leaves the two numbers equal and the delta
   * still applied, so the badge under-counts and never self-corrects. Refreshing instead costs one
   * round trip after a decision and cannot drift.
   */
  awaitingReviewCount: number
  /**
   * Re-run the server layout so `stats` — and therefore the count above — reflects the database
   * again (KTD3). Call after any action that changes a piece's review status.
   *
   * `router.refresh()` rather than a fetch: `pending_review_count` is read only by the layout's
   * Server Component, through a service client, because `workspace_content_stats` carries
   * owner-only RLS. The two candidate API routes are both staff-gated and 403 for the non-staff
   * workspace owners the layout admits, so a client-side read would return nothing for them.
   */
  refreshWorkspaceStats: () => void
  /**
   * ENG-1002 — a piece asked the chat to open the conversation that made it. Held here, not in a URL
   * param, because the chat panel lives in the layout: it reads this on its next render whether it
   * was already mounted (desktop) or mounts on the chat route afterwards (phone).
   */
  chatOpenRequest: ChatOpenRequest | null
  requestChatOpen: (target: ChatOpenTarget) => void
  /** The panel took the request. Keyed by `nonce` so a newer request is never cleared by an older one. */
  clearChatOpenRequest: (nonce: number) => void
  /**
   * The piece that asked, read (and forgotten) by the feed when its chat changes. The feed closes the
   * open piece whenever the chat beside it changes (ENG-121); a change the open piece itself asked for
   * must leave it open, or "Made in chat" would shut the piece the operator clicked from.
   */
  takeChatOpenOrigin: () => { pieceId: string; conversationId: string } | null
}

/** Which chat to open, and the request in it to scroll to. */
export interface ChatOpenTarget {
  /** The open piece that asked — kept open beside the chat it opens. */
  fromPieceId?: string
  conversationId: string
  title: string
  archived: boolean
  canReply: boolean
  messageId: string | null
}

export interface ChatOpenRequest extends ChatOpenTarget {
  nonce: number
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null)

/**
 * Isolated from WorkspaceContext so a 15s in-flight snapshot does not re-render ChatPanel.
 * ENG-625: one shared `/active-runs` poller; ContentFeed reads snapshots here.
 */
interface ActiveRunsContextValue {
  runs: ActiveRun[] | null
  wakeActiveRuns: () => void
}

const ActiveRunsContext = createContext<ActiveRunsContextValue | null>(null)

/** Trailing-edge debounce on realtime INSERT bumps — a burst of feed-signal inserts
 *  (cron automation cycle) collapses to one feed refetch instead of one per event per tab. */
const LIVE_BUMP_DEBOUNCE_MS = 400

/** How often the awaiting-review count re-reads the server while the tab is visible. */
const AWAITING_REVIEW_POLL_MS = 60_000

/** Trailing edge, matching the realtime bump's own coalescing window. */
const STATS_REFRESH_DEBOUNCE_MS = 400

/**
 * Pending-generation key for work adopted from an in-flight RUN rather than a chat send.
 *
 * `runs` carries no conversation id (see `/api/.../active-runs`), so a generation recovered by
 * `useInFlightRunWatcher` after a reload is genuinely not attributable to any one chat. It must NOT
 * be keyed `null`: ENG-118 lands workspace entry on `conversationId === null`, so a null key
 * collides with a fresh chat through `null === null` and paints an unrelated run's placeholder
 * there — the very cross-conversation leak R5 exists to close.
 *
 * This sentinel equals no conversation id and no fresh chat, so `ContentFeed.showPending` shows it
 * only in the unscoped Content Library — which is also the one feed a run with no conversation can
 * actually deliver into, so the placeholder's "it will appear here" promise stays true.
 *
 * Deferred follow-up: thread real attribution (`agent_tasks.conversation_id`) through the
 * active-runs route, after which a recovered generation can key its own chat.
 */
export const ADOPTED_RUN_GENERATION = '__adopted_run__'

export function WorkspaceProvider({
  workspace,
  stats,
  viewerName,
  isStaffViewer,
  isExternalUser = false,
  canReview = true,
  children,
}: {
  workspace: WorkspaceWithRelations
  stats: WorkspaceContentStats | null
  viewerName?: string | null
  isStaffViewer: boolean
  isExternalUser: boolean
  canReview?: boolean
  children: React.ReactNode
}) {
  const [feedRefreshKey, setFeedRefreshKey] = useState(0)
  const [pendingGeneration, setPendingGeneration] = useState(false)
  const [pendingGenerationConversationId, setPendingGenerationConversationId] = useState<string | null>(null)
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null)
  const [chatOpenRequest, setChatOpenRequest] = useState<ChatOpenRequest | null>(null)
  const chatOpenNonceRef = useRef(0)
  const chatOpenOriginRef = useRef<{ pieceId: string; conversationId: string } | null>(null)
  const requestChatOpen = useCallback((target: ChatOpenTarget) => {
    chatOpenNonceRef.current += 1
    chatOpenOriginRef.current = target.fromPieceId
      ? { pieceId: target.fromPieceId, conversationId: target.conversationId }
      : null
    setChatOpenRequest({ ...target, nonce: chatOpenNonceRef.current })
  }, [])
  const takeChatOpenOrigin = useCallback(() => {
    const origin = chatOpenOriginRef.current
    chatOpenOriginRef.current = null
    return origin
  }, [])
  const clearChatOpenRequest = useCallback((nonce: number) => {
    setChatOpenRequest((current) => (current?.nonce === nonce ? null : current))
  }, [])
  const bumpFeedRefresh = useCallback(() => setFeedRefreshKey((k) => k + 1), [])
  const router = useRouter()
  const pathname = usePathname()
  useEffect(() => {
    if (!isExternalUser) return
    const base = `/w/${workspace.id}`
    const allowed =
      pathname?.startsWith(`${base}/library`) ||
      pathname?.startsWith(`${base}/brand`) ||
      pathname?.startsWith(`${base}/connectors`)
    if (!allowed) {
      router.replace(`${base}/library`)
    }
  }, [isExternalUser, pathname, router, workspace.id])
  /**
   * Coalesced, for the same reason the realtime INSERT bump four lines below is (KTD3).
   *
   * `router.refresh()` re-runs the whole workspace layout — an auth call plus seven Supabase reads
   * — so a burst of triggers (a cron dropping several outputs, or an operator clearing a backlog)
   * fired that load once per trigger. The realtime path had always debounced for exactly this; the
   * review path shipped without it.
   */
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const refreshWorkspaceStats = useCallback(() => {
    if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current)
    refreshTimerRef.current = setTimeout(() => {
      refreshTimerRef.current = null
      router.refresh()
    }, STATS_REFRESH_DEBOUNCE_MS)
  }, [router])
  useEffect(() => () => {
    if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current)
  }, [])
  const supabase = useMemo(() => createClient(), [])
  const workspaceId = workspace.id

  // #348 (R5) + ENG-40 + ENG-619: per-workspace live feed.
  //
  // Subscribe to INSERTs on `content_output_feed_signals` (not `content_outputs`) for THIS
  // workspace so new content appears without a manual refresh — the fourth trigger for
  // ContentFeed's `feedRefreshKey` refetch (alongside chat SSE, useInFlightRunWatcher, manual).
  //
  // ENG-619 moved Realtime off `content_outputs` because every UPDATE on that table
  // (video_progress, stitch_heartbeat, settlement, review) was decoded by the WAL reader even
  // though this channel has always been INSERT-only. The beacon table is written once per
  // content_outputs INSERT and carries only id/workspace/run — never the content jsonb.
  //
  // Delivery boundary: browser realtime runs as `authenticated`, so Supabase evaluates
  // `content_output_feed_signals_select` PER EVENT (mirrors content_outputs_select_own /
  // ENG-40: is_staff / workspace-owner / run-owner). A colleague's or cron automation's INSERT
  // still reaches an authorized staff co-viewer; the refetch goes through the actor-client feed
  // route. No leak: the policy fails closed for non-members even against a forged filter.
  useEffect(() => {
    // Coalesce a burst of INSERTs (one cron cycle can land several automation outputs at once)
    // into ONE feed refetch — a raw per-event bump refetches page 1 per event per open tab.
    // Trailing edge, so a lone event still lands in well under a second.
    let bumpTimer: ReturnType<typeof setTimeout> | null = null
    const scheduleFeedBump = () => {
      if (bumpTimer) clearTimeout(bumpTimer)
      bumpTimer = setTimeout(bumpFeedRefresh, LIVE_BUMP_DEBOUNCE_MS)
    }

    const channel = supabase
      .channel(`content:${workspaceId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'content_output_feed_signals',
          filter: `client_workspace_id=eq.${workspaceId}`,
        },
        scheduleFeedBump,
      )
      .subscribe()

    const { data: authSub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'TOKEN_REFRESHED' && session?.access_token) {
        supabase.realtime.setAuth(session.access_token)
      } else if (event === 'SIGNED_OUT') {
        supabase.removeChannel(channel)
      }
    })

    return () => {
      if (bumpTimer) clearTimeout(bumpTimer)
      supabase.removeChannel(channel)
      authSub.subscription.unsubscribe()
    }
  }, [supabase, workspaceId, bumpFeedRefresh])

  // Pick up a generation that was already running when this page loaded — a
  // reload mid-run kills the chat's SSE stream, which is otherwise the ONLY
  // thing that ever refreshes the feed. Lives here so both the Chat+Feed tab
  // and the Content Library tab recover; it no-ops when nothing is in flight.
  //
  // The watcher gets a setter that moves BOTH halves of the pending pair together. Handing it the
  // bare `setPendingGeneration` is what let the halves drift: it flipped the boolean while the id
  // stayed at its `null` initial value, which — since ENG-118 lands entry on a null conversation —
  // matched a fresh chat via `null === null` and painted an unrelated run's placeholder into it.
  // Keying it to ADOPTED_RUN_GENERATION instead matches no chat at all (see that constant).
  //
  // The CLEAR arm is claim-checked, and that matters: the watcher gives up when its adopted run
  // finishes, which can happen while the operator has since started a real chat generation. An
  // unconditional clear would then yank a live chat's placeholder down mid-generation. It only
  // clears what it owns.
  //
  // The claim is read from a ref, not from `pendingGenerationConversationId` state, on purpose:
  // putting that state in the deps changes this callback's identity, and it sits in
  // `useInFlightRunWatcher`'s effect dependency array — so the effect would tear down and re-adopt,
  // double-toasting and double-watching the same run.
  const pendingIdRef = useRef<string | null>(null)
  const setPendingGenerationConversationIdTracked = useCallback((id: string | null) => {
    pendingIdRef.current = id
    setPendingGenerationConversationId(id)
  }, [])
  const adoptRunGeneration = useCallback((v: boolean) => {
    if (!v && pendingIdRef.current !== ADOPTED_RUN_GENERATION) return
    setPendingGeneration(v)
    pendingIdRef.current = v ? ADOPTED_RUN_GENERATION : null
    setPendingGenerationConversationId(pendingIdRef.current)
  }, [])

  // ─── Keeping the awaiting-review count honest (R4) ───
  //
  // Three signals already bump `feedRefreshKey` — the chat's SSE turn end, the debounced realtime
  // content_output_feed_signals INSERT (ENG-619), and useInFlightRunWatcher's adoption. All three
  // mean WORK ARRIVED. None of them observes a DECISION: the realtime subscription is INSERT-only
  // by deliberate design (see the channel above) and a review is an UPDATE. So arrivals are covered
  // here, the viewer's own decisions are covered by ContentFeed calling refreshWorkspaceStats
  // directly, and what is left — a decision taken in another tab, by a colleague, or on desktop —
  // is covered by the interval below. That interval is the MECHANISM for those, not a backstop;
  // deleting it as redundant would leave the count wrong until the next arrival.
  useEffect(() => {
    if (feedRefreshKey === 0) return
    refreshWorkspaceStats()
  }, [feedRefreshKey, refreshWorkspaceStats])

  useEffect(() => {
    // Paused while the tab is hidden, and refreshed once on return. The release's own success walk
    // is "send an instruction, put the phone down, come back" — polling a backgrounded tab spends
    // the operator's battery to keep a number nobody is looking at correct, and the one refresh on
    // return is what they actually need.
    let timer: ReturnType<typeof setInterval> | null = null
    const start = () => {
      if (timer) return
      timer = setInterval(refreshWorkspaceStats, AWAITING_REVIEW_POLL_MS)
    }
    const stop = () => {
      if (!timer) return
      clearInterval(timer)
      timer = null
    }
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        refreshWorkspaceStats()
        start()
      } else {
        stop()
      }
    }
    if (document.visibilityState === 'visible') start()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [refreshWorkspaceStats])

  const { runs: activeRuns, requestPoll: wakeActiveRuns } = useActiveRunsPoller({
    workspaceId: workspace.id,
    keepAlive: pendingGeneration,
  })
  const activeRunsValue = useMemo(
    () => ({ runs: activeRuns, wakeActiveRuns }),
    [activeRuns, wakeActiveRuns],
  )

  useInFlightRunWatcher({
    runs: activeRuns,
    onGenerationLanded: bumpFeedRefresh,
    setPendingGeneration: adoptRunGeneration,
  })

  return (
    <WorkspaceContext.Provider
      value={{
        workspace,
        stats,
        viewerName,
        isStaffViewer,
        isExternalUser,
        canReview,
        feedRefreshKey,
        bumpFeedRefresh,
        pendingGeneration,
        setPendingGeneration,
        pendingGenerationConversationId,
        // The tracked wrapper, so `pendingIdRef` sees the chat panel's writes too — the claim check
        // in `adoptRunGeneration` is only correct if the ref reflects EVERY write to the pair.
        setPendingGenerationConversationId: setPendingGenerationConversationIdTracked,
        activeConversationId,
        setActiveConversationId,
        awaitingReviewCount: stats?.pending_review_count ?? 0,
        refreshWorkspaceStats,
        chatOpenRequest,
        requestChatOpen,
        clearChatOpenRequest,
        takeChatOpenOrigin,
      }}
    >
      <ActiveRunsContext.Provider value={activeRunsValue}>{children}</ActiveRunsContext.Provider>
    </WorkspaceContext.Provider>
  )
}

export function useWorkspace() {
  const ctx = useContext(WorkspaceContext)
  if (!ctx) {
    throw new Error('useWorkspace must be used within a WorkspaceProvider')
  }
  return ctx
}

/**
 * The workspace context, or null outside a provider. For a component that also renders standalone
 * (the piece screen's tests mount it bare) and only needs the context for an optional affordance.
 */
export function useOptionalWorkspace(): WorkspaceContextValue | null {
  return useContext(WorkspaceContext)
}

export function useActiveRuns() {
  const ctx = useContext(ActiveRunsContext)
  if (!ctx) {
    throw new Error('useActiveRuns must be used within a WorkspaceProvider')
  }
  return ctx
}
