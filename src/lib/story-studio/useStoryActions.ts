'use client'

import { useCallback, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import type { ShotWithMeta, StoryReferenceAsset } from '@/types/story-studio'

// Canvas node actions — thin wrappers over the same M1 routes the wizard uses,
// with the uniform error contract (402 = insufficient credits / terminal,
// 409 = changed-elsewhere, 5xx = failed). Kept separate from the wizard so the
// verified M1 component is untouched; the API routes remain the single source
// of behavioral truth. (A future cleanup can unify wizard + canvas onto this.)

interface Deps {
  episodeId: string
  setShots: Dispatch<SetStateAction<ShotWithMeta[]>>
  setReferences: Dispatch<SetStateAction<StoryReferenceAsset[]>>
  queueShot: (shotId: string) => void
}

export interface StoryActions {
  busyIds: Set<string>
  generateReference: (referenceId: string) => Promise<void>
  editReferenceDescription: (referenceId: string, description: string) => void
  generateKeyframe: (shotId: string) => Promise<void>
  approveKeyframe: (shotId: string) => Promise<void>
  renderShot: (shotId: string) => void
}

const DEBOUNCE_MS = 800

export function useStoryActions({ episodeId, setShots, setReferences, queueShot }: Deps): StoryActions {
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set())
  const fieldTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())

  const setBusy = useCallback((id: string, busy: boolean) => {
    setBusyIds(prev => {
      const next = new Set(prev)
      if (busy) next.add(id); else next.delete(id)
      return next
    })
  }, [])

  const generateReference = useCallback(async (referenceId: string) => {
    setBusy(referenceId, true)
    setReferences(prev => prev.map(r => (r.id === referenceId ? { ...r, status: 'generating' } : r)))
    try {
      const res = await fetch(`/api/story-studio/references/${referenceId}`, { method: 'POST' })
      const json = await res.json()
      if (!res.ok) {
        setReferences(prev => prev.map(r => (r.id === referenceId ? { ...r, status: 'failed' } : r)))
        return
      }
      setReferences(prev => prev.map(r => (r.id === referenceId ? json.reference : r)))
    } catch {
      setReferences(prev => prev.map(r => (r.id === referenceId ? { ...r, status: 'failed' } : r)))
    } finally {
      setBusy(referenceId, false)
    }
  }, [setBusy, setReferences])

  const editReferenceDescription = useCallback((referenceId: string, description: string) => {
    setReferences(prev => prev.map(r => (r.id === referenceId ? { ...r, description } : r)))
    const key = `ref:${referenceId}`
    const existing = fieldTimers.current.get(key)
    if (existing) clearTimeout(existing)
    fieldTimers.current.set(key, setTimeout(() => {
      void fetch(`/api/story-studio/references/${referenceId}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description }),
      })
    }, DEBOUNCE_MS))
  }, [setReferences])

  const generateKeyframe = useCallback(async (shotId: string) => {
    setBusy(shotId, true)
    setShots(prev => prev.map(s => (s.id === shotId ? { ...s, uiError: undefined } : s)))
    try {
      const res = await fetch(`/api/story-studio/shots/${shotId}/keyframe`, { method: 'POST' })
      const json = await res.json()
      if (!res.ok) {
        setShots(prev => prev.map(s => (s.id === shotId ? { ...s, keyframe_status: 'failed', uiError: json.error } : s)))
        return
      }
      setShots(prev => prev.map(s => (s.id === shotId ? { ...s, ...json.shot, uiError: undefined } : s)))
    } catch {
      setShots(prev => prev.map(s => (s.id === shotId ? { ...s, uiError: 'Network error — retry' } : s)))
    } finally {
      setBusy(shotId, false)
    }
  }, [setBusy, setShots])

  const approveKeyframe = useCallback(async (shotId: string) => {
    setBusy(shotId, true)
    try {
      const res = await fetch(`/api/story-studio/shots/${shotId}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ approveKeyframe: true }),
      })
      const json = await res.json()
      setShots(prev => prev.map(s => (s.id === shotId ? (res.ok ? { ...s, ...json.shot } : { ...s, uiError: json.error }) : s)))
    } finally {
      setBusy(shotId, false)
    }
  }, [setBusy, setShots])

  const renderShot = useCallback((shotId: string) => { queueShot(shotId) }, [queueShot])

  return { busyIds, generateReference, editReferenceDescription, generateKeyframe, approveKeyframe, renderShot }
}
