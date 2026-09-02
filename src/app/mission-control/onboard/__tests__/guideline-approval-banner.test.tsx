/**
 * ENG-316 U2 — the onboarding page's read of the guideline approval state.
 *
 * The regression this file exists to prevent is a PLACEMENT one, not a rendering one. The guideline
 * read this replaced sat two conditionals deep: inside `if (masterLens)`, and inside the
 * writer-constraints success branch. Computing the banner down there would have hidden it for a
 * workspace with no master-lens version yet, and for one whose constraints read just failed — the
 * two half-built states this banner exists to expose (AE6). So the assertions here are about WHERE
 * the read happens and WHICH read it is, and the page's returned element is inspected directly
 * rather than rendered: the onboarding tree is irrelevant to both questions.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { ReactElement } from 'react'

import { deriveChapters } from '@/lib/clients/onboarding-chapter'

const classifyMock = vi.fn(async () => ({ state: 'never_approved' as string, guideline: null as unknown }))
const resolveRulesReviewMock = vi.fn(async () => ({
  guideline: { kind: 'never_reviewed' as string },
  writingRules: { kind: 'unconfirmed' as string },
}))
const loadApprovedMock = vi.fn(async () => ({ outcome: 'none', guideline: null }))
const loadConfirmedConstraintsMock = vi.fn(async () => ({
  status: 'confirmed' as string,
  constraints: {} as unknown,
  targetArticleWords: null as number | null,
}))
const getCurrentLensVersionMock = vi.fn(async (_c: unknown, args: { lensType: string }) =>
  args.lensType === 'master' ? masterLensFixture : args.lensType === 'sample' ? sampleLensFixture : null,
)

/**
 * A guideline with something actually written in it.
 *
 * `{ sections: {} }` renders as no prose at all, which `guidelineHasContent` correctly reads as an
 * empty rulebook — so a fixture using it asserts the page's behaviour for a BLANK guideline while
 * reading as though it were testing a filled one.
 */
const GUIDELINE_SECTIONS = {
  section_15: { fields: { 'section_15.things_we_always_do': { value: 'Lead with the number.' } } },
}

let masterLensFixture: unknown = null
/** ENG-421 U5 — whether the page should render the flow (true) or the intake (false). */
let intakeSubmitted = true
let sampleLensFixture: unknown = null

/**
 * `redirect` THROWS in Next, and the mock has to as well.
 *
 * As a bare `vi.fn()` it returned undefined and execution carried on past the call — so a test
 * could assert on a page render that production never reaches. Two tests in this file did exactly
 * that: they called the page with no `?step=`, which always redirects, and then asserted on the
 * element that came back. The tree they inspected could not exist.
 */
class RedirectError extends Error {
  constructor(readonly location: string) {
    super(`NEXT_REDIRECT:${location}`)
  }
}
vi.mock('next/navigation', () => ({
  redirect: vi.fn((path: string) => {
    throw new RedirectError(path)
  }),
  notFound: vi.fn(),
}))

