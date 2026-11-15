import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'

import { routerMockState, routerPrefetch, routerReplace } from '../__tests__/fixtures/router-mock'

vi.mock('next/navigation', async () => (await import('../__tests__/fixtures/router-mock')).makeRouterMock())
const view = vi.hoisted(() => ({ ownBrand: false }))
vi.mock('./ClientViewProvider', () => ({
  useClientView: () => ({ workspaceId: 'ws-1', workspaceName: 'Pandan Lane', canReview: true, ownBrand: view.ownBrand, refreshCounts: vi.fn() }),
}))

import { workbenchTitle } from '@/lib/workspace/workbench-title'
import { approvalsDocumentTitle, approvalsPageTitle } from './approvals-page-title'
import { ClientApprovals, itemTimeLine, type FeedItemLite } from './ClientApprovals'
import { formatSlot } from './post-slot'

const CREATED = new Date(2026, 9, 6, 10, 0).toISOString() // Tue 6 Oct
const REVIEWED = new Date(2026, 9, 7, 15, 0).toISOString() // Wed 7 Oct
const SOON = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000)
SOON.setMinutes(0, 0, 0)
const SLOT = SOON.toISOString()

function item(over: Partial<FeedItemLite> = {}): FeedItemLite {
  return {
    id: 'p1',
    title: 'Cans are here',
    thumbnailUrl: 'https://cdn.example/p1.png',
    formatName: 'Social Post',
    reviewStatus: 'pending_review',
    reviewedAt: null,
    createdAt: CREATED,
    hasCarousel: false,
    imageCount: 1,
    ...over,
  }
}

interface Pages {
  pending_review?: { items: FeedItemLite[]; hasMore?: boolean; regulated?: boolean } | 'error'
  rejected?: { items: FeedItemLite[]; hasMore?: boolean } | 'error'
  approved?: { items: FeedItemLite[]; hasMore?: boolean } | 'error'
  calendar?: unknown | 'error'
}

const fetchMock = vi.fn()
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function routes(p: Pages) {
  fetchMock.mockImplementation(async (input: string) => {
    const url = new URL(input, 'http://localhost')
    if (url.pathname === '/api/content-feed') {
      expect(url.searchParams.get('workspace_id')).toBe('ws-1')
      expect(url.searchParams.get('limit')).toBe('50')
      const page = p[url.searchParams.get('status') as 'pending_review' | 'rejected' | 'approved']
      if (page === 'error') return json({ error: 'Failed to fetch content feed' }, 500)
      return json({ items: page?.items ?? [], nextCursor: null, hasMore: page?.hasMore ?? false, regulated: (page as { regulated?: boolean })?.regulated ?? false, canRetract: false })
    }
    if (url.pathname === '/api/w/ws-1/calendar') {
      if (p.calendar === 'error' || p.calendar === undefined) return json({ error: 'nope' }, 500)
      return json(p.calendar)
    }
    return json({}, 404)
  })
}

const tab = (name: RegExp) => screen.getByRole('tab', { name })

