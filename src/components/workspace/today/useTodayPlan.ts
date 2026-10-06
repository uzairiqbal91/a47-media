'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

import { isRefreshing } from '@/lib/editorial/refresh-state'
import type { TodayView } from '@/lib/editorial/today-view'

import { TODAY_DATE_PARAM } from './today-date-param'

/**
 * ENG-533 (ENG-529 U3) — the Today page's one read, and the poll that keeps it honest.
 *
 * ─── Why it polls at all ───
 *
 * Everything on this card is moved by something that is not the browser: the morning run writes it,
 * the 11:00 sweep confirms it, the execution sweep makes each piece, the publish sweep posts it. A
 * client who leaves the tab open through 11:00 would otherwise be looking at a card that says
 * "approve by 11:00" an hour after the day was decided — and would tap Confirm and get a 409 for
 * something that is not their mistake.
 *
 * ─── Why it stops ───
 *
 * Only while the day can still move: `proposed`, `confirmed` and `executing`. A completed, empty,
 * failed or cancelled day is finished, and polling it spends a client's battery to re-fetch a
 * sentence that cannot change.
 *
 * ─── visibilitychange ───
 *
 * Copied from `WorkspaceProvider.tsx:237-266`, including the refresh on RETURN. The success walk
 * for this product is "open the card, answer it, put the phone down" — polling a backgrounded tab
 * keeps a screen nobody is looking at correct, and the one fetch on return is what they need.
 *
 * ─── The overlap guard ───
 *
 * `isFetchingRef` plus a queued flag, `NotificationBell`'s shape. A slow response on a phone
 * connection under a 15s interval otherwise stacks requests, and the LAST one to arrive wins —
 * which on this card can mean a stale `proposed` overwriting a fresh `confirmed` and re-enabling a
 * Confirm button for a day that is already locked.
 */

/** Fifteen seconds, the brief's number: fast enough to catch an 11:00 sweep, slow enough on 4G. */
export const TODAY_POLL_MS = 15_000

/** Plan statuses in which something can still change without anyone touching this browser. */
const LIVE_STATUSES = new Set(['proposed', 'confirmed', 'executing'])

export interface UseTodayPlanResult {
  view: TodayView | null
  loading: boolean
  /** The sentence to show when the read itself failed — distinct from a card with nothing on it. */
  error: string | null
  refresh: () => Promise<void>
}

export function useTodayPlan(workspaceId: string, date: string | null): UseTodayPlanResult {
  const [view, setView] = useState<TodayView | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const isFetchingRef = useRef(false)
  const queuedRef = useRef(false)
  const abortRef = useRef<AbortController | null>(null)
  const mountedRef = useRef(true)
  // The poll's own view of "is this day still moving", read from a ref so the interval effect does
  // not tear down and rebuild every time a status changes. An interval recreated on each response
  // drifts its own phase and can fire twice in one window.
  const liveRef = useRef(false)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      abortRef.current?.abort()
    }
  }, [])

  const refresh = useCallback(async () => {
    if (isFetchingRef.current) {
      queuedRef.current = true
      return
    }
    isFetchingRef.current = true
    const controller = new AbortController()
    abortRef.current = controller

    try {
      const query = date ? `?${TODAY_DATE_PARAM}=${encodeURIComponent(date)}` : ''
      const res = await fetch(`/api/w/${workspaceId}/today${query}`, { signal: controller.signal })
      if (controller.signal.aborted || !mountedRef.current) return

      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        setError(body.error || 'Could not load today’s card.')
        return
      }
      const data = (await res.json()) as TodayView
      if (!mountedRef.current) return
      setError(null)
      setView(data)
      // ENG-1072 — a refresh running on any card (a completed one included) is something changing.
      liveRef.current = Boolean(
        data.today && (LIVE_STATUSES.has(data.today.plan.status) || isRefreshing(data.today.plan, new Date())),
      )
    } catch (err) {
      if ((err as Error).name === 'AbortError') return
      if (mountedRef.current) setError('Could not reach the server. Check your connection.')
    } finally {
      if (abortRef.current === controller) abortRef.current = null
      isFetchingRef.current = false
      if (mountedRef.current) setLoading(false)
      if (queuedRef.current && !controller.signal.aborted) {
        queuedRef.current = false
        void refresh()
      }
    }
  }, [workspaceId, date])

  // A new workspace or a new date is a NEW question. Clearing the view rather than leaving the old
  // one under a spinner stops yesterday's picks being briefly answerable as if they were today's.
  useEffect(() => {
    setLoading(true)
    setView(null)
    liveRef.current = false
    void refresh()
  }, [refresh])

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null

    const tick = () => {
      if (!liveRef.current) return
      void refresh()
    }
    const start = () => {
      if (timer) return
      timer = setInterval(tick, TODAY_POLL_MS)
    }
    const stop = () => {
      if (!timer) return
      clearInterval(timer)
      timer = null
    }
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        // The refresh on RETURN is the point: whatever happened while the tab was hidden — an 11:00
        // sweep, a piece publishing — is on screen before the client reads a word of it.
        void refresh()
        start()
      } else {
        stop()
      }
    }

    if (document.visibilityState === 'visible') start()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [refresh])

  return { view, loading, error, refresh }
}
