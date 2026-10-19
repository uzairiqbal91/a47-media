import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ signup: vi.fn(), login: vi.fn(), recovery: vi.fn(), oauth: vi.fn(), update: vi.fn() }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ auth: {
  signUp: mocks.signup, signInWithPassword: mocks.login, resetPasswordForEmail: mocks.recovery,
  signInWithOAuth: mocks.oauth, updateUser: mocks.update,
} }) }))
vi.mock('@/lib/analytics/gtag', () => ({ trackEvent: vi.fn() }))

import SignUpPage from '../sign-up/page'
import LoginPage from '../login/page'
import ForgotPasswordPage from '../forgot-password/page'
import { ChangePasswordModal } from '@/components/settings/ChangePasswordModal'

let success: (token: string) => void
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_TURNSTILE_ENABLED', 'true')
  vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', 'site-key')
  Object.assign(window, { turnstile: {
    render: vi.fn((_element, options) => { success = options.callback; return 'widget' }),
    remove: vi.fn(), reset: vi.fn(),
  } })
  mocks.signup.mockResolvedValue({ data: {}, error: { message: 'Try again' } })
  mocks.login.mockResolvedValue({ data: {}, error: { message: 'Try again' } })
  mocks.recovery.mockResolvedValue({ error: null })
  mocks.oauth.mockResolvedValue({ error: null })
  mocks.update.mockResolvedValue({ error: null })
})
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllEnvs() })

describe('CAPTCHA at auth entry points', () => {
  for (const kind of ['signup', 'login', 'recovery', 'password_change'] as const) {
    it(`${kind} waits for verification and sends the token`, async () => {
      const user = userEvent.setup()
      if (kind === 'signup') render(<SignUpPage />)
      if (kind === 'login') render(<LoginPage />)
      if (kind === 'recovery') render(<ForgotPasswordPage />)
      if (kind === 'password_change') render(<ChangePasswordModal open mode="change" userEmail="person@example.com" onOpenChange={vi.fn()} onPasswordUpdated={vi.fn()} />)
      if (kind !== 'password_change') await user.type(screen.getByLabelText('Email address'), 'person@example.com')
      if (kind === 'signup') {
        await user.type(screen.getByLabelText('Full name'), 'Test Person')
        await user.type(screen.getByLabelText('Password'), 'password-123')
        await user.type(screen.getByLabelText('Confirm password'), 'password-123')
      }
      if (kind === 'login') await user.type(screen.getByLabelText('Password'), 'password-123')
      if (kind === 'password_change') {
        await user.type(screen.getByLabelText('Current password'), 'password-123')
        await user.type(screen.getByLabelText('New password'), 'new-password-123')
        await user.type(screen.getByLabelText('Confirm password'), 'new-password-123')
      }
      const name = { signup: 'Create account', login: 'Sign in', recovery: 'Send reset link', password_change: 'Change password' }[kind]
      const button = screen.getByRole('button', { name })
      expect(button).toBeDisabled()
      await waitFor(() => expect(window.turnstile!.render).toHaveBeenCalled())
      act(() => success('valid-proof'))
      await user.click(button)
      if (kind === 'signup') expect(mocks.signup).toHaveBeenCalledWith(expect.objectContaining({ options: expect.objectContaining({ captchaToken: 'valid-proof' }) }))
      if (kind === 'login' || kind === 'password_change') expect(mocks.login).toHaveBeenCalledWith(expect.objectContaining({ options: { captchaToken: 'valid-proof' } }))
      if (kind === 'recovery') expect(mocks.recovery).toHaveBeenCalledWith('person@example.com', expect.objectContaining({ captchaToken: 'valid-proof' }))
      if (kind === 'signup' || kind === 'login') {
        await waitFor(() => expect(button).toBeDisabled())
        expect(screen.getByLabelText('Email address')).toHaveValue('person@example.com')
      }
    })
  }

  it('keeps Google available while the email challenge is pending', async () => {
    render(<SignUpPage />)
    await userEvent.click(screen.getByRole('button', { name: 'Continue with Google' }))
    expect(mocks.oauth).toHaveBeenCalledOnce()
  })

  it.each([null, 'new_user', 'user_already_exists', 'email_exists', 'mailbox_policy'])('uses the same neutral confirmation for signup (%s)', async (code) => {
    vi.stubEnv('NEXT_PUBLIC_TURNSTILE_ENABLED', 'false')
    mocks.signup.mockResolvedValue(code === 'new_user'
      ? { data: { user: { identities: [{ id: 'new' }] } }, error: null }
      : code
      ? { data: {}, error: { code, message: code === 'mailbox_policy'
        ? 'If this email is eligible, you will receive a verification link. Already have an account? Sign in or reset your password.'
        : 'User already registered' } }
      : { data: { user: { identities: [] } }, error: null })
    const user = userEvent.setup()
    render(<SignUpPage />)
    await user.type(screen.getByLabelText('Full name'), 'Test Person')
    await user.type(screen.getByLabelText('Email address'), 'person@example.com')
    await user.type(screen.getByLabelText('Password'), 'password-123')
    await user.type(screen.getByLabelText('Confirm password'), 'password-123')
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    await waitFor(() => expect(screen.queryByText('An account with this email already exists')).not.toBeInTheDocument())
    expect(await screen.findByText('Check your email')).toBeInTheDocument()
    expect(screen.getByText('If this email is eligible, you will receive a verification link. Already have an account? Sign in or reset your password.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Reset password' })).toHaveAttribute('href', '/auth/forgot-password')
  })

  it('explains the plus-address policy before submitting signup', async () => {
    vi.stubEnv('NEXT_PUBLIC_TURNSTILE_ENABLED', 'false')
    const user = userEvent.setup()
    render(<SignUpPage />)
    await user.type(screen.getByLabelText('Full name'), 'Test Person')
    await user.type(screen.getByLabelText('Email address'), 'person+2@example.com')
    await user.type(screen.getByLabelText('Password'), 'password-123')
    await user.type(screen.getByLabelText('Confirm password'), 'password-123')
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    expect(await screen.findByText('Please use your main email address without a + suffix.')).toBeInTheDocument()
    expect(mocks.signup).not.toHaveBeenCalled()
  })
})
