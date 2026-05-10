/**
 * Tests for `<MasterLensStep>` (U11).
 *
 * Coverage:
 *   - Generate button disabled with tooltip when no qaLens prereq
 *   - Generate POSTs to master-lens/generate and refreshes on success
 *   - Re-generate path confirms then supersedes the current draft
 *   - Status badge: emerald "Definitive" vs amber "Draft"
 *   - Definitive Submit gated on checkbox; opens the confirmation dialog
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const { toastSpy } = vi.hoisted(() => ({
  toastSpy: { success: vi.fn(), error: vi.fn() },
}))
vi.mock('sonner', () => ({ toast: toastSpy }))

// Stub the heavy editor — covered by its own test file.
vi.mock('@/components/clients/MasterLensEditor', () => ({
  MasterLensEditor: () => <div data-testid="master-lens-editor-stub" />,
}))

// Stub the dialog so we only assert open/close state from the step.
vi.mock('@/components/clients/DefinitiveConfirmDialog', () => ({
  DefinitiveConfirmDialog: ({ open }: { open: boolean }) =>
    open ? <div data-testid="definitive-dialog-stub" /> : null,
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
  vi.restoreAllMocks()
})

import { MasterLensStep } from '@/components/clients/MasterLensStep'

const qaLensRow = {
  lensId: 'qa-lens',
  versionId: 'qa-v',
  versionNumber: 1,
  jsonPayload: { qa_lens_md: '# qa' },
}

function masterLens(opts: { isDefinitive?: boolean; v?: number } = {}) {
  return {
    lensId: 'master-lens',
    versionId: 'master-v',
    versionNumber: opts.v ?? 1,
    jsonPayload: {
      master_lens_md: '# Master body',
      is_definitive: opts.isDefinitive ?? false,
      extracted_at: '2026-05-11T00:00:00Z',
    },
  }
}

describe('<MasterLensStep>', () => {
  it('disables the Generate button when no Q&A Lens exists', () => {
    render(
      <MasterLensStep
        workspaceId="w1"
        workspaceName="Acme"
        amName={null}
        qaLens={null}
        masterLens={null}
        onMasterUpdated={vi.fn()}
      />
    )
    const btn = screen.getByRole('button', { name: /generate master lens/i })
    expect(btn).toBeDisabled()
  })

  it('enables the Generate button when a Q&A Lens exists', () => {
    render(
      <MasterLensStep
        workspaceId="w1"
        workspaceName="Acme"
        amName={null}
        qaLens={qaLensRow}
        masterLens={null}
        onMasterUpdated={vi.fn()}
      />
    )
    const btn = screen.getByRole('button', { name: /generate master lens/i })
    expect(btn).toBeEnabled()
  })

  it('POSTs to master-lens/generate and toasts on success', async () => {
    ;(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        lens_id: 'master-lens',
        version_id: 'master-v1',
        version_number: 1,
        json_payload: { master_lens_md: '# fresh', is_definitive: false },
      }),
    })
    const onMasterUpdated = vi.fn()
    render(
      <MasterLensStep
        workspaceId="w1"
        workspaceName="Acme"
        amName={null}
        qaLens={qaLensRow}
        masterLens={null}
        onMasterUpdated={onMasterUpdated}
      />
    )
    fireEvent.click(
      screen.getByRole('button', { name: /generate master lens/i })
    )
    await waitFor(() =>
      expect(toastSpy.success).toHaveBeenCalledWith(
        expect.stringMatching(/v1 generated/i)
      )
    )
    expect(fetch).toHaveBeenCalledWith(
      '/api/clients/w1/master-lens/generate',
      expect.objectContaining({ method: 'POST' })
    )
    expect(onMasterUpdated).toHaveBeenCalled()
  })

  it('renders the amber Draft badge when masterLens.is_definitive is false', () => {
    render(
      <MasterLensStep
        workspaceId="w1"
        workspaceName="Acme"
        amName="Jamie"
        qaLens={qaLensRow}
        masterLens={masterLens({ isDefinitive: false })}
        onMasterUpdated={vi.fn()}
      />
    )
    expect(screen.getByText(/^Draft$/)).toBeInTheDocument()
    expect(screen.queryByText(/^Definitive$/)).not.toBeInTheDocument()
  })

  it('renders the emerald Definitive badge plus AM name when is_definitive=true', () => {
    render(
      <MasterLensStep
        workspaceId="w1"
        workspaceName="Acme"
        amName="Jamie"
        qaLens={qaLensRow}
        masterLens={masterLens({ isDefinitive: true })}
        onMasterUpdated={vi.fn()}
      />
    )
    expect(screen.getByText(/^Definitive$/)).toBeInTheDocument()
    expect(screen.getByText(/Jamie/)).toBeInTheDocument()
  })

  it('hides the Definitive submit controls when the lens is already Definitive', () => {
    render(
      <MasterLensStep
        workspaceId="w1"
        workspaceName="Acme"
        amName="Jamie"
        qaLens={qaLensRow}
        masterLens={masterLens({ isDefinitive: true })}
        onMasterUpdated={vi.fn()}
      />
    )
    expect(
      screen.queryByLabelText(/mark this master lens as definitive/i)
    ).not.toBeInTheDocument()
  })

  it('Submit button is gated by the Definitive checkbox', () => {
    render(
      <MasterLensStep
        workspaceId="w1"
        workspaceName="Acme"
        amName="Jamie"
        qaLens={qaLensRow}
        masterLens={masterLens({ isDefinitive: false })}
        onMasterUpdated={vi.fn()}
      />
    )
    const submit = screen.getByRole('button', { name: /^submit$/i })
    expect(submit).toBeDisabled()

    const checkbox = screen.getByLabelText(
      /mark this master lens as definitive/i
    )
    fireEvent.click(checkbox)
    expect(submit).toBeEnabled()
  })

  it('opens the confirmation dialog when Submit is clicked', () => {
    render(
      <MasterLensStep
        workspaceId="w1"
        workspaceName="Acme"
        amName="Jamie"
        qaLens={qaLensRow}
        masterLens={masterLens({ isDefinitive: false })}
        onMasterUpdated={vi.fn()}
      />
    )
    fireEvent.click(
      screen.getByLabelText(/mark this master lens as definitive/i)
    )
    fireEvent.click(screen.getByRole('button', { name: /^submit$/i }))
    expect(screen.getByTestId('definitive-dialog-stub')).toBeInTheDocument()
  })

  it('Re-generate prompts confirmation and supersedes the current draft on confirm', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
    ;(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        lens_id: 'master-lens',
        version_id: 'master-v2',
        version_number: 2,
        json_payload: { master_lens_md: '# v2', is_definitive: false },
      }),
    })
    render(
      <MasterLensStep
        workspaceId="w1"
        workspaceName="Acme"
        amName="Jamie"
        qaLens={qaLensRow}
        masterLens={masterLens({ isDefinitive: false })}
        onMasterUpdated={vi.fn()}
      />
    )
    fireEvent.click(
      screen.getByRole('button', { name: /re-generate master lens/i })
    )
    expect(confirmSpy).toHaveBeenCalled()
    await waitFor(() =>
      expect(toastSpy.success).toHaveBeenCalledWith(
        expect.stringMatching(/v2 generated/i)
      )
    )
    expect(fetch).toHaveBeenCalledWith(
      '/api/clients/w1/master-lens/generate',
      expect.objectContaining({ method: 'POST' })
    )
  })

  it('Re-generate is a no-op when the user cancels confirmation', () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)
    render(
      <MasterLensStep
        workspaceId="w1"
        workspaceName="Acme"
        amName="Jamie"
        qaLens={qaLensRow}
        masterLens={masterLens({ isDefinitive: false })}
        onMasterUpdated={vi.fn()}
      />
    )
    fireEvent.click(
      screen.getByRole('button', { name: /re-generate master lens/i })
    )
    expect(confirmSpy).toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })
})
