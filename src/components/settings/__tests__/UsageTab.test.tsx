import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CreditBalanceContext } from '@/components/credits/credit-balance-context'
import type { UsageActivityItem, UsageActivityPage } from '@/lib/usage/usage-activity'
import type { UsageSnapshot } from '@/lib/usage/usage-snapshot'
import { UsageTab } from '../UsageTab'

// Creator: a $3.75 week (375 cents), 40% used. The page must never print the week in dollars.
const USAGE: UsageSnapshot = {
  plan: 'creator', weeklyLimitCents: 375, usedCents: 150, resetsAt: '2026-10-28T07:00:00.000Z', extraCents: 10_000, isStaff: false,
} as UsageSnapshot

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function job(over: Partial<UsageActivityItem> = {}): UsageActivityItem {
  return {
    id: 'mr:1', at: '2026-10-24T08:29:00.000Z', kind: 'job', category: 'video', title: 'Seedance 2.5 video', detail: '5s @ 480p',
    weeklyCents: 68, extraCents: 0, unsplitCents: 0, returnedInFull: false, resultHref: null, ledgerId: 'ledger-1', hasRequestDetails: false, ...over,
  }
}

function page(over: Partial<UsageActivityPage> = {}): UsageActivityPage {
  return { items: [], nextBefore: null, week: { rows: [], extraSpentCents: 0 }, ...over }
}

function renderTab(usage: UsageSnapshot | null = USAGE) {
  return render(
    <CreditBalanceContext.Provider value={{ balance: null, usage, refresh: async () => {} }}>
      <UsageTab />
    </CreditBalanceContext.Provider>,
  )
}

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks() })

