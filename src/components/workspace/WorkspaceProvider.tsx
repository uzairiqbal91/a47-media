'use client'

import { createContext, useContext } from 'react'
import type { WorkspaceWithRelations, WorkspaceContentStats } from '@/lib/workspace/workspace-types'

export interface WorkspaceContextValue {
  workspace: WorkspaceWithRelations
  stats: WorkspaceContentStats | null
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
  return (
    <WorkspaceContext.Provider value={{ workspace, stats }}>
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
