'use client'

import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import type { ShotWithMeta } from '@/types/story-studio'
import { STATUS_RANK } from './canvas-types'

// Shared episode render-status engine: owns the shot array, the abort-controlled
// status poll, the single visibility-gated submitter (≤2 active), the monotonic
// merge, and the batch/single render triggers. Both StoryWizard and the canvas
// consume ONE instance (mounted above the Wizard⇄Canvas toggle) so there is
// exactly one poll + one submitter per episode.
//
// Extracted from StoryWizard with zero behavior change. `setShots` is exposed so
// surfaces keep doing their own optimistic shot edits (keyframe/approve/edit/
// delete/storyboard-replace) through the same single state owner — no second
// writer, same React batching as before.

export interface UseEpisodeStatusResult {
  shots: ShotWithMeta[]
  /** For surface-owned optimistic shot edits (keyframe gen/approve, prompt edits, delete, storyboard replace). */
  setShots: Dispatch<SetStateAction<ShotWithMeta[]>>
  hasActiveRenders: boolean
  renderError: string | null
  setRenderError: (e: string | null) => void
  startingBatch: boolean
  /** "Render all": pre-check + queue eligible shots; the poll loop submits them. */
  renderAll: () => Promise<void>
  /** Queue a single shot for render; the poll loop submits it when a slot frees. */
  queueShot: (shotId: string) => void
  /** Force one immediate status poll (e.g. on canvas mount). */
  forcePoll: () => void
}

export function useEpisodeStatus(episodeId: string, initialShots: ShotWithMeta[]): UseEpisodeStatusResult {
  const [shots, setShots] = useState<ShotWithMeta[]>(initialShots)
  const [startingBatch, setStartingBatch] = useState(false)
  const [renderError, setRenderError] = useState<string | null>(null)
  const pollAbortRef = useRef<AbortController | null>(null)
  const forcePollRef = useRef<(() => void) | null>(null)
  const shotsRef = useRef(shots)
  shotsRef.current = shots

  const hasActiveRenders = shots.some(s => s.video_status === 'queued' || s.video_status === 'rendering')

  useEffect(() => {
    if (!hasActiveRenders) return
    if (pollAbortRef.current) return // single loop per episode (Strict-Mode double-mount guard)
    const controller = new AbortController()
    pollAbortRef.current = controller
    let latestApplied = 0
    let requestSeq = 0
    let wake: (() => void) | null = null

    const sleep = (ms: number) => new Promise<void>(resolve => {
      const t = setTimeout(resolve, ms)
      wake = () => { clearTimeout(t); resolve() }
      controller.signal.addEventListener('abort', () => { clearTimeout(t); resolve() }, { once: true })
    })
    // forcePoll just wakes the loop early; safe no-op if mid-fetch
    forcePollRef.current = () => wake?.()

    void (async () => {
      while (!controller.signal.aborted) {
        const current = shotsRef.current
        const queuedShots = current.filter(s => s.video_status === 'queued')
        const renderingCount = current.filter(s => s.video_status === 'rendering').length
        if (queuedShots.length === 0 && renderingCount === 0) break

        if (document.visibilityState === 'visible') {
          // submit the next queued shot when a slot looks free (server re-checks)
          if (queuedShots.length > 0 && renderingCount < 2) {
            const next = queuedShots[0]
            try {
              const res = await fetch(`/api/story-studio/shots/${next.id}/render`, { method: 'POST' })
              if (res.status === 402 || res.status === 500) {
                // terminal for this shot — stop retrying, surface the reason
                const json = await res.json()
                setRenderError(json.error)
                setShots(prev => prev.map(s => (s.id === next.id ? { ...s, video_status: 'none', uiError: json.error } : s)))
              }
              // 202/409/429 all resolve via the status poll below
            } catch { /* next tick retries */ }
          }

          const mySeq = ++requestSeq
          try {
            const res = await fetch(`/api/story-studio/episodes/${episodeId}/status`, { signal: controller.signal })
            if (res.ok && mySeq > latestApplied) {
              latestApplied = mySeq
              const json = await res.json()
              const byId = new Map((json.shots as ShotWithMeta[]).map(s => [s.id, s]))
              // monotonic merge: a shot never moves backwards from a poll
              setShots(prev => prev.map(s => {
                const fresh = byId.get(s.id)
                if (!fresh) return s
                if ((STATUS_RANK[fresh.video_status] ?? 0) < (STATUS_RANK[s.video_status] ?? 0)) return s
                return { ...s, ...fresh, uiError: s.uiError }
              }))
            }
          } catch { /* aborted or transient */ }
        }

        const stillQueued = shotsRef.current.some(s => s.video_status === 'queued')
        await sleep(stillQueued ? 15_000 : 30_000)
      }
      if (pollAbortRef.current === controller) pollAbortRef.current = null
    })()

    return () => {
      controller.abort()
      if (pollAbortRef.current === controller) pollAbortRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasActiveRenders, episodeId])

  const renderAll = useCallback(async () => {
    setStartingBatch(true)
    setRenderError(null)
    try {
      const res = await fetch(`/api/story-studio/episodes/${episodeId}/render`, { method: 'POST' })
      const json = await res.json()
      if (!res.ok) {
        setRenderError(json.error ?? 'Failed to start rendering')
        return
      }
      // reflect queued state immediately; the poll loop takes over
      setShots(prev => prev.map(s =>
        s.keyframe_status === 'approved' && !s.stale && ['none', 'failed'].includes(s.video_status)
          ? { ...s, video_status: 'queued', uiError: undefined }
          : s
      ))
    } catch {
      setRenderError('Network error — please retry')
    } finally {
      setStartingBatch(false)
    }
  }, [episodeId])

  const queueShot = useCallback((shotId: string) => {
    setRenderError(null)
    setShots(prev => prev.map(s => (s.id === shotId ? { ...s, video_status: 'queued', uiError: undefined } : s)))
  }, [])

  const forcePoll = useCallback(() => { forcePollRef.current?.() }, [])

  return {
    shots, setShots, hasActiveRenders,
    renderError, setRenderError, startingBatch,
    renderAll, queueShot, forcePoll,
  }
}
