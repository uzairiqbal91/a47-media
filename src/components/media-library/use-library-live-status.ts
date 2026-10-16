'use client'

/**
 * ENG-1307 · Keeps generating Library items live without a reload. While any are on the page, check them every
 * 10 s (30 s once they are 10 min old), skip while the tab is hidden, and leave an item alone after 30 min or
 * at a finished status. Results merge in place: no skeleton, and title and favourite stay as they are.
 * Videos use GET /api/v1/ai-videos/{id}; images and voiceovers share GET /api/media-library/status.
 * ENG-1308: failed items stay hidden in the Library, so one found failed leaves the page and `onFailed` announces it.
 */

import { useEffect, useMemo, useRef, type Dispatch, type SetStateAction } from 'react'
import type { MediaLibraryItem } from '@/lib/media-library/types'
import type { MediaStatusEntry } from '@/lib/media-library/load-status'
import { LIVE_STATUS_STOP_MS, liveStatusDelayMs } from '@/lib/studio/generation-estimate'

type LiveUpdate = MediaStatusEntry & { errorMessage?: string | null; creditsCharged?: number | null }

export const LIBRARY_GENERATING = new Set(['pending', 'processing', 'downloading'])

/** Items a live check can settle: AI Avatar, story narration, reel voiceover and audio studio rows have no route. */
function checkable(item: MediaLibraryItem, now: number): boolean {
  if (!LIBRARY_GENERATING.has(item.status)) return false
  if (now - Date.parse(item.createdAt) > LIVE_STATUS_STOP_MS) return false
  if (item.type === 'video') return item.model !== 'AI Avatar'
  if (item.type === 'voice') return item.key === `voice:${item.id}` && (!item.audioSourceKind || item.audioSourceKind === 'voiceover')
  return true
}

const STATUS_CHUNK = 50 // route refuses more than this; one oversized request would fail every image and voiceover

async function checkVideo(item: MediaLibraryItem, signal: AbortSignal, signedOut: { current: boolean }): Promise<LiveUpdate | null> {
  const response = await fetch(`/api/v1/ai-videos/${encodeURIComponent(item.id)}`, { signal })
  if (response.status === 401) { signedOut.current = true; return null }
  if (!response.ok) return null
  const row = await response.json() as {
    status?: string
    video_url?: string | null
    duration_sec?: number | null
    credits_refunded?: boolean
    error_message?: string | null
    credit_cost?: number | null
  }
  if (typeof row.status !== 'string') return null
  return {
    key: item.key,
    status: row.status,
    mediaUrl: row.video_url ?? null,
    durationSeconds: row.duration_sec ?? null,
    refunded: row.credits_refunded === true,
    errorMessage: typeof row.error_message === 'string' ? row.error_message : null,
    creditsCharged: typeof row.credit_cost === 'number' ? row.credit_cost : null,
  }
}

async function checkOthers(items: MediaLibraryItem[], signal: AbortSignal, signedOut: { current: boolean }): Promise<MediaStatusEntry[]> {
  const keys = items.map(item => item.key)
  const chunks: string[][] = []
  for (let index = 0; index < keys.length; index += STATUS_CHUNK) chunks.push(keys.slice(index, index + STATUS_CHUNK))
  const groups = await Promise.all(chunks.map(async chunk => {
    const response = await fetch(`/api/media-library/status?keys=${encodeURIComponent(chunk.join(','))}`, { signal })
    if (response.status === 401) { signedOut.current = true; return [] }
    if (!response.ok) return []
    const body = await response.json() as { items?: MediaStatusEntry[] }
    return body.items ?? []
  }))
  return groups.flat()
}

export function useLibraryLiveStatus(items: MediaLibraryItem[], setItems: Dispatch<SetStateAction<MediaLibraryItem[]>>, onFailed?: (item: MediaLibraryItem) => void) {
  const itemsRef = useRef(items)
  itemsRef.current = items
  const onFailedRef = useRef(onFailed)
  onFailedRef.current = onFailed
  // Restart the loop only when the set of generating items changes, not on every merge.
  const liveKeys = useMemo(() => items.filter(item => LIBRARY_GENERATING.has(item.status)).map(item => item.key).join(','), [items])

  useEffect(() => {
    if (!liveKeys) return
    const controller = new AbortController()
    const signedOut = { current: false }
    let timer: ReturnType<typeof setTimeout> | null = null
    let running = false

    const schedule = () => {
      const now = Date.now()
      const live = itemsRef.current.filter(item => checkable(item, now))
      if (live.length === 0 || controller.signal.aborted) return
      const youngest = Math.min(...live.map(item => now - Date.parse(item.createdAt)))
      timer = setTimeout(() => void check(), liveStatusDelayMs(youngest))
    }

    const check = async () => {
      timer = null
      if (running || document.visibilityState === 'hidden') return
      running = true
      const live = itemsRef.current.filter(item => checkable(item, Date.now()))
      try {
        const results = await Promise.all([
          ...live.filter(item => item.type === 'video').map(item => checkVideo(item, controller.signal, signedOut).catch(() => null)),
          checkOthers(live.filter(item => item.type !== 'video'), controller.signal, signedOut).catch(() => []),
        ])
        if (controller.signal.aborted || signedOut.current) return
        const updates = new Map(results.flat().filter((entry): entry is LiveUpdate => Boolean(entry)).map(entry => [entry.key, entry]))
        if (updates.size === 0) return
        const failed = itemsRef.current.filter(item => updates.get(item.key)?.status === 'failed')
        setItems(current => current.flatMap(item => {
          const update = updates.get(item.key)
          if (!update) return [item]
          if (update.status === 'failed') return []
          return [{ ...item, status: update.status, mediaUrl: update.mediaUrl ?? item.mediaUrl, durationSeconds: update.durationSeconds ?? item.durationSeconds, refunded: update.refunded }]
        }))
        for (const item of failed) {
          const update = updates.get(item.key)!
          onFailedRef.current?.({
            ...item,
            status: 'failed',
            refunded: update.refunded,
            errorMessage: update.errorMessage ?? item.errorMessage,
            creditsCharged: update.creditsCharged ?? item.creditsCharged,
          })
        }
      } finally {
        running = false
        if (!controller.signal.aborted && !signedOut.current) schedule()
      }
    }

    const onVisibility = () => {
      if (document.visibilityState !== 'visible' || timer || running) return
      void check()
    }
    document.addEventListener('visibilitychange', onVisibility)
    schedule()
    return () => {
      controller.abort()
      if (timer) clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [liveKeys, setItems])
}
