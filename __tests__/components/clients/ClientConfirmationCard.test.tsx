/**
 * Render tests for `<ClientConfirmationCard>` and `<ClientConfirmationDialog>` (U9b · R35).
 *
 * ─── Why these exist ───
 *
 * The PR that added R35 shipped it once with no entry point, then added "reachability" tests that
 * `readFileSync` the source and regex for `<ClientConfirmationCard`. Those pass for a component
 * that renders nothing: the card early-returns `null` whenever it lacks a lens id, a version id or
 * a version number, and a text match cannot see a return statement. Review found the gap by
 * reading; a render test finds it by running.
 *
 * So this file asserts DOM, not source text: what the operator can actually see and click in each
 * state the card can be in.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'

const { toastSpy, refreshSpy } = vi.hoisted(() => ({
  toastSpy: { success: vi.fn(), error: vi.fn() },
  refreshSpy: vi.fn(),
}))
vi.mock('sonner', () => ({ toast: toastSpy }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: refreshSpy }) }))

beforeEach(() => {
  toastSpy.success.mockReset()
  toastSpy.error.mockReset()
  refreshSpy.mockReset()
  vi.stubGlobal('fetch', vi.fn())
})

afterEach(() => {
  vi.unstubAllGlobals()
})

import {
  ClientConfirmationCard,
  type ClientConfirmationState,
} from '@/components/clients/ClientConfirmationCard'
import type { ClientConfirmation } from '@/lib/clients/lens-client-confirmation'

const CONFIRMATION: ClientConfirmation = {
  versionId: 'ver-1',
  versionNumber: 2,
  confirmedAt: '2026-08-05T00:00:00Z',
  confirmedByName: 'Dana at the client',
  recordedByName: 'Andre',
  note: 'They said it reads like their desk.',
  supersededByNewerVersion: false,
}

function renderCard(
  overrides: Partial<{
    lensId: string | null
    currentVersionId: string | null
    currentVersionNumber: number | null
    state: ClientConfirmationState
    isLive: boolean
  }> = {},
) {
  return render(
    <ClientConfirmationCard
      workspaceId="w1"
      lensId={overrides.lensId === undefined ? 'lens-1' : overrides.lensId}
      currentVersionId={
        overrides.currentVersionId === undefined ? 'ver-1' : overrides.currentVersionId
      }
      currentVersionNumber={
        overrides.currentVersionNumber === undefined ? 2 : overrides.currentVersionNumber
      }
      state={overrides.state ?? { ok: true, confirmation: null }}
      isLive={overrides.isLive ?? true}
    />,
  )
}

describe('ClientConfirmationCard — what actually renders', () => {
  it('renders the record affordance when a master version exists', () => {
    // The test the source-text "wiring" check could not perform. If the card ever early-returns for
    // a workspace that HAS a promoted master lens, this goes red and the regex check does not.
    renderCard()
    expect(screen.getByText('Client confirmation')).toBeTruthy()
    expect(screen.getByRole('button', { name: /record client confirmation/i })).toBeTruthy()
  })

  it('renders an existing confirmation with who, when and which version', () => {
    renderCard({ state: { ok: true, confirmation: CONFIRMATION } })
    expect(screen.getByText(/Dana at the client/)).toBeTruthy()
    expect(screen.getByText(/v2/)).toBeTruthy()
    expect(screen.getByText(/They said it reads like their desk\./)).toBeTruthy()
    expect(screen.getByRole('button', { name: /record a new confirmation/i })).toBeTruthy()
  })

  it('warns when the confirmed version has been superseded', () => {
    renderCard({
      currentVersionNumber: 3,
      state: {
        ok: true,
        confirmation: { ...CONFIRMATION, supersededByNewerVersion: true },
      },
    })
    expect(screen.getByText(/The lens has been edited since/)).toBeTruthy()
  })

  it('renders NOTHING before a master version exists', () => {
    // Each gate independently. Nothing to confirm before the lens has a current version.
    for (const missing of [
      { lensId: null },
      { currentVersionId: null },
      { currentVersionNumber: null },
    ]) {
      const { container, unmount } = renderCard(missing)
      expect(container.textContent).toBe('')
      unmount()
    }
  })

  it('a FAILED read says so and offers no record action', () => {
    // The point of the tri-state. Recording from an unknown state issues an unconditional UPDATE
    // that would overwrite a real confirmation the page merely failed to load.
    renderCard({ state: { ok: false } })
    expect(screen.getByText(/Could not check whether a confirmation has been recorded/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /record/i })).toBeNull()
  })

  it('a failed read is visibly different from "none recorded"', () => {
    const { container: failed, unmount } = renderCard({ state: { ok: false } })
    const failedText = failed.textContent ?? ''
    unmount()
    const { container: absent } = renderCard({ state: { ok: true, confirmation: null } })
    const absentText = absent.textContent ?? ''

    expect(failedText).not.toBe(absentText)
    expect(absentText).toMatch(/Not recorded/)
    expect(failedText).not.toMatch(/Not recorded/)
  })
})

describe('ClientConfirmationDialog — state-aware copy and submission', () => {
  function openDialog(
    overrides: Partial<{ isLive: boolean; state: ClientConfirmationState }> = {},
  ) {
    renderCard(overrides)
    fireEvent.click(screen.getByRole('button', { name: /record/i }))
  }

  it('does not claim the workspace is live when it is not', () => {
    // promoted_not_live (R32's failure state) reaches the card with the workspace still locked.
    // Asserting "already live" there would be false in exactly the state R32 exists to surface.
    openDialog({ isLive: false })
    expect(screen.getByText(/does not promote the Master Lens/)).toBeTruthy()
    expect(screen.queryByText(/workspace is already live/)).toBeNull()
  })

  it('says the workspace is already live when it is', () => {
    openDialog({ isLive: true })
    expect(screen.getByText(/workspace is already live/)).toBeTruthy()
  })

  it('warns that re-recording replaces an existing confirmation', () => {
    openDialog({ state: { ok: true, confirmation: CONFIRMATION } })
    expect(screen.getByText(/recording again replaces it/)).toBeTruthy()
  })

  it('does NOT claim replacement when the existing confirmation is superseded', () => {
    // Caught in re-review. `loadClientConfirmation` has no currency filter, so `confirmation` can
    // be bound to v2 while the write targets v3. v3's row carries NULL confirmation columns and
    // the v2 record survives untouched, so "recording again replaces it" is false — and false in
    // exactly the state the card renders a supersession warning for. The first version of this fix
    // keyed the prop on `confirmation !== null` and asserted it anyway.
    renderCard({
      currentVersionId: 'ver-NEW',
      currentVersionNumber: 3,
      state: {
        ok: true,
        confirmation: { ...CONFIRMATION, supersededByNewerVersion: true },
      },
    })
    fireEvent.click(screen.getByRole('button', { name: /record/i }))

    expect(screen.queryByText(/recording again replaces it/)).toBeNull()
    // And the dialog is recording against the CURRENT version, not the confirmed one. Scoped to the
    // dialog because the card's own supersession warning also names v3.
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByText(/Recorded against/).textContent).toMatch(/v3/)
  })

  it('POSTs the operator-supplied name and refreshes on success', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({}) })
    vi.stubGlobal('fetch', fetchMock)

    openDialog()
    fireEvent.change(screen.getByPlaceholderText('Name at the client'), {
      target: { value: '  Dana  ' },
    })
    fireEvent.click(screen.getByRole('button', { name: /^record confirmation$/i }))

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/clients/w1/master-lens/lens-1/client-confirmation')
    expect(JSON.parse(init.body)).toEqual({ confirmed_by_name: 'Dana', version_id: 'ver-1' })
    await waitFor(() => expect(refreshSpy).toHaveBeenCalled())
    expect(toastSpy.success).toHaveBeenCalled()
  })

  it('surfaces the server error and does not refresh on failure', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 403,
      json: async () => ({ error: 'Lens does not belong to this workspace' }),
    })
    vi.stubGlobal('fetch', fetchMock)

    openDialog()
    fireEvent.change(screen.getByPlaceholderText('Name at the client'), {
      target: { value: 'Dana' },
    })
    fireEvent.click(screen.getByRole('button', { name: /^record confirmation$/i }))

    await waitFor(() =>
      expect(toastSpy.error).toHaveBeenCalledWith('Lens does not belong to this workspace'),
    )
    expect(refreshSpy).not.toHaveBeenCalled()
  })

  it('cannot submit an empty name', () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    openDialog()
    fireEvent.click(screen.getByRole('button', { name: /^record confirmation$/i }))
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
