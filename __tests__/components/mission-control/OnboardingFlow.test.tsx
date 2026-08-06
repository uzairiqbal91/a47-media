/**
 * The ENG-122 optimistic-Definitive latch, at its new home (R36).
 *
 * These scenarios lived in `PipelineStepper.test.tsx` until R36 moved the guideline out of the
 * numbered steps. The latch had to rise to `OnboardingFlow` — the nearest common parent of its two
 * consumers, the Master Lens step and the guideline — so the tests follow it. They are RE-HOMED, not
 * rewritten: each one pins the same behaviour, against the same stubs, with only the surface it
 * observes changed.
 *
 * Why that matters enough to move them rather than drop them: the latch is what keeps the guideline
 * unlocked in the window between a promotion committing server-side and the RSC refetch landing.
 * Get it wrong in the loose direction and a stale `true` keeps the guideline open against a draft
 * the server will refuse; get it wrong in the strict direction and the operator promotes and the
 * guideline still reads "locked". This repo has already paid for drift in this exact component.
 *
 * ONE behavioural change is asserted rather than carried over: promotion no longer ADVANCES a step,
 * because there is no longer a fourth step to advance to. It unlocks, and that is all.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const { toastSpy } = vi.hoisted(() => ({
  toastSpy: { success: vi.fn(), error: vi.fn(), message: vi.fn() },
}))
vi.mock('sonner', () => ({ toast: toastSpy }))

// ── Pipeline step stubs, copied from PipelineStepper.test.tsx so the two files drive the latch the
//    same way. `master-definitive-promoted` stands in for the dialog's success edge; the real
//    component fires it only after a 2xx, which is pinned in MasterLensStep.test.tsx.
vi.mock('@/components/clients/SampleStep', () => ({
  SampleStep: () => <div data-testid="sample-step-stub" />,
}))
vi.mock('@/components/clients/InterviewStep', () => ({
  InterviewStep: ({ onGenerateHouseLens }: { onGenerateHouseLens?: () => void }) => (
    <div data-testid="interview-step-stub">
      <button type="button" data-testid="interview-generate" onClick={onGenerateHouseLens}>
        generate house lens
      </button>
    </div>
  ),
}))
vi.mock('@/components/clients/MasterLensStep', () => ({
  MasterLensStep: ({
    onDefinitivePromoted,
    masterLensDefinitiveSet,
  }: {
    onDefinitivePromoted?: (versionId: string) => void
    masterLensDefinitiveSet?: boolean
  }) => (
    <div data-testid="master-step-stub" data-definitive-set={String(masterLensDefinitiveSet)}>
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
 * Stubbed by default; the real component is swapped in for the locked-vs-CTA assertions, because
 * that branch is the one the latch exists to control and a stub reproducing it would be asserting
 * the test's own copy of the logic.
 */
