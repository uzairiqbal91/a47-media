'use client'

import { useEffect, useState } from 'react'

/**
 * ENG-1142 (b) — the current time, but only after mount (null on the server and the first client
 * render), refreshed every minute. Time-dependent copy ("Resets in 3 days", "Tue 14 Oct, 3:00 pm")
 * reads this so the server (UTC) and the browser (the reader's zone, e.g. UTC+8) render the same
 * HTML and React never sees a hydration mismatch.
 */
export function useMountedNow(intervalMs = 60_000): number | null {
  const [now, setNow] = useState<number | null>(null)
  useEffect(() => {
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(timer)
  }, [intervalMs])
  return now
}
