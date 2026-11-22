import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { User } from '@supabase/supabase-js'
import type { Publisher } from '@/types/database'

const { search, refresh, replace } = vi.hoisted(() => ({ search: { value: '' }, refresh: vi.fn(), replace: vi.fn() }))

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(search.value),
  useRouter: () => ({ replace, push: vi.fn(), refresh: vi.fn() }),
}))
vi.mock('@/components/credits/CreditBalanceProvider', () => ({ useCreditBalance: () => ({ balance: 184, refresh }) }))
vi.mock('@/hooks/useReducedMotion', () => ({ useReducedMotion: () => true }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), message: vi.fn() } }))

import { NewDirectionSettingsPage } from '../NewDirectionSettings'
import { BillingTab } from '../BillingTab'
import { PreferencesTab } from '../PreferencesTab'

const user = { id: 'user-1', email: 'fish@example.com', identities: [], app_metadata: {}, user_metadata: {} } as unknown as User
const publisher = { id: 'user-1', name: 'Fish', bio: null, avatar_url: null } as unknown as Publisher

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); search.value = '' })

describe('Settings · Creator New Direction', () => {
  it('is a page with a settings nav that keeps the ?tab= contract, plus Preferences', async () => {
    search.value = 'tab=billing'
    render(<NewDirectionSettingsPage user={user} publisher={publisher} hasPassword={false} preferredMode="video" />)

    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument()
    const nav = screen.getByRole('navigation', { name: 'Settings sections' })
    expect(within(nav).getByRole('button', { name: 'Plan & usage' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('heading', { level: 2, name: 'Plan & usage' })).toBeInTheDocument()

    await userEvent.click(within(nav).getByRole('button', { name: 'Preferences' }))
    expect(replace).toHaveBeenCalledWith('/dashboard/settings?tab=preferences', { scroll: false })
  })

  it('opens API & MCP from ?tab=api', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ keys: [] }), { status: 200 })))
    search.value = 'tab=api'
    render(<NewDirectionSettingsPage user={user} publisher={publisher} hasPassword={false} />)

    const nav = screen.getByRole('navigation', { name: 'Settings sections' })
    expect(within(nav).getByRole('button', { name: 'API & MCP' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('heading', { level: 2, name: 'API & MCP' })).toBeInTheDocument()
    expect(await screen.findByText(/No keys yet/)).toBeInTheDocument()
  })

  it('shows the plans in the new look and starts a plan checkout (ENG-1143)', async () => {
    const fetchMock = vi.fn(async (url: string) => new Response(JSON.stringify(url === '/api/billing'
      ? { plan: 'free', subscribedPlan: null, planState: 'none', currentPeriodEnd: null, cancelAtPeriodEnd: false, hasCustomer: false, isStaff: false, canBuyExtraUsage: false, extraCents: 0, nextExpiry: null, autoReload: { enabled: false, monthlyCapCents: 10000, spentThisMonthCents: 0, disabledReason: null } }
      : { error: 'nope' }), { status: url === '/api/billing' ? 200 : 500 }))
    vi.stubGlobal('fetch', fetchMock)
    render(<BillingTab />)
    const plans = await screen.findByRole('list', { name: 'Plans' })
    for (const label of ['Editor', 'Producer', 'Publisher']) expect(within(plans).getByText(label)).toBeInTheDocument()
    expect(within(plans).queryByText('Creator')).not.toBeInTheDocument()

    await userEvent.click(within(plans).getByRole('button', { name: /Editor/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Continue to secure payment — $49/month' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/checkout/session', expect.objectContaining({ body: JSON.stringify({ kind: 'plan', plan: 'editor' }) })))
  })

  it('saves the default studio through the onboarding API', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    render(<PreferencesTab initialMode="image" />)

    expect(screen.getByRole('radio', { name: /Image Studio/ })).toHaveAttribute('aria-checked', 'true')
    await userEvent.click(screen.getByRole('radio', { name: /Video Studio/ }))
    expect(fetchMock).toHaveBeenCalledWith('/api/onboarding/complete', expect.objectContaining({ method: 'POST', body: JSON.stringify({ mode: 'video' }) }))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Saved.'))
    expect(screen.getByRole('radio', { name: /Video Studio/ })).toHaveAttribute('aria-checked', 'true')
  })
})
