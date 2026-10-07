import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { User } from '@supabase/supabase-js'
import type { Publisher } from '@/types/database'
import { PRICING_TIERS } from '@/lib/credits/constants'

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
    expect(within(nav).getByRole('button', { name: 'Plan & credits' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('heading', { level: 2, name: 'Plan & credits' })).toBeInTheDocument()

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

  it('shows every pack with its usage per dollar and reviews before checkout', async () => {
    render(<BillingTab appearance="new-direction" />)
    const packs = screen.getByRole('list', { name: 'Credit packages' })
    for (const tier of PRICING_TIERS) expect(within(packs).getByRole('button', { name: `Choose ${tier.name}` })).toBeInTheDocument()
    expect(within(packs).getAllByText(/of usage per \$1$/)).toHaveLength(PRICING_TIERS.length)
    expect(within(packs).getByText('Best value')).toBeInTheDocument()

    await userEvent.click(within(packs).getByRole('button', { name: 'Choose Starter' }))
    const review = await screen.findByRole('dialog', { name: 'Review purchase' })
    expect(within(review).getByRole('button', { name: 'Continue to secure payment — $15' })).toBeEnabled()
    expect(within(review).getByText('$10.84')).toBeInTheDocument()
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
