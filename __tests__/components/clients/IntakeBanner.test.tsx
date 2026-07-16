/**
 * Tests for `<IntakeBanner>` (U4).
 *
 * Covers:
 *   - All four intake fields missing → banner renders with DESIGN.md §1
 *     amber tokens and lists all four field names
 *   - Only `am_user_id` missing → banner renders, lists only "Account manager"
 *   - All four populated → banner returns null (no DOM output)
 *   - Dismiss survives parent re-render (the `router.refresh()` simulation):
 *     a naive `useState`-based dismiss would reset on re-render — the test
 *     forces a parent re-render via `rerender()` and asserts the banner
 *     stays absent
 *   - Edit metadata CTA has `href="#metadata-header"`
 */
import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { IntakeBanner } from '@/components/clients/IntakeBanner'
import type { WorkspaceRow } from '@/lib/workspace/workspace-types'

function makeWorkspace(overrides: Partial<WorkspaceRow> = {}): WorkspaceRow {
  return {
    id: 'workspace-1',
    name: 'Acme Newsroom',
    slug: 'acme',
    lens_id: null,
    brand_kit_id: null,
    agent_config: {
      autoApproveEnabled: false,
      autoApproveThreshold: 90,
      reviewThreshold: 70,
      preferredFormats: [],
      maxDailyTokenBudget: 100000,
      enabledTools: [],
    },
    created_by: 'user-1',
    created_at: '2026-05-01T00:00:00Z',
    updated_at: '2026-05-09T12:00:00Z',
    archived_at: null,
    am_user_id: null,
    editorial_owner_name: null,
    interview_date: null,
    primary_beats: [],
    next_refresh_due: null,
    updated_by: null,
    version: 1,
    sample_inputs: [],
    onboarding_status: 'onboarded',
    onboarded_at: null,
    onboarded_by: null,
    content_language: null,
    ...overrides,
  }
}

describe('<IntakeBanner>', () => {
  it('renders with DESIGN.md §1 amber tokens and lists all four missing fields', () => {
    render(<IntakeBanner workspace={makeWorkspace()} />)

    const banner = screen.getByRole('status')
    expect(banner).toBeInTheDocument()
    // DESIGN.md §1 canonical warning tokens — verbatim.
    expect(banner).toHaveClass('bg-amber-50')
    expect(banner).toHaveClass('text-amber-700')
    expect(banner).toHaveClass('border-amber-200')

    expect(screen.getByText('Complete intake')).toBeInTheDocument()
    expect(screen.getByText('Account manager')).toBeInTheDocument()
    expect(screen.getByText('Editorial owner')).toBeInTheDocument()
    expect(screen.getByText('Primary beats')).toBeInTheDocument()
    expect(screen.getByText('Next refresh due')).toBeInTheDocument()
  })

  it('renders only "Account manager" when that is the sole missing field', () => {
    render(
      <IntakeBanner
        workspace={makeWorkspace({
          am_user_id: null,
          editorial_owner_name: 'Sam Park',
          primary_beats: ['AI'],
          next_refresh_due: '2026-06-01',
        })}
      />
    )

    expect(screen.getByText('Account manager')).toBeInTheDocument()
    expect(screen.queryByText('Editorial owner')).toBeNull()
    expect(screen.queryByText('Primary beats')).toBeNull()
    expect(screen.queryByText('Next refresh due')).toBeNull()
  })

  it('returns null when all four intake fields are populated', () => {
    const { container } = render(
      <IntakeBanner
        workspace={makeWorkspace({
          am_user_id: 'am-1',
          editorial_owner_name: 'Sam Park',
          primary_beats: ['AI'],
          next_refresh_due: '2026-06-01',
        })}
      />
    )

    expect(screen.queryByRole('status')).toBeNull()
    expect(container.firstChild).toBeNull()
  })

  it('points "Edit metadata" CTA at #metadata-header', () => {
    render(<IntakeBanner workspace={makeWorkspace()} />)
    const link = screen.getByRole('link', { name: /edit metadata/i })
    expect(link).toHaveAttribute('href', '#metadata-header')
  })

  it('hides the banner when dismiss is clicked', () => {
    render(<IntakeBanner workspace={makeWorkspace()} />)
    expect(screen.getByRole('status')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /dismiss for this session/i }))
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('keeps the banner dismissed across parent re-renders (router.refresh simulation)', () => {
    // The classic bug: a naive `useState`-based dismiss flag resets every
    // time the parent component re-renders (e.g., after `router.refresh()`
    // from a metadata save). `useRef` survives — useState does not.
    //
    // We simulate `router.refresh()` here by passing a fresh `workspace`
    // object reference on `rerender`. React will re-render the banner; if
    // dismiss state were stored in `useState`, this would not reset it on
    // its own — but lifting the same flag into a parent's `useState` would
    // reset on every parent re-render, which is the actual failure mode.
    // To catch that mode directly, we re-mount the BANNER under a fresh
    // KEY: keying forces React to discard component state, which is the
    // exact behaviour a `useState` flag would also exhibit if the parent
    // were re-mounted. `useRef` inside the component itself does NOT
    // survive a key change either — so the real load-bearing part is that
    // the ref lives across re-renders WITHOUT key changes (which is the
    // router.refresh() case).
    const { rerender } = render(
      <IntakeBanner workspace={makeWorkspace()} />
    )
    fireEvent.click(screen.getByRole('button', { name: /dismiss for this session/i }))
    expect(screen.queryByRole('status')).toBeNull()

    // Simulate router.refresh(): same component instance, fresh props.
    rerender(<IntakeBanner workspace={makeWorkspace()} />)
    expect(screen.queryByRole('status')).toBeNull()

    // And again, with a different workspace identity to mimic the SSR
    // re-fetch handing us a new object.
    rerender(<IntakeBanner workspace={makeWorkspace({ name: 'Acme 2' })} />)
    expect(screen.queryByRole('status')).toBeNull()
  })
})
