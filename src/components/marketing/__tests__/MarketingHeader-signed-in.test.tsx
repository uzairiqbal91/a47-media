/**
 * The marketing header's account link.
 *
 * A signed-in visitor reading /how-it-works or /company was told to "Sign in" — the
 * homepage bounce in `middleware.ts` never covers those pages, so the wrong label is
 * the only thing they see. The link must follow the session, in BOTH the desktop
 * cluster and the mobile sheet.
 *
 * Signed-out is the default while the session is still resolving: showing the
 * signed-in variant first would flash "Go to dashboard" at a logged-out stranger.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'

let session: { user: { id: string } } | null = null

const unsubscribe = vi.fn()
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    auth: {
      getSession: () => Promise.resolve({ data: { session } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe } } }),
    },
  }),
}))

vi.mock('next/navigation', () => ({ usePathname: () => '/how-it-works' }))

import { MarketingHeader } from '../MarketingHeader'

beforeEach(() => {
  session = null
  vi.clearAllMocks()
})

describe('MarketingHeader — account link follows the session', () => {
  it('sends a signed-in visitor to the dashboard', async () => {
    session = { user: { id: 'user-1' } }
    render(<MarketingHeader />)

    await waitFor(() => {
      expect(screen.getByRole('link', { name: 'Go to dashboard' })).toHaveAttribute(
        'href',
        '/dashboard'
      )
    })
    expect(screen.queryByRole('link', { name: 'Sign in' })).not.toBeInTheDocument()
  })

  it('keeps a signed-out visitor on the login link', async () => {
    render(<MarketingHeader />)

    await waitFor(() => {
      expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
        'href',
        '/auth/login'
      )
    })
    expect(screen.queryByRole('link', { name: 'Go to dashboard' })).not.toBeInTheDocument()
  })

  it('renders the signed-out label before the session resolves', () => {
    session = { user: { id: 'user-1' } }
    render(<MarketingHeader />)

    // Synchronous first paint — the promise has not settled yet.
    expect(screen.getByRole('link', { name: 'Sign in' })).toBeInTheDocument()
  })
})
