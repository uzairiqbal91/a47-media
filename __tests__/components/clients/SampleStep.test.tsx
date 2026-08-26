/**
 * Tests for `<SampleStep>` (U10).
 *
 * Coverage:
 *   - Generate button disabled until ≥3 samples have ≥100 chars
 *   - Tooltip explains the disabled state
 *   - POST to /api/clients/[workspaceId]/sample-lens/generate with the
 *     trimmed sample array
 *   - Failure path renders an inline error + Retry, also toasts
 *   - Success path replaces the preview atomically
 *
 * `LensVersionHistoryList` triggers its own fetch on mount; we mock fetch
 * globally and return an empty version list so the inner Accordion doesn't
 * throw on render.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const { toastSpy } = vi.hoisted(() => ({
  toastSpy: { success: vi.fn(), error: vi.fn() },
}))

vi.mock('sonner', () => ({
  toast: toastSpy,
}))

// Stub the cards display. ENG-421 R9 made it read-only — it takes one prop and reports nothing
// back, so there is no longer a hook for the parent to gate on.
vi.mock('@/components/clients/SampleLensCards', () => ({
  SampleLensCards: ({ initialMd }: { initialMd: string }) => (
    <div data-testid="sample-lens-cards" data-md={initialMd} />
  ),
}))

vi.mock('@/components/clients/LensVersionHistoryList', () => ({
  LensVersionHistoryList: () => <div data-testid="version-history-stub" />,
}))

beforeEach(() => {
  toastSpy.success.mockReset()
  toastSpy.error.mockReset()
  vi.stubGlobal('fetch', vi.fn())
})

afterEach(() => {
  vi.unstubAllGlobals()
})

import { SampleStep } from '@/components/clients/SampleStep'

function shortText(n: number) {
  return 'x'.repeat(n)
}

describe('<SampleStep>', () => {
  it('renders three sample textareas by default', () => {
    render(
      <SampleStep
        workspaceId="w1"
        workspaceName="Acme"
        currentLens={null}
        initialSampleInputs={[]}
        onLensUpdated={vi.fn()}
      />
    )
    expect(screen.getAllByPlaceholderText(/paste sample/i)).toHaveLength(3)
  })

  it('Generate button is disabled when not enough valid samples are present', () => {
    render(
      <SampleStep
        workspaceId="w1"
        workspaceName="Acme"
        currentLens={null}
        initialSampleInputs={[]}
        onLensUpdated={vi.fn()}
      />
    )
    const btn = screen.getByRole('button', { name: /generate sample lens/i })
    expect(btn).toBeDisabled()
  })

  it('Generate button becomes enabled once three samples have ≥100 chars', () => {
    render(
      <SampleStep
        workspaceId="w1"
        workspaceName="Acme"
        currentLens={null}
        initialSampleInputs={[]}
        onLensUpdated={vi.fn()}
      />
    )
    const inputs = screen.getAllByPlaceholderText(/paste sample/i)
    inputs.forEach(el =>
      fireEvent.change(el, { target: { value: shortText(120) } })
    )
    const btn = screen.getByRole('button', { name: /generate sample lens/i })
    expect(btn).toBeEnabled()
  })

  it('POSTs to the sample-lens/generate endpoint with the trimmed samples', async () => {
    ;(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        lens_id: 'lens-1',
        version_id: 'ver-1',
        version_number: 1,
        json_payload: { sample_lens_md: '# Sample body' },
      }),
    })
    const onLensUpdated = vi.fn()
    render(
      <SampleStep
        workspaceId="w1"
        workspaceName="Acme"
        currentLens={null}
        initialSampleInputs={[]}
        onLensUpdated={onLensUpdated}
      />
    )
    const inputs = screen.getAllByPlaceholderText(/paste sample/i)
    inputs.forEach(el =>
      fireEvent.change(el, { target: { value: shortText(120) } })
    )
    fireEvent.click(
      screen.getByRole('button', { name: /generate sample lens/i })
    )

    await waitFor(() =>
      expect(toastSpy.success).toHaveBeenCalledWith(
        expect.stringMatching(/v1 generated/i)
      )
    )
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/clients/w1/sample-lens/generate',
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      })
    )
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.samples).toHaveLength(3)
    expect(onLensUpdated).toHaveBeenCalled()
    expect(screen.getByTestId('sample-lens-cards')).toHaveAttribute(
      'data-md',
      '# Sample body'
    )
  })

  it('renders an inline error and toasts on failure, leaving a Retry button', async () => {
    ;(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: async () => ({ error: 'AI down' }),
    })
    render(
      <SampleStep
        workspaceId="w1"
        workspaceName="Acme"
        currentLens={null}
        initialSampleInputs={[]}
        onLensUpdated={vi.fn()}
      />
    )
    const inputs = screen.getAllByPlaceholderText(/paste sample/i)
    inputs.forEach(el =>
      fireEvent.change(el, { target: { value: shortText(120) } })
    )
    fireEvent.click(
      screen.getByRole('button', { name: /generate sample lens/i })
    )

    await waitFor(() =>
      expect(screen.getByText(/generation failed/i)).toBeInTheDocument()
    )
    expect(screen.getByText('AI down')).toBeInTheDocument()
    expect(toastSpy.error).toHaveBeenCalledWith('AI down')
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument()
  })

  it('shows the re-generate label when a lens already exists', () => {
    render(
      <SampleStep
        workspaceId="w1"
        workspaceName="Acme"
        currentLens={{
          lensId: 'lens-1',
          versionId: 'ver-1',
          versionNumber: 2,
          jsonPayload: { sample_lens_md: '# Existing body' },
        }}
        initialSampleInputs={[]}
        onLensUpdated={vi.fn()}
      />
    )
    expect(
      screen.getByRole('button', { name: /re-generate sample lens/i })
    ).toBeInTheDocument()
    expect(screen.getByText(/^Sample Lens — v2$/)).toBeInTheDocument()
  })

  it('hides the Continue button when no lens has been generated yet (AE1, R3)', () => {
    render(
      <SampleStep
        workspaceId="w1"
        workspaceName="Acme"
        currentLens={null}
        initialSampleInputs={[]}
        onLensUpdated={vi.fn()}
        onContinueToInterview={vi.fn()}
      />
    )
    expect(
      screen.queryByRole('button', { name: /continue to interview/i })
    ).not.toBeInTheDocument()
  })

  it('shows the Continue button when a lens exists and not mid-edit (R5)', () => {
    render(
      <SampleStep
        workspaceId="w1"
        workspaceName="Acme"
        currentLens={{
          lensId: 'lens-1',
          versionId: 'ver-1',
          versionNumber: 2,
          jsonPayload: { sample_lens_md: '# Existing body' },
        }}
        initialSampleInputs={[]}
        onLensUpdated={vi.fn()}
        onContinueToInterview={vi.fn()}
      />
    )
    const btn = screen.getByRole('button', { name: /continue to interview/i })
    expect(btn).toBeInTheDocument()
    expect(btn).toBeEnabled()
  })

  // The mid-edit gate is GONE, with the editor it guarded (ENG-421 R9). Its test went with it
  // rather than being rewritten to assert a disabled state whose condition can never be true.

  it('clicking Continue invokes onContinueToInterview (R5, AE2)', () => {
    const onContinue = vi.fn()
    render(
      <SampleStep
        workspaceId="w1"
        workspaceName="Acme"
        currentLens={{
          lensId: 'lens-1',
          versionId: 'ver-1',
          versionNumber: 2,
          jsonPayload: { sample_lens_md: '# Existing body' },
        }}
        initialSampleInputs={[]}
        onLensUpdated={vi.fn()}
        onContinueToInterview={onContinue}
      />
    )
    fireEvent.click(
      screen.getByRole('button', { name: /continue to interview/i })
    )
    expect(onContinue).toHaveBeenCalledTimes(1)
  })

  it('disables Continue when no onContinueToInterview prop is provided', () => {
    render(
      <SampleStep
        workspaceId="w1"
        workspaceName="Acme"
        currentLens={{
          lensId: 'lens-1',
          versionId: 'ver-1',
          versionNumber: 2,
          jsonPayload: { sample_lens_md: '# Existing body' },
        }}
        initialSampleInputs={[]}
        onLensUpdated={vi.fn()}
      />
    )
    expect(
      screen.getByRole('button', { name: /continue to interview/i })
    ).toBeDisabled()
  })
})
