/**
 * Tests for `<EditorialGuidelineApproveDialog>` (U7, R18).
 *
 * Coverage:
 *   - Body shows approver name + current version number.
 *   - Cancel closes without invoking onApprove.
 *   - Approve disabled while in-flight (never-resolving promise).
 *   - status='ok' → onClose called + success toast.
 *   - status='already_approved' → onClose called silently.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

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
        onApprove={vi.fn()}
      />
    )
    expect(
      screen.getByText(/Approve version 3\?/i)
    ).toBeInTheDocument()
    expect(screen.getByText('Jamie Lee')).toBeInTheDocument()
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
        onApprove={onApprove}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /^approve$/i }))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(toastSpy.success).not.toHaveBeenCalled()
  })
})
