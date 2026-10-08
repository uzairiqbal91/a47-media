import { beforeEach, describe, expect, it, vi } from 'vitest'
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
vi.mock('../UsageTab', () => ({ UsageTab: () => <div>Usage content</div> }))

import { SettingsForm } from '../SettingsForm'

const user = { id: 'publisher-1', email: 'creator@example.com', identities: [{ provider: 'email' }] } as unknown as User
const props = {
  user,
  publisher: null,
  hasPassword: true,
}

describe('SettingsForm', () => {
  beforeEach(() => {
    query.value = ''
    replace.mockClear()
  })

  it('defaults to Profile and uses a URL-driven mobile tab strip', async () => {
    const userEventInstance = userEvent.setup()
    render(<SettingsForm {...props} />)

    expect(screen.getByRole('heading', { name: 'Profile' })).toBeInTheDocument()
    expect(screen.getByText('Profile content')).toBeInTheDocument()
    await userEventInstance.click(screen.getByRole('tab', { name: 'Plan & usage' }))
    expect(replace).toHaveBeenCalledWith('/dashboard/settings?tab=credits', { scroll: false })
  })

  it('uses a horizontal, touch-scrollable tab strip below lg and retains the desktop navigation', () => {
    const { container } = render(<SettingsForm {...props} />)

    const mobileTabs = screen.getByRole('tablist', { name: 'Settings sections' })
    expect(mobileTabs).toHaveClass('lg:hidden', 'overflow-x-auto', 'touch-pan-x')
    expect(screen.queryByRole('combobox', { name: 'Settings section' })).not.toBeInTheDocument()
    expect(container.querySelector('nav[aria-label="Settings sections"]')).toHaveClass('hidden', 'lg:flex')
  })

  it('uses the creator tonal treatment for the selected desktop section', () => {
    query.value = 'tab=usage'
    const { container } = render(<SettingsForm {...props} />)

    expect(container.querySelector('button[aria-current="page"]')).toHaveClass(
      'rounded-xl',
      'bg-primary/10',
      'text-foreground',
      'focus-visible:ring-foreground',
    )
    expect(container.querySelector('button[aria-current="page"] svg')).toHaveClass('text-primary')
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
    expect(screen.getByRole('heading', { name: 'Plan & usage' })).toBeInTheDocument()
    expect(screen.getByText('Credits content')).toBeInTheDocument()
  })

  it('opens Usage from the URL-driven mobile tab strip', async () => {
    const userEventInstance = userEvent.setup()
    render(<SettingsForm {...props} />)

    await userEventInstance.click(screen.getByRole('tab', { name: 'Usage' }))
    expect(replace).toHaveBeenCalledWith('/dashboard/settings?tab=usage', { scroll: false })
  })

  it('renders Usage for the usage tab', () => {
    query.value = 'tab=usage'
    render(<SettingsForm {...props} />)

    expect(screen.getByRole('heading', { name: 'Usage' })).toBeInTheDocument()
    expect(screen.getByText('Usage content')).toBeInTheDocument()
  })

  it('does not expose retired Integrations and sends old integration URLs to Profile', () => {
    query.value = 'tab=integrations'
    render(<SettingsForm {...props} />)

    expect(screen.getByRole('heading', { name: 'Profile' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'Integrations' })).not.toBeInTheDocument()
  })
})
