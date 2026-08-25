/**
 * ENG-404 U4 — the country → regulator picker (R5, R6; KD4).
 *
 * Radix's `Select` does not open under jsdom's pointer model, so these cover the states around the
 * dropdown rather than clicking through its listbox: what it fetches, and the three notices that
 * must not be confusable with each other — nothing approved yet, the list failed to load, and the
 * client is currently set to something that is not an approved rulebook.
 *
 * That last one is the live production state, and it is the reason the notice exists: an operator
 * looking at that client sees two empty dropdowns and no explanation unless the component says so.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'

import { JurisdictionPairPicker } from '@/components/compliance/JurisdictionPairPicker'

const WS = 'workspace-1'

const UAE = {
  countryCode: 'AE',
  countryName: 'United Arab Emirates',
  regulators: [
    {
      jurisdictionKey: 'AE-DFSA',
      regulatorCode: 'DFSA',
      regulatorName: 'Dubai Financial Services Authority',
    },
  ],
}

function mockPairs(countries: unknown[] | 'fail') {
  global.fetch = vi.fn(async () =>
    countries === 'fail'
      ? new Response('nope', { status: 500 })
      : new Response(JSON.stringify({ countries }), { status: 200 }),
  ) as unknown as typeof fetch
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('JurisdictionPairPicker', () => {
  it('loads the selectable pairs from the workspace-scoped route', async () => {
    mockPairs([UAE])
    render(<JurisdictionPairPicker workspaceId={WS} value={null} onChange={() => {}} />)
    await waitFor(() =>
      expect(vi.mocked(global.fetch).mock.calls[0][0]).toBe(
        `/api/w/${WS}/compliance-jurisdictions`,
      ),
    )
  })

  it('says so plainly when no rulebook is approved yet', async () => {
    mockPairs([])
    render(<JurisdictionPairPicker workspaceId={WS} value={null} onChange={() => {}} />)
    await waitFor(() =>
      expect(screen.getByText(/No regulator rulebooks are approved yet/i)).toBeInTheDocument(),
    )
    // …and does not ALSO claim the load failed. The two have different fixes.
    expect(screen.queryByText(/could not be loaded/i)).not.toBeInTheDocument()
  })

  it('a failed load reads as a failure, not as "nothing approved"', async () => {
    mockPairs('fail')
    render(<JurisdictionPairPicker workspaceId={WS} value={null} onChange={() => {}} />)
    await waitFor(() =>
      expect(screen.getByText(/could not be loaded/i)).toBeInTheDocument(),
    )
    expect(screen.queryByText(/No regulator rulebooks are approved yet/i)).not.toBeInTheDocument()
  })

  it('warns when the stored value is not an approved rulebook — the live broken client', async () => {
    mockPairs([UAE])
    render(
      <JurisdictionPairPicker
        workspaceId={WS}
        value="United Arab Emirates (UAE) Mainland"
        onChange={() => {}}
      />,
    )
    await waitFor(() =>
      expect(screen.getByText(/not an approved rulebook/i)).toBeInTheDocument(),
    )
    expect(screen.getByText('United Arab Emirates (UAE) Mainland')).toBeInTheDocument()
  })

  it('does not warn when the stored value IS an approved rulebook', async () => {
    mockPairs([UAE])
    render(<JurisdictionPairPicker workspaceId={WS} value="AE-DFSA" onChange={() => {}} />)
    await waitFor(() => expect(vi.mocked(global.fetch)).toHaveBeenCalled())
    expect(screen.queryByText(/not an approved rulebook/i)).not.toBeInTheDocument()
  })

  it('renders no free-text input at all', async () => {
    // The whole point of the unit: there must be no way to type a jurisdiction.
    mockPairs([UAE])
    const { container } = render(
      <JurisdictionPairPicker workspaceId={WS} value={null} onChange={() => {}} />,
    )
    await waitFor(() => expect(vi.mocked(global.fetch)).toHaveBeenCalled())
    expect(container.querySelectorAll('input[type="text"], textarea')).toHaveLength(0)
  })
})