/** The location a page redirected to, or null if it returned normally. */
async function redirectLocation(run: () => Promise<unknown>): Promise<string | null> {
  try {
    await run()
    return null
  } catch (err) {
    if (err instanceof RedirectError) return err.location
    throw err
  }
}
vi.mock('@/lib/brand/brand-identity', () => ({
  classifyEditorialGuidelineApproval: (...a: unknown[]) => classifyMock(...(a as [])),
  // Present only so a page that reached for the ALERTING loader would resolve it and be caught by
  // the assertion below, instead of failing with an unrelated import error.
  loadApprovedEditorialGuideline: (...a: unknown[]) => loadApprovedMock(...(a as [])),
}))
vi.mock('@/lib/clients/lens-persistence', () => ({
  getCurrentLensVersion: (...a: unknown[]) => getCurrentLensVersionMock(...(a as [never, never])),
  getMasterLensMarkdown: () => '# Master Lens',
}))
// Spread the REAL module and replace only what touches the database. `constraintsAreConfirmed` is
// a pure predicate that decides whether a client may go live, and a hand-written stand-in for it
// would be a mock more forgiving than the runtime — the exact shape that hid the `Boolean(applied)`
// defect this page test is meant to guard.
vi.mock('@/lib/clients/lens-writer-constraints', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/clients/lens-writer-constraints')>()),
  loadConfirmedConstraints: (...a: unknown[]) => loadConfirmedConstraintsMock(...(a as [])),
  prefillFromExtraction: () => ({}),
  resolveWriterConstraints: () => ({ confirmationCoverage: 'none' }),
}))
vi.mock('@/lib/clients/interview-persistence', () => ({ getCurrentInterview: async () => null }))
// ENG-477 — a guideline VERSION has to exist for the guideline screen to be reachable at all, and
// that screen is where the writing-limits props this file asserts on now live. Previously null,
// which was fine when every editor rendered on one page regardless.
vi.mock('@/lib/clients/client-crud', () => ({
  loadCurrentEditorialGuideline: async () => ({
    // `json_payload` is the COLUMN (`EditorialGuidelineVersion`). This fixture said `payload`,
    // which matched the page's own mistaken read — so the two agreed on a field the database does
    // not have, and the suite stayed green while every real client's guideline read as empty. The
    // verdict then refused to release and the article screen never opened.
    //
    // A fixture is only a check on the reader if it is spelled the way the row is.
    currentVersion: { id: 'gv-1', json_payload: { sections: GUIDELINE_SECTIONS } },
  }),
}))
vi.mock('@/lib/clients/compliance-config', () => ({
  loadComplianceConfig: async () => ({ jurisdiction: null, regulator: null, approvers: [] }),
}))
vi.mock('@/lib/clients/definitive-master-lens', () => ({
  workspaceHasDefinitiveMasterLens: async () => ({ ok: true, definitive: false }),
}))
vi.mock('@/lib/clients/workspace-completion', () => ({
  deriveWorkspaceCompletion: () => ({ state: 'pending', liveSince: null, liveBy: null }),
}))
vi.mock('@/lib/clients/lens-client-confirmation', () => ({ loadClientConfirmation: async () => null }))
vi.mock('@/lib/clients/guideline-countable-limits', () => ({ countableLimitsFromGuideline: () => ({}) }))
vi.mock('@/lib/lens/lens-assembly', () => ({ assembleLensText: () => 'lens text' }))
vi.mock('@/lib/lens/approved-lens', () => ({
  findWorkspaceMasterLensId: async () => ({ ok: true, lensId: null, lensName: null }),
  resolveApprovedLensVersion: async () => ({ outcome: 'awaiting_promotion', version: null }),
}))
vi.mock('@/lib/lens/writer-constraints', async (importOriginal) => ({
  deriveConstraintsFromLens: () => ({ derivedFields: [] }),
  NO_LENS_SENTINEL: 'NO_LENS',
  // The REAL seed arithmetic, not a stub. This module's mock is an explicit export list (see the
  // file header's landmine note), so a page importing a new derivation from here resolves
  // `undefined` and throws at call time — but only on the fixture that reaches the call, which is
  // exactly how a mocked dep silently disables a new code path. Importing the original keeps the
  // provenance equality below checked against the arithmetic the migration used.
  seedTargetFromSampleAverage: (
    await importOriginal<typeof import('@/lib/lens/writer-constraints')>()
  ).seedTargetFromSampleAverage,
}))
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: async () => undefined }))
// ENG-421 U6/U7 — the board and the receipt are their own units with their own suites. This file
// is about the page's READS, so they are stubbed to keep it that way.
vi.mock('@/lib/clients/onboarding-board', () => ({
  resolveOnboardingBoard: async () => ({ rows: [], complete: false, anyInFlight: false }),
}))
vi.mock('@/lib/clients/onboarding-receipt-summary', () => ({
  buildReceiptSummary: async () => [],
}))
vi.mock('@/components/mission-control/OnboardingBoard', () => ({
  OnboardingBoard: () => null,
}))
// ENG-477 — the seven screens. Each is its own unit with its own suite; this file is about the
// page's READS, so they are stubbed to keep it that way. `OnboardingGuidelineScreen` returns its
// props because the writing-limits assertions below read them.
vi.mock('@/components/mission-control/OnboardingLearned', () => ({ OnboardingLearned: () => null }))
vi.mock('@/components/mission-control/OnboardingInterview', () => ({
  OnboardingInterview: () => null,
}))
vi.mock('@/components/mission-control/OnboardingVoiceGuide', () => ({
  OnboardingVoiceGuide: () => null,
}))
vi.mock('@/components/mission-control/OnboardingVerdict', () => ({ OnboardingVerdict: () => null }))
vi.mock('@/components/mission-control/OnboardingFirstArticle', () => ({
  OnboardingFirstArticle: () => null,
}))
vi.mock('@/components/mission-control/OnboardingGuidelineScreen', () => ({
  OnboardingGuidelineScreen: (props: Record<string, unknown>) => props as never,
}))
vi.mock('@/lib/clients/lens-review-open-findings', () => ({
  hasOpenLensReviewFindings: async () => false,
  lensReviewGateState: async () => 'clear' as const,
}))
vi.mock('@/components/mission-control/OnboardingReceipt', () => ({
  OnboardingReceipt: () => null,
}))
vi.mock('@/components/mission-control/OnboardingTranscriptStep', () => ({
  OnboardingTranscriptStep: () => null,
}))
vi.mock('@/components/mission-control/InterviewQuestionsCard', () => ({
  InterviewQuestionsCard: () => null,
}))
vi.mock('@/components/clients/SampleLensCards', () => ({ SampleLensCards: () => null }))
vi.mock('@/lib/clients/rules-review-state', () => ({
  resolveRulesReviewState: (...a: unknown[]) => resolveRulesReviewMock(...(a as [])),
}))
vi.mock('@/components/mission-control/OnboardingFlow', () => ({
  OnboardingFlow: (props: Record<string, unknown>) => props,
}))

