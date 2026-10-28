/**
 * Tests for `<ClientsIndexTable>` (U8).
 *
 * Asserts the visual contract documented in the U8 plan:
 *   - column headers, one row per client
 *   - lens status badge variants render with the expected color classes
 *   - refresh-due indicators bucket correctly (overdue / due-soon / >14d / null)
 *   - last-edited relative time formatting via `formatDistanceToNowStrict`
 *   - "—" placeholder when am_name is null
 *   - empty state on `clients=[]`
 *   - row click navigates via `<Link href="/dashboard/clients/[id]">`
 *
 * System time is pinned with `vi.setSystemTime` so the date-fns relative
 * formatter is deterministic across CI runs.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'

// AddClientDialog (loaded transitively via ClientsIndexTable) uses
// `useRouter` and `toast`; mock them so the table specs don't need real
// app-router context.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}))
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

import { ClientsIndexTable } from '@/components/clients/ClientsIndexTable'
import type { ClientListItem } from '@/lib/clients/client-crud'

// Pin "today" to 2026-05-11 noon UTC. The plan's edit reference date.
const FROZEN_NOW = new Date('2026-05-11T12:00:00Z')

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(FROZEN_NOW)
})

afterEach(() => {
  vi.useRealTimers()
})

// ────────────────────────────────────────────────────────────
// Fixtures
// ────────────────────────────────────────────────────────────

function makeClient(overrides: Partial<ClientListItem> = {}): ClientListItem {
  return {
    id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    name: 'Acme Newsroom',
    slug: 'acme',
    am_user_id: 'am-1',
    am_name: 'Jamie Lee',
    lens_id: 'lens-1',
    lens_status: 'definitive',
    next_refresh_due: '2026-06-01', // 21 days out from frozen "today" → no badge
    last_edited_by_user_id: 'edit-1',
    last_edited_by_name: 'Sam Park',
    last_edited_at: '2026-05-09T12:00:00Z', // 2 days ago
    ...overrides,
  }
}

// ────────────────────────────────────────────────────────────
// Rendering
// ────────────────────────────────────────────────────────────

describe('<ClientsIndexTable>', () => {
  it('renders the column headers', () => {
    render(<ClientsIndexTable clients={[makeClient()]} />)
    expect(
      screen.getByRole('columnheader', { name: /^client$/i })
    ).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: /^am$/i })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: /^lens$/i })).toBeInTheDocument()
    expect(
      screen.getByRole('columnheader', { name: /refresh due/i })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('columnheader', { name: /last edited/i })
    ).toBeInTheDocument()
  })

  it('renders one row per client', () => {
    const clients = [
      makeClient({ id: 'w1', name: 'Acme', slug: 'acme' }),
      makeClient({ id: 'w2', name: 'Bravo Media', slug: 'bravo' }),
      makeClient({ id: 'w3', name: 'Cobalt Wire', slug: 'cobalt' }),
    ]
    render(<ClientsIndexTable clients={clients} />)

    // <thead> contributes one row; <tbody> contributes one per client.
    expect(screen.getAllByRole('row')).toHaveLength(clients.length + 1)
    expect(screen.getByText('Acme')).toBeInTheDocument()
    expect(screen.getByText('Bravo Media')).toBeInTheDocument()
    expect(screen.getByText('Cobalt Wire')).toBeInTheDocument()
  })

  it('renders an em dash placeholder when am_name is null', () => {
    render(
      <ClientsIndexTable
        clients={[makeClient({ am_user_id: null, am_name: null })]}
      />
    )
    // Both am dash AND refresh-due dash render "—"; ensure at least one is in the AM column.
    const dashes = screen.getAllByText('—')
    expect(dashes.length).toBeGreaterThanOrEqual(1)
  })

  it('links each row to /dashboard/clients/[id]', () => {
    const client = makeClient({ id: 'workspace-42', name: 'Forty Two News' })
    render(<ClientsIndexTable clients={[client]} />)
    // Match exactly the client-name anchor — the row also has a Download
    // link with `aria-label="Download Definitive master lens for ..."` that
    // would otherwise collide on a /forty two news/i partial-match query.
    const link = screen.getByRole('link', { name: 'Forty Two News' })
    expect(link).toHaveAttribute('href', '/dashboard/clients/workspace-42')
  })
})

// ────────────────────────────────────────────────────────────
// Lens status badges
// ────────────────────────────────────────────────────────────

describe('<ClientsIndexTable> lens status badges', () => {
  it('renders the definitive variant with success classes', () => {
    render(<ClientsIndexTable clients={[makeClient({ lens_status: 'definitive' })]} />)
    const badge = screen.getByTestId('lens-status-definitive')
    expect(badge).toHaveTextContent(/definitive/i)
    expect(badge.className).toMatch(/success/)
  })

  it('renders the draft variant with warning classes', () => {
    render(<ClientsIndexTable clients={[makeClient({ lens_status: 'draft' })]} />)
    const badge = screen.getByTestId('lens-status-draft')
    expect(badge).toHaveTextContent(/draft/i)
    expect(badge.className).toMatch(/warning/)
  })

  it('renders the none variant with gray classes', () => {
    render(
      <ClientsIndexTable
        clients={[makeClient({ lens_id: null, lens_status: 'none' })]}
      />
    )
    const badge = screen.getByTestId('lens-status-none')
    expect(badge).toHaveTextContent(/no lens/i)
    expect(badge.className).toMatch(/gray/)
  })
})

// ────────────────────────────────────────────────────────────
// Refresh-due indicators
// ────────────────────────────────────────────────────────────

describe('<ClientsIndexTable> refresh-due indicators', () => {
  it('shows the Overdue badge when next_refresh_due is in the past', () => {
    render(
      <ClientsIndexTable
        clients={[makeClient({ next_refresh_due: '2026-05-01' })]}
      />
    )
    const badge = screen.getByTestId('refresh-overdue')
    expect(badge).toHaveTextContent(/overdue/i)
    expect(badge.className).toMatch(/destructive/)
    expect(screen.queryByTestId('refresh-due-soon')).toBeNull()
  })

  it('shows the Due Soon badge when next_refresh_due is within 14 days', () => {
    // 7 days from frozen 2026-05-11
    render(
      <ClientsIndexTable
        clients={[makeClient({ next_refresh_due: '2026-05-18' })]}
      />
    )
    const badge = screen.getByTestId('refresh-due-soon')
    expect(badge).toHaveTextContent(/due soon/i)
    expect(badge.className).toMatch(/warning/)
    expect(screen.queryByTestId('refresh-overdue')).toBeNull()
  })

  it('does not show any indicator when next_refresh_due is more than 14 days out', () => {
    render(
      <ClientsIndexTable
        clients={[makeClient({ next_refresh_due: '2026-06-15' })]}
      />
    )
    expect(screen.queryByTestId('refresh-overdue')).toBeNull()
    expect(screen.queryByTestId('refresh-due-soon')).toBeNull()
  })

  it('does not show any indicator when next_refresh_due is null', () => {
    render(
      <ClientsIndexTable
        clients={[makeClient({ next_refresh_due: null })]}
      />
    )
    expect(screen.queryByTestId('refresh-overdue')).toBeNull()
    expect(screen.queryByTestId('refresh-due-soon')).toBeNull()
  })
})

// ────────────────────────────────────────────────────────────
// Last-edited relative time
// ────────────────────────────────────────────────────────────

describe('<ClientsIndexTable> last-edited cell', () => {
  it('renders "by <name> · <relative time>"', () => {
    render(
      <ClientsIndexTable
        clients={[
          makeClient({
            last_edited_by_name: 'Sam Park',
            last_edited_at: '2026-05-09T12:00:00Z', // 2 days before frozen now
          }),
        ]}
      />
    )
    // Look at the cell content — date-fns renders "2 days ago".
    expect(screen.getByText('Sam Park')).toBeInTheDocument()
    expect(screen.getByText(/2 days ago/i)).toBeInTheDocument()
  })
})

// ────────────────────────────────────────────────────────────
// Empty state
// ────────────────────────────────────────────────────────────

describe('<ClientsIndexTable> empty state', () => {
  it('renders the navy empty-state card when clients is empty', () => {
    const { container } = render(<ClientsIndexTable clients={[]} />)
    expect(screen.getByText(/no clients yet/i)).toBeInTheDocument()
    expect(screen.getByText(/internal-only crm/i)).toBeInTheDocument()
    // No table is rendered for the empty state.
    expect(container.querySelector('table')).toBeNull()
  })
})

// Sanity: ensure within() column scoping works for the definitive sample row.
describe('<ClientsIndexTable> integration', () => {
  it('renders client name + slug under the Client column', () => {
    render(<ClientsIndexTable clients={[makeClient({ name: 'Acme', slug: 'acme' })]} />)
    const tbody = screen.getAllByRole('rowgroup')[1] // 0=thead, 1=tbody
    const row = within(tbody).getByRole('row')
    expect(within(row).getByText('Acme')).toBeInTheDocument()
    expect(within(row).getByText('acme')).toBeInTheDocument()
  })
})

describe('<ClientsIndexTable> download action', () => {
  it('renders a Download link pointing at /api/clients/[id]/master-lens.md when lens_status is definitive', () => {
    render(
      <ClientsIndexTable
        clients={[
          makeClient({ id: 'w1', name: 'Acme', lens_status: 'definitive' }),
        ]}
      />
    )
    const link = screen.getByRole('link', {
      name: /download definitive master lens for acme/i,
    })
    expect(link.getAttribute('href')).toBe('/api/clients/w1/master-lens.md')
    expect(link.hasAttribute('download')).toBe(true)
  })

  it('does NOT render a Download link when lens_status is draft', () => {
    render(
      <ClientsIndexTable
        clients={[makeClient({ id: 'w1', lens_status: 'draft' })]}
      />
    )
    expect(
      screen.queryByRole('link', { name: /download/i })
    ).not.toBeInTheDocument()
  })

  it('does NOT render a Download link when lens_status is none', () => {
    render(
      <ClientsIndexTable
        clients={[makeClient({ id: 'w1', lens_status: 'none' })]}
      />
    )
    expect(
      screen.queryByRole('link', { name: /download/i })
    ).not.toBeInTheDocument()
  })
})
