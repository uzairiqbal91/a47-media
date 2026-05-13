/**
 * Tests for `<MasterLensCards>` (U6).
 *
 * Coverage:
 *   - Renders 9 grouped cards in the right order
 *   - No Metadata card is rendered
 *   - Definitive badge appears on the Card Summary card when isDefinitive=true
 *   - Click Edit on a card opens a textarea pre-filled with the slice
 *   - Focus lands in the textarea on edit open
 *   - Cancel exits edit mode without firing fetch
 *   - Slicer guard fires inline when newSlice contains `## `
 *   - 200 response updates the displayed full markdown via onSaved
 *   - 409 section_stale surfaces the conflict dialog (no silent reload)
 *   - Slicer guard catches Voice Fidelity Sample paste of a `## Heading`
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MasterLensCards } from '@/components/clients/MasterLensCards'

const { toastSpy } = vi.hoisted(() => ({
  toastSpy: { success: vi.fn(), error: vi.fn(), message: vi.fn() },
}))
vi.mock('sonner', () => ({ toast: toastSpy }))

const SAMPLE_MD = `# Acme Daily — Brand Voice & Editorial Profile

> **Card Summary**
> - **Tone:** Sharp, plain
> - **Topics:** Business · Tech · Markets
> - **Audience:** Mid-market operators
> - **Editorial perspective:** Follow the money
> - **Primary success metric:** Forward to a colleague
> - **Summary:** Operator-grade business intelligence.

## Brand Voice & Personality

Sharp, plain prose.

## Target Audience

Mid-market operators.

## Topics Covered

Business, tech, markets.

## Tone & Style

Punchy, short sentences.

## Editorial Perspective

Follow the money.

## Content Goals

Help readers act.

## Additional Context & Guardrails

- Vocabulary: GA4, attribution
- Avoid: hype words

## Voice Fidelity Sample

A mock paragraph in voice.
`

beforeEach(() => {
  toastSpy.success.mockReset()
  toastSpy.error.mockReset()
  toastSpy.message.mockReset()
  vi.stubGlobal('fetch', vi.fn())
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('<MasterLensCards> — read mode', () => {
  it('renders 9 cards in groups Overview / Lens Sections / Appendix', () => {
    render(
      <MasterLensCards
        workspaceId="w1"
        lensId="lens-1"
        initialMd={SAMPLE_MD}
        initialVersion={3}
        isDefinitive={false}
      />
    )
    // Group labels present
    expect(screen.getByText(/^overview$/i)).toBeInTheDocument()
    expect(screen.getByText(/^lens sections$/i)).toBeInTheDocument()
    expect(screen.getByText(/^appendix$/i)).toBeInTheDocument()

    // 9 Edit buttons → 9 cards
    const editButtons = screen.getAllByRole('button', { name: /^edit /i })
    expect(editButtons).toHaveLength(9)

    // No "Metadata" card
    expect(screen.queryByRole('button', { name: /edit metadata/i })).not.toBeInTheDocument()
    expect(screen.queryByText(/^metadata$/i)).not.toBeInTheDocument()
  })

  it('shows Definitive badge on Card Summary when isDefinitive=true', () => {
    render(
      <MasterLensCards
        workspaceId="w1"
        lensId="lens-1"
        initialMd={SAMPLE_MD}
        initialVersion={3}
        isDefinitive={true}
      />
    )
    expect(screen.getByText(/^definitive$/i)).toBeInTheDocument()
  })

  it('hides Definitive badge when isDefinitive=false', () => {
    render(
      <MasterLensCards
        workspaceId="w1"
        lensId="lens-1"
        initialMd={SAMPLE_MD}
        initialVersion={3}
        isDefinitive={false}
      />
    )
    expect(screen.queryByText(/^definitive$/i)).not.toBeInTheDocument()
  })
})

describe('<MasterLensCards> — edit mode', () => {
  it('clicking Edit opens a textarea pre-filled with the section slice and focuses it', () => {
    render(
      <MasterLensCards
        workspaceId="w1"
        lensId="lens-1"
        initialMd={SAMPLE_MD}
        initialVersion={3}
        isDefinitive={false}
      />
    )
    const editToneBtn = screen.getByRole('button', { name: /edit tone & style/i })
    fireEvent.click(editToneBtn)

    const textarea = screen.getByRole('textbox', { name: /edit tone & style/i })
    expect(textarea).toBeInTheDocument()
    expect((textarea as HTMLTextAreaElement).value).toContain('Punchy, short sentences.')
    expect(document.activeElement).toBe(textarea)
  })

  it('clicking Cancel exits edit mode without firing fetch', () => {
    render(
      <MasterLensCards
        workspaceId="w1"
        lensId="lens-1"
        initialMd={SAMPLE_MD}
        initialVersion={3}
        isDefinitive={false}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /edit tone & style/i }))
    fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }))

    expect(screen.queryByRole('textbox', { name: /edit tone & style/i })).not.toBeInTheDocument()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('Save button stays disabled while the textarea matches the initial slice', () => {
    render(
      <MasterLensCards
        workspaceId="w1"
        lensId="lens-1"
        initialMd={SAMPLE_MD}
        initialVersion={3}
        isDefinitive={false}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /edit tone & style/i }))
    const saveBtn = screen.getByRole('button', { name: /^save$/i })
    expect(saveBtn).toBeDisabled()
  })

  it('slicer guard fires inline when newSlice contains `## ` (no fetch)', async () => {
    render(
      <MasterLensCards
        workspaceId="w1"
        lensId="lens-1"
        initialMd={SAMPLE_MD}
        initialVersion={3}
        isDefinitive={false}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /edit voice fidelity sample/i }))
    const textarea = screen.getByRole('textbox', { name: /edit voice fidelity sample/i }) as HTMLTextAreaElement
    fireEvent.change(textarea, {
      target: { value: 'Some pasted client copy\n\n## Why This Matters\nMore.' },
    })
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))

    await waitFor(() => {
      expect(screen.getByText(/cannot contain.*##/i)).toBeInTheDocument()
    })
    expect(fetch).not.toHaveBeenCalled()
    // Editor still open and user's text preserved.
    expect(textarea).toBeInTheDocument()
    expect(textarea.value).toContain('Why This Matters')
  })
})

describe('<MasterLensCards> — save flow', () => {
  it('200 response posts section-level CAS body and calls onSaved', async () => {
    const updatedMd = SAMPLE_MD.replace('Punchy, short sentences.', 'NEW BODY')
    ;(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        version_id: 'ver-4',
        version_number: 4,
        master_lens_md: updatedMd,
        is_definitive: false,
      }),
    })
    const onSaved = vi.fn()
    render(
      <MasterLensCards
        workspaceId="w1"
        lensId="lens-1"
        initialMd={SAMPLE_MD}
        initialVersion={3}
        isDefinitive={false}
        onSaved={onSaved}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /edit tone & style/i }))
    const textarea = screen.getByRole('textbox', { name: /edit tone & style/i })
    fireEvent.change(textarea, { target: { value: 'NEW BODY' } })
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledWith(
        expect.objectContaining({
          versionNumber: 4,
          masterLensMd: updatedMd,
          isDefinitive: false,
        })
      )
    })

    const call = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(call[0]).toBe('/api/clients/w1/master-lens/lens-1/save')
    const body = JSON.parse((call[1] as RequestInit).body as string)
    expect(body).toEqual({
      sectionName: 'Tone & Style',
      previousSlice: expect.stringContaining('Punchy, short sentences.'),
      newSlice: 'NEW BODY',
    })

    // Editor closed after success.
    expect(screen.queryByRole('textbox', { name: /edit tone & style/i })).not.toBeInTheDocument()
  })

  it('409 section_stale surfaces conflict dialog (no silent discard)', async () => {
    ;(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: false,
      status: 409,
      json: async () => ({
        error: 'section_stale',
        currentSlice: 'A different version\n',
        currentVersion: 5,
      }),
    })
    render(
      <MasterLensCards
        workspaceId="w1"
        lensId="lens-1"
        initialMd={SAMPLE_MD}
        initialVersion={3}
        isDefinitive={false}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /edit tone & style/i }))
    const textarea = screen.getByRole('textbox', { name: /edit tone & style/i })
    fireEvent.change(textarea, { target: { value: 'MY VERSION' } })
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))

    const dialog = await waitFor(() => screen.getByRole('dialog'))
    expect(dialog).toBeInTheDocument()

    const { getByText, getByRole } = (await import('@testing-library/react')).within(dialog)
    expect(getByText(/another staff member edited/i)).toBeInTheDocument()
    expect(getByText('MY VERSION')).toBeInTheDocument()
    expect(getByText('A different version')).toBeInTheDocument()
    expect(getByRole('button', { name: /keep mine/i })).toBeInTheDocument()
    expect(getByRole('button', { name: /take theirs/i })).toBeInTheDocument()
    expect(getByRole('button', { name: /edit further/i })).toBeInTheDocument()
  })
})

describe('<MasterLensCards> — ConflictDialog actions', () => {
  /**
   * Helper: open the editor on Tone & Style, type a pending edit, click Save,
   * and wait for the 409 conflict dialog to appear. Leaves the dialog mounted
   * so each test can exercise its action button. The mocked fetch consumes
   * exactly one queued response (the 409); callers queue any follow-up
   * responses (e.g. the Keep-mine re-fire) before invoking this helper.
   */
  async function openConflictDialog(opts?: {
    pendingText?: string
    serverSlice?: string
    serverVersion?: number
  }) {
    const pendingText = opts?.pendingText ?? 'MY VERSION'
    const serverSlice = opts?.serverSlice ?? 'A different version\n'
    const serverVersion = opts?.serverVersion ?? 5
    ;(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: false,
      status: 409,
      json: async () => ({
        error: 'section_stale',
        currentSlice: serverSlice,
        currentVersion: serverVersion,
      }),
    })
    const onSaved = vi.fn()
    render(
      <MasterLensCards
        workspaceId="w1"
        lensId="lens-1"
        initialMd={SAMPLE_MD}
        initialVersion={3}
        isDefinitive={false}
        onSaved={onSaved}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /edit tone & style/i }))
    const textarea = screen.getByRole('textbox', {
      name: /edit tone & style/i,
    }) as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: pendingText } })
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))
    await waitFor(() => screen.getByRole('dialog'))
    return { onSaved, textarea }
  }

  it('Keep mine re-fires save with server currentSlice as the new previousSlice', async () => {
    await openConflictDialog()

    const updatedMd = SAMPLE_MD.replace('Punchy, short sentences.', 'MY VERSION')
    ;(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        version_id: 'ver-6',
        version_number: 6,
        master_lens_md: updatedMd,
        is_definitive: false,
      }),
    })

    const dialog = screen.getByRole('dialog')
    const { getByRole } = (await import('@testing-library/react')).within(dialog)
    fireEvent.click(getByRole('button', { name: /keep mine/i }))

    // Wait for the dialog to close (re-fire resolves and clears conflict).
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )

    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>
    expect(fetchMock).toHaveBeenCalledTimes(2)
    // Second call is the Keep-mine re-fire — previousSlice must be the
    // server's currentSlice so CAS now aligns (fix: section_stale recovery).
    const secondCall = fetchMock.mock.calls[1]
    expect(secondCall[0]).toBe('/api/clients/w1/master-lens/lens-1/save')
    const body = JSON.parse((secondCall[1] as RequestInit).body as string)
    expect(body).toEqual({
      sectionName: 'Tone & Style',
      previousSlice: 'A different version\n',
      newSlice: 'MY VERSION',
    })
  })

  // Fix #15 — keepMineSubmitting loading guard. A rapid double-click on
  // Keep mine must NOT produce two re-fire fetch calls.
  it('Keep mine loading guard: rapid double-click fires fetch only once (fix #15)', async () => {
    await openConflictDialog()

    // Never-resolving response so the button stays in its "Keeping…" state
    // for the whole test and the second click hits the guard.
    ;(fetch as unknown as ReturnType<typeof vi.fn>).mockImplementationOnce(
      () => new Promise(() => {})
    )

    const dialog = screen.getByRole('dialog')
    const { getByRole } = (await import('@testing-library/react')).within(dialog)
    const keepMineBtn = getByRole('button', { name: /keep mine|keeping/i })
    fireEvent.click(keepMineBtn)
    fireEvent.click(keepMineBtn)
    fireEvent.click(keepMineBtn)

    // Give microtasks a tick to settle so any extra fetch would have fired.
    await Promise.resolve()
    await Promise.resolve()

    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>
    // 1 initial save (409) + exactly 1 Keep-mine re-fire = 2.
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  // Fix #18 — Take theirs must update local state so the card body re-renders
  // with the server's slice AND subsequent edits use the new version's slice.
  it('Take theirs adopts server slice locally and the next edit saves against it (fix #18)', async () => {
    await openConflictDialog()

    const dialog = screen.getByRole('dialog')
    const within = (await import('@testing-library/react')).within
    const { getByRole } = within(dialog)
    fireEvent.click(getByRole('button', { name: /take theirs/i }))

    // Dialog closes and edit mode exits.
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
    expect(
      screen.queryByRole('textbox', { name: /edit tone & style/i })
    ).not.toBeInTheDocument()

    // The Tone & Style card body now shows the server's slice. We scope to
    // the card by walking up from its Edit button so we don't collide with
    // unrelated copies of the phrase elsewhere in the document.
    const toneEditBtn = screen.getByRole('button', { name: /edit tone & style/i })
    const toneCard = toneEditBtn.closest('div.rounded-md') as HTMLElement
    expect(toneCard).toBeTruthy()
    expect(within(toneCard).getByText(/a different version/i)).toBeInTheDocument()

    // Now re-edit the same section. previousSlice on the next Save MUST be
    // the server's currentSlice (proves local fullMd was actually updated).
    ;(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        version_id: 'ver-6',
        version_number: 6,
        master_lens_md: SAMPLE_MD,
        is_definitive: false,
      }),
    })
    fireEvent.click(toneEditBtn)
    const textarea2 = screen.getByRole('textbox', {
      name: /edit tone & style/i,
    }) as HTMLTextAreaElement
    expect(textarea2.value).toContain('A different version')
    fireEvent.change(textarea2, { target: { value: 'EVEN NEWER' } })
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))

    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    const secondCall = fetchMock.mock.calls[1]
    const body = JSON.parse((secondCall[1] as RequestInit).body as string)
    expect(body.sectionName).toBe('Tone & Style')
    expect(body.previousSlice).toContain('A different version')
    expect(body.previousSlice).not.toContain('Punchy, short sentences.')
    expect(body.newSlice).toBe('EVEN NEWER')
  })

  it('Edit further closes the dialog, preserves the textarea draft, and fires no save', async () => {
    await openConflictDialog({ pendingText: 'MY DRAFT' })

    const dialog = screen.getByRole('dialog')
    const { getByRole } = (await import('@testing-library/react')).within(dialog)
    fireEvent.click(getByRole('button', { name: /edit further/i }))

    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )

    // Textarea is back, draft preserved (not reset to server slice).
    const textarea = screen.getByRole('textbox', {
      name: /edit tone & style/i,
    }) as HTMLTextAreaElement
    expect(textarea.value).toBe('MY DRAFT')

    // No additional fetch fired since the 409.
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
