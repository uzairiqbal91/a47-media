/**
 * Tests for `<EditorialGuidelineRollbackDialog>` (U7, R27).
 *
 * Coverage:
 *   - Body names source + target version numbers.
 *   - "Approval does NOT transfer" copy is present.
 *   - Confirm fires onRollback with the source version id.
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

import { EditorialGuidelineRollbackDialog } from '@/components/clients/EditorialGuidelineRollbackDialog'

describe('<EditorialGuidelineRollbackDialog>', () => {
  it('renders source and target version numbers in the title', () => {
    render(
      <EditorialGuidelineRollbackDialog
        open
        onClose={vi.fn()}
        currentVersionNumber={5}
        sourceVersionNumber={3}
        sourceVersionId="ver-3"
        onRollback={vi.fn()}
      />
    )
    // Match against the title text — "Roll back from V5 to V3?"
    expect(
      screen.getByText(/Roll back from V5 to V3\?/i)
    ).toBeInTheDocument()
  })

  it('includes the "Approval does NOT transfer" warning', () => {
    render(
      <EditorialGuidelineRollbackDialog
        open
        onClose={vi.fn()}
        currentVersionNumber={5}
        sourceVersionNumber={3}
        sourceVersionId="ver-3"
        onRollback={vi.fn()}
      />
    )
    // Substring match: the copy splits the word "NOT" into a <strong> tag,
    // so we look for the parts that bracket it.
    expect(screen.getByText(/Approval does/i)).toBeInTheDocument()
    expect(screen.getByText('NOT')).toBeInTheDocument()
    expect(screen.getByText(/transfer/i)).toBeInTheDocument()
  })

  it('Confirm fires onRollback with the source version id', async () => {
    const onRollback = vi.fn().mockResolvedValue({ status: 'ok' })
    render(
      <EditorialGuidelineRollbackDialog
        open
        onClose={vi.fn()}
        currentVersionNumber={5}
        sourceVersionNumber={3}
        sourceVersionId="ver-3"
        onRollback={onRollback}
      />
    )
    fireEvent.click(
      screen.getByRole('button', { name: /confirm rollback/i })
    )
    await waitFor(() => expect(onRollback).toHaveBeenCalledTimes(1))
    expect(onRollback).toHaveBeenCalledWith('ver-3')
  })

  it('Cancel calls onClose and does NOT fire onRollback', () => {
    const onClose = vi.fn()
    const onRollback = vi.fn()
    render(
      <EditorialGuidelineRollbackDialog
        open
        onClose={onClose}
        currentVersionNumber={5}
        sourceVersionNumber={3}
        sourceVersionId="ver-3"
        onRollback={onRollback}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onRollback).not.toHaveBeenCalled()
  })
})
