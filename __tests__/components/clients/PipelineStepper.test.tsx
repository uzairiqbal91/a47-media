/**
 * Tests for `<PipelineStepper>`.
 *
 * Covers:
 *   - `computeMaxStepReached` per pipeline state (no sample / sample only /
 *     qa lens present)
 *   - Four step titles render — the Editorial Guideline is reactivated; Q&A stays hidden
 *   - Each step slot renders its expected component (mocked)
 *   - Continue from Sample step advances to Interview
 *   - Generate House Lens from Interview runs qa-lens then master-lens, lands
 *     on Master, and toggles `houseLensGenerationState` correctly
 *   - qa-lens failure short-circuits master-lens-generate
 *   - master-lens failure surfaces retry via `onRetryHouseLens`
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const { toastSpy } = vi.hoisted(() => ({
  toastSpy: { success: vi.fn(), error: vi.fn(), message: vi.fn() },
}))
vi.mock('sonner', () => ({ toast: toastSpy }))

// ── Step-component stubs that surface their callbacks so we can drive
//    PipelineStepper from the test.
vi.mock('@/components/clients/SampleStep', () => ({
  SampleStep: ({ onContinueToInterview }: { onContinueToInterview?: () => void }) => (
    <div data-testid="sample-step-stub">
      <button
        type="button"
        data-testid="sample-continue"
        onClick={onContinueToInterview}
      >
        continue
      </button>
    </div>
  ),
}))
vi.mock('@/components/clients/InterviewStep', () => ({
  InterviewStep: ({
    onGenerateHouseLens,
    isGeneratingHouseLens,
  }: {
    onGenerateHouseLens?: () => void
    isGeneratingHouseLens?: boolean
  }) => (
    <div
      data-testid="interview-step-stub"
      data-generating={isGeneratingHouseLens ? '1' : '0'}
    >
      <button
        type="button"
        data-testid="interview-generate"
        onClick={onGenerateHouseLens}
      >
        generate house lens
      </button>
    </div>
  ),
}))
vi.mock('@/components/clients/MasterLensStep', () => ({
  MasterLensStep: ({
    houseLensGenerationState,
    houseLensError,
    onRetryHouseLens,
    onDefinitivePromoted,
    masterLensDefinitiveSet,
  }: {
    houseLensGenerationState?: string
    houseLensError?: string | null
    onRetryHouseLens?: () => void
    onDefinitivePromoted?: (versionId: string) => void
    masterLensDefinitiveSet?: boolean
  }) => (
    <div
      data-testid="master-step-stub"
      data-state={houseLensGenerationState ?? 'idle'}
      data-error={houseLensError ?? ''}
      data-definitive-set={String(masterLensDefinitiveSet)}
    >
      {onRetryHouseLens && (
        <button
          type="button"
          data-testid="master-retry"
          onClick={onRetryHouseLens}
        >
          retry
        </button>
      )}
      {/* Stands in for the dialog's success edge. The real component fires this only
          after a 2xx, passing the version it promoted (which it knows from its own
          `displayed` state even when the parent's prop is still null) — pinned in
          MasterLensStep.test.tsx against the real dialog. */}
      <button
        type="button"
        data-testid="master-definitive-promoted"
        onClick={() => onDefinitivePromoted?.('version-1')}
      >
        promoted
      </button>
    </div>
  ),
}))

/**
 * Stubbed by default; the ENG-122 block below flips `useRealGuideline` so the
 * locked-vs-CTA assertion runs against the component that actually owns that branch.
 * Advancing to step 4 on a stale `masterLensDefinitiveSet` would land the AM on the
 * "Editorial guideline locked" panel — worse than not advancing — so a stub that
 * reproduced the branch itself would be asserting the wrong thing.
 */
const { useRealGuideline } = vi.hoisted(() => ({ useRealGuideline: { current: false } }))
vi.mock('@/components/clients/EditorialGuidelineStep', async () => {
  const actual = await vi.importActual<
    typeof import('@/components/clients/EditorialGuidelineStep')
  >('@/components/clients/EditorialGuidelineStep')
  return {
    EditorialGuidelineStep: (
      props: Parameters<typeof actual.EditorialGuidelineStep>[0]
    ) =>
      useRealGuideline.current ? (
        <actual.EditorialGuidelineStep {...props} />
      ) : (
        <div
          data-testid="guideline-step-stub"
          data-definitive-set={String(props.masterLensDefinitiveSet)}
          data-definitive-at={props.masterLensDefinitiveAt ?? ''}
        >
          {props.workspaceId}
        </div>
      ),
  }
})

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}))