beforeEach(() => {
  routerMockState.reset('/w/ws-1/approvals')
  routerReplace.mockClear()
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('approvals page titles', () => {
  it('uses one name for the heading and the browser tab, and unknown tabs stay on waiting', () => {
    expect(approvalsPageTitle(null)).toBe('Awaiting your approval')
    expect(approvalsPageTitle('changes')).toBe('Changes requested')
    expect(approvalsPageTitle('approved')).toBe('Approved')
    expect(approvalsPageTitle('nope')).toBe('Awaiting your approval')
    expect(approvalsPageTitle(['approved', 'changes'])).toBe('Approved')
    expect(approvalsDocumentTitle('changes')).toBe(workbenchTitle('Changes requested'))
    expect(approvalsDocumentTitle('approved')).toBe(workbenchTitle('Approved'))
    expect(approvalsDocumentTitle(null)).toBe(workbenchTitle('Awaiting your approval'))
  })
})

describe('ClientApprovals', () => {
  it('shows the three tabs with counts, 50+ when there are more', async () => {
    routes({
      pending_review: { items: [item(), item({ id: 'p2', title: 'Second' })] },
      rejected: { items: [item({ id: 'p3', reviewStatus: 'rejected' })] },
      approved: { items: Array.from({ length: 50 }, (_, i) => item({ id: `a${i}`, reviewStatus: 'approved' })), hasMore: true },
    })
    render(<ClientApprovals />)

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Awaiting your approval')
    expect(document.title).toBe(approvalsDocumentTitle('waiting'))
    await waitFor(() => expect(tab(/^Waiting/)).toHaveTextContent(/·\s2$/))
    expect(tab(/^Changes requested/)).toHaveTextContent(/·\s1$/)
    expect(tab(/^Changes requested/)).toHaveTextContent('Changes') // phone label
    expect(tab(/^Approved/)).toHaveTextContent(/·\s50\+$/)
    expect(tab(/^Waiting/)).toHaveAttribute('aria-selected', 'true')
  })

  it('waiting rows: time line, title, meta and a Review link, with no status chip', async () => {
    routes({
      pending_review: { items: [item(), item({ id: 'p2', title: 'Carousel post', imageCount: 5, hasCarousel: true })] },
      rejected: { items: [] },
      approved: { items: [] },
      calendar: { entries: [{ contentOutputId: 'p2', at: SLOT, status: 'awaiting' }], postingTimes: null },
    })
    render(<ClientApprovals />)

    const review = await screen.findByRole('link', { name: 'Review: Cans are here' })
    expect(review).toHaveAttribute('href', '/w/ws-1/approvals/p1?from=approvals')
    const row = review.closest('li') as HTMLElement
    expect(within(row).getByText('Sent Tue 6 Oct')).toBeInTheDocument()
    expect(within(row).getByText('Social Post')).toBeInTheDocument()
    expect(within(row).queryByText('Awaiting approval')).not.toBeInTheDocument()

    const carouselRow = screen.getByRole('link', { name: 'Review: Carousel post' }).closest('li') as HTMLElement
    expect(within(carouselRow).getByText('Instagram feed · Carousel, 5 slides')).toBeInTheDocument()
    expect(within(carouselRow).getByRole('img', { name: 'Carousel' })).toBeInTheDocument()
    expect(await within(carouselRow).findByText(`Posts ${formatSlot(SLOT)}`)).toBeInTheDocument()

    // Desktop "Coming up" card from the calendar.
    expect(screen.getByRole('heading', { name: 'Coming up' })).toBeInTheDocument()
  })

  it('ENG-1226 — a post is prefetched only when its row is pointed at, focused or touched', async () => {
    routerPrefetch.mockClear()
    routes({
      pending_review: { items: [item(), item({ id: 'p2', title: 'Carousel post' })] },
      rejected: { items: [] },
      approved: { items: [] },
    })
    render(<ClientApprovals />)
    const review = await screen.findByRole('link', { name: 'Review: Cans are here' })
    expect(routerPrefetch).not.toHaveBeenCalled()

    fireEvent.mouseEnter(review)
    expect(routerPrefetch).toHaveBeenCalledTimes(1)
    expect(routerPrefetch).toHaveBeenCalledWith('/w/ws-1/approvals/p1?from=approvals')

    fireEvent.touchStart(screen.getByRole('link', { name: 'Review: Carousel post' }))
    expect(routerPrefetch).toHaveBeenLastCalledWith('/w/ws-1/approvals/p2?from=approvals')
  })

  it('switches tabs through the URL, and other tabs show chips and View links', async () => {
    routes({
      pending_review: { items: [item()] },
      rejected: { items: [item({ id: 'p3', title: 'Reworked', reviewStatus: 'rejected', reviewedAt: REVIEWED })] },
      approved: { items: [item({ id: 'p4', title: 'Approved one', reviewStatus: 'approved', reviewedAt: REVIEWED })] },
    })
    render(<ClientApprovals />)
    await screen.findByRole('link', { name: 'Review: Cans are here' })
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Awaiting your approval')

    fireEvent.click(tab(/^Changes requested/))
    expect(routerReplace).toHaveBeenCalledWith('/w/ws-1/approvals?tab=changes', { scroll: false })
    const viewLink = await screen.findByRole('link', { name: 'View: Reworked' })
    const row = viewLink.closest('li') as HTMLElement
    expect(within(row).getByText('Changes requested')).toBeInTheDocument()
    expect(within(row).getByText('You asked Wed 7 Oct')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Changes requested')
    expect(document.title).toBe(approvalsDocumentTitle('changes'))

    fireEvent.keyDown(tab(/^Changes requested/), { key: 'ArrowRight' })
    expect(await screen.findByRole('link', { name: 'View: Approved one' })).toBeInTheDocument()
    expect(screen.getByText('Approved Wed 7 Oct')).toBeInTheDocument()
    expect(screen.getByText('Scheduled')).toBeInTheDocument()
    expect(tab(/^Approved/)).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Approved')
    expect(screen.getByRole('heading', { level: 1 })).not.toHaveTextContent('Awaiting your approval')
    expect(document.title).toBe(approvalsDocumentTitle('approved'))
  })

  it('opens a deep link on that tab title', async () => {
    routerReplace('/w/ws-1/approvals?tab=changes')
    routes({
      pending_review: { items: [item()] },
      rejected: { items: [item({ id: 'p3', title: 'Reworked', reviewStatus: 'rejected' })] },
      approved: { items: [] },
    })
    render(<ClientApprovals />)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Changes requested')
    expect(document.title).toBe(approvalsDocumentTitle('changes'))
    expect(tab(/^Changes requested/)).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByRole('link', { name: 'View: Reworked' })).toBeInTheDocument()
  })

  it('ENG-2116: a customer on their own brand is told their chat posts show up here', async () => {
    view.ownBrand = true
    routes({ pending_review: { items: [] }, rejected: { items: [] }, approved: { items: [] } })
    render(<ClientApprovals />)
    expect(await screen.findByText('Posts you make for this brand in chat show up here.')).toBeInTheDocument()
    expect(screen.queryByText(/editor-in-chief/)).not.toBeInTheDocument()
    view.ownBrand = false
  })

  it('shows the caught-up state when nothing is waiting', async () => {
    routes({ pending_review: { items: [] }, rejected: { items: [] }, approved: { items: [] } })
    render(<ClientApprovals />)
    expect(await screen.findByRole('heading', { name: "You're all caught up" })).toBeInTheDocument()
    expect(screen.getByText('Your editor-in-chief is drafting the next posts.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open calendar' })).toHaveAttribute('href', '/w/ws-1/calendar')
    // The calendar endpoint failed: no Coming up card, and nothing breaks.
    expect(screen.queryByRole('heading', { name: 'Coming up' })).not.toBeInTheDocument()
  })

  it('shows an error with Try again, and recovers', async () => {
    routes({ pending_review: 'error', rejected: { items: [] }, approved: { items: [] } })
    render(<ClientApprovals />)
    expect(await screen.findByText("We couldn't load your posts")).toBeInTheDocument()

    routes({ pending_review: { items: [item()] }, rejected: { items: [] }, approved: { items: [] } })
    fireEvent.click(screen.getByRole('button', { name: /Try again/ }))
    expect(await screen.findByRole('link', { name: 'Review: Cans are here' })).toBeInTheDocument()
  })

  it('explains a regulated workspace', async () => {
    routes({ pending_review: { items: [item()], regulated: true }, rejected: { items: [] }, approved: { items: [] } })
    render(<ClientApprovals />)
    expect(await screen.findByRole('note')).toHaveTextContent(/compliance review/)
  })
})

describe('itemTimeLine', () => {
  it('prefers the calendar slot on every tab', () => {
    expect(itemTimeLine('changes', item({ reviewedAt: REVIEWED }), SLOT)).toBe(`Posts ${formatSlot(SLOT)}`)
    expect(itemTimeLine('approved', item({ reviewedAt: null }), null)).toBe('Approved')
  })
})
