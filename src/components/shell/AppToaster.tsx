import type React from 'react'
import { Toaster } from 'sonner'

/**
 * The toaster, configured once for every shell that has a bottom tab bar.
 *
 * Three shells need the identical seven props and each of them is load-bearing in a way that is
 * invisible from the call site — which is exactly why they were drifting as three hand-copies:
 *
 *  - `style={{ zIndex: 60 }}` and not a class: `sonner` hardcodes `999999999` in its own stylesheet
 *    (the toaster owns the `z-[60]` rung), and no class can beat that specificity.
 *  - `offset` AND `mobileOffset` both point at ONE variable: `sonner` switches between the two props
 *    at 600px, but the phone treatment runs to 1023px, so a value in only one of them leaves a
 *    768px tablet's toasts under the tab bar. The stylesheet re-declares
 *    `--toaster-offset-bottom` at the real breakpoint instead.
 *
 * A shell without a bottom bar does not need this and should keep its own plain `<Toaster>`.
 *
 * Look: the Figma Toast (88:1132), styled in globals.css under `.theme-a47 .theme-creator
 * [data-sonner-toast]` (ENG-1714). No `richColors`: status shows in the icon, not a filled background.
 */
export function AppToaster() {
  return (
    <Toaster
      position="bottom-right"
      closeButton
      // `--width`: sonner sets its own inline, so the Figma width (480, Toast 88:1132) has to be inline too.
      style={{ zIndex: 60, '--width': '480px' } as React.CSSProperties}
      offset={{ bottom: 'var(--toaster-offset-bottom)' }}
      mobileOffset={{ bottom: 'var(--toaster-offset-bottom)' }}
    />
  )
}