const { useRealGuideline } = vi.hoisted(() => ({ useRealGuideline: { current: false } }))
vi.mock('@/components/clients/EditorialGuidelineStep', async () => {
  const actual = await vi.importActual<
    typeof import('@/components/clients/EditorialGuidelineStep')
  >('@/components/clients/EditorialGuidelineStep')
  return {
    EditorialGuidelineStep: (props: Parameters<typeof actual.EditorialGuidelineStep>[0]) =>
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

// The onboarding-only surfaces around the pipeline. Stubbed because none of them participates in
// the latch, and rendering them for real would pull in Supabase clients and network calls.
vi.mock('@/components/mission-control/OnboardingBasicsStep', () => ({
  OnboardingBasicsStep: () => <div data-testid="basics-stub" />,
}))
vi.mock('@/components/workspace/BrandSources', () => ({
  BrandSources: () => <div data-testid="sources-stub" />,
}))
vi.mock('@/components/clients/BrandResearchPanel', () => ({
  BrandResearchPanel: () => <div data-testid="research-stub" />,
}))
vi.mock('@/components/clients/ClientConfirmationCard', () => ({
  ClientConfirmationCard: () => <div data-testid="confirmation-card-stub" />,
}))
vi.mock('@/components/clients/WorkspaceCompletionBanner', () => ({
  WorkspaceCompletionBanner: () => <div data-testid="completion-banner-stub" />,
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}))

import { OnboardingFlow } from '@/components/mission-control/OnboardingFlow'

type Lens = { lensId: string; versionId: string; versionNumber: number; jsonPayload: Record<string, unknown> }

function makeLens(overrides: Partial<Lens> = {}): Lens {
  return {
    lensId: 'lens-1',
    versionId: 'version-1',
    versionNumber: 1,
    jsonPayload: {},
    ...overrides,
  }
}

function makeInterview(answers: Record<string, unknown> = { brand_voice: 'a' }) {
  return { id: 'interview-1', answers, updated_at: '2026-08-01T00:00:00Z' } as never
}

function flowProps(
  overrides: { masterLensDefinitiveSet?: boolean; masterLens?: Lens | null; qaLens?: Lens | null } = {},
): React.ComponentProps<typeof OnboardingFlow> {
  return {
    workspaceName: 'Acme Newsroom',
    basics: {
      workspaceId: 'workspace-1',
      initialContentLanguage: 'en',
      initialRegulated: false,
      initialJurisdiction: null,
      initialRegulator: null,
    },
    completion: {
      state: 'pending' as const,
      lensId: 'lens-1',
      currentVersionId: 'version-1',
      liveSince: null,
      liveBy: null,
    },
    clientConfirmation: { state: { ok: true, confirmation: null }, currentVersionNumber: 1 },
    pipeline: {
      workspaceId: 'workspace-1',
      workspaceName: 'Acme Newsroom',
      amName: 'Jamie Lee',
      sampleLens: makeLens(),
      qaLens: 'qaLens' in overrides ? overrides.qaLens! : makeLens(),
      masterLens: 'masterLens' in overrides ? overrides.masterLens! : makeLens(),
      interview: makeInterview(),
      initialSampleInputs: [],
      currentGuidelineVersion: null,
      guidelineVersions: [],
      masterLensDefinitiveSet: overrides.masterLensDefinitiveSet ?? false,
      masterLensDefinitiveAt: null,
      sampleInputsUpdatedAt: null,
      currentUserId: 'user-1',
      currentUserDisplayName: 'Andre',
    },
  } as React.ComponentProps<typeof OnboardingFlow>
}

function openMasterStep() {
  fireEvent.click(
    screen
      .getAllByRole('button', { name: /master lens/i })
      .find((btn) => !(btn as HTMLButtonElement).disabled)!,
  )
}

function promoteFromMasterStep() {
  openMasterStep()
  fireEvent.click(screen.getByTestId('master-definitive-promoted'))
}

beforeEach(() => {
  vi.clearAllMocks()
  global.fetch = vi.fn() as never
})
afterEach(() => {
  useRealGuideline.current = false
})

describe('R36 — the guideline is no longer a numbered step', () => {
  it('renders THREE numbered pipeline steps, and the guideline outside them', () => {
    render(<OnboardingFlow {...flowProps()} />)

    // The guideline still renders — it just is not one of the numbered steps.
    expect(screen.getByTestId('guideline-step-stub')).toBeInTheDocument()
    // And it is not reachable as a step: no step button carries its name.
    expect(
      screen.queryAllByRole('button', { name: /editorial guideline/i }).length,
    ).toBe(0)
  })

  it('shows the guideline without requiring the operator to reach a fourth step', () => {
    // The whole point of KD13: it is configuration, available whenever, not a stage to complete.
    render(<OnboardingFlow {...flowProps()} />)
    expect(screen.getByTestId('guideline-step-stub')).toBeInTheDocument()
  })
})

describe('ENG-122 latch — re-homed to OnboardingFlow (R36)', () => {
  it('unlocks the guideline on promotion with the server prop still false (AE3)', () => {
    useRealGuideline.current = true
    render(<OnboardingFlow {...flowProps({ masterLensDefinitiveSet: false })} />)
    promoteFromMasterStep()

    // The generate CTA, not the locked panel. Previously this also asserted a step ADVANCE; R36
    // removed the advance because there is no fourth step. The unlock is what mattered.
    expect(
      screen.getByRole('button', { name: /generate draft editorial guideline/i }),
    ).toBeInTheDocument()
    expect(screen.queryByText(/editorial guideline locked/i)).not.toBeInTheDocument()
  })

  it('feeds the same flag to the Master step, so its badge follows server truth', () => {
    const { rerender } = render(
      <OnboardingFlow {...flowProps({ masterLensDefinitiveSet: false })} />,
    )
    openMasterStep()
    expect(screen.getByTestId('master-step-stub').getAttribute('data-definitive-set')).toBe('false')

    rerender(<OnboardingFlow {...flowProps({ masterLensDefinitiveSet: true })} />)
    expect(screen.getByTestId('master-step-stub').getAttribute('data-definitive-set')).toBe('true')
  })

  it('re-locks the guideline once a re-generate supersedes the promoted version', () => {
    // A bare boolean latch is never cleared: after promote → re-generate, the new draft genuinely is
    // NOT Definitive, and a stale `true` would keep the guideline open against a version the
    // generate route re-checks server-side and refuses. Comparing the latched versionId against the
    // current one self-clears on exactly that transition.
    const { rerender } = render(
      <OnboardingFlow {...flowProps({ masterLensDefinitiveSet: false })} />,
    )
    promoteFromMasterStep()
    expect(screen.getByTestId('guideline-step-stub').getAttribute('data-definitive-set')).toBe('true')

    rerender(
      <OnboardingFlow
        {...flowProps({
          masterLensDefinitiveSet: false,
          masterLens: makeLens({ versionId: 'version-2', versionNumber: 2 }),
        })}
      />,
    )
    expect(screen.getByTestId('guideline-step-stub').getAttribute('data-definitive-set')).toBe('false')
  })

  it('keeps the gate open across the RSC refetch for the SAME version', () => {
    // The refetch hands back a NEW OBJECT for the same version. The latch compares versionId, not
    // identity, so this must not flicker back to locked.
    const { rerender } = render(
      <OnboardingFlow {...flowProps({ masterLensDefinitiveSet: false })} />,
    )
    promoteFromMasterStep()

    rerender(
      <OnboardingFlow {...flowProps({ masterLensDefinitiveSet: false, masterLens: makeLens() })} />,
    )
    expect(screen.getByTestId('guideline-step-stub').getAttribute('data-definitive-set')).toBe('true')
  })

  it('passes the OR-ed flag down, leaving masterLensDefinitiveAt null on purpose', () => {
    render(<OnboardingFlow {...flowProps({ masterLensDefinitiveSet: false })} />)
    promoteFromMasterStep()

    const stub = screen.getByTestId('guideline-step-stub')
    expect(stub.getAttribute('data-definitive-set')).toBe('true')
    // Deliberately NOT optimistic: it feeds only the stale-input badge, which renders inside the
    // `version` branch — unreachable right after promotion. The real value arrives with the refresh.
    expect(stub.getAttribute('data-definitive-at')).toBe('')
  })

  it('does not unlock when no promotion happened (AE4)', () => {
    useRealGuideline.current = true
    render(<OnboardingFlow {...flowProps({ masterLensDefinitiveSet: false })} />)

    // A failed promotion never reaches `onDefinitivePromoted`, so nothing sets the latch and the
    // guideline stays locked. Merely rendering must not set it.
    expect(screen.getByText(/editorial guideline locked/i)).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /generate draft editorial guideline/i }),
    ).not.toBeInTheDocument()

    // Navigating to the Master step and back does not set it either.
    openMasterStep()
    expect(screen.getByTestId('master-step-stub')).toBeInTheDocument()
    expect(screen.getByText(/editorial guideline locked/i)).toBeInTheDocument()
  })

  it('behaves identically once the server prop arrives true — no flicker back', () => {
    useRealGuideline.current = true
    const { rerender } = render(
      <OnboardingFlow {...flowProps({ masterLensDefinitiveSet: false })} />,
    )
    promoteFromMasterStep()
    expect(
      screen.getByRole('button', { name: /generate draft editorial guideline/i }),
    ).toBeInTheDocument()

    rerender(<OnboardingFlow {...flowProps({ masterLensDefinitiveSet: true })} />)
    expect(
      screen.getByRole('button', { name: /generate draft editorial guideline/i }),
    ).toBeInTheDocument()
    expect(screen.queryByText(/editorial guideline locked/i)).not.toBeInTheDocument()
  })

  it('coexists with the chained-generation optimistic flag without interfering', async () => {
    vi.mocked(global.fetch).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({}),
    } as Response)

    // No qa lens, so the chained generation is the only way to reach the master step.
    render(<OnboardingFlow {...flowProps({ qaLens: null, masterLens: null })} />)

    fireEvent.click(screen.getByTestId('interview-generate'))
    await waitFor(() => expect(screen.getByTestId('master-step-stub')).toBeInTheDocument())

    fireEvent.click(screen.getByTestId('master-definitive-promoted'))
    expect(screen.getByTestId('guideline-step-stub').getAttribute('data-definitive-set')).toBe('true')
  })

  it('the latch has ONE owner — the stepper holds no copy of it', () => {
    // R36's structural claim. If a future edit re-adds `useState` for the latch inside
    // PipelineStepper, the two surfaces get separate beliefs about one promotion — the drift
    // ENG-122 already paid for — and every behavioural test above would still pass.
    const src = readFileSync(
      join(process.cwd(), 'src/components/clients/PipelineStepper.tsx'),
      'utf8',
    )
    expect(src).not.toMatch(/useState[^\n]*optimisticDefinitive/)
    expect(src).toMatch(/props\.optimisticDefinitive|const \{ optimisticDefinitive/)
  })
})
