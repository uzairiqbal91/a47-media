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

  it('renders THREE step titles — the guideline left the numbered pipeline (R36); Q&A stays hidden', () => {
    // Was four. Under KD13 the Editorial Guideline is optional post-launch configuration, not a
    // stage of onboarding — a workspace goes live when its Master Lens reaches Definitive (R15),
    // and a client may never approve a guideline at all. Numbered, it made every finished client
    // read as permanently 3-of-4 done. It still renders, from `OnboardingFlow`, outside the steps.
    //
    // The Q&A Lens stays hidden by design: an intermediate artifact the chained generation produces
    // on its way to the Master Lens, not a panel the AM needs.
    renderWith()
    expect(screen.getByText('Sample Lens')).toBeInTheDocument()
    expect(screen.getByText('Interview')).toBeInTheDocument()
    expect(screen.getByText('Master Lens')).toBeInTheDocument()
    expect(screen.queryByText('Editorial Guideline')).not.toBeInTheDocument()
    expect(screen.queryByText('Q&A Lens')).not.toBeInTheDocument()
  })

  it('offers no guideline step to click, at any pipeline state', () => {
    // The replacement for the old lock/unlock pair. Those tested that the guideline STEP was
    // disabled until a master lens existed and enabled after; there is no such step now, so the
    // honest assertion is that neither state can be reached from here. Whether the guideline itself
    // is locked or unlocked is `OnboardingFlow.test.tsx`'s job, where the latch now lives.
    for (const state of [
      {},
      { sampleLens: makeLens(), qaLens: makeLens() },
      { sampleLens: makeLens(), qaLens: makeLens(), masterLens: makeLens() },
    ]) {
      const { unmount } = renderWith(state)
      expect(screen.queryAllByRole('button', { name: /editorial guideline/i })).toEqual([])
      unmount()
    }
  })

  it('lands on the Master step — not a blank card — once every step is done', () => {
    // `computeMaxStepReached` returns 3 for a finished client while the array now holds three
    // entries, so an unclamped index selects NOTHING: WizardAccordion renders content only while a
    // step is ACTIVE and a summary only while COMPLETED-and-inactive, leaving a card with neither.
    // This is the clamp, asserted from the outside.
    renderWith({ sampleLens: makeLens(), qaLens: makeLens(), masterLens: makeLens() })
    expect(screen.getByTestId('master-step-stub')).toBeInTheDocument()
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
/**
 * The ENG-122 latch suite MOVED to `__tests__/components/mission-control/OnboardingFlow.test.tsx`.
 *
 * R36 lifted the latch to `OnboardingFlow`, the nearest common parent of its two consumers, because
 * the guideline left this component. The scenarios were re-homed rather than deleted — all eleven,
 * same stubs, same assertions, only the observed surface changed. One test there also pins that this
 * component holds NO copy of the latch, since a re-added `useState` here would restore the drift
 * ENG-122 paid for while every behavioural test still passed.
 */
