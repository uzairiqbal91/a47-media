'use client'

import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { toast } from 'sonner'
import type { ShotWithMeta, StoryReferenceAsset, ShotTransition } from '@/types/story-studio'
import type { StoryRenderModel } from './model-routing'

// Canvas node actions — thin wrappers over the same M1 routes the wizard uses,
// with the uniform error contract (402 = insufficient credits / terminal,
// 409 = changed-elsewhere, 5xx = failed). Kept separate from the wizard so the
// verified M1 component is untouched; the API routes remain the single source
// of behavioral truth. (A future cleanup can unify wizard + canvas onto this.)

interface Deps {
  episodeId: string
  setShots: Dispatch<SetStateAction<ShotWithMeta[]>>
  setReferences: Dispatch<SetStateAction<StoryReferenceAsset[]>>
  queueShot: (shotId: string, model?: StoryRenderModel) => void
}

export interface StoryActions {
  busyIds: Set<string>
  generateReference: (referenceId: string) => Promise<void>
  editReferenceDescription: (referenceId: string, description: string) => void
  editShotPrompt: (shotId: string, field: 'imagePrompt' | 'videoPrompt', value: string) => void
  editShotDuration: (shotId: string, durationSec: number) => void
  setContinuityAnchor: (shotId: string, value: boolean) => void
  setTransition: (shotId: string, value: ShotTransition) => void
  setMotionBoard: (shotId: string, url: string | null) => void
  generateKeyframe: (shotId: string) => Promise<void>
  approveKeyframe: (shotId: string) => Promise<void>
  generateEndKeyframe: (shotId: string) => Promise<void>
  approveEndKeyframe: (shotId: string) => Promise<void>
  renderShot: (shotId: string, model?: StoryRenderModel) => void
}

const DEBOUNCE_MS = 800

export function useStoryActions({ episodeId, setShots, setReferences, queueShot }: Deps): StoryActions {
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set())
  const fieldTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())

  // Clear pending field-debounce timers on unmount so a trailing PATCH doesn't
  // fire after the surface is gone (Wizard⇄Canvas toggle remounts this hook).
  useEffect(() => {
    const timers = fieldTimers.current
    return () => { for (const t of timers.values()) clearTimeout(t) }
  }, [])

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
      if (json.affectedShots > 0) {
        const n = json.affectedShots
        toast.warning(
          `${n} shot${n === 1 ? '' : 's'} use this reference — now marked "outdated". Regenerate their keyframes to apply the new image.`,
          // Persistent until dismissed (regen is slow → easy to miss). Deduped per reference.
          { duration: Infinity, closeButton: true, id: `ref-stale-${referenceId}` },
        )
      }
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

  // Edit a shot prompt (image/video) — optimistic, debounced PATCH. Editing the
  // image prompt invalidates an existing keyframe server-side (keyframe_status →
  // 'none'); we merge the route's returned shot so that resets reflect in the UI.
  const editShotPrompt = useCallback((shotId: string, field: 'imagePrompt' | 'videoPrompt', value: string) => {
    const col = field === 'imagePrompt' ? 'image_prompt' : 'video_prompt'
    setShots(prev => prev.map(s => (s.id === shotId ? { ...s, [col]: value } : s)))
    const key = `shot:${shotId}:${field}`
    const existing = fieldTimers.current.get(key)
    if (existing) clearTimeout(existing)
    fieldTimers.current.set(key, setTimeout(async () => {
      // skip the round-trip if the field was cleared (route requires min(1))
      if (!value.trim()) return
      try {
        const res = await fetch(`/api/story-studio/shots/${shotId}`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ [field]: value }),
        })
        const json = await res.json().catch(() => ({}))
        if (res.ok && json.shot) setShots(prev => prev.map(s => (s.id === shotId ? { ...s, ...json.shot } : s)))
      } catch { /* optimistic value stays; next edit retries */ }
    }, DEBOUNCE_MS))
  }, [setShots])

  const editShotDuration = useCallback((shotId: string, durationSec: number) => {
    setShots(prev => prev.map(s => (s.id === shotId ? { ...s, duration_sec: durationSec } : s)))
    const key = `shot:${shotId}:duration`
    const existing = fieldTimers.current.get(key)
    if (existing) clearTimeout(existing)
    fieldTimers.current.set(key, setTimeout(() => {
      void fetch(`/api/story-studio/shots/${shotId}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ durationSec }),
      })
    }, DEBOUNCE_MS))
  }, [setShots])

  // per-shot continuity override — immediate optimistic PATCH. Affects the NEXT
  // keyframe generation only, so no keyframe reset here.
  const setContinuityAnchor = useCallback((shotId: string, value: boolean) => {
    setShots(prev => prev.map(s => (s.id === shotId ? { ...s, continuity_anchor: value } : s)))
    void fetch(`/api/story-studio/shots/${shotId}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ continuityAnchor: value }),
    })
  }, [setShots])

  // per-shot transition (how it follows the previous shot) — optimistic PATCH.
  const setTransition = useCallback((shotId: string, value: ShotTransition) => {
    setShots(prev => prev.map(s => (s.id === shotId ? { ...s, transition: value } : s)))
    void fetch(`/api/story-studio/shots/${shotId}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transition: value }),
    })
  }, [setShots])

  // reflect a motion-board generate/remove into shared shot state so the node
  // face + inspector update live (the board itself is generated by MotionBoard).
  const setMotionBoard = useCallback((shotId: string, url: string | null) => {
    setShots(prev => prev.map(s => (s.id === shotId ? { ...s, motion_board_url: url } : s)))
  }, [setShots])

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

  // ending keyframe (match_cut, Phase 3) — same contract as the opening keyframe
  const generateEndKeyframe = useCallback(async (shotId: string) => {
    setBusy(shotId, true)
    setShots(prev => prev.map(s => (s.id === shotId ? { ...s, uiError: undefined } : s)))
    try {
      const res = await fetch(`/api/story-studio/shots/${shotId}/end-keyframe`, { method: 'POST' })
      const json = await res.json()
      if (!res.ok) {
        setShots(prev => prev.map(s => (s.id === shotId ? { ...s, end_keyframe_status: 'failed', uiError: json.error } : s)))
        return
      }
      setShots(prev => prev.map(s => (s.id === shotId ? { ...s, ...json.shot, uiError: undefined } : s)))
    } catch {
      setShots(prev => prev.map(s => (s.id === shotId ? { ...s, uiError: 'Network error — retry' } : s)))
    } finally {
      setBusy(shotId, false)
    }
  }, [setBusy, setShots])

  const approveEndKeyframe = useCallback(async (shotId: string) => {
    setBusy(shotId, true)
    try {
      const res = await fetch(`/api/story-studio/shots/${shotId}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ approveEndKeyframe: true }),
      })
      const json = await res.json()
      setShots(prev => prev.map(s => (s.id === shotId ? (res.ok ? { ...s, ...json.shot } : { ...s, uiError: json.error }) : s)))
    } finally {
      setBusy(shotId, false)
    }
  }, [setBusy, setShots])

  const renderShot = useCallback((shotId: string, model?: StoryRenderModel) => { queueShot(shotId, model) }, [queueShot])

  return { busyIds, generateReference, editReferenceDescription, editShotPrompt, editShotDuration, setContinuityAnchor, setTransition, setMotionBoard, generateKeyframe, approveKeyframe, generateEndKeyframe, approveEndKeyframe, renderShot }
}
