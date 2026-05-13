/**
 * Tests for `<ArchivedClientsTable>`.
 *
 * Covers:
 *   - Empty-state message when there are no archived clients
 *   - Renders one row per archived client
 *   - Clicking Unarchive (with confirm) POSTs to /api/clients/[id]/unarchive
 *   - Confirmation cancel is a no-op (no fetch)
 *   - Server error toasts and re-enables the button
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { ArchivedClientsTable } from '@/components/clients/ArchivedClientsTable'

const { toastSpy, refreshSpy } = vi.hoisted(() => ({
  toastSpy: { success: vi.fn(), error: vi.fn() },
  refreshSpy: vi.fn(),
}))
vi.mock('sonner', () => ({ toast: toastSpy }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: refreshSpy, push: vi.fn() }),
}))

beforeEach(() => {
  toastSpy.success.mockReset()
  toastSpy.error.mockReset()
  refreshSpy.mockReset()
  vi.stubGlobal('fetch', vi.fn())
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('<ArchivedClientsTable>', () => {
  it('renders an empty state when there are no archived clients', () => {
    render(<ArchivedClientsTable clients={[]} />)
    expect(
      screen.getByText(/no archived clients/i)
    ).toBeInTheDocument()
  })

  it('renders one row per archived client', () => {
    render(
      <ArchivedClientsTable
        clients={[
          {
            id: 'w1',
            name: 'Acme',
            slug: 'acme',
            am_user_id: 'am-1',
            am_name: 'Jamie',
            archived_at: '2026-05-13T10:00:00Z',
            lens_status: 'definitive',
          },
          {
            id: 'w2',
            name: 'Beta',
            slug: 'beta',
            am_user_id: null,
            am_name: null,
            archived_at: '2026-05-12T10:00:00Z',
            lens_status: 'none',
          },
        ]}
      />
    )
    expect(screen.getByText('Acme')).toBeInTheDocument()
    expect(screen.getByText('Beta')).toBeInTheDocument()
    expect(
      screen.getAllByRole('button', { name: /unarchive/i })
    ).toHaveLength(2)
  })

  it('POSTs to /api/clients/[id]/unarchive when user confirms', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    ;(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ workspaceId: 'w1' }),
    })
    render(
      <ArchivedClientsTable
        clients={[
          {
            id: 'w1',
            name: 'Acme',
            slug: 'acme',
            am_user_id: null,
            am_name: null,
            archived_at: '2026-05-13T10:00:00Z',
            lens_status: 'none',
          },
        ]}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /unarchive/i }))

    await waitFor(() => {
      expect(toastSpy.success).toHaveBeenCalledWith('Acme restored.')
    })
    expect(fetch).toHaveBeenCalledWith(
      '/api/clients/w1/unarchive',
      expect.objectContaining({ method: 'POST' })
    )
    expect(refreshSpy).toHaveBeenCalled()
  })

  it('does not fetch when the user cancels the confirmation', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    render(
      <ArchivedClientsTable
        clients={[
          {
            id: 'w1',
            name: 'Acme',
            slug: 'acme',
            am_user_id: null,
            am_name: null,
            archived_at: '2026-05-13T10:00:00Z',
            lens_status: 'none',
          },
        ]}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /unarchive/i }))
    expect(fetch).not.toHaveBeenCalled()
  })

  it('toasts the server error and re-enables the button on failure', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    ;(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: false,
      status: 409,
      json: async () => ({ error: 'not_archived' }),
    })
    render(
      <ArchivedClientsTable
        clients={[
          {
            id: 'w1',
            name: 'Acme',
            slug: 'acme',
            am_user_id: null,
            am_name: null,
            archived_at: '2026-05-13T10:00:00Z',
            lens_status: 'none',
          },
        ]}
      />
    )
    const btn = screen.getByRole('button', { name: /unarchive/i })
    fireEvent.click(btn)
    await waitFor(() => {
      expect(toastSpy.error).toHaveBeenCalledWith('not_archived')
    })
    expect(btn).toBeEnabled()
    expect(refreshSpy).not.toHaveBeenCalled()
  })
})