const WS = 'ws-1'
const STAFF = 'staff-1'

/** Minimal Supabase doubles: the page needs a staff publisher, a workspace row, and a name lookup. */
function makeSupabase() {
  const b: Record<string, unknown> = {}
  const chain = () => b
  b.select = chain
  b.eq = chain
  b.is = chain
  b.in = async () => ({ data: [{ id: STAFF, name: 'Staff', display_name: 'Staff' }] })
  b.single = async () => ({ data: { is_staff: true } })
  return {
    auth: { getUser: async () => ({ data: { user: { id: STAFF, email: 's@a47.com' } } }) },
    from: () => b,
  }
}

function makeService() {
  const b: Record<string, unknown> = {}
  const chain = () => b
  b.select = chain
  b.eq = chain
  b.is = chain
  b.order = chain
  b.limit = chain
  b.in = async () => ({ data: [{ id: STAFF, name: 'Staff', display_name: 'Staff' }] })
  // ENG-421 U5 added the last-Instagram-handle read, so the intake can re-render with the handle
  // a client already has rather than blank.
  b.maybeSingle = async () => ({ data: null, error: null })
  b.single = async () => ({
    data: {
      id: WS,
      name: 'south asian desk',
      onboarding_status: 'onboarded',
      // NON-EMPTY by default, and that is now load-bearing: ENG-421 U5 renders the INTAKE for a
      // workspace whose samples have never been submitted. This suite is about the flow behind it.
      sample_inputs: intakeSubmitted ? ['a sample on file'] : [],
    },
  })
  return { from: () => b }
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => makeSupabase(),
  createServiceClient: async () => makeService(),
}))

import OnboardClientPage from '../[workspaceId]/page'

/**
 * The `OnboardingFlow` element's props, wherever it sits in the returned tree.
 *
 * ENG-421 U6 made the page return a fragment — board, then the standing tools. Reading
 * `element.props` blindly would silently return the FRAGMENT's props (a children array), and every
 * assertion below would read `undefined` and pass or fail for the wrong reason.
 */
async function renderPageProps(): Promise<Record<string, unknown>> {
  // ENG-477 — the seven screens render ONE at a time, so the props this file asserts on only exist
  // when the guideline screen is the one on show. `?step=guideline` asks for it by name; the page
  // refuses a screen whose inputs are missing, and this fixture has them.
  const element = (await OnboardClientPage({
    params: Promise.resolve({ workspaceId: WS }),
    searchParams: Promise.resolve({ step: 'guideline' }),
  })) as ReactElement

  // The writing limits moved onto the guideline screen, which is the whole point of that change:
  // they were the last thing on a long page, and the writer obeys them on every article.
  const screen = findByName(element, 'OnboardingGuidelineScreen')
  if (!screen) throw new Error('OnboardingGuidelineScreen was not rendered')
  const boardProps = screen.props as Record<string, unknown>

  // The page hands its reads to the board's SLOTS. The rules editors carry the ones this file
  // asserts on — the review state, the constraints, the guideline version.
  // The props are on the screen itself now rather than inside a slot it was handed.
  return boardProps as Record<string, unknown>
}

