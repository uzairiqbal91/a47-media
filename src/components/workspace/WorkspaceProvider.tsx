'use client'

import { createContext, useContext, useState, useCallback, useEffect, useMemo } from 'react'
import { createClient } from '@/lib/supabase/client'
import type { WorkspaceWithRelations, WorkspaceContentStats } from '@/lib/workspace/workspace-types'
import { useInFlightRunWatcher } from './useInFlightRunWatcher'

export interface WorkspaceContextValue {
  workspace: WorkspaceWithRelations
  stats: WorkspaceContentStats | null
  /** The current viewer's display name — labels their own optimistic chat bubble (R11). */
  viewerName?: string | null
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

export function WorkspaceProvider({
  workspace,
  stats,
  viewerName,
  children,
}: {
  workspace: WorkspaceWithRelations
  stats: WorkspaceContentStats | null
  viewerName?: string | null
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
  useInFlightRunWatcher({
    workspaceId: workspace.id,
    onGenerationLanded: bumpFeedRefresh,
    setPendingGeneration,
  })

  return (
    <WorkspaceContext.Provider
      value={{
        workspace,
        stats,
        viewerName,
        feedRefreshKey,
        bumpFeedRefresh,
        pendingGeneration,
        setPendingGeneration,
        pendingGenerationConversationId,
        setPendingGenerationConversationId,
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
