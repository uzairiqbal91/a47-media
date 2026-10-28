import { describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'

vi.mock('../fonts', () => ({
  fraunces: { variable: 'font-fraunces' },
  inter: { variable: 'font-inter', className: 'inter' },
  newsreader: { variable: 'font-newsreader' },
}))
vi.mock('@vercel/analytics/next', () => ({ Analytics: () => null }))
vi.mock('@/components/analytics/GoogleAnalytics', () => ({ GoogleAnalytics: () => null }))

/**
 * ENG-1444. The A47 look (`.theme-a47 .theme-creator`) sits on <html>, so portalled menus and dialogs
 * (mounted on <body>) and the route loading skeleton resolve the A47 tokens instead of the old creator
 * orange. ENG-1716: no flag any more; it is always on.
 */
describe('RootLayout · theme-a47 on <html>', () => {
  it('always adds theme-a47 and the Fraunces variable', async () => {
    const { default: RootLayout } = await import('../layout')
    const element = RootLayout({ children: null }) as ReactElement<{ className: string }>
    expect(element.props.className.split(' ')).toEqual(expect.arrayContaining(['theme-a47', 'font-fraunces', 'font-inter']))
  })
})