import {
  PipelineStepper,
  computeMaxStepReached,
} from '@/components/clients/PipelineStepper'
import type { ClientInterview } from '@/types/database'
import type { LensVersionLite } from '@/lib/clients/lens-types'

function makeLens(overrides: Partial<LensVersionLite> = {}): LensVersionLite {
  return {
    lensId: 'lens-1',
    versionId: 'version-1',
    versionNumber: 1,
    jsonPayload: {},
    ...overrides,
  }
}

function makeInterview(
  capturedAnswers: Record<string, unknown> = {}
): ClientInterview {
  return {
    id: 'interview-1',
    client_workspace_id: 'workspace-1',
    am_user_id: 'am-1',
    interview_date: null,
    transcript: null,
    interview_question_set: {},
    captured_answers: capturedAnswers,
    field_origin_flags: {},
    created_at: '2026-05-09T12:00:00Z',
    updated_at: '2026-05-09T12:00:00Z',
    archived_at: null,
  }
}

beforeEach(() => {
  toastSpy.success.mockReset()
  toastSpy.error.mockReset()
  toastSpy.message.mockReset()
  vi.stubGlobal('fetch', vi.fn())
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('computeMaxStepReached', () => {
  it('returns 0 when no sample lens exists', () => {
    expect(
      computeMaxStepReached({
        sampleLens: null,
        qaLens: null,
        interview: null,
      })
    ).toBe(0)
  })

  it('returns 1 when sample lens exists but no qa lens', () => {
    expect(
      computeMaxStepReached({
        sampleLens: makeLens(),
        qaLens: null,
        interview: null,
      })
    ).toBe(1)
  })

  it('returns 2 when both sample lens and qa lens exist', () => {
    expect(
      computeMaxStepReached({
        sampleLens: makeLens(),
        qaLens: makeLens(),
        interview: makeInterview(),
      })
    ).toBe(2)
  })
})

describe('<PipelineStepper>', () => {
  function renderWith({
    sampleLens = null as LensVersionLite | null,
    qaLens = null as LensVersionLite | null,
    masterLens = null as LensVersionLite | null,
    interview = null as ClientInterview | null,
  } = {}) {
    return render(
      <PipelineStepper
        workspaceId="workspace-1"
        workspaceName="Acme Newsroom"
        optimisticDefinitive={null}
        onOptimisticDefinitive={() => {}}
        amName="Jamie Lee"
        sampleLens={sampleLens}
        qaLens={qaLens}
        masterLens={masterLens}
        interview={interview}
        initialSampleInputs={[]}
        currentGuidelineVersion={null}
        guidelineVersions={[]}
        masterLensDefinitiveSet={false}
        masterLensDefinitiveAt={null}
        sampleInputsUpdatedAt={null}
        currentUserId="user-1"
        currentUserDisplayName="Andre"
      />
    )
  }

  it('renders four step titles — the Editorial Guideline is reactivated; Q&A stays hidden', () => {
    // The guideline is the comprehensive brand document the whole client pipeline exists to
    // produce: 19 section descriptors, a status-marker transition table, a two-counter
    // version model, a CAS approve — all built, all tested, and previously reachable by
    // nobody, hidden behind a three-entry array.
    //
    // The Q&A Lens stays hidden by design: it is an intermediate artifact the chained
    // generation produces on its way to the Master Lens, not a panel the AM needs.
    renderWith()
    expect(screen.getByText('Sample Lens')).toBeInTheDocument()
    expect(screen.getByText('Interview')).toBeInTheDocument()
    expect(screen.getByText('Master Lens')).toBeInTheDocument()
    expect(screen.getByText('Editorial Guideline')).toBeInTheDocument()
    expect(screen.queryByText('Q&A Lens')).not.toBeInTheDocument()
  })

  it('locks the Editorial Guideline until a Master Lens exists to seed it from', () => {
    renderWith({ sampleLens: makeLens(), qaLens: makeLens() })

    const guidelineBtns = screen.getAllByRole('button', { name: /editorial guideline/i })
    expect(guidelineBtns.length).toBeGreaterThan(0)
    guidelineBtns.forEach((btn) => expect(btn).toBeDisabled())
  })

  it('renders the EditorialGuidelineStep when the guideline step is opened', () => {
    renderWith({ sampleLens: makeLens(), qaLens: makeLens(), masterLens: makeLens() })

    const guidelineBtn = screen
      .getAllByRole('button', { name: /editorial guideline/i })
      .find((btn) => !(btn as HTMLButtonElement).disabled)!
    fireEvent.click(guidelineBtn)

    expect(screen.getByTestId('guideline-step-stub')).toBeInTheDocument()
  })

  it('unlocks the Editorial Guideline once a Master Lens exists', () => {
    // Reachability keys off the master lens EXISTING, not off it being promoted to
    // Definitive — the step itself is what tells the AM to go promote it, so gating on
    // promotion would hide the instructions behind the thing they instruct you to do.
    renderWith({ sampleLens: makeLens(), qaLens: makeLens(), masterLens: makeLens() })

    const guidelineBtns = screen.getAllByRole('button', { name: /editorial guideline/i })
    expect(guidelineBtns.some((btn) => !(btn as HTMLButtonElement).disabled)).toBe(true)
  })

  it('renders the SampleStep component as the active step on a brand-new client', () => {
    renderWith()
    expect(screen.getByTestId('sample-step-stub')).toBeInTheDocument()
  })

  it('locks Interview when no sample lens exists', () => {
    renderWith()
    const interviewBtns = screen.getAllByRole('button', { name: /interview/i })
    expect(interviewBtns.length).toBeGreaterThan(0)
    interviewBtns.forEach(btn => expect(btn).toBeDisabled())
  })

  it('renders the InterviewStep component once a sample lens exists', () => {
    renderWith({ sampleLens: makeLens() })
    expect(screen.getByTestId('interview-step-stub')).toBeInTheDocument()
  })

  it('renders MasterLensStep when activated and a qa lens exists', () => {
    renderWith({ sampleLens: makeLens(), qaLens: makeLens() })
    const masterBtn = screen.getByRole('button', { name: /master lens/i })
    fireEvent.click(masterBtn)
    expect(screen.getByTestId('master-step-stub')).toBeInTheDocument()
  })

  it('SampleStep onContinueToInterview advances to the Interview step (R5, AE2)', () => {
    renderWith({ sampleLens: makeLens() })
    // currentStep starts at 1 (Interview); navigate back to Sample so the
    // stub's button is wired and clickable.
    fireEvent.click(screen.getByRole('button', { name: /sample lens/i }))
    expect(screen.getByTestId('sample-step-stub')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('sample-continue'))
    expect(screen.getByTestId('interview-step-stub')).toBeInTheDocument()
  })

  it('Generate House Lens runs qa-lens then master-lens and lands on Master (R18, AE6)', async () => {
    ;(fetch as unknown as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ version_number: 4 }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          lens_id: 'lens-master',
          version_id: 'ver-master',
          version_number: 1,
          json_payload: { master_lens_md: '# Master' },
        }),
      })

    renderWith({
      sampleLens: makeLens(),
      interview: makeInterview({ brand_voice: 'a' }),
    })

    fireEvent.click(screen.getByTestId('interview-generate'))

    // Optimistic advance: Master step is now reachable + active.
    await waitFor(() => {
      expect(screen.getByTestId('master-step-stub')).toBeInTheDocument()
    })

    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(2)
    })

    expect(fetchMock.mock.calls[0][0]).toBe(
      '/api/clients/workspace-1/interview/generate-qa-lens'
    )
    expect(fetchMock.mock.calls[1][0]).toBe(
      '/api/clients/workspace-1/master-lens/generate'
    )
    // State eventually returns to idle on success.
    await waitFor(() => {
      expect(screen.getByTestId('master-step-stub').getAttribute('data-state')).toBe(
        'idle'
      )
    })
  })

  it('qa-lens-generate failure short-circuits master-lens-generate (R18)', async () => {
    ;(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: async () => ({ error: 'qa boom' }),
    })

    renderWith({
      sampleLens: makeLens(),
      interview: makeInterview({ brand_voice: 'a' }),
    })

    fireEvent.click(screen.getByTestId('interview-generate'))

    await waitFor(() => {
      expect(
        screen.getByTestId('master-step-stub').getAttribute('data-state')
      ).toBe('failed')
    })
    expect(screen.getByTestId('master-step-stub').getAttribute('data-error')).toBe(
      'qa boom'
    )
    // master-lens-generate was NOT called.
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('master-lens-generate failure surfaces retry that re-runs the chain (R18)', async () => {
    ;(fetch as unknown as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ version_number: 4 }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 500,
        json: async () => ({ error: 'master boom' }),
      })
      // Retry — both POSTs again.
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ version_number: 5 }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          lens_id: 'lens-master',
          version_id: 'ver-master',
          version_number: 1,
          json_payload: { master_lens_md: '# Master' },
        }),
      })

    renderWith({
      sampleLens: makeLens(),
      interview: makeInterview({ brand_voice: 'a' }),
    })

    fireEvent.click(screen.getByTestId('interview-generate'))

    await waitFor(() => {
      expect(
        screen.getByTestId('master-step-stub').getAttribute('data-state')
      ).toBe('failed')
    })
    expect(screen.getByTestId('master-step-stub').getAttribute('data-error')).toBe(
      'master boom'
    )

    fireEvent.click(screen.getByTestId('master-retry'))
    await waitFor(() => {
      expect(
        screen.getByTestId('master-step-stub').getAttribute('data-state')
      ).toBe('idle')
    })
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })

  it('passes isGeneratingHouseLens=true to InterviewStep while the chain runs', async () => {
    let resolveQa: (value: unknown) => void = () => {}
    ;(fetch as unknown as ReturnType<typeof vi.fn>).mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveQa = resolve
        })
    )

    renderWith({
      sampleLens: makeLens(),
      interview: makeInterview({ brand_voice: 'a' }),
    })

    fireEvent.click(screen.getByTestId('interview-generate'))

    // Master step is active now, but the Interview stub is still mounted
    // when we click back to it. Navigate back and check the prop.
    await waitFor(() => {
      expect(screen.getByTestId('master-step-stub')).toBeInTheDocument()
    })
    fireEvent.click(screen.getByRole('button', { name: /^interview/i }))
    expect(
      screen.getByTestId('interview-step-stub').getAttribute('data-generating')
    ).toBe('1')

    // Resolve the in-flight POST so the test cleanly tears down.
    resolveQa({
      ok: false,
      status: 500,
      json: async () => ({ error: 'cleanup' }),
    })
    await waitFor(() =>
      expect(toastSpy.error).toHaveBeenCalledWith('cleanup')
    )
  })
})

