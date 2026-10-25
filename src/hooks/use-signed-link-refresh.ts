'use client'

import { useEffect, useMemo, useRef, useState } from 'react'

import { signedLinksRefreshAtMs } from '@/lib/storage/keep-signed-links'

/** The soonest a refetch may follow the previous attempt; doubles while attempts change nothing. */
const MIN_GAP_MS = 30_000
const MAX_GAP_MS = 10 * 60_000

/**
 * ENG-588 — a screen whose picture links are signed for an hour must fetch again before they die,
 * or a tab left open shows broken pictures. Calls `refresh` five seconds after the soonest link in
 * `payload` enters its last five minutes (the kept-link window then takes the fresh link), and on
 * return to the tab or window when that moment has passed (a background tab's timers are throttled).
 *
 * Only one refresh runs at a time, and the next waits at least 30 s after the previous one began,
 * doubling (to 10 minutes) while refreshes bring no newer links — a failed refetch is retried, a
 * link that cannot be renewed does not cause a refetch storm. `refresh` may return a promise; the
 * hook re-arms when it settles. `skewMs` is the browser clock minus the server's (the token's `exp`
 * is server time); 0 when unknown.
 */
export function useSignedLinkRefresh(
  payload: unknown,
  refresh: () => unknown,
  skewMs: () => number = () => 0,
): void {
  const refreshRef = useRef(refresh)
  const skewRef = useRef(skewMs)
  useEffect(() => {
    refreshRef.current = refresh
    skewRef.current = skewMs
  })
  // Links already dead when the payload arrived are stale stored ones a refetch cannot renew.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const refreshAt = useMemo(() => signedLinksRefreshAtMs(payload, Date.now() - skewRef.current()), [payload])

  const [attempts, setAttempts] = useState(0)
  const inFlight = useRef(false)
  const lastAttemptAt = useRef(Number.NEGATIVE_INFINITY)
  const fruitless = useRef(0)
  const armedFor = useRef<number | null>(null)

  useEffect(() => {
    if (armedFor.current !== refreshAt) {
      armedFor.current = refreshAt
      fruitless.current = 0
    }
    if (refreshAt === null) return
    const gap = Math.min(MIN_GAP_MS * 2 ** Math.max(0, fruitless.current - 1), MAX_GAP_MS)
    const dueAt = () => Math.max(refreshAt + skewRef.current(), lastAttemptAt.current + gap)
    const run = () => {
      if (inFlight.current || Date.now() < dueAt()) return
      inFlight.current = true
      lastAttemptAt.current = Date.now()
      fruitless.current += 1
      Promise.resolve()
        .then(() => refreshRef.current())
        .catch(() => undefined)
        .finally(() => {
          inFlight.current = false
          setAttempts((n) => n + 1)
        })
    }
    const timer = setTimeout(run, Math.max(MIN_GAP_MS, dueAt() - Date.now()))
    const onReturn = () => {
      if (document.visibilityState === 'visible') run()
    }
    document.addEventListener('visibilitychange', onReturn)
    window.addEventListener('focus', onReturn)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onReturn)
      window.removeEventListener('focus', onReturn)
    }
  }, [refreshAt, attempts])
}
