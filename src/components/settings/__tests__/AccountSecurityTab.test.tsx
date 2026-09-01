import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { User } from '@supabase/supabase-js'

vi.mock('../ChangePasswordModal', () => ({ ChangePasswordModal: ({ open }: { open: boolean }) => open ? <div role="dialog">Password dialog</div> : null }))

import { AccountSecurityTab } from '../AccountSecurityTab'

describe('AccountSecurityTab', () => {
  it('shows true email/provider identities and only offers a password control for email identities', async () => {
    const emailUser = { email: 'creator@example.com', identities: [{ provider: 'email' }, { provider: 'google' }] } as unknown as User
    const user = userEvent.setup()
    const { rerender } = render(<AccountSecurityTab user={emailUser} />)
    expect(screen.getByRole('heading', { name: 'Sign-in methods' }).closest('section')).toHaveClass(
      'rounded-xl',
      'border',
      'bg-card',
    )
    expect(screen.getByText('creator@example.com')).toBeInTheDocument()
    expect(screen.getByText('Email and password')).toBeInTheDocument()
    expect(screen.getByText('Google')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Change password' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    rerender(<AccountSecurityTab user={{ email: 'oauth@example.com', identities: [{ provider: 'github' }] } as unknown as User} />)
    expect(screen.queryByRole('button', { name: 'Change password' })).not.toBeInTheDocument()
    expect(screen.getByText('GitHub')).toBeInTheDocument()
  })
})
