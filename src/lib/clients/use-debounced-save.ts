'use client'

import { useEffect, useRef } from 'react'

/**
 * Debounced auto-save hook for client-side draft persistence (SampleStep
 * writing samples, InterviewStep transcript, EditorialGuidelineTranscriptInput).
 * Fires `saver(value)` after the user stops changing `value` for `delayMs`.
 * Skips the first render so we don't re-PUT the server-loaded initial value
 * back to the server on mount.
 *
 * Returns nothing — failures are surfaced via the saver callback itself
 * (which can toast / setError in its own scope). The caller controls how
 * loud or quiet the failure is.
 *
 * Note on stale closures: `saver` is captured via a ref so callers don't
 * need to memoize it. `value` is the only dependency that re-arms the timer.
 *
 * ─── Flush-on-unmount (rel-001 / B4) ───
 *
 * When the component unmounts during the debounce window, the cleanup runs
 * BEFORE the scheduled save fires — without intervention, the AM's typed
 * data is lost. To preserve the latest pending value across navigation we
 * track:
 *
 *   - `lastSavedValueRef` — the most recent value passed to the saver
 *   - `pendingValueRef` — the latest `value` we saw on a non-first render
 *
 * On cleanup we check if the pending value diverges from the last saved
 * value AND there's a pending timer. If so we fire `saver(value)` one
 * final time. We can't `await` it (cleanup is synchronous), so we
 * fire-and-forget via `void saver(value)`. The browser keeps the in-flight
 * fetch alive long enough to land in practice — see
 * https://developer.mozilla.org/en-US/docs/Web/API/Beacon_API for the
 * canonical "I'm leaving the page" primitive (sendBeacon), but it's
 * POST-blob-only and our savers are generic. Best-effort is acceptable
 * here; the next mount re-reads from server state so a missed flush
 * surfaces as the AM seeing slightly stale data, not silent corruption.
 */
export function useDebouncedSave<T>(
  value: T,
  saver: (v: T) => void | Promise<void>,
  delayMs: number = 1000
): void {
  const saverRef = useRef(saver)
  saverRef.current = saver

  const isFirstRender = useRef(true)

  // rel-001: track pending vs last-saved so cleanup can detect divergence
  // without re-running the equality check on each render.
  const pendingValueRef = useRef<T>(value)
  const lastSavedValueRef = useRef<T>(value)
  const hasPendingRef = useRef<boolean>(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false
      // Treat the initial value as "already saved" — skipping the first
      // render is the whole point of this hook. Recording it here keeps
      // the flush-on-unmount check honest for the rest of the lifecycle.
      lastSavedValueRef.current = value
      pendingValueRef.current = value
      return
    }

    pendingValueRef.current = value
    hasPendingRef.current = true

    timerRef.current = setTimeout(() => {
      // Capture the value at fire-time so a fast follow-up keystroke
      // re-arming the next debounce doesn't race with this saver call.
      const fired = pendingValueRef.current
      hasPendingRef.current = false
      lastSavedValueRef.current = fired
      timerRef.current = null
      void saverRef.current(fired)
    }, delayMs)

    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
    }
  }, [value, delayMs])

  // Separate flush-on-unmount effect. Runs ONLY on unmount (empty dep
  // array) — the per-value cleanup above is for clearing the in-flight
  // timer when `value` changes again. If we put the flush in that cleanup
  // it would fire on every keystroke, defeating the debounce.
  useEffect(() => {
    return () => {
      if (
        hasPendingRef.current &&
        !Object.is(pendingValueRef.current, lastSavedValueRef.current)
      ) {
        const fired = pendingValueRef.current
        hasPendingRef.current = false
        lastSavedValueRef.current = fired
        // Fire-and-forget; we cannot await in a synchronous cleanup.
        // Browsers keep the fetch alive briefly after unload/navigation
        // (best-effort — see the JSDoc above).
        void saverRef.current(fired)
      }
    }
    // Empty deps — only fire on the genuine unmount, not on every
    // value/delay change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
}
