'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { IN_FLIGHT_RUN_STATUSES, RUN_STATUSES_WITHOUT_A_ROW_YET } from '@/lib/content/graphics-queue-status'

/**
 * Shared `/active-runs` cadence (ENG-622 / ENG-625).
 * Generation is ~2 min — 15s is still ~8 polls while work is moving.
 */
export const ACTIVE_RUNS_POLL_MS = 15_000
/**
 * ENG-848 — while a piece is actually being MADE (`generating`), ask every 5 s. A finishing run is
 * what refetches the feed, so at 15 s the finished piece waited 7.5 s on average for nobody. Queued
 * graphics (`awaiting_image` / `rendering`) drain on the render queue's minute-scale clock and keep
 * the 15 s cadence, as does a hidden tab.
 */
export const ACTIVE_RUNS_FAST_POLL_MS = 5_000

export function activeRunsPollDelayMs(runs: readonly ActiveRun[], tabHidden: boolean): number {
  if (tabHidden) return ACTIVE_RUNS_POLL_MS
  return runs.some((r) => RUN_STATUSES_WITHOUT_A_ROW_YET.has(r.status))
    ? ACTIVE_RUNS_FAST_POLL_MS
    : ACTIVE_RUNS_POLL_MS
}

/** First-load failures retry a few times, then wait for a wake instead of polling idle forever. */
const IDLE_ERROR_RETRIES = 3

export interface ActiveRun {
  id: string
  status: string
  createdAt: string
  conversationId?: string | null
}

function isBusy(runs: ActiveRun[]): boolean {
  return runs.some((r) => r.status && IN_FLIGHT_RUN_STATUSES.has(r.status))
}

/**
 * One workspace-wide `/active-runs` poller.
 *
 * Before ENG-625, ContentFeed ran `setInterval` forever (including idle) and
 * `useInFlightRunWatcher` fetched the same route on its own timer. Idle tabs
 * paid PostgREST on every tick; in-flight tabs paid twice.
 *
 * This hook is the only fetcher:
 *   - one poll on mount
 *   - keep polling only while a snapshot is in flight, or `keepAlive` is true
 *   - stop when idle
 *   - `requestPoll()` resumes (chat start, queued graphic card, retry)
 */
export function useActiveRunsPoller({
  workspaceId,
  keepAlive = false,
  enabled = true,
}: {
  workspaceId: string
  keepAlive?: boolean
  enabled?: boolean
}) {
  const [runs, setRuns] = useState<ActiveRun[] | null>(null)
  const keepAliveRef = useRef(keepAlive)
  keepAliveRef.current = keepAlive

  const cancelledRef = useRef(false)
  const fetchingRef = useRef(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const scheduledRef = useRef(false)
  const lastBusyRef = useRef(false)
  const lastRunsRef = useRef<ActiveRun[]>([])
  const gotSnapshotRef = useRef(false)
  const idleErrorRetriesRef = useRef(0)
  const pollRef = useRef<() => Promise<void>>(async () => {})

  const clearTimer = () => {
    if (timerRef.current !== undefined) {
      clearTimeout(timerRef.current)
      timerRef.current = undefined
    }
    scheduledRef.current = false
  }

  const schedule = useCallback(() => {
    if (cancelledRef.current || scheduledRef.current) return
    scheduledRef.current = true
    timerRef.current = setTimeout(() => {
      scheduledRef.current = false
      timerRef.current = undefined
      void pollRef.current()
    }, activeRunsPollDelayMs(
      lastRunsRef.current,
      typeof document !== 'undefined' && document.visibilityState === 'hidden',
    ))
  }, [])

  useEffect(() => {
    pollRef.current = async () => {
      if (cancelledRef.current || fetchingRef.current) return
      fetchingRef.current = true
      try {
        const res = await fetch(`/api/agent/${workspaceId}/active-runs`)
        if (!res.ok) throw new Error(String(res.status))
        const body = (await res.json()) as { runs?: ActiveRun[] }
        if (cancelledRef.current) return
        const next = body.runs ?? []
        gotSnapshotRef.current = true
        idleErrorRetriesRef.current = 0
        lastBusyRef.current = isBusy(next)
        lastRunsRef.current = next
        setRuns(next)
        if (lastBusyRef.current || keepAliveRef.current) schedule()
      } catch {
        if (cancelledRef.current) return
        if (lastBusyRef.current || keepAliveRef.current) {
          schedule()
          return
        }
        if (!gotSnapshotRef.current && idleErrorRetriesRef.current < IDLE_ERROR_RETRIES) {
          idleErrorRetriesRef.current += 1
          schedule()
        }
      } finally {
        fetchingRef.current = false
      }
    }
  }, [workspaceId, schedule])

  const requestPoll = useCallback(() => {
    if (cancelledRef.current || fetchingRef.current || scheduledRef.current) return
    void pollRef.current()
  }, [])

  useEffect(() => {
    cancelledRef.current = false
    gotSnapshotRef.current = false
    lastBusyRef.current = false
    lastRunsRef.current = []
    idleErrorRetriesRef.current = 0
    setRuns(null)
    if (enabled) void pollRef.current()
    return () => {
      cancelledRef.current = true
      clearTimer()
    }
  }, [workspaceId, enabled])

  useEffect(() => {
    if (enabled && keepAlive) requestPoll()
  }, [enabled, keepAlive, requestPoll])

  return { runs, requestPoll }
}
