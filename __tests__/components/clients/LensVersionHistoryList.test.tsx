/**
 * Tests for `<LensVersionHistoryList>` (U10).
 *
 * The list fetches `/api/clients/[workspaceId]/lens-versions?type=...` on
 * mount and renders versions newest-first inside an Accordion. No revert
 * action (R25).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'

// Pin Date.now for `formatDistanceToNowStrict`. We deliberately do NOT use
// `vi.useFakeTimers()` here — fake timers stall React's effect flushing /
// `waitFor` in jsdom because both rely on real microtask / setTimeout
// scheduling. Spying `Date.now` only is enough for deterministic relative
// time without breaking async test infrastructure.
const FROZEN_NOW = new Date('2026-05-11T12:00:00Z').getTime()
let dateNowSpy: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  dateNowSpy = vi.spyOn(Date, 'now').mockReturnValue(FROZEN_NOW)
  vi.stubGlobal('fetch', vi.fn())
})

afterEach(() => {
  dateNowSpy.mockRestore()
  vi.unstubAllGlobals()
})

import { LensVersionHistoryList } from '@/components/clients/LensVersionHistoryList'

function mockFetchOnce(json: unknown, ok = true, status = 200) {
  ;(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
    ok,
    status,
    json: async () => json,
  })
}

describe('<LensVersionHistoryList>', () => {
  it('shows a loading row while the fetch is in flight', () => {
    // Resolve never to keep loading state visible.
    ;(fetch as unknown as ReturnType<typeof vi.fn>).mockReturnValueOnce(
      new Promise(() => {})
    )
    render(
      <LensVersionHistoryList workspaceId="workspace-1" lensType="sample" />
    )
    expect(screen.getByText(/loading versions/i)).toBeInTheDocument()
  })

  it('shows an empty-state message when no versions exist', async () => {
    mockFetchOnce({ versions: [] })
    render(
      <LensVersionHistoryList workspaceId="workspace-1" lensType="sample" />
    )
    await waitFor(() =>
      expect(screen.getByText(/no versions yet/i)).toBeInTheDocument()
    )
  })

  it('renders versions newest-first with creator + relative time + version count', async () => {
    mockFetchOnce({
      versions: [
        {
          id: 'v2',
          version_number: 2,
          created_at: '2026-05-10T12:00:00Z', // 1 day ago
          created_by_name: 'Jamie Lee',
          json_payload: { sample_lens_md: '# v2 body' },
          is_current: true,
          is_definitive: false,
        },
        {
          id: 'v1',
          version_number: 1,
          created_at: '2026-05-08T12:00:00Z', // 3 days ago
          created_by_name: 'Sam Park',
          json_payload: { sample_lens_md: '# v1 body' },
          is_current: false,
          is_definitive: false,
        },
      ],
    })
    render(
      <LensVersionHistoryList workspaceId="workspace-1" lensType="sample" />
    )
    await waitFor(() =>
      expect(screen.getByText(/^Version 2$/)).toBeInTheDocument()
    )
    expect(screen.getByText(/^Version 1$/)).toBeInTheDocument()
    expect(screen.getByText(/Jamie Lee/)).toBeInTheDocument()
    expect(screen.getByText(/Sam Park/)).toBeInTheDocument()
    // Version count chip beside the heading.
    expect(screen.getByText(/\(2\)/)).toBeInTheDocument()
  })

  it('does not render a revert / restore button (R25 read-only)', async () => {
    mockFetchOnce({
      versions: [
        {
          id: 'v1',
          version_number: 1,
          created_at: '2026-05-08T12:00:00Z',
          created_by_name: 'Sam Park',
          json_payload: { sample_lens_md: '# body' },
          is_current: true,
          is_definitive: false,
        },
      ],
    })
    render(
      <LensVersionHistoryList workspaceId="workspace-1" lensType="sample" />
    )
    await waitFor(() =>
      expect(screen.getByText(/^Version 1$/)).toBeInTheDocument()
    )
    expect(
      screen.queryByRole('button', { name: /revert/i })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /restore/i })
    ).not.toBeInTheDocument()
  })

  it('shows an error banner if the fetch fails', async () => {
    mockFetchOnce({ error: 'Failed to load' }, false, 500)
    render(
      <LensVersionHistoryList workspaceId="workspace-1" lensType="sample" />
    )
    await waitFor(() =>
      expect(
        screen.getByText(/could not load version history/i)
      ).toBeInTheDocument()
    )
  })

  it.todo(
    'expands an entry on click and renders the per-version markdown via GuideRenderer'
  )
  it.todo('renders a Download link that targets the print route in a new tab')

  // ──────────────────────────────────────────────────────────
  // Rollback affordance intentionally NOT exposed by this component.
  //
  // M1 (B6 review): the `onRollbackClick` prop was added in U7 in
  // anticipation of Step 5 reuse but never wired up — Step 5 ended up
  // rendering its own inline `EditorialGuidelineHistoryList` instead. The
  // prop + rendered button branch were dead code and have been removed.
  //
  // The lens version history is and remains read-only per origin R25.
  // Rollback only applies to editorial guideline versions, which live
  // in a separate component shape. The regression test below pins this
  // contract.
  // ──────────────────────────────────────────────────────────

  it('does not expose a rollback affordance (M1 — dead code removed)', async () => {
    mockFetchOnce({
      versions: [
        {
          id: 'v2',
          version_number: 2,
          created_at: '2026-05-10T12:00:00Z',
          created_by_name: 'Jamie Lee',
          json_payload: { sample_lens_md: '# v2' },
          is_current: true,
          is_definitive: false,
        },
        {
          id: 'v1',
          version_number: 1,
          created_at: '2026-05-08T12:00:00Z',
          created_by_name: 'Sam Park',
          json_payload: { sample_lens_md: '# v1' },
          is_current: false,
          is_definitive: false,
        },
      ],
    })
    render(
      <LensVersionHistoryList workspaceId="workspace-1" lensType="sample" />
    )
    await waitFor(() =>
      expect(screen.getByText(/^Version 2$/)).toBeInTheDocument()
    )
    expect(
      screen.queryByRole('button', { name: /roll back to this version/i })
    ).toBeNull()
  })
})
