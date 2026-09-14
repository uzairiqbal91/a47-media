import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
  replace: vi.fn(),
  search: { value: '' },
  signInWithOAuth: vi.fn(),
  signInWithPassword: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push, refresh: mocks.refresh, replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams(mocks.search.value),
}))

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    auth: {
      signInWithOAuth: mocks.signInWithOAuth,
      signInWithPassword: mocks.signInWithPassword,
    },
  }),
}))

vi.mock('@/lib/analytics/gtag', () => ({ trackEvent: vi.fn() }))

import LoginPage from '../login/page'

describe('login return paths', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.search.value = ''
    mocks.signInWithOAuth.mockResolvedValue({ error: null })
    mocks.signInWithPassword.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
  })

  it('returns password sign-in to a Mission Control preview', async () => {
    mocks.search.value = 'next=/mission-control/preview'
    const user = userEvent.setup()
    render(<LoginPage />)

    await user.type(screen.getByLabelText('Email address'), 'editor@example.com')
    await user.type(screen.getByLabelText('Password'), 'password')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/mission-control/preview'))
  })

  it('passes a Mission Control preview return through Google OAuth', async () => {
    mocks.search.value = 'next=/mission-control/preview'
    const user = userEvent.setup()
    render(<LoginPage />)

    await user.click(screen.getByRole('button', { name: 'Continue with Google' }))

    expect(mocks.signInWithOAuth).toHaveBeenCalledWith({
      provider: 'google',
      options: {
        redirectTo: expect.stringMatching(/\/auth\/callback\?next=%2Fmission-control%2Fpreview$/),
      },
    })
  })

  it('uses the dashboard for an unsafe return path', async () => {
    mocks.search.value = 'next=//evil.example'
    const user = userEvent.setup()
    render(<LoginPage />)

    await user.type(screen.getByLabelText('Email address'), 'editor@example.com')
    await user.type(screen.getByLabelText('Password'), 'password')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/dashboard'))
  })

  it('keeps a safe preview return while clearing an OAuth error', async () => {
    vi.useFakeTimers()
    mocks.search.value = 'error=Access%20denied&next=/mission-control/preview'
    render(<LoginPage />)

    await act(async () => {
      vi.advanceTimersByTime(100)
    })

    expect(mocks.replace).toHaveBeenCalledWith('/auth/login?next=%2Fmission-control%2Fpreview')
    vi.useRealTimers()
  })
})
