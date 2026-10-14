import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import LoginPage from '../login/page'
import SignUpPage from '../sign-up/page'
import AuthRouteLayout from '../layout'
import { NewDirectionProvider } from '@/lib/dashboard/new-direction-context'
import { PLAN_WEEKLY_LIMIT_CENTS } from '@/lib/usage/prices'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { signInWithOAuth: vi.fn(), signInWithPassword: vi.fn(), signUp: vi.fn() } }),
}))

afterEach(() => { vi.unstubAllEnvs() })

describe('auth pages · Creator New Direction (look only)', () => {
  it('uses the A47 split layout with the same copy, credits line and controls', () => {
    render(<NewDirectionProvider value><SignUpPage /></NewDirectionProvider>)

    expect(screen.getByRole('heading', { name: 'Create an account' })).toHaveClass('type-heading-lg')
    expect(screen.getByText(`Start creating with $${PLAN_WEEKLY_LIMIT_CENTS.free / 100} of free usage every week after you confirm your email.`)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toHaveClass('rounded-control')
    expect(screen.getByLabelText('Email address')).toHaveClass('rounded-control', 'border-input')
    // ENG-1244: no "Need help? Contact us" in the header.
    expect(screen.queryByRole('link', { name: 'Contact us' })).not.toBeInTheDocument()
    expect(screen.queryByText(/Need help\?/)).not.toBeInTheDocument()
    // No magic link or saved-idea chip in this pass (look only, Fish 28 Sep).
    expect(screen.queryByRole('button', { name: /sign-in link/i })).not.toBeInTheDocument()
    // The eye toggle is reachable by keyboard in the new look.
    expect(screen.getAllByRole('button', { name: 'Show password' })[0]).not.toHaveAttribute('tabindex')
  })

  it('keeps today’s look when no provider is set', () => {
    render(<LoginPage />)
    expect(screen.getByRole('heading', { name: 'Welcome back' })).not.toHaveClass('type-heading-lg')
    expect(screen.getByRole('link', { name: 'Help Center' })).toBeInTheDocument()
  })

  it('reads the flag in the auth route layout', () => {
    vi.stubEnv('CREATOR_NEW_DIRECTION_ENABLED', 'true')
    render(<AuthRouteLayout><LoginPage /></AuthRouteLayout>)
    expect(screen.getByRole('heading', { name: 'Welcome back' })).toHaveClass('type-heading-lg')

    vi.stubEnv('CREATOR_NEW_DIRECTION_ENABLED', 'false')
    render(<AuthRouteLayout><SignUpPage /></AuthRouteLayout>)
    expect(screen.getByRole('heading', { name: 'Create an account' })).not.toHaveClass('type-heading-lg')
  })
})
