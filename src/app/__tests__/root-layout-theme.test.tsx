import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'

vi.mock('../fonts', () => ({
  fraunces: { variable: 'font-fraunces' },
  inter: { variable: 'font-inter', className: 'inter' },
  newsreader: { variable: 'font-newsreader' },
}))
vi.mock('@vercel/analytics/next', () => ({ Analytics: () => null }))
vi.mock('@/components/analytics/GoogleAnalytics', () => ({ GoogleAnalytics: () => null }))

afterEach(() => { vi.unstubAllEnvs() })

/**
 * ENG-1444. The A47 look (`.theme-a47 .theme-creator`) must sit on <html> when the New Direction
 * flag is on, so portalled menus and dialogs (mounted on <body>) and the route loading skeleton
 * resolve the A47 tokens instead of the old creator orange.
 */
describe('RootLayout · theme-a47 on <html>', () => {
  async function htmlClassName() {
    const { default: RootLayout } = await import('../layout')
    const element = RootLayout({ children: null }) as ReactElement<{ className: string }>
    return element.props.className
  }

  it('adds theme-a47 and the Fraunces variable when the flag is on', async () => {
    vi.stubEnv('CREATOR_NEW_DIRECTION_ENABLED', 'true')
    const className = await htmlClassName()
    expect(className.split(' ')).toEqual(expect.arrayContaining(['theme-a47', 'font-fraunces', 'font-inter']))
  })

  it('leaves both off when the flag is off', async () => {
    vi.stubEnv('CREATOR_NEW_DIRECTION_ENABLED', 'false')
    const className = await htmlClassName()
    expect(className).not.toContain('theme-a47')
    expect(className).not.toContain('font-fraunces')
  })
})
