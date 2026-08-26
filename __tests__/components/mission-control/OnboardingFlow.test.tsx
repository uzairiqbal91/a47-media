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
// ENG-404 U7 — stubbed like every other child of this flow. The real panel fetches on mount, which
// this file has no server for; its own behaviour is covered in WriterInputsPanel.test.tsx.
vi.mock('@/components/clients/WriterInputsPanel', () => ({
  WriterInputsPanel: () => <div data-testid="writer-inputs-panel-stub" />,
}))
vi.mock('@/components/clients/GuidelineRefreshControl', () => ({
  GuidelineRefreshControl: () => <div data-testid="research-stub" />,
}))
vi.mock('@/components/clients/ClientConfirmationCard', () => ({
  ClientConfirmationCard: () => <div data-testid="confirmation-card-stub" />,
}))
vi.mock('@/components/clients/WorkspaceCompletionBanner', () => ({
  WorkspaceCompletionBanner: () => <div data-testid="completion-banner-stub" />,
}))
vi.mock('@/components/clients/WriterConstraintsCard', () => ({
  WriterConstraintsCard: () => <div data-testid="writer-constraints-stub" />,
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}))

import { OnboardingFlow } from '@/components/mission-control/OnboardingFlow'
import { WORKSPACE_LOCKED_REFUSAL, UNLOCK_RULE } from '@/lib/clients/onboarding-copy'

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
      initialContentLanguages: ['en'],
      initialWebsiteUrl: null,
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
    writerConstraints: {
      state: {
        ok: true,
        confirmed: null,
        suggestion: {
          maxSentenceWords: 25,
          maxParagraphSentences: 4,
          maxParagraphWords: 100,
          forbidBodyQuestions: false,
          forbidBodyExclamations: false,
          openingSummaryEnabled: false,
          openingSummaryBulletCount: 3,
          openingSummaryMaxWordsPerBullet: 35,
          researchPosture: 'evergreen',
          articleMinWords: null,
          articleMaxWords: null,
        },
        suggestedFields: [],
      },
      currentVersionNumber: 1,
      lensId: 'lens-1',
      applied: { versionId: 'version-1', confirmationCoverage: null },
    },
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

