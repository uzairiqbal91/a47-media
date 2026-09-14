'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { applyPreviewPatch, createPreviewSessionState } from '@/lib/mission-control/preview/state'
import { createPreviewClientChat, PreviewClientSnapshotSchema, type PreviewChatIssue, type PreviewClientChat, type PreviewClientQuota, type PreviewClientSnapshot, type PreviewSessionUpdate } from '@/lib/mission-control/preview/client-chat'
import { PREVIEW_SEED_VERSION, type PreviewClientSlug, type PreviewSessionPatch, type PreviewSessionState } from '@/lib/mission-control/preview/types'

interface PreviewSessionContextValue {
  state: PreviewSessionState
  revision: number
  quota: PreviewClientQuota | null
  chatEnabled: boolean
  issue: PreviewChatIssue
  activeClient: PreviewClientSlug | null
  commitPatch: (patch: PreviewSessionPatch) => Promise<void>
  applySessionUpdate: (update: PreviewSessionUpdate) => Promise<void>
  reconcile: () => Promise<void>
  chatFor: (slug: PreviewClientSlug) => PreviewClientChat
  reset: () => void
}

const PreviewSessionContext = createContext<PreviewSessionContextValue | null>(null)
const sessionsUrl = '/api/mission-control/preview/sessions'

export function PreviewSessionProvider({ children, initialStartedAt }: { children: React.ReactNode; initialStartedAt: string }) {
  const [state, setState] = useState(() => createPreviewSessionState(new Date(initialStartedAt)))
  const [revision, setRevision] = useState(0)
  const [quota, setQuota] = useState<PreviewClientQuota | null>(null)
  const [chatEnabled, setChatEnabled] = useState(false)
  const [issue, setIssue] = useState<PreviewChatIssue>(null)
  const [activeClient, setActiveClient] = useState<PreviewClientSlug | null>(null)
  const snapshot = useRef<PreviewClientSnapshot | null>(null)
  const localOnly = useRef(false)
  const mounted = useRef(false)
  const bootstrap = useRef<Promise<void> | null>(null)
  const mutationQueue = useRef(Promise.resolve())
  const reconcileRequest = useRef<Promise<void> | null>(null)
  const chats = useRef(new Map<PreviewClientSlug, PreviewClientChat>())

  const disableServer = useCallback((reason: PreviewChatIssue = 'unavailable') => {
    localOnly.current = true
    if (mounted.current) { setChatEnabled(false); setIssue(reason) }
  }, [])

  const applySnapshot = useCallback((next: PreviewClientSnapshot) => {
    if (!mounted.current || localOnly.current) return
    if (snapshot.current && (next.sessionId !== snapshot.current.sessionId || next.revision < snapshot.current.revision)) return
    snapshot.current = next
    setState(next.state)
    setRevision(next.revision)
    setQuota(next.quota)
    setChatEnabled(next.chatEnabled)
    if (!next.chatEnabled) setIssue('unavailable')
  }, [])

  const readSnapshot = useCallback(async (response: Response) => {
    const body = await response.json()
    if (!response.ok || body.seedVersion !== PREVIEW_SEED_VERSION) {
      const expired = body.code === 'PREVIEW_SESSION_UNAVAILABLE' || body.code === 'PREVIEW_SESSION_RESET_REQUIRED' || (response.ok && body.seedVersion !== PREVIEW_SEED_VERSION)
      disableServer(expired ? 'expired' : 'unavailable')
      throw new Error('Preview session unavailable')
    }
    const next = PreviewClientSnapshotSchema.parse(body)
    if (Date.parse(next.expiresAt) <= Date.now()) { disableServer('expired'); throw new Error('Preview session expired') }
    applySnapshot(next)
  }, [applySnapshot, disableServer])

  const reconcile = useCallback((): Promise<void> => {
    if (!mounted.current || localOnly.current || !snapshot.current) return Promise.resolve()
    if (reconcileRequest.current) return reconcileRequest.current
    reconcileRequest.current = (async () => {
      try { await readSnapshot(await fetch(`${sessionsUrl}/${snapshot.current!.sessionId}`, { method: 'GET', cache: 'no-store' })) }
      catch { if (!localOnly.current) disableServer() }
      finally { reconcileRequest.current = null }
    })()
    return reconcileRequest.current
  }, [readSnapshot, disableServer])

  useEffect(() => {
    mounted.current = true
    // Strict Mode replays effects within a mount; the session belongs to the provider, not the effect.
    bootstrap.current ??= (async () => {
      try { await readSnapshot(await fetch(sessionsUrl, { method: 'POST', cache: 'no-store' })) }
      catch { if (!localOnly.current) disableServer() }
    })()
    return () => {
      mounted.current = false
      for (const runtime of chats.current.values()) void runtime.stop()
    }
  }, [readSnapshot, disableServer])

  const commitPatch = useCallback((patch: PreviewSessionPatch) => {
    const mutationId = crypto.randomUUID()
    const operation = mutationQueue.current.then(async () => {
      await bootstrap.current
      if (!mounted.current) return
      if (localOnly.current || !snapshot.current) { setState(current => applyPreviewPatch(current, patch)); return }
      try {
        await readSnapshot(await fetch(`${sessionsUrl}/${snapshot.current.sessionId}`, {
          method: 'PATCH', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ mutationId, expectedRevision: snapshot.current.revision, patch }),
        }))
      } catch { if (!localOnly.current) disableServer() }
    })
    mutationQueue.current = operation.catch(() => {})
    return operation
  }, [readSnapshot, disableServer])

  const applySessionUpdate = useCallback(async (update: PreviewSessionUpdate) => {
    if (!snapshot.current || update.revision <= snapshot.current.revision) return
    // Tool patches are audit receipts, including replays. Only the canonical snapshot owns state.
    await reconcile()
    if (!localOnly.current && snapshot.current && update.revision > snapshot.current.revision) await reconcile()
  }, [reconcile])

  const chatFor = useCallback((slug: PreviewClientSlug) => {
    let runtime = chats.current.get(slug)
    if (!runtime) {
      if (!snapshot.current) throw new Error('Preview session is not ready')
      runtime = createPreviewClientChat({
        sessionId: snapshot.current.sessionId, clientSlug: slug,
        reconcile: async () => {
          // A read started during streaming cannot confirm a tool result committed at the end.
          await reconcileRequest.current
          await reconcile()
        },
        onQuota: next => { if (mounted.current) setQuota(next) },
        onActive: active => { if (mounted.current) setActiveClient(active ? slug : null) },
        onIssue: next => {
          if (!mounted.current || localOnly.current) return
          if (next === 'expired' || next === 'unavailable') setChatEnabled(false)
          setIssue(current => next === 'interrupted' && current ? current : next)
        },
      })
      chats.current.set(slug, runtime)
    }
    return runtime
  }, [reconcile, disableServer])

  const reset = useCallback(() => { void commitPatch({ type: 'session.reset' }) }, [commitPatch])
  const value = useMemo(() => ({ state, revision, quota, chatEnabled, issue, activeClient, commitPatch, applySessionUpdate, reconcile, chatFor, reset }), [state, revision, quota, chatEnabled, issue, activeClient, commitPatch, applySessionUpdate, reconcile, chatFor, reset])
  return <PreviewSessionContext.Provider value={value}>{children}</PreviewSessionContext.Provider>
}

export function usePreviewSession(): PreviewSessionContextValue {
  const context = useContext(PreviewSessionContext)
  if (!context) throw new Error('usePreviewSession must be used within PreviewSessionProvider')
  return context
}
