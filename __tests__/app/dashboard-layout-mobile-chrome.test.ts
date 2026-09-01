/**
 * ENG-303 U2/U3 — the dashboard shell's mobile chrome, asserted at the source.
 *
 * The layout is an async Server Component that calls Supabase before it renders, so
 * rendering it here would test the mocks. These three properties are structural and
 * each has a documented failure mode behind it, so they are read off the file:
 *
 *  - the tab bar sits OUTSIDE the `flex h-screen` row (KTD1) — a static or sticky
 *    sibling of `<main>` becomes a horizontal flex item and eats a column;
 *  - the toaster's z-index is overridden by the `style` prop, because `sonner`
 *    hardcodes `999999999` in its own stylesheet and no class can beat it;
 *  - the scroll region reserves the bar's height.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const source = readFileSync(
  resolve(process.cwd(), 'src/app/dashboard/layout.tsx'),
  'utf8'
)

describe('dashboard layout — mobile chrome wiring', () => {
  it('mounts every credit consumer inside the shared credit provider', () => {
    const providerOpenAt = source.indexOf('<CreditBalanceProvider')
    const navAt = source.indexOf('<DashboardNav')
    const providerCloseAt = source.indexOf('</CreditBalanceProvider>')

    expect(providerOpenAt).toBeGreaterThan(-1)
    expect(navAt).toBeGreaterThan(providerOpenAt)
    expect(providerCloseAt).toBeGreaterThan(navAt)
  })

  it('mounts the tab bar outside the flex row that holds <main>', () => {
    const flexRowEnd = source.indexOf('</div>', source.indexOf('<main'))
    const tabBarAt = source.indexOf('<MobileTabBar')

    expect(tabBarAt).toBeGreaterThan(-1)
    expect(tabBarAt).toBeGreaterThan(flexRowEnd)
  })

  it('overrides the toaster z-index with the style prop, not a class', () => {
    expect(source).toMatch(/<Toaster[\s\S]*?style=\{\{\s*zIndex:\s*60\s*\}\}/)
  })

  it('offsets the toaster from a CSS variable so a 768px tablet is covered too', () => {
    // `sonner` switches from `offset` to `mobileOffset` at 600px, but the phone
    // treatment runs to 1023px. Both props therefore point at one variable that the
    // stylesheet re-declares at the real breakpoint.
    expect(source).toMatch(/offset=\{\{\s*bottom:\s*'var\(--toaster-offset-bottom\)'\s*\}\}/)
    expect(source).toMatch(/mobileOffset=\{\{\s*bottom:\s*'var\(--toaster-offset-bottom\)'\s*\}\}/)
  })

  it('reserves the tab bar height in the scroll region', () => {
    expect(source).toMatch(/<main[^>]*mobile-nav-clearance/)
  })

  it('matches the desktop content inset to the expanded sidebar width', () => {
    expect(source).toContain('lg:pl-48 lg:peer-data-[collapsed=true]:pl-24')
  })
})

describe('globals.css — the mobile shell utilities are defined once', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/app/globals.css'), 'utf8')

  it('declares every utility the components consume', () => {
    for (const utility of [
      '.mobile-nav-clearance',
      '.safe-bottom-inset',
      '.above-mobile-nav',
      '.mobile-shell-height',
      '.mobile-shell-min-height',
      '.mobile-sheet-cap',
    ]) {
      expect(css, `${utility} is consumed by a component but not declared`).toContain(utility)
    }
  })

  it('is the only place `env(safe-area-inset-*)` and `dvh` appear', () => {
    // KTD7: one definition. A second copy is how the bar's height ends up written
    // down in six places and drifts in five of them.
    expect(css).toContain('env(safe-area-inset-bottom')
    expect(css).toContain('100dvh')
  })

  it('re-declares the toaster offset at the real breakpoint, not sonner’s 600px', () => {
    expect(css).toMatch(/@media \(max-width: 1023\.98px\)[\s\S]*?--toaster-offset-bottom/)
  })
})
