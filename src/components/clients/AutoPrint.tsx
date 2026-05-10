'use client'

import { useEffect } from 'react'

/**
 * Tiny client component that calls `window.print()` once on mount.
 *
 * Used by the print routes when `?print=1` is in the URL — so the Download
 * button in U10/U11 opens the route in a new tab and the browser print
 * dialog fires immediately, with no extra click. The 200ms delay gives
 * `<GuideRenderer>` + `remark-gfm` time to finish rendering tables /
 * blockquotes before the print snapshot is taken.
 */
export function AutoPrint() {
  useEffect(() => {
    const t = setTimeout(() => {
      // Guard against `window.print` being undefined in jsdom — tests stub it.
      if (typeof window !== 'undefined' && typeof window.print === 'function') {
        window.print()
      }
    }, 200)
    return () => clearTimeout(t)
  }, [])
  return null
}
