/**
 * Tests for `<SampleLensCards>` (U3).
 *
 * Coverage:
 *   - Renders 6 flat cards in the canonical section order.
 *   - Click Edit on a card opens a textarea pre-filled with the section slice.
 *   - Focus lands in the textarea on edit open.
 *   - Cancel exits edit mode without firing fetch.
 *   - Slicer guard fires inline when newSlice contains a `# H1` line.
 *   - 200 response calls onSaved and onEditingChange(false) after success.
 *   - 409 section_stale surfaces the conflict dialog.
 *   - Editing state is reported via onEditingChange.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { SampleLensCards } from '@/components/clients/SampleLensCards'

const { toastSpy } = vi.hoisted(() => ({
  toastSpy: { success: vi.fn(), error: vi.fn(), message: vi.fn() },
}))
vi.mock('sonner', () => ({ toast: toastSpy }))

const SAMPLE_MD = `# Brand Voice & Personality

### Observed patterns
- Sharp tone: "We don't bury the lede." [sample 1]

# Target Audience

### Observed patterns
- Operator-focused: "for builders." [sample 2]

# Topics Covered

Business, tech.

# Tone & Style

Punchy short sentences.

# Editorial Perspective

Follow the money.

# Content Goals

Help readers act.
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

describe('<SampleLensCards> — read mode', () => {
  it('renders all 6 sections in canonical order', () => {
    render(
      <SampleLensCards
        workspaceId="w1"
        lensId="lens-1"
        initialMd={SAMPLE_MD}
      />
    )
    const editButtons = screen.getAllByRole('button', { name: /^edit /i })
    expect(editButtons).toHaveLength(6)
    // First section is Brand Voice & Personality, last is Content Goals.
    expect(editButtons[0]).toHaveAccessibleName(/edit brand voice/i)
    expect(editButtons[5]).toHaveAccessibleName(/edit content goals/i)
  })
})

describe('<SampleLensCards> — edit mode', () => {
  it('clicking Edit opens a textarea pre-filled with the section slice and focuses it', () => {
    render(
      <SampleLensCards
        workspaceId="w1"
        lensId="lens-1"
        initialMd={SAMPLE_MD}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /edit tone & style/i }))

    const textarea = screen.getByRole('textbox', {
      name: /edit tone & style/i,
    }) as HTMLTextAreaElement
    expect(textarea).toBeInTheDocument()
    expect(textarea.value).toContain('Punchy short sentences.')
    expect(document.activeElement).toBe(textarea)
  })

  it('clicking Cancel exits edit mode without firing fetch', () => {
    render(
      <SampleLensCards
        workspaceId="w1"
        lensId="lens-1"
        initialMd={SAMPLE_MD}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /edit tone & style/i }))
    fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }))

    expect(
      screen.queryByRole('textbox', { name: /edit tone & style/i })
    ).not.toBeInTheDocument()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('Save button stays disabled while the textarea matches the initial slice', () => {
    render(
      <SampleLensCards
        workspaceId="w1"
        lensId="lens-1"
        initialMd={SAMPLE_MD}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /edit tone & style/i }))
    const saveBtn = screen.getByRole('button', { name: /^save$/i })
    expect(saveBtn).toBeDisabled()
  })

  it('slicer guard fires inline when newSlice contains a `# H1` line (no fetch)', async () => {
    render(
      <SampleLensCards
        workspaceId="w1"
        lensId="lens-1"
        initialMd={SAMPLE_MD}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /edit tone & style/i }))
    const textarea = screen.getByRole('textbox', {
      name: /edit tone & style/i,
    }) as HTMLTextAreaElement
    fireEvent.change(textarea, {
      target: { value: 'Some text\n\n# Sneaky H1\n\nMore.' },
    })
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))

    await waitFor(() => {
      expect(screen.getByText(/cannot contain.*#/i)).toBeInTheDocument()
    })
    expect(fetch).not.toHaveBeenCalled()
    expect(textarea.value).toContain('Sneaky H1')
  })
})

describe('<SampleLensCards> — save flow', () => {
  it('200 response posts section-level CAS body and calls onSaved + onEditingChange(false)', async () => {
    const updatedMd = SAMPLE_MD.replace('Punchy short sentences.', 'NEW BODY')
    ;(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        version_id: 'ver-4',
        version_number: 4,
        sample_lens_md: updatedMd,
      }),
    })
    const onSaved = vi.fn()
    const onEditingChange = vi.fn()
    render(
      <SampleLensCards
        workspaceId="w1"
        lensId="lens-1"
        initialMd={SAMPLE_MD}
        onSaved={onSaved}
        onEditingChange={onEditingChange}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /edit tone & style/i }))
    // Edit-start should have reported true.
    expect(onEditingChange).toHaveBeenCalledWith(true)

    const textarea = screen.getByRole('textbox', { name: /edit tone & style/i })
    fireEvent.change(textarea, { target: { value: 'NEW BODY' } })
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledWith({
        versionNumber: 4,
        sampleLensMd: updatedMd,
      })
    })

    const call = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(call[0]).toBe('/api/clients/w1/sample-lens/lens-1/save')
    const body = JSON.parse((call[1] as RequestInit).body as string)
    expect(body).toEqual({
      sectionName: 'Tone & Style',
      previousSlice: expect.stringContaining('Punchy short sentences.'),
      newSlice: 'NEW BODY',
    })

    // Editor closed and editing reported false again after success.
    expect(
      screen.queryByRole('textbox', { name: /edit tone & style/i })
    ).not.toBeInTheDocument()
    await waitFor(() => {
      expect(onEditingChange).toHaveBeenLastCalledWith(false)
    })
  })

  it('409 section_stale surfaces the conflict dialog (no silent discard)', async () => {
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
      <SampleLensCards
        workspaceId="w1"
        lensId="lens-1"
        initialMd={SAMPLE_MD}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /edit tone & style/i }))
    const textarea = screen.getByRole('textbox', { name: /edit tone & style/i })
    fireEvent.change(textarea, { target: { value: 'MY VERSION' } })
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))

    const dialog = await waitFor(() => screen.getByRole('dialog'))
    expect(dialog).toBeInTheDocument()

    const { getByText, getByRole } = (await import('@testing-library/react')).within(
      dialog
    )
    expect(getByText(/another staff member edited/i)).toBeInTheDocument()
    expect(getByText('MY VERSION')).toBeInTheDocument()
    expect(getByText('A different version')).toBeInTheDocument()
    expect(getByRole('button', { name: /keep mine/i })).toBeInTheDocument()
    expect(getByRole('button', { name: /take theirs/i })).toBeInTheDocument()
    expect(getByRole('button', { name: /edit further/i })).toBeInTheDocument()
  })
})

describe('<SampleLensCards> — ConflictDialog actions', () => {
  /**
   * Helper: open the Tone & Style editor, type a pending edit, click Save, and
   * wait for the 409 conflict dialog. Mirrors the master-lens test helper —
   * the mocked fetch consumes exactly one queued response (the 409); callers
   * queue any follow-up responses before invoking this helper.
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
      <SampleLensCards
        workspaceId="w1"
        lensId="lens-1"
        initialMd={SAMPLE_MD}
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

    const updatedMd = SAMPLE_MD.replace(
      'Punchy short sentences.',
      'MY VERSION'
    )
    ;(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        version_id: 'ver-6',
        version_number: 6,
        sample_lens_md: updatedMd,
      }),
    })

    const dialog = screen.getByRole('dialog')
    const { getByRole } = (await import('@testing-library/react')).within(dialog)
    fireEvent.click(getByRole('button', { name: /keep mine/i }))

    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )

    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const secondCall = fetchMock.mock.calls[1]
    expect(secondCall[0]).toBe('/api/clients/w1/sample-lens/lens-1/save')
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

    ;(fetch as unknown as ReturnType<typeof vi.fn>).mockImplementationOnce(
      () => new Promise(() => {})
    )

    const dialog = screen.getByRole('dialog')
    const { getByRole } = (await import('@testing-library/react')).within(dialog)
    const keepMineBtn = getByRole('button', { name: /keep mine|keeping/i })
    fireEvent.click(keepMineBtn)
    fireEvent.click(keepMineBtn)
    fireEvent.click(keepMineBtn)

    await Promise.resolve()
    await Promise.resolve()

    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  // Fix #18 — Take theirs must update local state so the card body re-renders
  // with the server's slice AND a subsequent edit's previousSlice is the new
  // server slice, not the user's stale edit.
  it('Take theirs adopts server slice locally and the next edit saves against it (fix #18)', async () => {
    await openConflictDialog()

    const dialog = screen.getByRole('dialog')
    const within = (await import('@testing-library/react')).within
    const { getByRole } = within(dialog)
    fireEvent.click(getByRole('button', { name: /take theirs/i }))

    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
    expect(
      screen.queryByRole('textbox', { name: /edit tone & style/i })
    ).not.toBeInTheDocument()

    // Locate the Tone & Style card via its Edit button so we don't pick up
    // text from a sibling card.
    const toneEditBtn = screen.getByRole('button', { name: /edit tone & style/i })
    const toneCard = toneEditBtn.closest('div.rounded-md') as HTMLElement
    expect(toneCard).toBeTruthy()
    expect(within(toneCard).getByText(/a different version/i)).toBeInTheDocument()

    // Re-edit the same section. The textarea should now hold the server slice;
    // the next Save must send it as previousSlice.
    ;(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        version_id: 'ver-6',
        version_number: 6,
        sample_lens_md: SAMPLE_MD,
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
    expect(body.previousSlice).not.toContain('Punchy short sentences.')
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

    const textarea = screen.getByRole('textbox', {
      name: /edit tone & style/i,
    }) as HTMLTextAreaElement
    expect(textarea.value).toBe('MY DRAFT')

    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
