/**
 * Tests for `<EditorialGuidelineApproveDialog>` (U7, R18).
 *
 * Coverage:
 *   - Body shows approver name + current version number.
 *   - Body shows the marker tally, and calls out a guideline with nothing human-confirmed.
 *   - Cancel closes without invoking onApprove.
 *   - Approve disabled while in-flight (never-resolving promise).
 *   - status='ok' → onClose called + success toast.
 *   - status='already_approved' → onClose called silently.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import type { GuidelineMarkerSummary } from '@/lib/clients/editorial-guideline-markers'

const summary = (
  over: Partial<GuidelineMarkerSummary> = {},
): GuidelineMarkerSummary => ({
  confirmed: 3,
  needsValidation: 8,
  needsInterview: 44,
  inferred: 39,
  defaultApplied: 23,
  needsTech: 5,
  total: 122,
  ...over,
})

const { toastSpy } = vi.hoisted(() => ({
  toastSpy: { success: vi.fn(), error: vi.fn() },
}))
vi.mock('sonner', () => ({ toast: toastSpy }))

beforeEach(() => {
  toastSpy.success.mockReset()
  toastSpy.error.mockReset()
})

afterEach(() => {
  vi.restoreAllMocks()
})

import { EditorialGuidelineApproveDialog } from '@/components/clients/EditorialGuidelineApproveDialog'

describe('<EditorialGuidelineApproveDialog>', () => {
  it('renders the approver name and the current version number', () => {
    render(
      <EditorialGuidelineApproveDialog
        open
        onClose={vi.fn()}
        approverName="Jamie Lee"
        currentVersionNumber={3}
        expectedVersion={3}
        versionId="ver-1"
        markerSummary={summary()}
        onApprove={vi.fn()}
      />
    )
    expect(
      screen.getByText(/Approve version 3\?/i)
    ).toBeInTheDocument()
    expect(screen.getByText('Jamie Lee')).toBeInTheDocument()
  })

  it('shows the tally of what the approver is vouching for', () => {
    render(
      <EditorialGuidelineApproveDialog
        open
        onClose={vi.fn()}
        approverName="Jamie Lee"
        currentVersionNumber={3}
        expectedVersion={3}
        versionId="ver-1"
        markerSummary={summary()}
        onApprove={vi.fn()}
      />
    )
    expect(screen.getByText(/confirmed by a human/i)).toBeInTheDocument()
    expect(screen.getByText(/still\s+need validation/i)).toBeInTheDocument()
    expect(screen.getByText(/flagged for an interview/i)).toBeInTheDocument()
    // The stale "export endpoint" framing must not come back — the agent is the reader now.
    expect(screen.queryByText(/export endpoint/i)).not.toBeInTheDocument()
  })

  it('calls out a guideline where NOTHING has been human-confirmed', () => {
    render(
      <EditorialGuidelineApproveDialog
        open
        onClose={vi.fn()}
        approverName="Jamie Lee"
        currentVersionNumber={3}
        expectedVersion={3}
        versionId="ver-1"
        markerSummary={summary({ confirmed: 0 })}
        onApprove={vi.fn()}
      />
    )
    expect(
      screen.getByText(/entirely\s+AI-written/i)
    ).toBeInTheDocument()
  })

  it('does NOT show the all-AI warning once something is confirmed', () => {
    render(
      <EditorialGuidelineApproveDialog
        open
        onClose={vi.fn()}
        approverName="Jamie Lee"
        currentVersionNumber={3}
        expectedVersion={3}
        versionId="ver-1"
        markerSummary={summary({ confirmed: 1 })}
        onApprove={vi.fn()}
      />
    )
    expect(screen.queryByText(/entirely\s+AI-written/i)).not.toBeInTheDocument()
  })

  it('still allows approval with unresolved markers (judgement is the gate, not a block)', () => {
    const onApprove = vi.fn().mockResolvedValue({ status: 'ok' })
    render(
      <EditorialGuidelineApproveDialog
        open
        onClose={vi.fn()}
        approverName="Jamie Lee"
        currentVersionNumber={3}
        expectedVersion={3}
        versionId="ver-1"
        markerSummary={summary({ confirmed: 0, needsValidation: 17 })}
        onApprove={onApprove}
      />
    )
    const btn = screen.getByRole('button', { name: /^approve$/i })
    expect(btn).not.toBeDisabled()
    fireEvent.click(btn)
    expect(onApprove).toHaveBeenCalledTimes(1)
  })

  it('Cancel calls onClose and does NOT invoke onApprove', () => {
    const onClose = vi.fn()
    const onApprove = vi.fn()
    render(
      <EditorialGuidelineApproveDialog
        open
        onClose={onClose}
        approverName="Jamie Lee"
        currentVersionNumber={3}
        expectedVersion={3}
        versionId="ver-1"
        markerSummary={summary()}
        onApprove={onApprove}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onApprove).not.toHaveBeenCalled()
  })

  it('Approve button is disabled while in-flight (never-resolving promise)', () => {
    const onApprove = vi.fn(
      () =>
        new Promise<{ status: 'ok' }>(() => {
          /* never resolves */
        })
    )
    render(
      <EditorialGuidelineApproveDialog
        open
        onClose={vi.fn()}
        approverName="Jamie Lee"
        currentVersionNumber={3}
        expectedVersion={3}
        versionId="ver-1"
        markerSummary={summary()}
        onApprove={onApprove}
      />
    )
    const approveBtn = screen.getByRole('button', { name: /^approve$/i })
    fireEvent.click(approveBtn)
    expect(onApprove).toHaveBeenCalledTimes(1)
    // The button switches into the "Approving…" loading state and remains disabled.
    const disabledBtn = screen.getByRole('button', { name: /approving/i })
    expect(disabledBtn).toBeDisabled()
  })

  it("status='ok' → onClose called + success toast fires", async () => {
    const onClose = vi.fn()
    const onApprove = vi.fn().mockResolvedValue({ status: 'ok' })
    render(
      <EditorialGuidelineApproveDialog
        open
        onClose={onClose}
        approverName="Jamie Lee"
        currentVersionNumber={3}
        expectedVersion={3}
        versionId="ver-1"
        markerSummary={summary()}
        onApprove={onApprove}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /^approve$/i }))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(toastSpy.success).toHaveBeenCalledWith('Version 3 approved')
  })

  it("status='already_approved' → onClose called silently (idempotent)", async () => {
    const onClose = vi.fn()
    const onApprove = vi
      .fn()
      .mockResolvedValue({ status: 'already_approved' })
    render(
      <EditorialGuidelineApproveDialog
        open
        onClose={onClose}
        approverName="Jamie Lee"
        currentVersionNumber={3}
        expectedVersion={3}
        versionId="ver-1"
        markerSummary={summary()}
        onApprove={onApprove}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /^approve$/i }))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(toastSpy.success).not.toHaveBeenCalled()
  })
})