/**
 * ENG-122 — auto-advance to the Editorial Guideline after a Definitive promotion.
 *
 * Advancing alone would be a regression: `masterLensDefinitiveSet` is a server prop that
 * does not update until the RSC refetch lands, so the AM would arrive on the "Editorial
 * guideline locked" panel — told to go do the thing they just did. So the unlock and the
 * advance move together, and both are pinned here.
 */
describe('<PipelineStepper> — Definitive promotion advances to the guideline (ENG-122)', () => {
  function promotableProps(
    overrides: { masterLensDefinitiveSet?: boolean; masterLens?: LensVersionLite } = {}
  ) {
    return {
      workspaceId: 'workspace-1',
      workspaceName: 'Acme Newsroom',
      amName: 'Jamie Lee',
      sampleLens: makeLens(),
      qaLens: makeLens(),
      masterLens: overrides.masterLens ?? makeLens(),
      interview: makeInterview(),
      initialSampleInputs: [],
      currentGuidelineVersion: null,
      guidelineVersions: [],
      masterLensDefinitiveSet: overrides.masterLensDefinitiveSet ?? false,
      masterLensDefinitiveAt: null,
      sampleInputsUpdatedAt: null,
      currentUserId: 'user-1',
      currentUserDisplayName: 'Andre',
  // R36: the latch moved to OnboardingFlow; the stepper now receives it.
  optimisticDefinitive: null,
  onOptimisticDefinitive: () => {},
    }
  }

  function renderPromotable(
    overrides: { masterLensDefinitiveSet?: boolean; masterLens?: LensVersionLite } = {}
  ) {
    return render(<PipelineStepper {...promotableProps(overrides)} />)
  }

  function openMasterStep() {
    fireEvent.click(
      screen.getAllByRole('button', { name: /master lens/i }).find(
        (btn) => !(btn as HTMLButtonElement).disabled
      )!
    )
  }

  /** Open the Master step and fire the promotion callback the real step fires on 2xx. */
  function promoteFromMasterStep() {
    openMasterStep()
    fireEvent.click(screen.getByTestId('master-definitive-promoted'))
  }

  it('advances to the guideline step and unlocks it, with the server prop still false (AE3)', () => {
    useRealGuideline.current = true
    try {
      renderPromotable({ masterLensDefinitiveSet: false })
      promoteFromMasterStep()

      // The generate CTA, not the locked panel — this is the whole point of coupling the
      // unlock to the advance.
      expect(
        screen.getByRole('button', { name: /generate draft editorial guideline/i })
      ).toBeInTheDocument()
      expect(
        screen.queryByText(/editorial guideline locked/i)
      ).not.toBeInTheDocument()
    } finally {
      useRealGuideline.current = false
    }
  })

  /**
   * The optimistic flag latches the promoted VERSION ID, not a bare boolean.
   *
   * A bare boolean is never cleared. So after promote -> "Re-generate Master Lens",
   * the new draft is genuinely NOT Definitive (the server prop goes back to false)
   * while the stale `true` keeps step 4 unlocked — and the guideline generate route
   * then hard-fails that request, because it re-checks `is_definitive` server side.
   * Comparing the latch against the current versionId self-clears on exactly that
   * transition.
   */
  /**
   * Step 3 reads Definitive-ness from this prop, not from `jsonPayload.is_definitive`.
   * The promotion RPC writes only the `lens_versions.is_definitive` COLUMN and
   * `getCurrentLensVersion` never selects it, so the payload says `false` for every
   * Definitive lens in the database — which is why the Submit block used to stay
   * rendered on an already-Definitive lens and let an AM submit a second time.
   */
  it('feeds the same flag to the Master step, so its badge and Submit block follow server truth', () => {
    const { rerender } = renderPromotable({ masterLensDefinitiveSet: false })
    openMasterStep()
    expect(
      screen.getByTestId('master-step-stub').getAttribute('data-definitive-set')
    ).toBe('false')

    rerender(<PipelineStepper {...promotableProps({ masterLensDefinitiveSet: true })} />)
    expect(
      screen.getByTestId('master-step-stub').getAttribute('data-definitive-set')
    ).toBe('true')
  })

  it('re-locks the guideline once a re-generate supersedes the promoted version', () => {
    const { rerender } = renderPromotable({ masterLensDefinitiveSet: false })
    promoteFromMasterStep()
    expect(
      screen.getByTestId('guideline-step-stub').getAttribute('data-definitive-set')
    ).toBe('true')

    // Re-generate: a NEW current version, and the server correctly reports it is
    // not Definitive. The stale latch must not keep the gate open.
    rerender(
      <PipelineStepper
        {...promotableProps({
          masterLensDefinitiveSet: false,
          masterLens: makeLens({ versionId: 'version-2', versionNumber: 2 }),
        })}
      />
    )
    expect(
      screen.getByTestId('guideline-step-stub').getAttribute('data-definitive-set')
    ).toBe('false')
  })

  it('keeps the gate open across the RSC refetch for the SAME version', () => {
    const { rerender } = renderPromotable({ masterLensDefinitiveSet: false })
    promoteFromMasterStep()

    // The refetch hands back a new object for the same version. The latch compares
    // versionId, not identity, so this must not flicker back to locked.
    rerender(
      <PipelineStepper
        {...promotableProps({
          masterLensDefinitiveSet: false,
          masterLens: makeLens(),
        })}
      />
    )
    expect(
      screen.getByTestId('guideline-step-stub').getAttribute('data-definitive-set')
    ).toBe('true')
  })

  it('passes the OR-ed flag down, leaving masterLensDefinitiveAt null on purpose', () => {
    renderPromotable({ masterLensDefinitiveSet: false })
    promoteFromMasterStep()

    const stub = screen.getByTestId('guideline-step-stub')
    expect(stub.getAttribute('data-definitive-set')).toBe('true')
    // Deliberately NOT optimistic: it feeds only the stale-input badge, which renders
    // inside the `version` branch — unreachable right after promotion. The real value
    // arrives with the refresh.
    expect(stub.getAttribute('data-definitive-at')).toBe('')
  })

  it('does not advance or unlock when no promotion happened (AE4)', () => {
    useRealGuideline.current = true
    try {
      renderPromotable({ masterLensDefinitiveSet: false })
      // A failed promotion never reaches onDefinitivePromoted (pinned in
      // MasterLensStep.test.tsx against the real dialog), so the stepper sees nothing and
      // the guideline stays locked — the optimistic flag is not set by merely rendering.
      expect(screen.getByText(/editorial guideline locked/i)).toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: /generate draft editorial guideline/i })
      ).not.toBeInTheDocument()

      // Navigating away to Master and back does not set it either.
      fireEvent.click(
        screen.getAllByRole('button', { name: /master lens/i }).find(
          (btn) => !(btn as HTMLButtonElement).disabled
        )!
      )
      expect(screen.getByTestId('master-step-stub')).toBeInTheDocument()
      fireEvent.click(
        screen.getAllByRole('button', { name: /editorial guideline/i }).find(
          (btn) => !(btn as HTMLButtonElement).disabled
        )!
      )
      expect(screen.getByText(/editorial guideline locked/i)).toBeInTheDocument()
    } finally {
      useRealGuideline.current = false
    }
  })

  it('behaves identically once the server prop arrives true — no double-advance, no flicker back', () => {
    useRealGuideline.current = true
    try {
      const { rerender } = renderPromotable({ masterLensDefinitiveSet: false })
      promoteFromMasterStep()
      expect(
        screen.getByRole('button', { name: /generate draft editorial guideline/i })
      ).toBeInTheDocument()

      // The RSC refetch lands. The OR keeps reading true; the step does not move again.
      rerender(
        <PipelineStepper
          workspaceId="workspace-1"
          workspaceName="Acme Newsroom"
          optimisticDefinitive={null}
          onOptimisticDefinitive={() => {}}
          amName="Jamie Lee"
          sampleLens={makeLens()}
          qaLens={makeLens()}
          masterLens={makeLens()}
          interview={makeInterview()}
          initialSampleInputs={[]}
          currentGuidelineVersion={null}
          guidelineVersions={[]}
          masterLensDefinitiveSet
          masterLensDefinitiveAt="2026-07-25T00:00:00Z"
          sampleInputsUpdatedAt={null}
          currentUserId="user-1"
          currentUserDisplayName="Andre"
        />
      )
      expect(
        screen.getByRole('button', { name: /generate draft editorial guideline/i })
      ).toBeInTheDocument()
      expect(
        screen.queryByText(/editorial guideline locked/i)
      ).not.toBeInTheDocument()
    } finally {
      useRealGuideline.current = false
    }
  })

  it('leaves the Master step navigable afterwards — maxStepReached is untouched', () => {
    renderPromotable({ masterLensDefinitiveSet: false })
    promoteFromMasterStep()

    const masterBtn = screen
      .getAllByRole('button', { name: /master lens/i })
      .find((btn) => !(btn as HTMLButtonElement).disabled)
    expect(masterBtn).toBeDefined()
    fireEvent.click(masterBtn!)
    expect(screen.getByTestId('master-step-stub')).toBeInTheDocument()
  })

  it('coexists with the chained-generation optimistic flag without interfering', async () => {
    vi.mocked(global.fetch).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({}),
    } as Response)

    // Start from a client with no qa lens, so the chained generation is the only thing
    // that can reach the master step — then promote from there.
    render(
      <PipelineStepper
        workspaceId="workspace-1"
        workspaceName="Acme Newsroom"
        optimisticDefinitive={null}
        onOptimisticDefinitive={() => {}}
        amName="Jamie Lee"
        sampleLens={makeLens()}
        qaLens={null}
        masterLens={null}
        interview={makeInterview({ brand_voice: 'a' })}
        initialSampleInputs={[]}
        currentGuidelineVersion={null}
        guidelineVersions={[]}
        masterLensDefinitiveSet={false}
        masterLensDefinitiveAt={null}
        sampleInputsUpdatedAt={null}
        currentUserId="user-1"
        currentUserDisplayName="Andre"
      />
    )

    fireEvent.click(screen.getByTestId('interview-generate'))
    await waitFor(() =>
      expect(screen.getByTestId('master-step-stub')).toBeInTheDocument()
    )

    fireEvent.click(screen.getByTestId('master-definitive-promoted'))
    expect(
      screen.getByTestId('guideline-step-stub').getAttribute('data-definitive-set')
    ).toBe('true')
  })
})