function findByName(node: unknown, name: string): ReactElement | null {
  if (!node || typeof node !== 'object') return null
  const element = node as ReactElement & { props?: { children?: unknown } }
  if (typeof element.type === 'function' && (element.type as { name?: string }).name === name) {
    return element
  }
  const children = element.props?.children
  const list = Array.isArray(children) ? children : [children]
  for (const child of list) {
    const found = findByName(child, name)
    if (found) return found
  }
  return null
}

beforeEach(() => {
  classifyMock.mockClear()
  loadApprovedMock.mockClear()
  loadConfirmedConstraintsMock.mockClear()
  classifyMock.mockResolvedValue({ state: 'never_approved', guideline: null })
  resolveRulesReviewMock.mockClear()
  resolveRulesReviewMock.mockResolvedValue({
    guideline: { kind: 'never_reviewed' },
    writingRules: { kind: 'unconfirmed' },
  })
  intakeSubmitted = true
  masterLensFixture = { versionId: 'v-1', versionNumber: 3, lensId: 'lens-1', jsonPayload: {} }
  sampleLensFixture = null
  loadConfirmedConstraintsMock.mockResolvedValue({
    status: 'confirmed',
    constraints: {},
    targetArticleWords: null,
  })
})

/** The card's own prop object, as the page hands it to `OnboardingFlow`. */
async function articleTargetProp() {
  // ENG-421 U10 — the page hands the constraints STATE straight to the rules editors, rather than
  // wrapping it in a `{ state }` prop for `OnboardingFlow` to unwrap. One level shallower.
  const props = await renderPageProps()
  const writerConstraints = (props.writerConstraints ?? {}) as Record<string, unknown>
  return (writerConstraints.articleTarget ?? null) as {
    stored: number | null
    seed: { sampleCount: number; avgWords: number } | null
    derivedFromSeed: boolean
  } | null
}

