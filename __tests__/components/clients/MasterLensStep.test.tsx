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

/**
 * What the stubbed cards hand back through `onSaved` when the test clicks its save
 * button. The stub has to be able to FIRE `onSaved`, not just receive it: after
 * ENG-173 the save result is the only thing that carries post-save definitive-ness
 * (`savedDefinitive` state, replacing the deleted `jsonPayload.is_definitive`
 * write), so a stub that never calls the callback leaves that whole path untested —
 * which is precisely how ENG-122's UX fix shipped inert.
 */
const { cardsSaveResult } = vi.hoisted(() => ({
  cardsSaveResult: {
    current: { versionNumber: 2, masterLensMd: '# saved body', isDefinitive: false },
  },
}))

// Stub the cards — covered by its own test file.
vi.mock('@/components/clients/MasterLensCards', () => ({
  MasterLensCards: ({
    initialMd,
    isDefinitive,
    onSaved,
  }: {
    initialMd: string
    isDefinitive: boolean
    onSaved?: (next: {
      versionNumber: number
      masterLensMd: string
      isDefinitive: boolean
    }) => void
  }) => (
    <div
      data-testid="master-lens-cards-stub"
      data-md={initialMd}
      data-definitive={String(isDefinitive)}
    >
      <button
        type="button"
        data-testid="cards-save"
        onClick={() => onSaved?.(cardsSaveResult.current)}
      >
        stub save
      </button>
    </div>
  ),
}))

/**
 * The dialog is stubbed for the bulk of this file — it has its own tests — but the
 * ENG-122 optimistic-flip block below needs the REAL one.
 *
 * R6 ("a failed promotion must not optimistically flip state") is satisfied
 * structurally: `onConfirmed` fires only after `res.ok`, and the 409 / `!res.ok`
 * paths return early. Asserting that against a stub would assert the stub. So the
 * promotion tests flip `useRealDialog` and drive the whole click → fetch → flip
 * path, which is the only version of the test that can go red if a future dialog
 * refactor starts calling `onConfirmed` on a failure.
 */
const { useRealDialog } = vi.hoisted(() => ({ useRealDialog: { current: false } }))
vi.mock('@/components/clients/DefinitiveConfirmDialog', async () => {
  const actual = await vi.importActual<
    typeof import('@/components/clients/DefinitiveConfirmDialog')
  >('@/components/clients/DefinitiveConfirmDialog')
  return {
    DefinitiveConfirmDialog: (
      props: import('@/components/clients/DefinitiveConfirmDialog').DefinitiveConfirmDialogProps
    ) =>
      useRealDialog.current ? (
        <actual.DefinitiveConfirmDialog {...props} />
      ) : props.open ? (
        <div data-testid="definitive-dialog-stub" />
      ) : null,
  }
})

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

/**
 * A master lens row as the server really returns it after ENG-173: `json_payload`
 * carries NO `is_definitive` key. Definitive-ness reaches this component only via
 * the `masterLensDefinitiveSet` prop, which `PipelineStepper` derives from the
 * `lens_versions.is_definitive` COLUMN.
 *
 * `opts.isDefinitive` is deliberately gone — a helper that could stuff the flag into
 * the payload is how the old tests passed while the real UI showed the wrong badge.
 */