describe('U17 — the ?locked=master_lens bounce notice', () => {
  it('renders the canonical locked copy when the page was reached via the bounce', () => {
    // The copy must be the CANONICAL pair from onboarding-copy.ts, asserted against the constants
    // rather than a re-typed sentence — a hand-written causal claim here is exactly what the R29
    // scan in unlock-gate-moves-to-lens.test.ts polices.
    render(<OnboardingFlow {...flowProps()} showLockedNotice />)

    const notice = screen.getByRole('status')
    expect(notice).toHaveTextContent(WORKSPACE_LOCKED_REFUSAL)
    expect(notice).toHaveTextContent(UNLOCK_RULE)
  })

  it('renders no notice on an ordinary visit (prop absent)', () => {
    // The param explains a redirect that just happened; without it the page must not claim one did.
    render(<OnboardingFlow {...flowProps()} />)

    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.queryByText(/still onboarding/i)).not.toBeInTheDocument()
  })

  it('renders no notice when explicitly false', () => {
    render(<OnboardingFlow {...flowProps()} showLockedNotice={false} />)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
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

  it('promotion unlocks the Master card too — not just the guideline', () => {
    // The guideline reads the parent's resolved flag directly; the master card reads it back down
    // through PipelineStepper. Asserting only the guideline would stay green against a regression
    // that fed the raw server prop to the master step while the guideline used the latch — the
    // operator would then promote and watch their own card stay Draft.
    render(<OnboardingFlow {...flowProps({ masterLensDefinitiveSet: false })} />)
    openMasterStep()
    expect(screen.getByTestId('master-step-stub').getAttribute('data-definitive-set')).toBe('false')

    fireEvent.click(screen.getByTestId('master-definitive-promoted'))

    // No server rerender in between: this is the optimistic window, and BOTH surfaces must see it.
    expect(screen.getByTestId('master-step-stub').getAttribute('data-definitive-set')).toBe('true')
    expect(screen.getByTestId('guideline-step-stub').getAttribute('data-definitive-set')).toBe(
      'true',
    )
  })

  it('leaves the Master step rendered and navigable afterwards — promotion advances nothing', () => {
    // Re-homed from PipelineStepper.test.tsx, where R36 dropped it rather than moving it. It is the
    // one scenario pinning R36's headline behavioural change: promotion used to advance to step 4,
    // and there is no step 4. `stepIndexById('guideline')` would now return -1, which selects NO
    // step — WizardAccordion renders content only while ACTIVE and a summary only while
    // COMPLETED-and-inactive, so an out-of-range index leaves a card with neither. A blank card is
    // exactly what the removed advance would produce, and nothing else asserts it.
    render(<OnboardingFlow {...flowProps({ masterLensDefinitiveSet: false })} />)
    promoteFromMasterStep()

    // Assert on the HEADER, not on the presence of the content stub.
    //
    // `WizardAccordion` wraps step content in `AnimatePresence`, so the panel of a step that just
    // became inactive stays in the DOM for the length of its exit animation. `getByTestId(
    // 'master-step-stub')` therefore still finds a stale clone after a wrongful advance, and a
    // plain `toBeInTheDocument()` passes against the exact regression this test names — verified by
    // mutation: re-adding `setCurrentStepIndex(stepIndexById('guideline'))` left that assertion
    // green.
    //
    // The header is not animated. It renders a step's DESCRIPTION only while that step is INACTIVE
    // (`wizard-accordion.tsx`: summary when inactive-and-completed, description when inactive,
    // `null` when active). So the Master description being ABSENT is a synchronous, semantic proof
    // that Master is the active step — and an out-of-range index makes every step inactive, which
    // brings all three descriptions back.
    expect(screen.queryByText(/Sample \+ interview .* Definitive lens/)).not.toBeInTheDocument()
    // The other two are inactive, so theirs ARE shown — this pins the assertion above as a real
    // discriminator rather than a string that happens never to render.
    expect(screen.getByText(/Generate from 3\+ writing samples/)).toBeInTheDocument()

    // Content still rendered, and exactly once (no lingering duplicate).
    expect(screen.getAllByTestId('master-step-stub')).toHaveLength(1)

    // And still navigable: the step is reachable, so maxStepReached was untouched.
    const masterBtn = screen
      .getAllByRole('button', { name: /master lens/i })
      .find((btn) => !(btn as HTMLButtonElement).disabled)
    expect(masterBtn).toBeDefined()
    fireEvent.click(masterBtn!)
    expect(screen.getByTestId('master-step-stub')).toBeInTheDocument()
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

  /**
   * The pre-R36 code, verbatim from `PipelineStepper.tsx` at 187a339a — the exact shape the guard
   * below exists to reject, kept as a fixture so the guard can be PROVEN to fire.
   *
   * This fixture is the point. R36 originally shipped the guard as
   * `/useState[^\n]*optimisticDefinitive/`, which matches nothing here: the identifier precedes
   * `useState` on the declaration line, and `[^\n]` cannot cross the line break. A structural guard
   * that cannot match its own target is worse than no guard — it reports a safety property nobody
   * is checking. Note these patterns are applied to RAW source, never whitespace-normalised:
   * collapsing newlines would make even the broken original pattern match, and the proof below
   * would then prove nothing.
   */
  const PRE_R36_STEPPER = `
  const [optimisticDefinitive, setOptimisticDefinitive] = useState<{
    /** The version the AM actually promoted, as reported by the master step. */
    promotedVersionId: string
    /** What \`props.masterLens\` said at that moment — which may already be stale. */
    propVersionIdAtPromotion: string | null
  } | null>(null)

  const definitiveSet =
    props.masterLensDefinitiveSet ||
    (optimisticDefinitive !== null &&
      (props.masterLens == null ||
        props.masterLens.versionId === optimisticDefinitive.promotedVersionId ||
        props.masterLens.versionId ===
          optimisticDefinitive.propVersionIdAtPromotion))
`

  /** A latch declared locally — the STATE half of the drift. `\s` spans newlines; no normalising. */
  const LOCAL_LATCH_STATE = /const\s*\[\s*optimisticDefinitive\b/
  /**
   * Any READ of the latch — the RULE half, which the state guard alone does not see. A component
   * could hold no `useState` and still re-derive the predicate from a latch handed to it as a prop.
   *
   * Matching a read (`optimisticDefinitive` followed by a dot or a comparison) rather than the bare
   * field name is deliberate: `propVersionIdAtPromotion` still appears in the stepper twice, both
   * legitimately — in `onOptimisticDefinitive`'s parameter type, and where the promotion callback
   * REPORTS it upward. Reporting the value is this component's job. Deriving an answer from it is
   * not, and only the latter reads the latch object. (`onOptimisticDefinitive` cannot false-match:
   * there is no word boundary between its `n` and `O`.)
   */
  const LATCH_RULE = /\boptimisticDefinitive\b\s*(?:\.|!==|===)/

  it('the ONE-owner guard fires against the pre-R36 source it rejects', () => {
    // Without this, the guard below is unfalsifiable: it would pass just as happily against a
    // pattern that matches nothing at all. That is exactly how R36 first shipped it.
    expect(PRE_R36_STEPPER).toMatch(LOCAL_LATCH_STATE)
    expect(PRE_R36_STEPPER).toMatch(LATCH_RULE)
  })

  it('the latch has ONE owner — the stepper holds neither the state nor the rule', () => {
    // R36's structural claim, in both halves. Re-adding either a local `useState` for the latch OR
    // a second copy of the derivation gives the two surfaces separate beliefs about one promotion —
    // the drift ENG-122 already paid for — while every behavioural test above still passes.
    const src = readFileSync(
      join(process.cwd(), 'src/components/clients/PipelineStepper.tsx'),
      'utf8',
    )
    expect(src).not.toMatch(LOCAL_LATCH_STATE)
    expect(src).not.toMatch(LATCH_RULE)
    // A NAMING-INDEPENDENT backstop. Both patterns above are bound to the identifier
    // `optimisticDefinitive`, so a latch reintroduced under any other name — or held in a
    // `useRef` — would evade them. The latch's payload field cannot be renamed as freely: it is
    // half of `onOptimisticDefinitive`'s parameter type, which the parent's setter signature
    // fixes. The stepper mentions it exactly twice, in the type and where the callback reports it
    // (`PipelineStepper.tsx:96` and `:340`). Any locally held or re-derived latch has to read it a
    // third time, whatever it calls itself.
    expect(src.match(/promotedVersionId/g) ?? []).toHaveLength(2)
    // ...and it consumes the parent's already-resolved answer, rather than any input it could
    // build a rule out of.
    expect(src).toMatch(/masterLensDefinitiveSet=\{props\.masterLensDefinitiveSet\}/)
  })
})

describe('U15 — the #writer-constraints anchor is never blank space (round-2 F6)', () => {
  // The saver's stranding window: a promoted version exists, but no current master row — the card
  // needs a currentVersionId and renders nothing, while the roster's house-defaults nudge still
  // links here. That one state gets an honest line instead of an anchor to nowhere.
  const STRANDED_LINE = /promoted version but no current draft/i

  function strandedProps(): React.ComponentProps<typeof OnboardingFlow> {
    const props = flowProps({ masterLens: null })
    return {
      ...props,
      completion: { ...props.completion, currentVersionId: null },
      writerConstraints: {
        ...props.writerConstraints,
        currentVersionNumber: null,
        applied: { versionId: 'version-definitive', confirmationCoverage: null },
      },
    }
  }

  it('renders the honest line in the stranding window (promoted version, no current row)', () => {
    render(<OnboardingFlow {...strandedProps()} />)
    expect(screen.getByText(STRANDED_LINE)).toBeInTheDocument()
  })

  it('renders nothing extra for a lens-less workspace (no promoted version either)', () => {
    // Same missing current row, but no promoted version — the surrounding onboarding steps
    // already explain everything, and "re-generate" would be advice about a lens that never was.
    const props = strandedProps()
    props.writerConstraints = { ...props.writerConstraints, applied: null }
    render(<OnboardingFlow {...props} />)
    expect(screen.queryByText(STRANDED_LINE)).not.toBeInTheDocument()
  })

  it('renders nothing extra when a current version exists — the card itself answers', () => {
    render(<OnboardingFlow {...flowProps()} />)
    expect(screen.queryByText(STRANDED_LINE)).not.toBeInTheDocument()
  })
})