describe('ENG-421 U5 — the intake comes first, and only once', () => {
  it('pins the screen into the URL rather than re-answering "where are we" on every load', async () => {
    // ENG-477 — once there are samples on file, a bare URL does not render. It redirects to the
    // screen it decided on, ONCE, and the URL carries the answer from then on. Without this the
    // page re-derived "the furthest screen that can be opened" on every poll, so a read finishing
    // moved the operator forward and took the decision they were there to make.
    //
    // (An un-submitted workspace returns the brief before reaching this — one reachable chapter and
    // nothing polling, so there is nothing it could be advanced past.)
    intakeSubmitted = true

    const location = await redirectLocation(() =>
      OnboardClientPage({
        params: Promise.resolve({ workspaceId: WS }),
        searchParams: Promise.resolve({}),
      }),
    )

    expect(location).toMatch(
      new RegExp(`^/mission-control/onboard/${WS}\\?step=[a-z]+$`),
    )
  })

  it('keeps the locked notice across that redirect', async () => {
    // `locked` is why the operator was bounced here in the first place. Dropping it on the way
    // through would leave them on a screen with no explanation for the trip.
    intakeSubmitted = true

    const location = await redirectLocation(() =>
      OnboardClientPage({
        params: Promise.resolve({ workspaceId: WS }),
        searchParams: Promise.resolve({ locked: 'not-live' }),
      }),
    )

    expect(location).toContain('step=')
    expect(location).toContain('locked=not-live')
  })

  it('does NOT redirect once the URL already names the screen being shown', async () => {
    // The other half of the pin: a URL that already agrees with what is rendered must render, not
    // bounce. A redirect that fired on every load would be an infinite loop in production.
    intakeSubmitted = true

    const location = await redirectLocation(() =>
      OnboardClientPage({
        params: Promise.resolve({ workspaceId: WS }),
        searchParams: Promise.resolve({ step: 'guideline' }),
      }),
    )

    expect(location).toBeNull()
  })

  it('renders the intake for a workspace whose samples have never been submitted', async () => {
    intakeSubmitted = false

    const element = (await OnboardClientPage({
      params: Promise.resolve({ workspaceId: WS }),
      searchParams: Promise.resolve({}),
    })) as ReactElement

    // ENG-477 U1 — the intake is now mounted INSIDE the journey frame rather than returned bare,
    // so this walks to it instead of reading the top-level type. The original assertion (an
    // un-submitted workspace gets the intake and nothing else) is unchanged and still the point;
    // the two extra expectations below keep the rehousing from being able to weaken it.
    expect(findByName(element, 'OnboardingIntake')).not.toBeNull()
    expect(findByName(element, 'OnboardingLearned')).toBeNull()
    expect((element.type as { name?: string }).name).toBe('OnboardingJourney')
  })

  it('shows the rail with only the brief open before the intake is submitted', () => {
    // The rail is the one thing the frame adds, and a client watches it. Before anything is
    // submitted exactly one chapter is reachable; the other four must not claim to be.
    const chapters = deriveChapters({
      intakeSubmitted: false,
      board: null,
      live: false,
      hasVoiceGuide: false,
      reviewState: 'clear',
      hasGuideline: false,
      guidelineHasContent: false,
      constraintsConfirmed: false,
    })

    expect(chapters.filter((c) => c.state === 'active').map((c) => c.id)).toEqual(['brief'])
    // Six pending, not four: ENG-477 rebuilt the flow as seven screens on Andre's walk-through.
    expect(chapters.filter((c) => c.state === 'pending')).toHaveLength(6)
  })

  it('does NOT send an operator back to the intake once samples are on file', async () => {
    // Keyed on `sample_inputs`, not on the sample LENS: a client whose first voice generation
    // failed must not be asked to retype three articles the system already has.
    intakeSubmitted = true

    // The bare URL redirects; follow it, then assert on what it landed on. Asserting on the
    // element a bare URL returns would be asserting on a page state production never renders.
    const location = await redirectLocation(() =>
      OnboardClientPage({
        params: Promise.resolve({ workspaceId: WS }),
        searchParams: Promise.resolve({}),
      }),
    )
    expect(location).not.toBeNull()
    const step = new URL(location as string, 'https://app.example').searchParams.get('step')
    expect(step).not.toBe('brief')

    const element = (await OnboardClientPage({
      params: Promise.resolve({ workspaceId: WS }),
      searchParams: Promise.resolve({ step: step as string }),
    })) as ReactElement

    expect((element.type as { name?: string }).name).not.toBe('OnboardingIntake')
    expect(findByName(element, 'OnboardingIntake')).toBeNull()
    // …and it reaches a LATER screen instead. Which one depends on how far this fixture's
    // workspace has got; the claim is only that the intake is behind it.
    expect(findByName(element, 'OnboardingJourney')).not.toBeNull()
  })
})

