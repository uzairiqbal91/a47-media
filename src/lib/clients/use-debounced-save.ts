'use client'

import { useEffect, useRef } from 'react'

/**
 * Debounced auto-save hook for client-side draft persistence (SampleStep
 * writing samples, InterviewStep transcript). Fires `saver(value)` after the
 * user stops changing `value` for `delayMs`. Skips the first render so we
 * don't re-PUT the server-loaded initial value back to the server on mount.
 *
 * Returns nothing — failures are surfaced via the saver callback itself
 * (which can toast / setError in its own scope). The caller controls how
 * loud or quiet the failure is.
 *
 * Note on stale closures: `saver` is captured via a ref so callers don't
 * need to memoize it. `value` is the only dependency that re-arms the timer.
 */
export function useDebouncedSave<T>(
  value: T,
  saver: (v: T) => void | Promise<void>,
  delayMs: number = 1000
): void {
  const saverRef = useRef(saver)
  saverRef.current = saver

  const isFirstRender = useRef(true)

  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false
      return
    }
    const t = setTimeout(() => {
      void saverRef.current(value)
    }, delayMs)
    return () => clearTimeout(t)
  }, [value, delayMs])
}
