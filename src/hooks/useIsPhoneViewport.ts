'use client'

import { useEffect, useState } from 'react'

/**
 * Below Tailwind's `lg` (1024px, the design tokens and component contract) is the phone treatment. Tablet
 * portrait at 768px is deliberately inside it — the desktop split-panes do not
 * fit there either.
 */
export const PHONE_VIEWPORT_QUERY = '(max-width: 1023.98px)'

/**
 * Reports whether the viewport is below the desktop breakpoint.
 *
 * A Tailwind `lg:` prefix only *hides* a subtree; it cannot stop it mounting. Where
 * a component must not mount at phone widths — the Story Studio step wizard and node
 * canvas, the Reels builder, a studio's desktop split-pane — this hook is the split,
 * and it is the only one. Anything that is merely a visual difference should stay a
 * `lg:` class: a JS breakpoint costs a re-render and a flash the CSS does not.
 *
 * Returns `false` (desktop) on the server and on the first client render so the two
 * agree, then the real value after mount — the same `isMounted` guard the dashboard
 * header uses for its nav sheet. A phone therefore renders the desktop branch for
 * one frame; keep that branch cheap, and never put a side effect in it.
 */
export function useIsPhoneViewport(): boolean {
  return useViewport().isPhone
}

/**
 * The same measurement, plus whether it has been taken yet.
 *
 * `isResolved` is false on the server and on the first client render. A gate that must
 * not mount its subtree AT ALL — the Story Studio wizard and node canvas, the Reels
 * builder (R14, R24) — has to wait for it: `isPhone` alone reads `false` for that first
 * render, which is long enough to mount the very component the requirement excludes,
 * fire its data fetch, and pull its chunk over the network.
 *
 * Anything that merely picks a layout should use `useIsPhoneViewport` and hide its
 * desktop branch with `hidden lg:…`, so the correct thing is painted before hydration
 * rather than after it.
 */
export function useViewport(): { isPhone: boolean; isResolved: boolean } {
  const [state, setState] = useState({ isPhone: false, isResolved: false })

  useEffect(() => {
    const mediaQuery = window.matchMedia(PHONE_VIEWPORT_QUERY)
    setState({ isPhone: mediaQuery.matches, isResolved: true })

    const handleChange = (event: MediaQueryListEvent) =>
      setState({ isPhone: event.matches, isResolved: true })
    mediaQuery.addEventListener('change', handleChange)
    return () => mediaQuery.removeEventListener('change', handleChange)
  }, [])

  return state
}
