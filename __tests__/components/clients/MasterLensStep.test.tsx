/**
 * Tests for `<MasterLensStep>` after U7 streamline.
 *
 * Coverage:
 *   - No Generate Master Lens button anywhere (R19, AE6).
 *   - Single-label progress banner when chain is in flight.
 *   - Auto-trigger: lands with qaLens but no master → POSTs once.
 *   - Auto-trigger does NOT fire while chain is in flight or failed.
 *   - "Complete Step 2 first" banner when no qaLens and no chain.
 *   - chained-failed surfaces Retry → onRetryHouseLens.
 *   - Has-master branch renders <MasterLensCards> (stubbed), keeps badges,
 *     Definitive promotion, Re-generate, and PDF link.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const { toastSpy } = vi.hoisted(() => ({
  toastSpy: { success: vi.fn(), error: vi.fn() },
}))
vi.mock('sonner', () => ({ toast: toastSpy }))

// Stub the cards — covered by its own test file.
vi.mock('@/components/clients/MasterLensCards', () => ({
  MasterLensCards: ({ initialMd }: { initialMd: string }) => (
    <div data-testid="master-lens-cards-stub" data-md={initialMd} />
  ),
}))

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

describe('<MasterLensStep> — no-master branch', () => {
  it('does NOT render a Generate Master Lens button (R19, AE6)', () => {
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
    expect(
      screen.queryByRole('button', { name: /generate master lens/i })
    ).not.toBeInTheDocument()
  })

  it('shows the "Complete the interview first" banner when no qaLens and chain idle', () => {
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
    expect(screen.getByText(/complete the interview first/i)).toBeInTheDocument()
  })

  it('shows the single-label progress banner while chain is qa_running', () => {
    render(
      <MasterLensStep
        workspaceId="w1"
        workspaceName="Acme"
        amName={null}
        qaLens={null}
        masterLens={null}
        onMasterUpdated={vi.fn()}
        houseLensGenerationState="qa_running"
      />
    )
    expect(screen.getByText(/generating house lens/i)).toBeInTheDocument()
  })

  it('shows the same single-label progress banner while chain is master_running (no two-stage badges)', () => {
    render(
      <MasterLensStep
        workspaceId="w1"
        workspaceName="Acme"
        amName={null}
        qaLens={null}
        masterLens={null}
        onMasterUpdated={vi.fn()}
        houseLensGenerationState="master_running"
      />
    )
    expect(screen.getByText(/generating house lens/i)).toBeInTheDocument()
    expect(screen.queryByText(/q&a running/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/master running/i)).not.toBeInTheDocument()
  })

  it('surfaces Retry on chained-failed state and fires onRetryHouseLens (R18)', () => {
    const onRetry = vi.fn()
    render(
      <MasterLensStep
        workspaceId="w1"
        workspaceName="Acme"
        amName={null}
        qaLens={null}
        masterLens={null}
        onMasterUpdated={vi.fn()}
        houseLensGenerationState="failed"
        houseLensError="qa boom"
        onRetryHouseLens={onRetry}
      />
    )
    expect(screen.getByText(/house lens generation failed/i)).toBeInTheDocument()
    expect(screen.getByText('qa boom')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /retry/i }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('auto-triggers /master-lens/generate exactly once when qaLens exists but no master (refresh-recovery)', async () => {
    ;(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        lens_id: 'master-lens',
        version_id: 'master-v1',
        version_number: 1,
        json_payload: { master_lens_md: '# auto', is_definitive: false },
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
    await waitFor(() =>
      expect(toastSpy.success).toHaveBeenCalledWith(
        expect.stringMatching(/v1 generated/i)
      )
    )
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/clients/w1/master-lens/generate',
      expect.objectContaining({ method: 'POST' })
    )
    expect(onMasterUpdated).toHaveBeenCalled()
  })

  it('does NOT auto-trigger when chain is in flight', () => {
    render(
      <MasterLensStep
        workspaceId="w1"
        workspaceName="Acme"
        amName={null}
        qaLens={qaLensRow}
        masterLens={null}
        onMasterUpdated={vi.fn()}
        houseLensGenerationState="qa_running"
      />
    )
    expect(fetch).not.toHaveBeenCalled()
  })

  it('does NOT auto-trigger when chain failed (Retry button is the recovery)', () => {
    render(
      <MasterLensStep
        workspaceId="w1"
        workspaceName="Acme"
        amName={null}
        qaLens={qaLensRow}
        masterLens={null}
        onMasterUpdated={vi.fn()}
        houseLensGenerationState="failed"
        houseLensError="boom"
      />
    )
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('<MasterLensStep> — has-master branch', () => {
  it('renders <MasterLensCards> (not MasterLensEditor) with the markdown (R20)', () => {
    render(
      <MasterLensStep
        workspaceId="w1"
        workspaceName="Acme"
        amName="Jamie"
        qaLens={qaLensRow}
        masterLens={masterLens()}
        onMasterUpdated={vi.fn()}
      />
    )
    const stub = screen.getByTestId('master-lens-cards-stub')
    expect(stub).toBeInTheDocument()
    expect(stub).toHaveAttribute('data-md', '# Master body')
    // The legacy editor must not be present.
    expect(screen.queryByTestId('master-lens-editor-stub')).not.toBeInTheDocument()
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

  it('hides Definitive submit controls when already Definitive', () => {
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
    fireEvent.click(
      screen.getByLabelText(/mark this master lens as definitive/i)
    )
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

  it('Re-generate prompts confirmation and POSTs on confirm', async () => {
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
  })

  it('Re-generate is a no-op when user cancels confirmation', () => {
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

  it('PDF download link points at the print route with the version number', () => {
    render(
      <MasterLensStep
        workspaceId="w1"
        workspaceName="Acme"
        amName="Jamie"
        qaLens={qaLensRow}
        masterLens={masterLens({ v: 7 })}
        onMasterUpdated={vi.fn()}
      />
    )
    const link = screen.getByRole('link', { name: /download as pdf/i })
    expect(link.getAttribute('href')).toBe(
      '/dashboard/clients/w1/master-lens/print?version=7&print=1'
    )
  })

  it('Download as Markdown triggers a Blob with text/markdown MIME and the slug filename (R27)', () => {
    const created: { url: string; type: string }[] = []
    const createObjURL = vi
      .spyOn(URL, 'createObjectURL')
      .mockImplementation((obj: Blob | MediaSource) => {
        created.push({ url: 'blob:fake', type: (obj as Blob).type ?? '' })
        return 'blob:fake'
      })
    const revokeObjURL = vi
      .spyOn(URL, 'revokeObjectURL')
      .mockImplementation(() => {})

    // Spy on createElement to capture the anchor's download attr.
    const realCreate = document.createElement.bind(document)
    const anchorClicks: HTMLAnchorElement[] = []
    vi.spyOn(document, 'createElement').mockImplementation(((
      tag: string
    ) => {
      const el = realCreate(tag) as HTMLElement
      if (tag === 'a') {
        const a = el as HTMLAnchorElement
        const origClick = a.click.bind(a)
        a.click = () => {
          anchorClicks.push(a)
          origClick()
        }
      }
      return el as unknown as HTMLElement
    }) as typeof document.createElement)

    render(
      <MasterLensStep
        workspaceId="w1"
        workspaceName="Acme Newsroom"
        amName="Jamie"
        qaLens={qaLensRow}
        masterLens={masterLens({ v: 3 })}
        onMasterUpdated={vi.fn()}
      />
    )

    fireEvent.click(
      screen.getByRole('button', { name: /download as markdown/i })
    )

    expect(createObjURL).toHaveBeenCalled()
    expect(created[0].type).toBe('text/markdown')
    expect(anchorClicks).toHaveLength(1)
    expect(anchorClicks[0].download).toBe('acme-newsroom-master-lens-v3.md')
    expect(revokeObjURL).toHaveBeenCalledWith('blob:fake')
  })

  it('Markdown filename falls back to client-<id8> when workspaceName slug is empty', () => {
    const created: { url: string; type: string }[] = []
    vi.spyOn(URL, 'createObjectURL').mockImplementation(
      (obj: Blob | MediaSource) => {
        created.push({ url: 'blob:fake', type: (obj as Blob).type ?? '' })
        return 'blob:fake'
      }
    )
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})

    const realCreate = document.createElement.bind(document)
    const anchorClicks: HTMLAnchorElement[] = []
    vi.spyOn(document, 'createElement').mockImplementation(((
      tag: string
    ) => {
      const el = realCreate(tag) as HTMLElement
      if (tag === 'a') {
        const a = el as HTMLAnchorElement
        const origClick = a.click.bind(a)
        a.click = () => {
          anchorClicks.push(a)
          origClick()
        }
      }
      return el as unknown as HTMLElement
    }) as typeof document.createElement)

    render(
      <MasterLensStep
        workspaceId="295494a3-8270-4d1e-bc01-3a26e5810af2"
        workspaceName="   "
        amName="Jamie"
        qaLens={qaLensRow}
        masterLens={masterLens({ v: 1 })}
        onMasterUpdated={vi.fn()}
      />
    )

    fireEvent.click(
      screen.getByRole('button', { name: /download as markdown/i })
    )

    expect(anchorClicks[0].download).toBe('client-295494a3-master-lens-v1.md')
  })
})
