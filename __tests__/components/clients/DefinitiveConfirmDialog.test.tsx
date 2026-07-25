/**
 * Tests for `<DefinitiveConfirmDialog>` (U11).
 *
 * Coverage:
 *   - Renders workspace name, AM name, and the consequence text
 *   - Confirm POSTs and calls onConfirmed + onClose on 200
 *   - 409 surfaces an error toast and does NOT call onConfirmed
 *   - Cancel calls onClose without firing the request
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
  vi.stubGlobal('fetch', vi.fn())
})

afterEach(() => {
  vi.unstubAllGlobals()
})

import { DefinitiveConfirmDialog } from '@/components/clients/DefinitiveConfirmDialog'

function renderDialog(
  overrides: Partial<{
    open: boolean
    amName: string | null
    workspaceName: string
    onConfirmed: () => void
    onClose: () => void
  }> = {}
) {
  return render(
    <DefinitiveConfirmDialog
      open={overrides.open ?? true}
      onClose={overrides.onClose ?? vi.fn()}
      workspaceId="w1"
      lensId="lens-1"
      versionId="ver-1"
      workspaceName={overrides.workspaceName ?? 'Acme Newsroom'}
      amName={overrides.amName === undefined ? 'Jamie Lee' : overrides.amName}
      onConfirmed={overrides.onConfirmed ?? vi.fn()}
    />
  )
}

describe('<DefinitiveConfirmDialog>', () => {
  it('renders the workspace name, AM name, and the version-history note', () => {
    renderDialog()
    expect(screen.getByText(/mark as definitive\?/i)).toBeInTheDocument()
    expect(screen.getByText('Acme Newsroom')).toBeInTheDocument()
    expect(screen.getByText('Jamie Lee')).toBeInTheDocument()
    expect(
      screen.getByText(/previous Definitive version/i)
    ).toBeInTheDocument()
  })

  it('falls back to "You" when no AM is assigned', () => {
    renderDialog({ amName: null })
    expect(screen.getByText('You')).toBeInTheDocument()
  })

  it('Confirm POSTs and calls onConfirmed + onClose on 200', async () => {
    ;(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        definitive_version_id: 'ver-1',
        definitive_at: '2026-05-11T00:00:00Z',
        am_name: 'Jamie Lee',
      }),
    })
    const onConfirmed = vi.fn()
    const onClose = vi.fn()
    renderDialog({ onConfirmed, onClose })

    fireEvent.click(screen.getByRole('button', { name: /confirm definitive/i }))

    await waitFor(() =>
      expect(toastSpy.success).toHaveBeenCalledWith('Marked as Definitive')
    )
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/clients/w1/master-lens/lens-1/definitive',
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      })
    )
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.confirmed).toBe(true)
    expect(body.target_version_id).toBe('ver-1')
    expect(onConfirmed).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('on 409 surfaces an error toast and does NOT call onConfirmed', async () => {
    ;(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: false,
      status: 409,
      json: async () => ({ error: 'stale' }),
    })
    const onConfirmed = vi.fn()
    const onClose = vi.fn()
    renderDialog({ onConfirmed, onClose })

    fireEvent.click(screen.getByRole('button', { name: /confirm definitive/i }))

    await waitFor(() =>
      expect(toastSpy.error).toHaveBeenCalledWith(
        expect.stringMatching(/another staff member/i)
      )
    )
    expect(onConfirmed).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })

  it('Cancel calls onClose and does NOT fire the request', () => {
    const onClose = vi.fn()
    const onConfirmed = vi.fn()
    renderDialog({ onClose, onConfirmed })

    fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(fetch).not.toHaveBeenCalled()
    expect(onConfirmed).not.toHaveBeenCalled()
  })

  /**
   * Cancel is disabled while the request is in flight, but Escape / backdrop / the
   * X are a separate dismissal path. Left unguarded they close the dialog without
   * cancelling `handleConfirm`, so a late-resolving 2xx still calls `onConfirmed()`
   * — which records the promotion and force-advances the AM to the guideline step
   * after they believed they had backed out.
   */
  it('ignores Escape while the promotion is in flight', async () => {
    let resolveFetch: (v: unknown) => void = () => {}
    ;(fetch as ReturnType<typeof vi.fn>).mockReturnValue(
      new Promise((res) => {
        resolveFetch = res
      })
    )
    const onClose = vi.fn()
    renderDialog({ onClose })

    fireEvent.click(screen.getByRole('button', { name: /confirm definitive/i }))
    await waitFor(() => expect(fetch).toHaveBeenCalled())

    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: 'Escape',
      code: 'Escape',
    })
    expect(onClose).not.toHaveBeenCalled()

    resolveFetch({ ok: true, status: 200, json: async () => ({}) })
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })

  it('still allows Escape to dismiss before the request starts', () => {
    const onClose = vi.fn()
    renderDialog({ onClose })

    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: 'Escape',
      code: 'Escape',
    })
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(fetch).not.toHaveBeenCalled()
  })
})