describe('UsageTab (ENG-1637)', () => {
  it('shows the empty state when there is no activity', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response(page()))
    vi.stubGlobal('fetch', fetchMock)
    renderTab()

    expect(await screen.findByText('No usage activity yet.')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith('/api/usage/activity')
    expect(screen.getByText("Nothing has used this week's usage yet.")).toBeInTheDocument()
  })

  it('retries a failed activity request', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ error: 'History unavailable' }, 500))
      .mockResolvedValueOnce(response(page()))
    vi.stubGlobal('fetch', fetchMock)
    renderTab()

    expect(await screen.findByRole('alert')).toHaveTextContent('History unavailable')
    expect(screen.getByRole('heading', { name: 'Usage activity unavailable' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Retry activity' }))
    expect(await screen.findByText('No usage activity yet.')).toBeInTheDocument()
  })

  it('shows the week bar, where the week went, and one row per job — the week as a share, never dollars', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(page({
      week: { rows: [{ category: 'video', jobs: 2, weeklyCents: 105 }, { category: 'image', jobs: 1, weeklyCents: 27 }], extraSpentCents: 420 },
      items: [
        job(),
        job({ id: 'mr:2', category: 'image', title: 'AI image', detail: null, weeklyCents: 27, resultHref: '/dashboard/library?item=img-1' }),
        job({ id: 'mr:3', weeklyCents: 0, extraCents: 101 }),
        job({ id: 'mr:4', weeklyCents: 0, returnedInFull: true }),
        job({ id: 'tx-9', kind: 'added', category: null, title: 'Extra usage bought', detail: null, weeklyCents: 0, extraCents: 2000 }),
      ],
    }))))
    const { container } = renderTab()

    const list = await screen.findByRole('list', { name: 'Usage activity' })
    expect(screen.getByText('40% used')).toBeInTheDocument()
    const byType = screen.getByRole('list', { name: 'This week by type' })
    expect(within(byType).getByText('Videos').closest('li')).toHaveTextContent('2 jobs28% of week')
    expect(within(byType).getByText('Images').closest('li')).toHaveTextContent('1 job7% of week')
    expect(screen.getByText('$4.20')).toBeInTheDocument()

    const rows = within(list).getAllByRole('listitem')
    expect(rows).toHaveLength(5)
    expect(rows[0]).toHaveTextContent('18% of week')
    expect(rows[1]).toHaveTextContent('7% of week')
    expect(within(rows[1]).getByRole('link', { name: 'Open result' })).toHaveAttribute('href', '/dashboard/library?item=img-1')
    expect(rows[2]).toHaveTextContent('$1.01 extra usage')
    expect(rows[3]).toHaveTextContent('Returned in full')
    expect(rows[4]).toHaveTextContent('+$20.00 extra usage')
    // $0.68 / $1.05 / $3.75 would be the week in dollars.
    expect(container).not.toHaveTextContent(/\$0\.68|\$1\.05|\$0\.27|\$3\.75|\$2\.25/)
  })

  it('offers the Mission Control filter whenever there is Mission Control activity, even from an earlier week (ENG-1654)', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url === '/api/usage/activity') return response(page({ hasAgentActivity: true, items: [job({ id: 'dd:1', category: 'agent', title: 'Mission Control message' })] }))
      if (url === '/api/usage/activity?type=agent') return response(page({ week: null, items: [job({ id: 'dd:1', category: 'agent', title: 'Mission Control message' })] }))
      return response({ error: 'unexpected' }, 500)
    })
    vi.stubGlobal('fetch', fetchMock)
    renderTab()

    const filters = await screen.findByRole('group', { name: 'Filter by type' })
    await userEvent.click(await within(filters).findByRole('button', { name: 'Mission Control' }))
    expect(fetchMock).toHaveBeenCalledWith('/api/usage/activity?type=agent')
    expect(await screen.findByText('Mission Control message')).toBeInTheDocument()
    // The filtered page carries no check, so the filter stays; back on All the check is read again.
    expect(within(filters).getByRole('button', { name: 'Mission Control' })).toBeInTheDocument()
    await userEvent.click(within(filters).getByRole('button', { name: 'All' }))
    await waitFor(() => expect(fetchMock.mock.calls.filter(([url]) => url === '/api/usage/activity')).toHaveLength(2))
    expect(within(filters).getByRole('button', { name: 'Mission Control' })).toBeInTheDocument()
  })

  it('hides the Mission Control filter from people who never used it', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(page({ hasAgentActivity: false, items: [job()] }))))
    renderTab()

    const filters = await screen.findByRole('group', { name: 'Filter by type' })
    await screen.findByText('Seedance 2.5 video')
    expect(within(filters).queryByRole('button', { name: 'Mission Control' })).not.toBeInTheDocument()
  })

  it('filters by type, downloads the same filter as CSV, and loads more without repeating a job', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url === '/api/usage/activity') return response(page({ items: [job()], nextBefore: '2026-10-24T08:00:00.000Z~11111111-1111-4111-8111-111111111111' }))
      if (url === '/api/usage/activity?before=2026-10-24T08%3A00%3A00.000Z%7E11111111-1111-4111-8111-111111111111') return response(page({ week: null, items: [job(), job({ id: 'mr:5', title: 'Kling video' })] }))
      if (url === '/api/usage/activity?type=image') return response(page({ items: [job({ id: 'mr:2', category: 'image', title: 'AI image' })] }))
      return response({ error: 'unexpected' }, 500)
    })
    vi.stubGlobal('fetch', fetchMock)
    renderTab()

    await screen.findByText('Seedance 2.5 video')
    expect(screen.getByRole('link', { name: 'Download CSV' })).toHaveAttribute('href', '/api/usage/activity?format=csv')
    await userEvent.click(screen.getByRole('button', { name: 'Show more' }))
    expect(await screen.findByText('Kling video')).toBeInTheDocument()
    expect(screen.getAllByText('Seedance 2.5 video')).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument()

    await userEvent.click(within(screen.getByRole('group', { name: 'Filter by type' })).getByRole('button', { name: 'Images' }))
    expect(await screen.findByText('AI image')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Download CSV' })).toHaveAttribute('href', '/api/usage/activity?format=csv&type=image')
  })

  it('never lets a slow reply for an old filter overwrite the list for the new one', async () => {
    let releaseVideos: (value: Response) => void = () => {}
    const fetchMock = vi.fn((url: string) => {
      if (url === '/api/usage/activity') return Promise.resolve(response(page({ items: [job({ title: 'Everything row' })] })))
      if (url === '/api/usage/activity?type=video') return new Promise<Response>((resolve) => { releaseVideos = resolve })
      if (url === '/api/usage/activity?type=music') return Promise.resolve(response(page({ items: [job({ id: 'mu:1', category: 'music', title: 'Music generation' })] })))
      return Promise.resolve(response({ error: 'unexpected' }, 500))
    })
    vi.stubGlobal('fetch', fetchMock)
    renderTab()
    await screen.findByText('Everything row')
    const filters = screen.getByRole('group', { name: 'Filter by type' })
    await userEvent.click(within(filters).getByRole('button', { name: 'Videos' }))
    await userEvent.click(within(filters).getByRole('button', { name: 'Music & sound' }))
    expect(await screen.findByText('Music generation')).toBeInTheDocument()
    releaseVideos(response(page({ items: [job({ title: 'Late video reply' })] })))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(screen.queryByText('Late video reply')).not.toBeInTheDocument()
    expect(screen.getByText('Music generation')).toBeInTheDocument()
  })

  it('fetches a linked request prompt only after the user expands its row', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response(page({ items: [job({ hasRequestDetails: true })] })))
      .mockResolvedValueOnce(response({ request: { kind: 'video', prompt: 'A quiet cinematic interview.', negativePrompt: null, settings: { model: 'seedance-2-5', duration: 5 } } }))
    vi.stubGlobal('fetch', fetchMock)
    renderTab()

    await userEvent.click(await screen.findByRole('button', { name: 'View request details' }))
    expect(fetchMock).toHaveBeenLastCalledWith('/api/credits/transactions/ledger-1')
    expect(await screen.findByText('A quiet cinematic interview.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Hide request details' }))
    expect(screen.queryByText('A quiet cinematic interview.')).not.toBeInTheDocument()
  })

  it('says a charge recorded while unlimited was not charged', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(page({ items: [job({ weeklyCents: 0, unsplitCents: 53 })] }))))
    renderTab()
    expect(await screen.findByText('Not charged (unlimited)')).toBeInTheDocument()
    expect(screen.queryByText(/\$0\.53/)).not.toBeInTheDocument()
  })
})
