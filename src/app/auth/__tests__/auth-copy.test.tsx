import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import LoginPage from '../login/page'
import SignUpPage from '../sign-up/page'
import { DEFAULT_CREDIT_BALANCE } from '@/lib/credits/constants'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { signInWithOAuth: vi.fn(), signInWithPassword: vi.fn(), signUp: vi.fn() } }),
}))

describe('authentication presentation', () => {
  it('renders the approved sign-in heading, Google control, and support link', () => {
    render(<LoginPage />)

    expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Help & support' })).toHaveAttribute(
      'href',
      'mailto:support@a47media.com'
    )
  })

  it('derives the sign-up credit message from the shared default', () => {
    render(<SignUpPage />)

    expect(screen.getByText(`Start creating with ${DEFAULT_CREDIT_BALANCE} free credits.`)).toBeInTheDocument()
  })
})
