import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Sign-up from the Mission Control demo's popup comes back to the demo with the popup open (ENG-1074).
const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
  signInWithOAuth: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push, refresh: mocks.refresh, replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}))

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { signInWithOAuth: mocks.signInWithOAuth } }),
}))

vi.mock('@/lib/analytics/gtag', () => ({ trackEvent: vi.fn() }))

import SignUpPage from '../sign-up/page'

describe('sign-up return path', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.signInWithOAuth.mockResolvedValue({ error: null })
  })

  it('passes the demo return through Google sign-up and onto "Sign in"', async () => {
    window.history.replaceState(null, '', '/auth/sign-up?next=%2Fmission-control%2Fdemo%3Flead%3Dclose')
    render(<SignUpPage />)
    await userEvent.click(screen.getByRole('button', { name: /Continue with Google/ }))
    expect(mocks.signInWithOAuth).toHaveBeenCalledWith({
      provider: 'google',
      options: {
        redirectTo: expect.stringMatching(/\/auth\/callback\?next=%2Fmission-control%2Fdemo%3Flead%3Dclose$/),
      },
    })
    await waitFor(() =>
      expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
        'href',
        '/auth/login?next=%2Fmission-control%2Fdemo%3Flead%3Dclose',
      ),
    )
  })

  it('keeps the dashboard for an unsafe or missing return path', async () => {
    window.history.replaceState(null, '', '/auth/sign-up?next=//evil.example')
    render(<SignUpPage />)
    await userEvent.click(screen.getByRole('button', { name: /Continue with Google/ }))
    expect(mocks.signInWithOAuth).toHaveBeenCalledWith({
      provider: 'google',
      options: { redirectTo: expect.stringMatching(/\/auth\/callback\?next=%2Fdashboard$/) },
    })
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/auth/login')
  })
})
