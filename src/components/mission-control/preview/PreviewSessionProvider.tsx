'use client'

import { createContext, useCallback, useContext, useMemo, useReducer } from 'react'
import { applyPreviewPatch, createPreviewSessionState } from '@/lib/mission-control/preview/state'
import type { PreviewSessionPatch, PreviewSessionState } from '@/lib/mission-control/preview/types'

interface PreviewSessionContextValue {
  state: PreviewSessionState
  commitPatch: (patch: PreviewSessionPatch) => Promise<void>
  reset: () => void
}

const PreviewSessionContext = createContext<PreviewSessionContextValue | null>(null)

export function PreviewSessionProvider({ children, initialStartedAt }: { children: React.ReactNode; initialStartedAt: string }) {
  const [state, dispatch] = useReducer(applyPreviewPatch, initialStartedAt, (clock) => createPreviewSessionState(new Date(clock)))
  const commitPatch = useCallback(async (patch: PreviewSessionPatch) => { dispatch(patch) }, [])
  const reset = useCallback(() => dispatch({ type: 'session.reset' }), [])
  const value = useMemo(() => ({ state, commitPatch, reset }), [state, commitPatch, reset])
  return <PreviewSessionContext.Provider value={value}>{children}</PreviewSessionContext.Provider>
}

export function usePreviewSession(): PreviewSessionContextValue {
  const context = useContext(PreviewSessionContext)
  if (!context) throw new Error('usePreviewSession must be used within PreviewSessionProvider')
  return context
}
