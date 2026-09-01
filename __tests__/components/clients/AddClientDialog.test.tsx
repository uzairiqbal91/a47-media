/**
 * Tests for `<AddClientDialog>` (U3).
 *
 * The dialog is the only creation surface for client workspaces now that the
 * Mission Control affordance was removed (U1). The slug field uses an INPUT
 * MASK pattern (every keystroke through `generateSlug`) so invalid characters
 * never reach the POST body.
 *
 * fetch + next/navigation + sonner are mocked. The dialog calls
 * `POST /api/workspaces` and on 201 navigates to the onboarding flow
 * (`/mission-control/onboard/[id]`) — a client's life begins in onboarding (O4).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const { routerSpy } = vi.hoisted(() => ({
  routerSpy: { push: vi.fn(), refresh: vi.fn() },
}))
vi.mock('next/navigation', () => ({
  useRouter: () => routerSpy,
}))

const { toastSpy } = vi.hoisted(() => ({
  toastSpy: { success: vi.fn(), error: vi.fn() },
}))
vi.mock('sonner', () => ({ toast: toastSpy }))

import { AddClientDialog } from '@/components/clients/AddClientDialog'

beforeEach(() => {
  routerSpy.push.mockReset()
  routerSpy.refresh.mockReset()
  toastSpy.success.mockReset()
  toastSpy.error.mockReset()
  vi.stubGlobal('fetch', vi.fn())
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function getFetchMock() {
  return globalThis.fetch as ReturnType<typeof vi.fn>
}

function mockFetchResponse(status: number, body: unknown = {}) {
  getFetchMock().mockResolvedValueOnce({
    status,
    ok: status >= 200 && status < 300,
    json: async () => body,
  } as Response)
}

// ────────────────────────────────────────────────────────────
// Open / close behavior
// ────────────────────────────────────────────────────────────

describe('<AddClientDialog>', () => {
  it('renders the title and both fields when open', () => {
    render(<AddClientDialog open onClose={() => {}} />)
    expect(screen.getByText(/^add client$/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/client name/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/^slug$/i)).toBeInTheDocument()
  })

  it('Create button is disabled when name is empty', () => {
    render(<AddClientDialog open onClose={() => {}} />)
    const createBtn = screen.getByRole('button', { name: /^create$/i })
    expect(createBtn).toBeDisabled()
  })

  it('typing the name auto-populates the slug (kebab-case)', () => {
    render(<AddClientDialog open onClose={() => {}} />)
    const nameInput = screen.getByLabelText(/client name/i) as HTMLInputElement
    const slugInput = screen.getByLabelText(/^slug$/i) as HTMLInputElement

    fireEvent.change(nameInput, { target: { value: 'Acme Newsroom' } })
    expect(slugInput.value).toBe('acme-newsroom')
  })

  it('once the user edits the slug, name changes stop regenerating it', () => {
    render(<AddClientDialog open onClose={() => {}} />)
    const nameInput = screen.getByLabelText(/client name/i) as HTMLInputElement
    const slugInput = screen.getByLabelText(/^slug$/i) as HTMLInputElement

    fireEvent.change(nameInput, { target: { value: 'Acme' } })
    expect(slugInput.value).toBe('acme')

    fireEvent.change(slugInput, { target: { value: 'acme-news' } })
    expect(slugInput.value).toBe('acme-news')

    fireEvent.change(nameInput, { target: { value: 'Acme Newsroom' } })
    // Slug should NOT have been regenerated.
    expect(slugInput.value).toBe('acme-news')
  })

  it('input mask normalizes invalid slug characters on every keystroke', () => {
    render(<AddClientDialog open onClose={() => {}} />)
    const slugInput = screen.getByLabelText(/^slug$/i) as HTMLInputElement

    fireEvent.change(slugInput, { target: { value: 'Acme Newsroom!' } })
    expect(slugInput.value).toBe('acme-newsroom')
  })

  it('full-screen mobile className is present on the dialog surface', () => {
    render(<AddClientDialog open onClose={() => {}} />)
    // Radix renders DialogContent as the surface that owns sizing classes.
    const title = screen.getByText(/^add client$/i)
    const surface = title.closest('[role="dialog"]') as HTMLElement | null
    expect(surface).not.toBeNull()
    expect(surface!.className).toMatch(/max-sm:inset-0/)
    expect(surface!.className).toMatch(/max-sm:rounded-none/)
    expect(surface!.className).toMatch(/sm:max-w-lg/)
  })
})

// ────────────────────────────────────────────────────────────
// Submit flow
// ────────────────────────────────────────────────────────────

describe('<AddClientDialog> submit', () => {
  it('on 201 calls fetch with { name, slug, is_test }, navigates, and closes', async () => {
    mockFetchResponse(201, { workspace: { id: 'workspace-42' } })

    const onClose = vi.fn()
    render(<AddClientDialog open onClose={onClose} />)
    const nameInput = screen.getByLabelText(/client name/i)

    fireEvent.change(nameInput, { target: { value: 'Acme Newsroom' } })
    fireEvent.click(screen.getByRole('button', { name: /^create$/i }))

    await waitFor(() => {
      expect(getFetchMock()).toHaveBeenCalledWith(
        '/api/workspaces',
        expect.objectContaining({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'Acme Newsroom', slug: 'acme-newsroom', is_test: false }),
        })
      )
    })

    await waitFor(() => {
      expect(onClose).toHaveBeenCalled()
      expect(routerSpy.push).toHaveBeenCalledWith(
        '/mission-control/onboard/workspace-42'
      )
      expect(routerSpy.refresh).toHaveBeenCalled()
    })
  })

  it('on 409 shows the slug-conflict inline error and stays open', async () => {
    mockFetchResponse(409, { error: 'A workspace with this slug already exists' })

    const onClose = vi.fn()
    render(<AddClientDialog open onClose={onClose} />)
    fireEvent.change(screen.getByLabelText(/client name/i), {
      target: { value: 'Acme' },
    })
    fireEvent.click(screen.getByRole('button', { name: /^create$/i }))

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        /a workspace with this slug already exists/i
      )
    })
    expect(onClose).not.toHaveBeenCalled()
    expect(routerSpy.push).not.toHaveBeenCalled()
    // Submit button is back to "Create" — not the Retry variant.
    expect(screen.getByRole('button', { name: /^create$/i })).toBeInTheDocument()
  })

  it('on 400 surfaces the server error inline', async () => {
    mockFetchResponse(400, { error: 'Invalid slug. Use lowercase letters.' })

    render(<AddClientDialog open onClose={() => {}} />)
    fireEvent.change(screen.getByLabelText(/client name/i), {
      target: { value: 'Acme' },
    })
    fireEvent.click(screen.getByRole('button', { name: /^create$/i }))

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        /invalid slug/i
      )
    })
  })

  it('on 500 shows inline error AND a Retry button; Retry re-submits', async () => {
    mockFetchResponse(500, { error: 'Boom' })

    render(<AddClientDialog open onClose={() => {}} />)
    fireEvent.change(screen.getByLabelText(/client name/i), {
      target: { value: 'Acme' },
    })
    fireEvent.click(screen.getByRole('button', { name: /^create$/i }))

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/boom/i)
      expect(screen.getByRole('button', { name: /^retry$/i })).toBeInTheDocument()
    })

    // Re-submit via Retry succeeds.
    mockFetchResponse(201, { workspace: { id: 'workspace-9' } })
    fireEvent.click(screen.getByRole('button', { name: /^retry$/i }))

    await waitFor(() => {
      expect(getFetchMock()).toHaveBeenCalledTimes(2)
      expect(routerSpy.push).toHaveBeenCalledWith(
        '/mission-control/onboard/workspace-9'
      )
    })
  })

  it('on 403 fires toast.error and closes the dialog', async () => {
    mockFetchResponse(403, { error: 'Staff access required' })

    const onClose = vi.fn()
    render(<AddClientDialog open onClose={onClose} />)
    fireEvent.change(screen.getByLabelText(/client name/i), {
      target: { value: 'Acme' },
    })
    fireEvent.click(screen.getByRole('button', { name: /^create$/i }))

    await waitFor(() => {
      expect(toastSpy.error).toHaveBeenCalledWith('Staff access required')
      expect(onClose).toHaveBeenCalled()
    })
    expect(routerSpy.push).not.toHaveBeenCalled()
  })

  it('clicking Cancel calls onClose without firing fetch', () => {
    const onClose = vi.fn()
    render(<AddClientDialog open onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }))
    expect(onClose).toHaveBeenCalled()
    expect(getFetchMock()).not.toHaveBeenCalled()
  })
})

// ────────────────────────────────────────────────────────────
// Reset on reopen
// ────────────────────────────────────────────────────────────

describe('<AddClientDialog> test-client switch (ENG-436)', () => {
  it('defaults to off and posts is_test: false', async () => {
    mockFetchResponse(201, { workspace: { id: 'workspace-42' } })
    render(<AddClientDialog open onClose={vi.fn()} />)

    expect(screen.getByRole('switch', { name: /test client/i })).not.toBeChecked()

    fireEvent.change(screen.getByLabelText(/client name/i), {
      target: { value: 'Acme Newsroom' },
    })
    fireEvent.click(screen.getByRole('button', { name: /^create$/i }))

    await waitFor(() => {
      const body = JSON.parse(getFetchMock().mock.calls[0][1].body)
      expect(body.is_test).toBe(false)
    })
  })

  it('posts is_test: true when the switch is on, and still opens onboarding', async () => {
    // A test client is still a client: it goes through the same onboarding flow, it is just filed
    // away from the launchpad grid from the moment it exists.
    mockFetchResponse(201, { workspace: { id: 'workspace-42' } })
    render(<AddClientDialog open onClose={vi.fn()} />)

    fireEvent.change(screen.getByLabelText(/client name/i), {
      target: { value: 'Acme Newsroom' },
    })
    fireEvent.click(screen.getByRole('switch', { name: /test client/i }))
    fireEvent.click(screen.getByRole('button', { name: /^create$/i }))

    await waitFor(() => {
      const body = JSON.parse(getFetchMock().mock.calls[0][1].body)
      expect(body).toEqual({ name: 'Acme Newsroom', slug: 'acme-newsroom', is_test: true })
    })
    await waitFor(() =>
      expect(routerSpy.push).toHaveBeenCalledWith('/mission-control/onboard/workspace-42')
    )
  })
})

describe('<AddClientDialog> reset', () => {
  it('clears name, slug, and error state when re-opened', () => {
    const { rerender } = render(<AddClientDialog open onClose={() => {}} />)
    fireEvent.change(screen.getByLabelText(/client name/i), {
      target: { value: 'Acme' },
    })
    expect(
      (screen.getByLabelText(/^slug$/i) as HTMLInputElement).value
    ).toBe('acme')

    rerender(<AddClientDialog open={false} onClose={() => {}} />)
    rerender(<AddClientDialog open onClose={() => {}} />)

    expect(
      (screen.getByLabelText(/client name/i) as HTMLInputElement).value
    ).toBe('')
    expect((screen.getByLabelText(/^slug$/i) as HTMLInputElement).value).toBe(
      ''
    )
  })
})