describe('onboard page — article-length target and its seed (ENG-317 U2)', () => {
  it('recomputes the seed from the sample lens and reports it AGREES with the stored value (AE1)', async () => {
    // xyz-2: six onboarding samples averaging 198 words, seeded by the 2026-08-16 backfill. The
    // card renders "derived from 6 onboarding samples, avg 198 words" off exactly this.
    sampleLensFixture = { versionId: 's-1', versionNumber: 1, lensId: 'sl-1', jsonPayload: { sample_count: 6, avg_words_per_sample: 198 } }
    loadConfirmedConstraintsMock.mockResolvedValue({
      status: 'confirmed',
      constraints: {},
      targetArticleWords: 198,
    } as never)

    expect(await articleTargetProp()).toEqual({
      stored: 198,
      seed: { sampleCount: 6, avgWords: 198 },
      derivedFromSeed: true,
    })
  })

  it('reports NO provenance once the stored value and the seed differ (AE1, second half)', async () => {
    // An operator saved 250 over the seeded 198. The label deliberately goes silent rather than
    // claiming an edited number was derived — the target carries no attribution columns, and a
    // wrong label is worse than none.
    sampleLensFixture = { versionId: 's-1', versionNumber: 1, lensId: 'sl-1', jsonPayload: { sample_count: 6, avg_words_per_sample: 198 } }
    loadConfirmedConstraintsMock.mockResolvedValue({
      status: 'confirmed',
      constraints: {},
      targetArticleWords: 250,
    } as never)

    const target = await articleTargetProp()
    expect(target?.stored).toBe(250)
    expect(target?.derivedFromSeed).toBe(false)
    // …and the seed still travels: it is the target input's own prefill offer.
    expect(target?.seed).toEqual({ sampleCount: 6, avgWords: 198 })
  })

  it('carries NO seed for a workspace with no sample lens at all (AE5)', async () => {
    sampleLensFixture = null

    expect(await articleTargetProp()).toEqual({ stored: null, seed: null, derivedFromSeed: false })
  })

  it('carries no seed when the sample average is outside the plausibility band (AE5)', async () => {
    // ZZ Gate Test pasted whole reports and averages 4,240; Asad_test pasted fragments and averages
    // 33. The backfill SKIPPED both rather than clamping, and this recompute must agree with it —
    // a clamp would manufacture a confident target out of a test workspace's paste.
    for (const avg of [33, 4240]) {
      sampleLensFixture = { versionId: 's-1', versionNumber: 1, lensId: 'sl-1', jsonPayload: { sample_count: 3, avg_words_per_sample: avg } }
      expect((await articleTargetProp())?.seed, String(avg)).toBeNull()
    }
  })

  it('carries no seed when the payload states an average but no sample count', async () => {
    // The label names a count. "derived from null onboarding samples" is worse than silence.
    sampleLensFixture = { versionId: 's-1', versionNumber: 1, lensId: 'sl-1', jsonPayload: { avg_words_per_sample: 198 } }

    expect((await articleTargetProp())?.seed).toBeNull()
  })

  it('threads NOTHING when the constraints read FAILED — a failed read must not wipe a target', async () => {
    // The card keys its whole target surface on this prop's presence: absent means it posts no
    // `target_article_words` at all, so nothing a failed read renders can clear a seeded value.
    loadConfirmedConstraintsMock.mockResolvedValue({ status: 'read_failed', error: 'boom', targetArticleWords: null } as never)

    expect(await articleTargetProp()).toBeNull()
  })
})

describe('onboard page — guideline approval read (U2)', () => {
  it('passes the SERVER-resolved review state down (ENG-421 U4)', async () => {
    const props = await renderPageProps()

    expect(props.rulesReview).toEqual({
      guideline: { kind: 'never_reviewed' },
      writingRules: { kind: 'unconfirmed' },
    })
  })

  it('passes every state through unchanged — the page decides nothing about it', async () => {
    // The old prop was a boolean the PAGE derived from the classifier's state, so a fifth state
    // would have collapsed into `false` here without anyone noticing. The resolver owns the whole
    // decision now, and the page's only job is not to lose it.
    for (const kind of ['regenerated_since_review', 'reviewed_current', 'rebuilding', 'unknown', 'absent']) {
      resolveRulesReviewMock.mockResolvedValue({
        guideline: { kind },
        writingRules: { kind: 'confirmed_current' },
      })
      const props = await renderPageProps()
      expect((props.rulesReview as { guideline: { kind: string } }).guideline.kind, kind).toBe(kind)
    }
  })

  it('resolves the review state with NO master-lens version yet (AE6)', async () => {
    // The placement regression this file exists for: the read must not sit inside `if (masterLens)`
    // or inside the writer-constraints success branch, because those are the two half-built states
    // the notice is for.
    masterLensFixture = null

    const props = await renderPageProps()

    expect(resolveRulesReviewMock).toHaveBeenCalledTimes(1)
    expect(props.rulesReview).toBeTruthy()
  })

  it('resolves the review state when the writer-constraints read FAILS (AE6)', async () => {
    loadConfirmedConstraintsMock.mockResolvedValue({ status: 'read_failed', error: 'boom' } as never)

    const props = await renderPageProps()

    expect(resolveRulesReviewMock).toHaveBeenCalledTimes(1)
    expect(props.rulesReview).toBeTruthy()
  })

  it('uses the SILENT classifier, never the alerting loader — a page view is not a run (KTD1)', async () => {
    await renderPageProps()

    expect(classifyMock).toHaveBeenCalledTimes(1)
    expect(loadApprovedMock).not.toHaveBeenCalled()
  })
})
