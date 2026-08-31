import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { User } from '@supabase/supabase-js'

const { replace, query } = vi.hoisted(() => ({ replace: vi.fn(), query: { value: '' } }))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace }),
  useSearchParams: () => new URLSearchParams(query.value),
}))

vi.mock('../ProfileTab', () => ({ ProfileTab: () => <div>Profile content</div> }))
vi.mock('../AccountSecurityTab', () => ({ AccountSecurityTab: () => <div>Security content</div> }))
vi.mock('../BillingTab', () => ({ BillingTab: () => <div>Credits content</div> }))
vi.mock('../IntegrationsTab', () => ({ IntegrationsTab: () => <div>Integrations content</div> }))

import { SettingsForm } from '../SettingsForm'

const user = { id: 'publisher-1', email: 'creator@example.com', identities: [{ provider: 'email' }] } as unknown as User
const props = {
  user,
  publisher: null,
  socialConnections: [],
  isStaff: false,
}

describe('SettingsForm', () => {
  it('defaults to Profile and uses a URL-driven section selector', async () => {
    query.value = ''
    const userEventInstance = userEvent.setup()
    render(<SettingsForm {...props} />)

    expect(screen.getByRole('heading', { name: 'Profile' })).toBeInTheDocument()
    expect(screen.getByText('Profile content')).toBeInTheDocument()
    await userEventInstance.selectOptions(screen.getByRole('combobox', { name: 'Settings section' }), 'credits')
    expect(replace).toHaveBeenCalledWith('/dashboard/settings?tab=credits', { scroll: false })
  })

  it('does not expose retired Preferences and sends old preference URLs to Profile', () => {
    query.value = 'tab=preferences'
    render(<SettingsForm {...props} />)

    expect(screen.getByRole('heading', { name: 'Profile' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'Preferences' })).not.toBeInTheDocument()
    expect(screen.queryByText('Preferences content')).not.toBeInTheDocument()
  })

  it('maps the legacy Billing tab to Credits', () => {
    query.value = 'tab=billing'
    render(<SettingsForm {...props} />)
    expect(screen.getByRole('heading', { name: 'Credits' })).toBeInTheDocument()
    expect(screen.getByText('Credits content')).toBeInTheDocument()
  })

  it('only exposes Integrations to staff', () => {
    query.value = ''
    const { rerender } = render(<SettingsForm {...props} />)
    expect(screen.queryByRole('option', { name: 'Integrations' })).not.toBeInTheDocument()
    rerender(<SettingsForm {...props} isStaff />)
    expect(screen.getByRole('option', { name: 'Integrations' })).toBeInTheDocument()
  })
})