function masterLens(opts: { v?: number } = {}) {
  return {
    lensId: 'master-lens',
    versionId: 'master-v',
    versionNumber: opts.v ?? 1,
    jsonPayload: {
      master_lens_md: '# Master body',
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

  it('shows the single-label progress banner while the chain is being handed to the server', () => {
    render(
      <MasterLensStep
        workspaceId="w1"
        workspaceName="Acme"
        amName={null}
        qaLens={null}
        masterLens={null}
        onMasterUpdated={vi.fn()}
        houseLensGenerationState="enqueuing"
      />
    )
    expect(screen.getByText(/generating house lens/i)).toBeInTheDocument()
  })

  it('shows the same single-label progress banner while the server chain runs (no two-stage badges)', () => {
    render(
      <MasterLensStep
        workspaceId="w1"
        workspaceName="Acme"
        amName={null}
        qaLens={null}
        masterLens={null}
        onMasterUpdated={vi.fn()}
        houseLensGenerationState="running"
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
        json_payload: { master_lens_md: '# auto' },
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
        houseLensGenerationState="enqueuing"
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

  it('renders the amber Draft badge when the COLUMN-derived prop is false', () => {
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
    expect(screen.getByText(/^Draft$/)).toBeInTheDocument()
    expect(screen.queryByText(/^Definitive$/)).not.toBeInTheDocument()
  })

  it('renders the emerald Definitive badge plus AM name from the COLUMN-derived prop', () => {
    render(
      <MasterLensStep
        workspaceId="w1"
        workspaceName="Acme"
        amName="Jamie"
        qaLens={qaLensRow}
        masterLens={masterLens()}
        masterLensDefinitiveSet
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
        masterLens={masterLens()}
        masterLensDefinitiveSet
        onMasterUpdated={vi.fn()}
      />
    )
    expect(
      screen.queryByLabelText(/mark this master lens as definitive/i)
    ).not.toBeInTheDocument()
  })

  /**
   * ENG-173 regression guard. This is the case the deleted duplicate got wrong in the
   * dangerous direction: 5 prod rows had `json_payload.is_definitive = true` while the
   * COLUMN said false, so an UNAPPROVED draft rendered as Definitive — the label that
   * means the writer agent may publish in the client's voice autonomously.
   *
   * A payload key is planted here deliberately. With the old `readIsDefinitive`
   * fallback this test goes red; the component must now ignore the blob entirely and
   * report Draft, keeping the Submit block visible so the AM can actually promote it.
   */
  it('reports Draft from the column even when a stale payload copy claims Definitive', () => {
    const withStalePayloadCopy = {
      ...masterLens(),
      jsonPayload: { ...masterLens().jsonPayload, is_definitive: true },
    }
    render(
      <MasterLensStep
        workspaceId="w1"
        workspaceName="Acme"
        amName="Jamie"
        qaLens={qaLensRow}
        masterLens={withStalePayloadCopy}
        masterLensDefinitiveSet={false}
        onMasterUpdated={vi.fn()}
      />
    )
    expect(screen.queryByText(/^Definitive$/)).not.toBeInTheDocument()
    expect(
      screen.getByLabelText(/mark this master lens as definitive/i)
    ).toBeInTheDocument()
  })

  /**
   * ENG-173 replaced the `jsonPayload.is_definitive` write in `onSaved` with
   * version-pinned `savedDefinitive` state. These three cover that replacement —
   * without them the whole path is untested, since the cards are stubbed and the
   * save route has no other consumer here. The ENG-122 post-mortem is the reason to
   * insist: that PR's UX fix passed its tests and still shipped inert.
   */
  describe('post-save definitive-ness (savedDefinitive, ENG-173)', () => {
    it('takes the COLUMN value the save route returned, without touching the payload', () => {
      cardsSaveResult.current = {
        versionNumber: 2,
        masterLensMd: '# saved body',
        isDefinitive: true,
      }
      render(
        <MasterLensStep
          workspaceId="w1"
          workspaceName="Acme"
          amName="Jamie"
          qaLens={qaLensRow}
          masterLens={masterLens()}
          masterLensDefinitiveSet={false}
          onMasterUpdated={vi.fn()}
        />
      )
      // Before the save the server flag rules: Draft.
      expect(screen.getByText(/^Draft$/)).toBeInTheDocument()

      fireEvent.click(screen.getByTestId('cards-save'))

      // The save returned the real column — it leads the (still-stale) prop.
      expect(screen.getByText(/^Definitive$/)).toBeInTheDocument()
      expect(screen.queryByText(/^Draft$/)).not.toBeInTheDocument()
      expect(
        screen.queryByLabelText(/mark this master lens as definitive/i)
      ).not.toBeInTheDocument()
      // ...and it reaches the cards too, not just the badge.
      expect(screen.getByTestId('master-lens-cards-stub')).toHaveAttribute(
        'data-definitive',
        'true'
      )
    })

    it('is superseded by the refetch it triggered, rather than outliving it', () => {
      cardsSaveResult.current = {
        versionNumber: 2,
        masterLensMd: '# saved body',
        isDefinitive: true,
      }
      const { rerender } = render(
        <MasterLensStep
          workspaceId="w1"
          workspaceName="Acme"
          amName="Jamie"
          qaLens={qaLensRow}
          masterLens={masterLens()}
          masterLensDefinitiveSet={false}
          onMasterUpdated={vi.fn()}
        />
      )
      fireEvent.click(screen.getByTestId('cards-save'))
      expect(screen.getByText(/^Definitive$/)).toBeInTheDocument()

      // `onMasterUpdated()`'s refetch lands with the server's own column value. A new
      // object identity is what the real RSC refetch delivers, and it must win — a
      // local pin that kept beating fresher server truth is the drift ENG-173 deleted.
      rerender(
        <MasterLensStep
          workspaceId="w1"
          workspaceName="Acme"
          amName="Jamie"
          qaLens={qaLensRow}
          masterLens={masterLens()}
          masterLensDefinitiveSet={false}
          onMasterUpdated={vi.fn()}
        />
      )
      expect(screen.getByText(/^Draft$/)).toBeInTheDocument()
      expect(screen.queryByText(/^Definitive$/)).not.toBeInTheDocument()
    })

    it('does NOT carry onto a re-generated version (the versionId pin)', async () => {
      cardsSaveResult.current = {
        versionNumber: 2,
        masterLensMd: '# saved body',
        isDefinitive: true,
      }
      vi.spyOn(window, 'confirm').mockReturnValue(true)
      ;(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          lens_id: 'master-lens',
          version_id: 'master-v2',
          version_number: 2,
          json_payload: { master_lens_md: '# v2' },
        }),
      })
      render(
        <MasterLensStep
          workspaceId="w1"
          workspaceName="Acme"
          amName="Jamie"
          qaLens={qaLensRow}
          masterLens={masterLens()}
          masterLensDefinitiveSet={false}
          onMasterUpdated={vi.fn()}
        />
      )
      fireEvent.click(screen.getByTestId('cards-save'))
      expect(screen.getByText(/^Definitive$/)).toBeInTheDocument()

      // Re-generate swaps `displayed` to a brand-new draft that has never been
      // promoted. The pinned value describes the PREVIOUS version, so it must stop
      // applying — otherwise a fresh draft wears the badge that means the writer
      // agent may publish in this client's voice autonomously.
      fireEvent.click(
        screen.getByRole('button', { name: /re-generate master lens/i })
      )
      await waitFor(() =>
        expect(toastSpy.success).toHaveBeenCalledWith(
          expect.stringMatching(/v2 generated/i)
        )
      )
      expect(screen.getByText(/^Draft$/)).toBeInTheDocument()
      expect(screen.queryByText(/^Definitive$/)).not.toBeInTheDocument()
      expect(
        screen.getByLabelText(/mark this master lens as definitive/i)
      ).toBeInTheDocument()
    })
  })

  it('Submit button is gated by the Definitive checkbox', () => {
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
        masterLens={masterLens()}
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
        json_payload: { master_lens_md: '# v2' },
      }),
    })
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
        masterLens={masterLens()}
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

/**
 * ENG-122 — the optimistic Definitive flip.
 *
 * The promotion has always PERSISTED on the first Submit. What it never did was look
 * like it: the badge, the `MasterLensCards` prop and the checkbox+Submit block all read
 * `displayed.jsonPayload`, which only changes when the RSC refetch lands. Nothing
 * perceptible happened, so the AM clicked Submit again — and the second click hit the
 * `already_definitive` branch, which raised, and they got a 500.
 *
 * The SQL fix makes that second click a benign 200. These tests close the window that
 * produces it, and pin the failure paths so the flip can never outrun the server.
 */
describe('<MasterLensStep> — optimistic Definitive flip (ENG-122)', () => {
  beforeEach(() => {
    useRealDialog.current = true
  })
  afterEach(() => {
    useRealDialog.current = false
  })

  function mockRoute(status: number) {
    vi.mocked(global.fetch).mockResolvedValue({
      ok: status >= 200 && status < 300,
      status,
      json: async () => (status === 200 ? {} : { error: 'nope' }),
    } as Response)
  }

  /** Check the box, click Submit, confirm in the dialog. Resolves once the fetch settles. */
  async function promote() {
    fireEvent.click(screen.getByLabelText(/mark this master lens as definitive/i))
    fireEvent.click(screen.getByRole('button', { name: /^submit$/i }))
    fireEvent.click(screen.getByRole('button', { name: /confirm definitive/i }))
    await waitFor(() => expect(global.fetch).toHaveBeenCalled())
  }

  /**
   * AE3, as the server actually behaves.
   *
   * `is_definitive` is a COLUMN on `lens_versions`. The promotion RPC writes only
   * that column, and `getCurrentLensVersion` selects `json_payload` without it. The
   * payload once carried a stale generate-time copy of the flag; ENG-173 deleted it,
   * so the fixture below is the real post-promotion server shape — NO key in the
   * payload at all, `masterLensDefinitiveSet` true.
   *
   * This test is what pins the badge and the Submit block to server truth. Against
   * the pre-ENG-122 source (no `masterLensDefinitiveSet` prop, payload-only read) it
   * renders Draft and fails.
   */
  it('renders Definitive from the server flag with no payload copy to fall back on (AE3)', () => {
    render(
      <MasterLensStep
        workspaceId="w1"
        workspaceName="Acme"
        amName="Jamie"
        qaLens={qaLensRow}
        masterLens={masterLens()}
        masterLensDefinitiveSet
        onMasterUpdated={vi.fn()}
      />
    )

    expect(screen.getByText(/^Definitive$/)).toBeInTheDocument()
    expect(screen.queryByText(/^Draft$/)).not.toBeInTheDocument()
    // The Submit block staying rendered on an already-Definitive lens is what let
    // an AM submit a second time and hit the 500 (ENG-122).
    expect(
      screen.queryByLabelText(/mark this master lens as definitive/i)
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /^submit$/i })
    ).not.toBeInTheDocument()
  })

  /**
   * The server flag only speaks for the version it describes.
   *
   * `displayed` can LEAD the props: a re-generate writes the new version into local
   * state at once, while `masterLens` / `masterLensDefinitiveSet` still describe the
   * previous (Definitive) one until the refetch lands. Applying the flag across that
   * gap would badge a brand-new draft "Definitive" — the label that means the writer
   * agent may publish autonomously — and hide the Submit block the AM needs to
   * promote it, with no self-heal if the refresh fails.
   */
  it('drops the server flag once a re-generate moves local state past it', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    ;(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        lens_id: 'master-lens',
        version_id: 'master-v2',
        version_number: 2,
        json_payload: { master_lens_md: '# v2' },
      }),
    })

    // The workspace's CURRENT master (v1) is Definitive, so the server prop is true.
    render(
      <MasterLensStep
        workspaceId="w1"
        workspaceName="Acme"
        amName="Jamie"
        qaLens={qaLensRow}
        masterLens={masterLens()}
        masterLensDefinitiveSet
        onMasterUpdated={vi.fn()}
      />
    )
    expect(screen.getByText(/^Definitive$/)).toBeInTheDocument()

    // Re-generate. Local state jumps to v2; the props still describe v1 until the
    // refetch lands. v2 has never been promoted, so it must read as a Draft that the
    // AM can still promote — not as Definitive with the Submit block hidden.
    fireEvent.click(
      screen.getByRole('button', { name: /re-generate master lens/i })
    )
    await waitFor(() =>
      expect(toastSpy.success).toHaveBeenCalledWith(
        expect.stringMatching(/v2 generated/i)
      )
    )

    expect(screen.getByText(/^Draft$/)).toBeInTheDocument()
    expect(screen.queryByText(/^Definitive$/)).not.toBeInTheDocument()
    expect(
      screen.getByLabelText(/mark this master lens as definitive/i)
    ).toBeInTheDocument()
  })

  it('still shows Draft when neither the server flag nor the payload says Definitive', () => {
    render(
      <MasterLensStep
        workspaceId="w1"
        workspaceName="Acme"
        amName="Jamie"
        qaLens={qaLensRow}
        masterLens={masterLens()}
        masterLensDefinitiveSet={false}
        onMasterUpdated={vi.fn()}
      />
    )

    expect(screen.getByText(/^Draft$/)).toBeInTheDocument()
    expect(
      screen.getByLabelText(/mark this master lens as definitive/i)
    ).toBeInTheDocument()
  })

  it('passes the server flag down to <MasterLensCards>, not just the badge', () => {
    const { rerender } = render(
      <MasterLensStep
        workspaceId="w1"
        workspaceName="Acme"
        amName="Jamie"
        qaLens={qaLensRow}
        masterLens={masterLens()}
        masterLensDefinitiveSet={false}
        onMasterUpdated={vi.fn()}
      />
    )

    expect(screen.getByTestId('master-lens-cards-stub')).toHaveAttribute(
      'data-definitive',
      'false'
    )

    rerender(
      <MasterLensStep
        workspaceId="w1"
        workspaceName="Acme"
        amName="Jamie"
        qaLens={qaLensRow}
        masterLens={masterLens()}
        masterLensDefinitiveSet
        onMasterUpdated={vi.fn()}
      />
    )
    expect(screen.getByTestId('master-lens-cards-stub')).toHaveAttribute(
      'data-definitive',
      'true'
    )
  })

  it('still calls onMasterUpdated, so the RSC refresh that reconciles state is not lost', async () => {
    mockRoute(200)
    const onMasterUpdated = vi.fn()
    render(
      <MasterLensStep
        workspaceId="w1"
        workspaceName="Acme"
        amName="Jamie"
        qaLens={qaLensRow}
        masterLens={masterLens()}
        onMasterUpdated={onMasterUpdated}
      />
    )

    await promote()
    await waitFor(() => expect(onMasterUpdated).toHaveBeenCalledTimes(1))
  })

  it('fires onDefinitivePromoted exactly once on success', async () => {
    mockRoute(200)
    const onDefinitivePromoted = vi.fn()
    render(
      <MasterLensStep
        workspaceId="w1"
        workspaceName="Acme"
        amName="Jamie"
        qaLens={qaLensRow}
        masterLens={masterLens()}
        onMasterUpdated={vi.fn()}
        onDefinitivePromoted={onDefinitivePromoted}
      />
    )

    await promote()
    await waitFor(() => expect(onDefinitivePromoted).toHaveBeenCalledTimes(1))
  })

  it.each([409, 500])(
    'does not flip, advance, or hide the control when the route answers %i (AE4)',
    async (status) => {
      mockRoute(status)
      const onDefinitivePromoted = vi.fn()
      render(
        <MasterLensStep
          workspaceId="w1"
          workspaceName="Acme"
          amName="Jamie"
          qaLens={qaLensRow}
          masterLens={masterLens()}
          onMasterUpdated={vi.fn()}
          onDefinitivePromoted={onDefinitivePromoted}
        />
      )

      await promote()
      await waitFor(() => expect(toastSpy.error).toHaveBeenCalled())

      expect(screen.getByText(/^Draft$/)).toBeInTheDocument()
      expect(screen.queryByText(/^Definitive$/)).not.toBeInTheDocument()
      expect(
        screen.getByLabelText(/mark this master lens as definitive/i)
      ).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: /^submit$/i })
      ).toBeInTheDocument()
      expect(onDefinitivePromoted).not.toHaveBeenCalled()
    }
  )

  it('reports the promotion upward and survives the RSC refetch that follows it', async () => {
    mockRoute(200)
    const onDefinitivePromoted = vi.fn()
    const promoted = masterLens()
    const { rerender } = render(
      <MasterLensStep
        workspaceId="w1"
        workspaceName="Acme"
        amName="Jamie"
        qaLens={qaLensRow}
        masterLens={promoted}
        masterLensDefinitiveSet={false}
        onDefinitivePromoted={onDefinitivePromoted}
        onMasterUpdated={vi.fn()}
      />
    )

    // The optimistic flip is NOT this component's to make — advancing to the
    // guideline step unmounts it, so it hands the promotion to the stepper.
    await promote()
    await waitFor(() =>
      expect(onDefinitivePromoted).toHaveBeenCalledTimes(1)
    )

    // The stepper's version-latched flag comes back down. Note the payload carries
    // NO definitive-ness at all — that is what the server really returns after
    // ENG-173, both now and after the refetch. The prop is the only source there is.
    rerender(
      <MasterLensStep
        workspaceId="w1"
        workspaceName="Acme"
        amName="Jamie"
        qaLens={qaLensRow}
        masterLens={promoted}
        masterLensDefinitiveSet
        onDefinitivePromoted={onDefinitivePromoted}
        onMasterUpdated={vi.fn()}
      />
    )
    expect(screen.getByText(/^Definitive$/)).toBeInTheDocument()

    // Now the RSC refetch lands: a NEW object for the SAME version, payload
    // unchanged. This is the exact moment the prop-sync effect fires, and the
    // regression this test exists to catch — the badge must not fall back to Draft.
    rerender(
      <MasterLensStep
        workspaceId="w1"
        workspaceName="Acme"
        amName="Jamie"
        qaLens={qaLensRow}
        masterLens={masterLens()}
        masterLensDefinitiveSet
        onDefinitivePromoted={onDefinitivePromoted}
        onMasterUpdated={vi.fn()}
      />
    )
    await waitFor(() =>
      expect(screen.getByText(/^Definitive$/)).toBeInTheDocument()
    )
    expect(screen.queryByText(/^Draft$/)).not.toBeInTheDocument()
    expect(
      screen.queryByLabelText(/mark this master lens as definitive/i)
    ).not.toBeInTheDocument()
  })
})
