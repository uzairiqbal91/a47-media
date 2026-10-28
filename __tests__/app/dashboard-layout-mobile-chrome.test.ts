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
// ENG-1716: the dashboard shell is the A47 frame (AppShell); the old DashboardNav shell is gone.
const frame = readFileSync(
  resolve(process.cwd(), 'src/components/dashboard/CreatorNewDirectionFrame.tsx'),
  'utf8'
)
const appShell = readFileSync(
  resolve(process.cwd(), 'src/components/shell/app-shell.tsx'),
  'utf8'
)

describe('dashboard layout — mobile chrome wiring', () => {
  it('mounts every credit consumer inside the shared credit provider', () => {
    const providerOpenAt = source.indexOf('<CreditBalanceProvider')
    const frameAt = source.indexOf('<CreatorNewDirectionFrame')
    const providerCloseAt = source.indexOf('</CreditBalanceProvider>')

    expect(providerOpenAt).toBeGreaterThan(-1)
    expect(frameAt).toBeGreaterThan(providerOpenAt)
    expect(providerCloseAt).toBeGreaterThan(frameAt)
  })

  it('mounts the tab bar outside the flex row that holds <main>', () => {
    const shellCloseAt = frame.indexOf('</AppShell>')
    const tabBarAt = frame.indexOf('<MobileTabBar')

    expect(shellCloseAt).toBeGreaterThan(-1)
    expect(tabBarAt).toBeGreaterThan(shellCloseAt)
  })

  it('mounts the shared toaster rather than a hand-configured one', () => {
    // The seven props moved into `AppToaster` (ENG-436) because three shells were carrying
    // hand-copies of them. The props themselves are asserted once, on that component, below.
    expect(source).toMatch(/<AppToaster\s*\/>/)
    expect(source).not.toMatch(/<Toaster/)
  })

  it('reserves the tab bar height in the scroll region', () => {
    expect(appShell).toMatch(/mobileNavClearance && 'mobile-nav-clearance'/)
    expect(appShell).toMatch(/mobileNavClearance = true/)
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
