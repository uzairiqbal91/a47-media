import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  user: { value: null as null | { id: string; email: string; email_confirmed_at: string | null } },
  loadSpendReport: vi.fn(),
  upsert: vi.fn(),
  revalidatePath: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`)
  },
}))

vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidatePath }))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: mocks.user.value } }) } }),
  createServiceClient: async () => ({ from: () => ({ upsert: mocks.upsert }) }),
}))

vi.mock('@/lib/ops/spend/spend-report', () => ({ loadSpendReport: mocks.loadSpendReport }))

vi.mock('@/components/mission-control/spend/DailySpendChart', () => ({
  DailySpendChart: ({ rows }: { rows: unknown[] }) => <div data-testid="daily-chart">{rows.length} days</div>,
}))

import SpendPage from '../page'
import { saveSpendLimit } from '../actions'

const confirmed = '2026-01-01T00:00:00Z'

const REPORT = {
  window: { key: 'since-april', fromDay: '2026-04-01', toDay: '2026-10-13' },
  generatedAt: '2026-10-13T08:00:00Z',
  vendors: [
    { vendor: 'byteplus', label: 'BytePlus', source: 'vendor_bill', totalUsd: 4274.52, error: null },
    { vendor: 'openrouter', label: 'OpenRouter', source: 'our_records', totalUsd: 1203.58, error: null },
    { vendor: 'fal', label: 'FAL', source: 'our_records', totalUsd: 0, error: 'FAL_BILLING_KEY is unset' },
  ],
  chart: [{ date: '2026-10-12', byteplus: 60, openrouter: 5, fal: 0, gemini: 0, dashscope: 0 }],
  people: [
    { key: 'u-fahad', email: 'fahad@a47.ae', byVendor: { byteplus: 930, openrouter: 0, fal: 0, gemini: 0, dashscope: 0 }, totalUsd: 930 },
    { key: 'unmatched', email: null, byVendor: { byteplus: 12, openrouter: 0, fal: 0, gemini: 0, dashscope: 0 }, totalUsd: 12 },
  ],
  peopleError: null,
  alerts: [{ vendor: 'byteplus', kind: 'unpaid', level: 'critical', message: 'BytePlus Account 1 has $345.71 unpaid.' }],
  byteplusAccounts: [
    {
      label: 'Account 1',
      accountId: '3001004363',
      totalUsd: 4124.74,
      balance: { accountId: '3001004363', availableUsd: 2654.29, creditLimitUsd: 3000, arrearsUsd: 345.71, cashUsd: 0, creditUsedUsd: 345.71 },
      error: null,
    },
    { label: 'Account 2', accountId: '3000830066', totalUsd: 149.78, balance: null, error: 'balance down' },
  ],
  wallets: {
    fal: { ok: false, provider: 'fal', reason: 'missing_key', detail: 'FAL_BILLING_KEY and FAL_KEY are unset' },
    openrouter: { ok: true, provider: 'openrouter', remaining: 42.5, dailyBurn: null, lastTopup: null, source: 'x' },
  },
  limits: [{ vendor: 'byteplus', dailyUsd: 1, monthlyUsd: null }],
}

async function renderPage(searchParams: Record<string, string> = {}) {
  render(await SpendPage({ searchParams: Promise.resolve(searchParams) }))
}

describe('/mission-control/spend (ENG-1242)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.loadSpendReport.mockResolvedValue(REPORT)
    mocks.upsert.mockResolvedValue({ error: null })
  })

  it('opens for Ken and shows totals, accounts, wallets, alerts and chart, not people', async () => {
    mocks.user.value = { id: 'ken', email: 'ken@a47.ae', email_confirmed_at: confirmed }
    await renderPage()

    expect(screen.getByRole('heading', { name: 'Spending' })).toBeInTheDocument()
    expect(screen.getByTestId('vendor-byteplus')).toHaveTextContent('$4,274.52')
    expect(screen.getByTestId('vendor-byteplus')).toHaveTextContent("From the vendor's own bill")
    expect(screen.getByTestId('vendor-byteplus')).toHaveTextContent('Last updated 13 Oct')
    expect(screen.getByTestId('vendor-fal')).toHaveTextContent("Couldn't fetch all of it: FAL_BILLING_KEY is unset")
    expect(screen.getByTestId('byteplus-3001004363')).toHaveTextContent('$4,124.74')
    expect(screen.getByTestId('byteplus-3001004363')).toHaveTextContent('$345.71 of $3,000.00')
    expect(screen.getByTestId('byteplus-3000830066')).toHaveTextContent('$149.78')
    expect(screen.getByTestId('byteplus-3000830066')).toHaveTextContent("Couldn't fetch: balance down")
    expect(screen.getByRole('alert')).toHaveTextContent('BytePlus Account 1 has $345.71 unpaid.')
    expect(screen.getByText('$42.50')).toBeInTheDocument()
    expect(screen.getByTestId('daily-chart')).toBeInTheDocument()
    expect(screen.queryByText('Spend per person')).not.toBeInTheDocument()
    expect(screen.queryByText('Alert limits')).not.toBeInTheDocument()
  })

  it('opens for Andre and passes the chosen window through', async () => {
    mocks.user.value = { id: 'andre', email: 'andreteow01@gmail.com', email_confirmed_at: confirmed }
    await renderPage({ from: '2026-04-01', to: '2026-10-11' })
    expect(mocks.loadSpendReport).toHaveBeenCalledWith(expect.anything(), { key: 'custom', fromDay: '2026-04-01', toDay: '2026-10-11' })
  })

  it('sends any other staff login back to Mission Control without reading a single bill', async () => {
    mocks.user.value = { id: 'fahad', email: 'fahad@a47.ae', email_confirmed_at: confirmed }
    await expect(renderPage()).rejects.toThrow('REDIRECT:/mission-control')
    expect(mocks.loadSpendReport).not.toHaveBeenCalled()
  })

  it('sends a signed-out visitor to log in', async () => {
    mocks.user.value = null
    await expect(renderPage()).rejects.toThrow('REDIRECT:/auth/login')
    expect(mocks.loadSpendReport).not.toHaveBeenCalled()
  })

  it('shows a clear message when the whole report fails', async () => {
    mocks.user.value = { id: 'ken', email: 'ken@a47.ae', email_confirmed_at: confirmed }
    mocks.loadSpendReport.mockRejectedValue(new Error('boom'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await renderPage()
    expect(screen.getByText('The spending report could not be built. Try again in a minute.')).toBeInTheDocument()
  })
})

describe('saveSpendLimit', () => {
  function form(fields: Record<string, string>) {
    const data = new FormData()
    for (const [key, value] of Object.entries(fields)) data.set(key, value)
    return data
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.upsert.mockResolvedValue({ error: null })
  })

  it('saves an owner\'s limit', async () => {
    mocks.user.value = { id: 'ken', email: 'ken@a47.ae', email_confirmed_at: confirmed }
    await saveSpendLimit(form({ vendor: 'byteplus', daily_usd: '1', monthly_usd: '' }))
    expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({ vendor: 'byteplus', daily_usd: 1, monthly_usd: null, updated_by: 'ken' }))
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/mission-control/spend')
  })

  it('refuses other staff even when they post the form directly', async () => {
    mocks.user.value = { id: 'fahad', email: 'fahad@a47.ae', email_confirmed_at: confirmed }
    await expect(saveSpendLimit(form({ vendor: 'byteplus', daily_usd: '1' }))).rejects.toThrow('REDIRECT:/mission-control')
    expect(mocks.upsert).not.toHaveBeenCalled()
  })

  it('ignores an unknown vendor or a bad amount', async () => {
    mocks.user.value = { id: 'ken', email: 'ken@a47.ae', email_confirmed_at: confirmed }
    await saveSpendLimit(form({ vendor: 'kling', daily_usd: '1' }))
    await saveSpendLimit(form({ vendor: 'byteplus', daily_usd: 'lots' }))
    expect(mocks.upsert).not.toHaveBeenCalled()
  })
})
