import { describe, it, expect, vi } from 'vitest'

// `next/font/google` is compiled by Next's own loader, not by Vite. The layout's
// fonts are irrelevant to what this suite asserts.
vi.mock('next/font/google', () => ({
  Fraunces: () => ({ variable: 'font-fraunces', className: 'font-fraunces' }),
  Inter: () => ({ variable: 'font-inter', className: 'font-inter' }),
  Newsreader: () => ({ variable: 'font-newsreader', className: 'font-newsreader' }),
}))

/**
 * U1 / R1. The viewport declaration is the foundation every safe-area utility rests
 * on: without `viewport-fit=cover` every `env(safe-area-inset-*)` resolves to 0 and
 * the bottom tab bar renders under the home indicator on a notched phone.
 */
describe('root layout viewport export', () => {
  it('exports `viewport` as its own export, separate from `metadata`', async () => {
    const layout = await import('@/app/layout')

    // Next reads these as two distinct exports; a `viewport` key nested inside
    // `metadata` is silently ignored, which is the failure this guards.
    expect(layout.viewport).toBeDefined()
    expect(layout.metadata).toBeDefined()
    expect((layout.metadata as Record<string, unknown>).viewport).toBeUndefined()
  })

  it('sets cover fit and a theme colour', async () => {
    const { viewport } = await import('@/app/layout')
    const { THEME_COLOR } = await import('@/lib/constants/theme-color')

    expect(viewport.viewportFit).toBe('cover')
    expect(viewport.themeColor).toBe(THEME_COLOR)
  })

  it('does not disable user scaling', async () => {
    const { viewport } = await import('@/app/layout')

    // Pinch-zoom is the fallback for anyone the touch targets are still too small
    // for. Blocking it would trade one accessibility rule against another.
    expect(viewport.maximumScale).toBeUndefined()
    expect(viewport.userScalable).not.toBe(false)
  })
})
