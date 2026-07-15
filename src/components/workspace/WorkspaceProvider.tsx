'use client'

import { createContext, useContext, useState, useCallback } from 'react'
import type { WorkspaceWithRelations, WorkspaceContentStats } from '@/lib/workspace/workspace-types'

export interface WorkspaceContextValue {
  workspace: WorkspaceWithRelations
  stats: WorkspaceContentStats | null
  /** Bumped by the chat when the agent finishes a turn so the feed refetches without a page refresh. */
  feedRefreshKey: number
  bumpFeedRefresh: () => void
  /** True while the agent is producing content — the feed shows a "generating…" placeholder. */
  pendingGeneration: boolean
  setPendingGeneration: (v: boolean) => void
  /** The open chat conversation — the Chat+Feed panel scopes to it; null until one exists. */
  activeConversationId: string | null
  setActiveConversationId: (id: string | null) => void
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null)

export function WorkspaceProvider({
  workspace,
  stats,
  children,
}: {
  workspace: WorkspaceWithRelations
  stats: WorkspaceContentStats | null
  children: React.ReactNode
}) {
  const [feedRefreshKey, setFeedRefreshKey] = useState(0)
  const [pendingGeneration, setPendingGeneration] = useState(false)
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null)
  const bumpFeedRefresh = useCallback(() => setFeedRefreshKey((k) => k + 1), [])

  return (
    <WorkspaceContext.Provider
      value={{
        workspace,
        stats,
        feedRefreshKey,
        bumpFeedRefresh,
        pendingGeneration,
        setPendingGeneration,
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
