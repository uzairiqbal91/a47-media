'use client'

import { createContext, useContext, useState, useCallback, useEffect, useMemo, useRef } from 'react'
import { createClient } from '@/lib/supabase/client'
import type { WorkspaceWithRelations, WorkspaceContentStats } from '@/lib/workspace/workspace-types'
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
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null)

/** Trailing-edge debounce on realtime INSERT bumps — a burst of content_outputs inserts
 *  (cron automation cycle) collapses to one feed refetch instead of one per event per tab. */
const LIVE_BUMP_DEBOUNCE_MS = 400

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
  children,
}: {
  workspace: WorkspaceWithRelations
  stats: WorkspaceContentStats | null
  viewerName?: string | null
  isStaffViewer: boolean
  children: React.ReactNode
}) {
  const [feedRefreshKey, setFeedRefreshKey] = useState(0)
  const [pendingGeneration, setPendingGeneration] = useState(false)
  const [pendingGenerationConversationId, setPendingGenerationConversationId] = useState<string | null>(null)
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null)
  const bumpFeedRefresh = useCallback(() => setFeedRefreshKey((k) => k + 1), [])
  const supabase = useMemo(() => createClient(), [])
  const workspaceId = workspace.id

  // #348 (R5) + ENG-40: per-workspace live feed. Subscribe to INSERTs on content_outputs for
  // THIS workspace so new content appears without a manual refresh — the fourth trigger for
  // ContentFeed's `feedRefreshKey` refetch (alongside chat SSE, useInFlightRunWatcher, manual).
  //
  // INSERT-only on purpose: it avoids the video_progress heartbeat UPDATE firehose and re-shipping
  // the large `content` jsonb. Delivery boundary: browser realtime runs as `authenticated`, so
  // Supabase evaluates `content_outputs_select_own` PER EVENT. Since migration
  // 20260722_content_outputs_select_workspace_staff_arm (ENG-40, the formerly-deferred "Option B")
  // that policy carries the resolver predicate — is_staff / workspace-owner / run-owner — so a
  // colleague's or a cron automation's INSERT IS delivered to an authorized staff co-viewer, and
  // the refetch (via the actor-client feed route) returns it. In an environment where that
  // migration is not yet applied this degrades gracefully to own-rows-only. No leak: the policy
  // fails closed for non-members even against a forged filter (pinned in rls-smoke.test.ts).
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
          table: 'content_outputs',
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

  useInFlightRunWatcher({
    workspaceId: workspace.id,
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
      }}
    >
      {children}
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
