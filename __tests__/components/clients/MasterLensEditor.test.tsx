/**
 * Tests for `<MasterLensEditor>` (U11).
 *
 * Coverage:
 *   - Save button disabled until the textarea diverges from the initial md
 *   - Save POSTs to the in-place save route with expected_version
 *   - 409 response surfaces a Reload toast (and does NOT call onSaved)
 *   - Validation warning surfaces when structural components are missing
 *   - Live preview renders the current textarea value
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const { toastSpy } = vi.hoisted(() => ({
  toastSpy: { success: vi.fn(), error: vi.fn() },
}))
vi.mock('sonner', () => ({ toast: toastSpy }))

vi.mock('@/components/handbook/GuideRenderer', () => ({
  GuideRenderer: ({ markdown }: { markdown: string }) => (
    <div data-testid="live-preview">{markdown}</div>
  ),
}))

beforeEach(() => {
  toastSpy.success.mockReset()
  toastSpy.error.mockReset()
  vi.stubGlobal('fetch', vi.fn())
})

afterEach(() => {
  vi.unstubAllGlobals()
})

import { MasterLensEditor } from '@/components/clients/MasterLensEditor'

// A full structurally-valid sample for "no missing components" assertions.
const VALID_MD = `# Acme — Brand Voice & Editorial Profile

> **Card Summary**
> Some summary text.

## Brand Voice & Personality
body

## Target Audience
body

## Topics Covered
body

## Tone & Style
body

## Editorial Perspective
body

## Content Goals
body

## Voice Fidelity Sample
body

## Metadata

| Field | Value |
|---|---|
| One | Two |
`

describe('<MasterLensEditor>', () => {
  it('Save button is disabled when the textarea matches the initial md', () => {
    render(
      <MasterLensEditor
        workspaceId="w1"
        lensId="lens-1"
        initialMd={VALID_MD}
        initialVersion={1}
        onSaved={vi.fn()}
      />
    )
    expect(
      screen.getByRole('button', { name: /save changes/i })
    ).toBeDisabled()
  })

  it('Save becomes enabled once the textarea diverges', () => {
    render(
      <MasterLensEditor
        workspaceId="w1"
        lensId="lens-1"
        initialMd={VALID_MD}
        initialVersion={1}
        onSaved={vi.fn()}
      />
    )
    const textarea = screen.getByLabelText(/master lens markdown editor/i)
    fireEvent.change(textarea, { target: { value: VALID_MD + '\nnew' } })
    expect(
      screen.getByRole('button', { name: /save changes/i })
    ).toBeEnabled()
  })

  it('the live preview reflects the current textarea content', () => {
    render(
      <MasterLensEditor
        workspaceId="w1"
        lensId="lens-1"
        initialMd={VALID_MD}
        initialVersion={1}
        onSaved={vi.fn()}
      />
    )
    const textarea = screen.getByLabelText(/master lens markdown editor/i)
    fireEvent.change(textarea, {
      target: { value: VALID_MD + '\n\nMORE PREVIEW TEXT' },
    })
    expect(screen.getByTestId('live-preview').textContent).toContain(
      'MORE PREVIEW TEXT'
    )
  })

  it('shows a structural warning when required components are missing', () => {
    render(
      <MasterLensEditor
        workspaceId="w1"
        lensId="lens-1"
        initialMd="just some text — no structure"
        initialVersion={1}
        onSaved={vi.fn()}
      />
    )
    expect(screen.getByText(/structure incomplete/i)).toBeInTheDocument()
    expect(screen.getByText(/Card Summary blockquote/i)).toBeInTheDocument()
  })

  it('Save POSTs to the save route with expected_version + calls onSaved on success', async () => {
    ;(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        version_id: 'ver-2',
        version_number: 2,
        master_lens_md: VALID_MD + '\nsaved',
        is_definitive: false,
      }),
    })
    const onSaved = vi.fn()
    render(
      <MasterLensEditor
        workspaceId="w1"
        lensId="lens-1"
        initialMd={VALID_MD}
        initialVersion={1}
        onSaved={onSaved}
      />
    )
    const textarea = screen.getByLabelText(/master lens markdown editor/i)
    fireEvent.change(textarea, { target: { value: VALID_MD + '\nnew' } })
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }))

    await waitFor(() =>
      expect(toastSpy.success).toHaveBeenCalledWith(
        expect.stringMatching(/saved as v2/i)
      )
    )
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/clients/w1/master-lens/lens-1/save',
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      })
    )
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.expected_version).toBe(1)
    expect(typeof body.master_lens_md).toBe('string')
    expect(onSaved).toHaveBeenCalledWith({
      versionNumber: 2,
      masterLensMd: VALID_MD + '\nsaved',
    })
  })

  it('shows a Reload toast on 409 and does not call onSaved', async () => {
    ;(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: false,
      status: 409,
      json: async () => ({
        error: 'Version mismatch',
        current_version: 5,
      }),
    })
    const onSaved = vi.fn()
    render(
      <MasterLensEditor
        workspaceId="w1"
        lensId="lens-1"
        initialMd={VALID_MD}
        initialVersion={1}
        onSaved={onSaved}
      />
    )
    const textarea = screen.getByLabelText(/master lens markdown editor/i)
    fireEvent.change(textarea, { target: { value: VALID_MD + '\nnew' } })
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }))

    await waitFor(() =>
      expect(toastSpy.error).toHaveBeenCalledWith(
        expect.stringMatching(/another staff member/i),
        expect.objectContaining({
          action: expect.objectContaining({ label: 'Reload' }),
        })
      )
    )
    expect(onSaved).not.toHaveBeenCalled()
  })

  it('surfaces server-reported missing components as an error toast', async () => {
    ;(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: async () => ({
        error: 'validation',
        missing: ['## Voice Fidelity Sample', '## Metadata with table'],
      }),
    })
    const onSaved = vi.fn()
    render(
      <MasterLensEditor
        workspaceId="w1"
        lensId="lens-1"
        initialMd={VALID_MD}
        initialVersion={1}
        onSaved={onSaved}
      />
    )
    const textarea = screen.getByLabelText(/master lens markdown editor/i)
    fireEvent.change(textarea, { target: { value: VALID_MD + '\nnew' } })
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }))

    await waitFor(() =>
      expect(toastSpy.error).toHaveBeenCalledWith(
        expect.stringMatching(/missing components/i)
      )
    )
    expect(onSaved).not.toHaveBeenCalled()
  })
})
