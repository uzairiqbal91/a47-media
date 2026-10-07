import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import LoginPage from '../login/page'
import SignUpPage from '../sign-up/page'
import { PLAN_WEEKLY_LIMIT_CENTS } from '@/lib/usage/prices'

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
    expect(screen.getByRole('link', { name: 'Help Center' })).toHaveAttribute(
      'href',
      'mailto:shiwei@a47.ae'
    )
  })

  it('derives the sign-up free-usage message from the free weekly limit', () => {
    render(<SignUpPage />)

    expect(screen.getByText(`Start creating with $${PLAN_WEEKLY_LIMIT_CENTS.free / 100} of free usage every week after you confirm your email.`)).toBeInTheDocument()
  })
})
