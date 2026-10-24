import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { User } from '@supabase/supabase-js'

const { reauthenticate, signInWithPassword, updateUser } = vi.hoisted(() => ({
  reauthenticate: vi.fn(),
  signInWithPassword: vi.fn(),
  updateUser: vi.fn(),
}))

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { reauthenticate, signInWithPassword, updateUser } }),
}))

import { AccountSecurityTab } from '../AccountSecurityTab'

describe('AccountSecurityTab', () => {
  beforeEach(() => {
    reauthenticate.mockReset()
    reauthenticate.mockResolvedValue({ error: null })
    signInWithPassword.mockReset()
    signInWithPassword.mockResolvedValue({ data: { user: {}, session: {} }, error: null })
    updateUser.mockReset()
    updateUser.mockResolvedValue({ error: null })
  })

  it('lets a Google-only user add password authentication', async () => {
    const googleUser = {
      email: 'oauth@example.com',
      identities: [{ provider: 'google' }],
    } as unknown as User
    const user = userEvent.setup()

    render(<AccountSecurityTab user={googleUser} hasPassword={false} />)

    expect(screen.getByRole('heading', { name: 'Password' })).toBeInTheDocument()
    expect(screen.getByText('Google will remain connected as a sign-in method.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Add password' }))
    const dialog = screen.getByRole('dialog', { name: 'Add password' })
    // ENG-1444: no fixed 16px corner; the dialog follows --radius through DialogContent's sm:rounded-lg.
    expect(dialog).toHaveClass('theme-creator')
    expect(dialog).not.toHaveClass('rounded-2xl')
    expect(screen.getByRole('heading', { name: 'Add password' })).toHaveClass('font-sans')
    expect(screen.getByLabelText('New password')).toHaveClass('rounded-lg')
    expect(screen.getByLabelText('Confirm password')).toHaveClass('rounded-lg')
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveClass('rounded-lg')
    expect(screen.getByRole('button', { name: 'Send verification code' })).toHaveClass('rounded-lg')

    const newPasswordInput = screen.getByLabelText('New password')
    const confirmPasswordInput = screen.getByLabelText('Confirm password')
    const showPasswordButtons = screen.getAllByRole('button', { name: 'Show password' })
    expect(showPasswordButtons).toHaveLength(2)
    await user.click(showPasswordButtons[0])
    expect(newPasswordInput).toHaveAttribute('type', 'text')
    expect(confirmPasswordInput).toHaveAttribute('type', 'password')
    await user.click(screen.getByRole('button', { name: 'Hide password' }))
    expect(newPasswordInput).toHaveAttribute('type', 'password')

    await user.type(newPasswordInput, 'secure-password')
    await user.type(confirmPasswordInput, 'secure-password')
    await user.click(screen.getByRole('button', { name: 'Send verification code' }))

    expect(reauthenticate).toHaveBeenCalledOnce()
    expect(updateUser).not.toHaveBeenCalled()
    await user.type(screen.getByLabelText('Verification code'), '12345678')
    await user.click(screen.getByRole('button', { name: 'Add password' }))

    expect(updateUser).toHaveBeenCalledWith({ password: 'secure-password', nonce: '12345678' })
    expect(await screen.findByText('Password added successfully')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.getByRole('button', { name: 'Change password' })).toBeInTheDocument()
  })

  it('shows Change password when the server confirms a Google user already has a password', () => {
    const googleUser = {
      email: 'oauth@example.com',
      identities: [{ provider: 'google' }],
    } as unknown as User

    render(<AccountSecurityTab user={googleUser} hasPassword />)

    expect(screen.getByRole('button', { name: 'Change password' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add password' })).not.toBeInTheDocument()
  })

  it('does not offer a password action when the server cannot verify password status', () => {
    const googleUser = {
      email: 'oauth@example.com',
      identities: [{ provider: 'google' }],
    } as unknown as User

    render(<AccountSecurityTab user={googleUser} hasPassword={null} />)

    expect(screen.getByText('Password status is temporarily unavailable.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Password status unavailable' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Add password' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Change password' })).not.toBeInTheDocument()
  })

  it('lets a user with password authentication change their password', async () => {
    const emailUser = { email: 'creator@example.com', identities: [{ provider: 'email' }, { provider: 'google' }] } as unknown as User
    const user = userEvent.setup()
    render(<AccountSecurityTab user={emailUser} hasPassword />)

    expect(screen.getByRole('heading', { name: 'Sign-in methods' }).closest('section')).toHaveClass(
      'rounded-lg',
      'border',
      'bg-card',
    )
    expect(screen.getByText('creator@example.com')).toBeInTheDocument()
    expect(screen.getByText('Email and password')).toBeInTheDocument()
    expect(screen.getByText('Google')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Change password' }))
    expect(screen.getByRole('dialog', { name: 'Change password' })).toBeInTheDocument()

    await user.type(screen.getByLabelText('Current password'), 'current-password')
    await user.type(screen.getByLabelText('New password'), 'new-secure-password')
    await user.type(screen.getByLabelText('Confirm password'), 'new-secure-password')
    await user.click(screen.getByRole('button', { name: 'Change password' }))

    expect(signInWithPassword).toHaveBeenCalledWith({
      email: 'creator@example.com',
      password: 'current-password',
    })
    expect(updateUser).toHaveBeenCalledWith({ password: 'new-secure-password' })
    expect(await screen.findByText('Password changed successfully')).toBeInTheDocument()
  })

  it('shows distinct identity icons for the sign-in methods section and rows', () => {
    const user = {
      email: 'creator@example.com',
      identities: [{ provider: 'email' }, { provider: 'google' }],
    } as unknown as User

    render(<AccountSecurityTab user={user} hasPassword />)

    const section = screen.getByRole('heading', { name: 'Sign-in methods' }).closest('section')
    expect(section?.querySelector('svg.lucide-fingerprint-pattern')).toBeInTheDocument()
    expect(screen.getByText('Email').closest('div')?.querySelector('svg.lucide-mail')).toBeInTheDocument()
    expect(screen.getByText('Google').closest('div')?.querySelector('[data-testid="google-g-mark"]')).toBeInTheDocument()
  })

  it('does not change a password when the current password is rejected', async () => {
    signInWithPassword.mockResolvedValue({ data: { user: null, session: null }, error: { code: 'invalid_credentials', message: 'Invalid login credentials' } })
    const emailUser = { email: 'creator@example.com', identities: [{ provider: 'email' }] } as unknown as User
    const user = userEvent.setup()
    render(<AccountSecurityTab user={emailUser} hasPassword />)

    await user.click(screen.getByRole('button', { name: 'Change password' }))
    await user.type(screen.getByLabelText('Current password'), 'wrong-password')
    await user.type(screen.getByLabelText('New password'), 'new-secure-password')
    await user.type(screen.getByLabelText('Confirm password'), 'new-secure-password')
    await user.click(screen.getByRole('button', { name: 'Change password' }))

    expect(await screen.findByText('Current password is incorrect')).toBeInTheDocument()
    expect(updateUser).not.toHaveBeenCalled()
  })
})
