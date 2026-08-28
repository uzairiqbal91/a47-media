import { Toaster } from 'sonner'

/**
 * The toaster, configured once for every shell that has a bottom tab bar.
 *
 * Three shells need the identical seven props and each of them is load-bearing in a way that is
 * invisible from the call site — which is exactly why they were drifting as three hand-copies:
 *
 *  - `style={{ zIndex: 60 }}` and not a class: `sonner` hardcodes `999999999` in its own stylesheet
 *    (DESIGN.md §7.4 gives the toaster the `z-[60]` rung), and no class can beat that specificity.
 *  - `offset` AND `mobileOffset` both point at ONE variable: `sonner` switches between the two props
 *    at 600px, but the phone treatment runs to 1023px, so a value in only one of them leaves a
 *    768px tablet's toasts under the tab bar. The stylesheet re-declares
 *    `--toaster-offset-bottom` at the real breakpoint instead.
 *
 * A shell without a bottom bar does not need this and should keep its own plain `<Toaster>`.
 */
export function AppToaster() {
  return (
    <Toaster
      position="bottom-right"
      richColors
      closeButton
      style={{ zIndex: 60 }}
      offset={{ bottom: 'var(--toaster-offset-bottom)' }}
      mobileOffset={{ bottom: 'var(--toaster-offset-bottom)' }}
    />
  )
}
