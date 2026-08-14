/**
 * ENG-303 U3 — floating-element reconciliation.
 *
 * `Test expectation`: whether the bubble, the panel, the toaster and the Create button
 * actually clear the tab bar and the home indicator is a CSS-only outcome, unassertable
 * under jsdom with `css: false`. The Verification Contract's viewport sweep and device
 * check cover that. What IS assertable is the wiring: the classes that carry the offsets
 * are applied, and the widget stays off the OAuth callback routes.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { FAQChatWidget } from '@/components/help/FAQChatWidget'
import { isOAuthCallbackRoute } from '@/lib/dashboard/mobile-chrome'

let mockPathname = '/dashboard/ai-videos'
vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
}))

beforeEach(() => {
  mockPathname = '/dashboard/ai-videos'
})

describe('isOAuthCallbackRoute', () => {
  it('matches every social callback under settings', () => {
    for (const provider of ['facebook', 'instagram', 'linkedin', 'tiktok', 'x', 'youtube']) {
      expect(isOAuthCallbackRoute(`/dashboard/settings/${provider}-callback`)).toBe(true)
    }
  })

  it('does not match settings itself, or a route that merely contains the word', () => {
    expect(isOAuthCallbackRoute('/dashboard/settings')).toBe(false)
    expect(isOAuthCallbackRoute('/dashboard/settings?tab=billing')).toBe(false)
    expect(isOAuthCallbackRoute('/dashboard/ai-videos')).toBe(false)
    expect(isOAuthCallbackRoute(null)).toBe(false)
  })
})

describe('FAQChatWidget mobile chrome', () => {
  it('lifts the bubble clear of the tab bar and hands the right corner to Create', () => {
    render(<FAQChatWidget />)

    const bubble = screen.getByRole('button', { name: /open help chat/i })
    // `above-mobile-nav` supplies the below-`lg` bottom offset; `left-4 lg:left-auto`
    // moves it to the left corner on a phone and gives the corner back on desktop.
    expect(bubble.className).toContain('above-mobile-nav')
    expect(bubble.className).toContain('left-4')
    expect(bubble.className).toContain('lg:left-auto')
    // Desktop position is untouched.
    expect(bubble.className).toContain('bottom-6')
    expect(bubble.className).toContain('right-6')
  })

  it('is not rendered at all on an OAuth callback route (KTD9)', () => {
    mockPathname = '/dashboard/settings/x-callback'
    render(<FAQChatWidget />)

    expect(screen.queryByRole('button', { name: /help chat/i })).not.toBeInTheDocument()
  })
})
