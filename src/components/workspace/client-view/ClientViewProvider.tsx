'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'

export interface ClientViewContextValue {
  workspaceId: string
  workspaceName: string
  /** Whether this client may approve or request changes on this workspace. */
  canReview: boolean
  /** Re-reads the server shell (waiting badge) after an approve or a request for changes. */
  refreshCounts: () => void
}

const ClientViewContext = createContext<ClientViewContextValue | null>(null)

export function ClientViewProvider({
  workspaceId,
  workspaceName,
  canReview,
  children,
}: {
  workspaceId: string
  workspaceName: string
  canReview: boolean
  children: ReactNode
}) {
  const router = useRouter()
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const refreshCounts = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => router.refresh(), 400)
  }, [router])

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') router.refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      if (timer.current) clearTimeout(timer.current)
    }
  }, [router])

  const value = useMemo(
    () => ({ workspaceId, workspaceName, canReview, refreshCounts }),
    [workspaceId, workspaceName, canReview, refreshCounts],
  )
  return <ClientViewContext.Provider value={value}>{children}</ClientViewContext.Provider>
}

export function useClientView(): ClientViewContextValue {
  const value = useContext(ClientViewContext)
  if (!value) throw new Error('useClientView must be used inside ClientViewProvider')
  return value
}
