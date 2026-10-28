import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import LoginPage from '../login/page'
import SignUpPage from '../sign-up/page'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { signInWithOAuth: vi.fn(), signInWithPassword: vi.fn(), signUp: vi.fn() } }),
}))

describe('authentication presentation', () => {
  it('renders the approved sign-in heading and Google control', () => {
    render(<LoginPage />)

    expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeInTheDocument()
    // ENG-1244: the A47 auth layout has no "Need help?" line (Fish, 12 Oct); ENG-1716 removed the old one.
    expect(screen.queryByRole('link', { name: 'Help Center' })).not.toBeInTheDocument()
  })

  it('derives the sign-up free-usage message from the free weekly limit', () => {
    render(<SignUpPage />)

    expect(screen.getByText('Start creating with free usage every week after you confirm your email.')).toBeInTheDocument()
  })
})
