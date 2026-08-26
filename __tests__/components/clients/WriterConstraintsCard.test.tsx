/**
 * Render tests for `<WriterConstraintsCard>` (U4 · R2, R3, R5).
 *
 * ─── Why these assert DOM rather than source text ───
 *
 * The sibling R35 card shipped once with no entry point, then gained "reachability" tests that
 * `readFileSync` the source and regex for the component name. Those pass for a component that
 * renders nothing — this one early-returns `null` whenever it lacks a lens id, a version id or a
 * version number, and a text match cannot see a return statement. So: what an operator can actually
 * see and click, in each state the card can be in.
 *
 * ─── The re-sync scenario is the one worth writing first ───
 *
 * A local draft seeded from a version prop that does not re-seed when the version changes has
 * recurred three times in this component family. Here it is not merely stale UI: the operator would
 * be looking at the PREVIOUS version's confirmed values while the card names the new version, and
 * confirming would post numbers chosen against prose that no longer exists. It is checked by
 * mutation — deleting the re-seed in the component turns that test red and nothing else.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const { toastSpy, refreshSpy } = vi.hoisted(() => ({
  toastSpy: { success: vi.fn(), error: vi.fn() },
  refreshSpy: vi.fn(),
}))
vi.mock('sonner', () => ({ toast: toastSpy }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: refreshSpy }) }))

// The onboarding flow's other children pull in the whole pipeline stepper, the brand-source
// scrapers and a research panel. None of them is under test here — what is under test is that the
// flow RENDERS the card, which a source-text grep cannot tell from an unused import.
vi.mock('@/components/mission-control/OnboardingBasicsStep', () => ({
  OnboardingBasicsStep: () => <div />,
}))
vi.mock('@/components/clients/PipelineStepper', () => ({ PipelineStepper: () => <div /> }))
// R36 lifted the guideline OUT of `PipelineStepper`, so `OnboardingFlow` renders it directly and
// stubbing the stepper no longer covers it. Stubbed for the same reason as the stepper: it is a
// sibling onboarding surface, not the card, and rendering it for real would need the full guideline
// prop set this test deliberately does not supply.
vi.mock('@/components/clients/EditorialGuidelineStep', () => ({
  EditorialGuidelineStep: () => <div />,
}))
vi.mock('@/components/workspace/BrandSources', () => ({ BrandSources: () => <div /> }))
vi.mock('@/components/clients/GuidelineRefreshControl', () => ({ GuidelineRefreshControl: () => <div /> }))
vi.mock('@/components/clients/WorkspaceCompletionBanner', () => ({
  WorkspaceCompletionBanner: () => <div />,
}))
vi.mock('@/components/clients/ClientConfirmationCard', () => ({
  ClientConfirmationCard: () => <div />,
}))

beforeEach(() => {
  toastSpy.success.mockReset()
  toastSpy.error.mockReset()
  refreshSpy.mockReset()
  vi.stubGlobal('fetch', vi.fn())
})

afterEach(() => {
  vi.unstubAllGlobals()
})

import {
  WriterConstraintsCard,
  articleTargetProvenanceLabel,
  BAND_ARMING_CONSEQUENCE,
  type WriterConstraintsState,
} from '@/components/clients/WriterConstraintsCard'
import type { ConfirmedWriterConstraints } from '@/lib/clients/lens-writer-constraints'
import type { AppliedWriterConstraints } from '@/lib/clients/lens-writer-constraints'

const SUGGESTION = {
  maxSentenceWords: 18,
  maxParagraphSentences: 3,
  maxParagraphWords: 45,
  forbidBodyQuestions: true,
  forbidBodyExclamations: false,
  openingSummaryEnabled: true,
  openingSummaryBulletCount: 3,
  openingSummaryMaxWordsPerBullet: 35,
  researchPosture: 'evergreen' as const,
  articleMinWords: null,
  articleMaxWords: null,
}

const CONFIRMED: ConfirmedWriterConstraints = {
  confirmationCoverage: 'complete',
  versionId: 'ver-1',
  versionNumber: 2,
  maxSentenceWords: 22,
  maxParagraphSentences: 5,
  maxParagraphWords: 45,
  forbidBodyQuestions: false,
  forbidBodyExclamations: true,
  openingSummaryEnabled: true,
  openingSummaryBulletCount: 3,
  openingSummaryMaxWordsPerBullet: 35,
  researchPosture: 'evergreen',
  articleMinWords: null,
  articleMaxWords: null,
  confirmedAt: '2026-08-07T00:00:00Z',
  confirmedByName: 'Andre',
}

const LEGACY_CONFIRMED = {
  versionId: 'ver-1',
  versionNumber: 2,
  maxSentenceWords: 22,
  maxParagraphSentences: 5,
  forbidBodyQuestions: false,
  forbidBodyExclamations: true,
  confirmedAt: '2026-08-07T00:00:00Z',
  confirmedByName: 'Andre',
  confirmationCoverage: 'legacy',
  articleMinWords: null,
  articleMaxWords: null,
} as const

const UNCONFIRMED: WriterConstraintsState = {
  ok: true,
  confirmed: null,
  suggestion: SUGGESTION,
  suggestedFields: ['max_sentence_words', 'max_paragraph_sentences'],
}

function renderCard(
  overrides: Partial<{
    lensId: string | null
    currentVersionId: string | null
    currentVersionNumber: number | null
    state: WriterConstraintsState
    applied: AppliedWriterConstraints | null
  }> = {},
) {
  return render(
    <WriterConstraintsCard
      workspaceId="w1"
      lensId={overrides.lensId === undefined ? 'lens-1' : overrides.lensId}
      currentVersionId={
        overrides.currentVersionId === undefined ? 'ver-1' : overrides.currentVersionId
      }
      currentVersionNumber={
        overrides.currentVersionNumber === undefined ? 2 : overrides.currentVersionNumber
      }
      state={overrides.state ?? UNCONFIRMED}
      // The ordinary case: the version the card is pinned to IS the one the writer generates from.
      // The tests that care about the divergence pass their own `applied`.
      applied={
        overrides.applied === undefined
          ? { versionId: 'ver-1', confirmationCoverage: null }
          : overrides.applied
      }
    />,
  )
}

/**
 * The ENG-326 arming acknowledgment, when the card is asking for it.
 *
 * `renderCard`'s default `applied` is `confirmationCoverage: null` — a client whose structure
 * checker is NOT armed, which is the state every confirmed client on the fleet was in on
 * 2026-08-18. So the click-through cases below all pass through the consent tick, and would fail if
 * the tick stopped gating the button.
 */
const armingAcknowledgment = () =>
  screen.queryByRole('checkbox', { name: /start being checked on every article/i }) as
    | HTMLInputElement
    | null

/**
 * The ENG-317 band-arming tick, when the card is asking for one.
 *
 * A SECOND checkbox beside the structure one, and the tests treat it that way: `renderCard`'s
 * default `applied` carries no band, so any test that types a band into the form gets this prompt
 * — which is the point. One tick covering two behaviours is what this split exists to prevent.
 */
const bandArmingAcknowledgment = () =>
  screen.queryByRole('checkbox', { name: /first word band/i }) as HTMLInputElement | null

/** Tick whichever arming acknowledgments the card asks for, then confirm. */
function confirmConstraints() {
  const acknowledgment = armingAcknowledgment()
  if (acknowledgment) fireEvent.click(acknowledgment)
  const bandAcknowledgment = bandArmingAcknowledgment()
  if (bandAcknowledgment) fireEvent.click(bandAcknowledgment)
  fireEvent.click(screen.getByRole('button', { name: /confirm constraints/i }))
}

const confirmButton = () =>
  screen.getByRole('button', { name: /confirm constraints/i }) as HTMLButtonElement

const words = () => screen.getByLabelText(/max words per sentence/i) as HTMLInputElement
const sentences = () => screen.getByLabelText(/max sentences per paragraph/i) as HTMLInputElement
const questionsToggle = () =>
  screen.getByLabelText(/forbid rhetorical questions/i) as HTMLInputElement
const exclamationsToggle = () =>
  screen.getByLabelText(/forbid exclamation points/i) as HTMLInputElement

describe('the three states are visibly different (KTD7)', () => {
  it('unconfirmed offers the suggestion and an action to confirm it', () => {
    renderCard()

    expect(screen.getByText(/not confirmed/i)).toBeTruthy()
    // The suggestion is labelled as one. An operator must not read a regex's guess as a decision.
    expect(screen.getByText(/is only a\s+suggestion/i)).toBeTruthy()
    expect(screen.getByText(/often wrong — check each one/i)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /review and confirm constraints/i }))
    expect(words().value).toBe('18')
    expect(sentences().value).toBe('3')
    expect(questionsToggle().checked).toBe(true)
    expect(exclamationsToggle().checked).toBe(false)
  })

  it('says the values are house defaults when extraction recovered nothing', () => {
    renderCard({ state: { ...UNCONFIRMED, suggestedFields: [] } })
    expect(screen.getByText(/nothing could be read out of the lens/i)).toBeTruthy()
  })

  it('read-failed renders distinctly and offers NO write action', () => {
    // The write is an unconditional UPDATE. Offering it from a state where we do not know whether a
    // confirmation exists is an offer to overwrite one with a regex's guess.
    renderCard({ state: { ok: false } })

    expect(screen.getByText(/could not check which writing constraints are confirmed/i)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /confirm/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /change these constraints/i })).toBeNull()
    // …and it is not silently the unconfirmed arm wearing different copy.
    expect(screen.queryByText(/not confirmed/i)).toBeNull()
  })

  it('confirmed renders the stored values and the version they belong to', () => {
    renderCard({ state: { ...UNCONFIRMED, confirmed: CONFIRMED } })

    const text = document.body.textContent ?? ''
    expect(text).toContain('22 words per sentence')
    expect(text).toContain('5 sentences per paragraph')
    expect(text).toContain('rhetorical questions allowed in body')
    expect(text).toContain('exclamation points forbidden in body')
    expect(text).toContain('v2')
    expect(text).toContain('Andre')
    // And it says what the confirmation buys, which is the provenance claim in the writer prompt.
    expect(text).toMatch(/came from this publication/i)
  })

  it('keeps legacy writing limits confirmed while asking staff to review only the new fields', () => {
    renderCard({ state: { ...UNCONFIRMED, confirmed: LEGACY_CONFIRMED } })

    const text = document.body.textContent ?? ''
    expect(text).toMatch(/earlier writing limits remain confirmed/i)
    expect(text).toMatch(/article requirements and research style need staff review/i)
    expect(text).not.toContain('undefined')

    fireEvent.click(screen.getByRole('button', { name: /review new requirements/i }))
    expect(words().value).toBe('22')
    expect(sentences().value).toBe('5')
    expect(
      (screen.getByLabelText(/maximum words per paragraph/i) as HTMLInputElement).value,
    ).toBe('45')
    expect((screen.getByLabelText(/default research style/i) as HTMLSelectElement).value).toBe(
      'evergreen',
    )
  })

  /**
   * ─── The claim is about the version the WRITER reads, not the one this card shows ───
   *
   * This card is pinned to the CURRENT master version; generation resolves the APPROVED
   * (Definitive) one. Those are independent columns, and they diverge for a live workspace whose
   * lens was re-generated, because auto-promotion is skipped once a workspace is live.
   *
   * In that window the confirmation is genuinely recorded and genuinely NOT in force — the writer
   * falls back to house limits. The values are safe either way; the sentence is not. A card that
   * says "the writer is told these came from this publication's lens" on evidence about a different
   * row is the precise failure this whole feature exists to remove, reintroduced in the UI.
   */
  it('does NOT claim the writer was told, when a different version is the live one', () => {
    renderCard({
      state: { ...UNCONFIRMED, confirmed: CONFIRMED },
      applied: { versionId: 'ver-0-promoted', confirmationCoverage: null },
    })

    const text = document.body.textContent ?? ''
    expect(text).not.toMatch(/came from this publication/i)
    expect(text).toMatch(/not in force yet/i)
    // The confirmation itself is still reported — it happened, and hiding it would be its own lie.
    expect(text).toContain('22 words per sentence')
  })

  it('does not say "house limits" when the promoted version has its OWN confirmation', () => {
    // The second half of the not-in-force branch, and its own false claim if ignored. A workspace
    // that has been through this card twice has a promoted version carrying confirmed values and a
    // newer draft carrying different ones. The writer is on the PROMOTED version's confirmed
    // limits — telling the operator it is on house limits is wrong in the opposite direction to
    // the provenance claim, and just as confidently stated.
    renderCard({
      state: { ...UNCONFIRMED, confirmed: CONFIRMED },
      applied: { versionId: 'ver-0-promoted', confirmationCoverage: 'complete' },
    })

    const text = document.body.textContent ?? ''
    expect(text).toMatch(/not in force yet/i)
    expect(text).toMatch(/confirmed against that one/i)
    expect(text).not.toMatch(/house limits/i)
  })

  it('says nothing is promoted, rather than pointing at a promoted version that does not exist', () => {
    // `awaiting_promotion` / `none` both resolve a null version id. "The writer still generates
    // from the promoted version" is false there — generation does not fall back, it refuses. Same
    // sentinel-collapse shape as reading a failed read as "not confirmed".
    renderCard({
      state: { ...UNCONFIRMED, confirmed: CONFIRMED },
      applied: { versionId: null, confirmationCoverage: null },
    })

    const text = document.body.textContent ?? ''
    expect(text).toMatch(/no version of this lens is promoted/i)
    expect(text).not.toMatch(/came from this publication/i)
  })

  it('does not say house limits on the UNCONFIRMED branch either, when the promoted version is confirmed', () => {
    // The same false claim as the confirmed branch had, on the branch most clients actually sit on:
    // this draft is unconfirmed, but the PROMOTED version carries a confirmation, so the writer is
    // on those limits and not on house ones.
    renderCard({ applied: { versionId: 'ver-0-promoted', confirmationCoverage: 'complete' } })

    const text = document.body.textContent ?? ''
    expect(text).toMatch(/confirmed against that one/i)
    expect(text).not.toMatch(/this client runs on house limits/i)
  })

  /**
   * BOTH BRANCHES, EVERY STATE.
   *
   * The reason the same defect survived two rounds is that every `applied` test passed
   * `confirmed: CONFIRMED`, so only the confirmed branch was ever exercised. The unconfirmed branch
   * is where most clients actually sit, and it was the one still asserting "house limits" when the
   * promoted version had its own confirmation, and again when nothing was promoted at all.
   */
  it.each([
    [
      'nothing promoted',
      { versionId: null, confirmationCoverage: null },
      /no version of this lens is promoted/i,
      /house limits|generation works either way/i,
    ],
    [
      'a different, confirmed promoted version',
      { versionId: 'ver-0', confirmationCoverage: 'complete' },
      /confirmed against that one/i,
      /this client runs on house limits/i,
    ],
    [
      'an unresolvable applied version',
      null,
      /could not check what the writer generates from/i,
      /this client runs on house limits/i,
    ],
  ])(
    'the UNCONFIRMED branch tells the truth about %s',
    (_label, applied, expected, forbidden) => {
      renderCard({ applied: applied as never })

      const text = document.body.textContent ?? ''
      expect(text).toMatch(/not confirmed/i)
      expect(text).toMatch(expected)
      expect(text).not.toMatch(forbidden)
    },
  )

  it('makes no claim in either direction when the live version could not be resolved', () => {
    // `applied: null` is "we could not find out". Collapsing it into either branch is the exact
    // confusion the three-way read state elsewhere in this feature exists to prevent.
    renderCard({ state: { ...UNCONFIRMED, confirmed: CONFIRMED }, applied: null })

    const text = document.body.textContent ?? ''
    expect(text).not.toMatch(/came from this publication/i)
    expect(text).not.toMatch(/not in force yet/i)
    expect(text).toMatch(/could not check which version/i)
  })

  it('seeds the editor from the CONFIRMED values, not the suggestion, once confirmed', () => {
    // The suggestion is 18/3; the confirmation is 22/5. Editing a confirmed card that opened on the
    // suggestion would quietly revert a person's decision to a regex's guess on the next save.
    renderCard({ state: { ...UNCONFIRMED, confirmed: CONFIRMED } })
    fireEvent.click(screen.getByRole('button', { name: /change these constraints/i }))

    expect(words().value).toBe('22')
    expect(sentences().value).toBe('5')
    expect(questionsToggle().checked).toBe(false)
    expect(exclamationsToggle().checked).toBe(true)
  })

  it('renders nothing before a master lens version exists', () => {
    const { container } = renderCard({ currentVersionId: null, currentVersionNumber: null })
    expect(container.innerHTML).toBe('')
  })
})

describe('R3 — it never gates, and it stays reachable after promotion', () => {
  it('is fully usable with the lens already Definitive — the ordinary auto-promoted case', () => {
    // `generate/route.ts` auto-promotes workspaces that are not live yet without rendering any
    // dialog, so "already Definitive, nothing confirmed" is the state almost every client is in.
    // The card takes no `isDefinitive` prop at all, which is the strongest form of this guarantee:
    // there is no promotion state it could branch on.
    renderCard()
    expect(screen.getByRole('button', { name: /review and confirm constraints/i })).toBeTruthy()
  })

  it('says out loud that the workspace does not wait on it', () => {
    renderCard()
    expect(screen.getByText(/the workspace does not wait on it/i)).toBeTruthy()
  })
})

describe('confirming posts exactly the approved values', () => {
  it('sends the approved values and the version id, and nothing derived client-side', async () => {
    vi.mocked(fetch).mockResolvedValue({ ok: true, json: async () => ({}) } as Response)
    renderCard()
    fireEvent.click(screen.getByRole('button', { name: /review and confirm constraints/i }))

    fireEvent.change(words(), { target: { value: '12' } })
    fireEvent.click(exclamationsToggle())
    confirmConstraints()

    await waitFor(() => expect(fetch).toHaveBeenCalled())
    const [url, init] = vi.mocked(fetch).mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/clients/w1/master-lens/lens-1/writer-constraints')
    // EXACT equality, not a subset match. A subset assertion would pass for a body that also
    // shipped a provenance hint or a derived-fields list — values the browser has no business
    // deciding, since they are what the writer's claim keys on.
    expect(JSON.parse(init.body as string)).toEqual({
      version_id: 'ver-1',
      max_sentence_words: 12,
      max_paragraph_sentences: 3,
      max_paragraph_words: 45,
      forbid_body_questions: true,
      forbid_body_exclamations: true,
      opening_summary_enabled: true,
      opening_summary_bullet_count: 3,
      opening_summary_max_words_per_bullet: 35,
      research_posture: 'evergreen',
      // §15 U9 — an untouched, empty band posts as null on both bounds: "this publication states
      // no length". NOT 0, and not a house number nobody chose.
      article_min_words: null,
      article_max_words: null,
    })
    await waitFor(() => expect(refreshSpy).toHaveBeenCalled())
  })

  it('surfaces a §15 disagreement beside the boxes, quoting the client (R5, F3)', () => {
    // Daman Markets' §15 said 20-word sentences while their confirmed constraint said 25, and
    // `enforceConstraints` rewrote their prose to satisfy 25 for weeks. A warning nobody reads was
    // explicitly rejected as the fix — the number has to reach the confirmation an operator looks at.
    renderCard({
      state: {
        ...UNCONFIRMED,
        confirmed: CONFIRMED, // maxSentenceWords: 22
        statedLimits: {
          articleMinWords: null,
          articleMaxWords: null,
          maxSentenceWords: { value: 20, line: 'Do not use sentences over 20 words.' },
          maxParagraphWords: null,
          maxParagraphSentences: null,
          openingSummaryMaxWordsPerBullet: null,
        },
      },
    })
    fireEvent.click(screen.getByRole('button', { name: /change these constraints/i }))

    const text = document.body.textContent ?? ''
    expect(text).toMatch(/§15 states different numbers/i)
    expect(text).toContain('Do not use sentences over 20 words.')
    // It SURFACES; it does not resolve. The box still holds what was confirmed.
    expect(words().value).toBe('22')
  })

  it('clears the §15 notice as soon as the operator sets the stated value', () => {
    renderCard({
      state: {
        ...UNCONFIRMED,
        confirmed: CONFIRMED,
        statedLimits: {
          articleMinWords: null,
          articleMaxWords: null,
          maxSentenceWords: { value: 20, line: 'Do not use sentences over 20 words.' },
          maxParagraphWords: null,
          maxParagraphSentences: null,
          openingSummaryMaxWordsPerBullet: null,
        },
      },
    })
    fireEvent.click(screen.getByRole('button', { name: /change these constraints/i }))
    fireEvent.change(words(), { target: { value: '20' } })
    expect(document.body.textContent ?? '').not.toMatch(/§15 states different numbers/i)
  })

  it('shows no notice at all when the workspace has no approved guideline', () => {
    renderCard({ state: { ...UNCONFIRMED, confirmed: CONFIRMED } })
    fireEvent.click(screen.getByRole('button', { name: /change these constraints/i }))
    expect(document.body.textContent ?? '').not.toMatch(/§15 states different numbers/i)
  })

  it('posts the article band the operator typed', () => {
    vi.mocked(fetch).mockResolvedValue({ ok: true, json: async () => ({}) } as Response)
    renderCard()
    fireEvent.click(screen.getByRole('button', { name: /review and confirm constraints/i }))
    fireEvent.change(screen.getByLabelText(/minimum article words/i), { target: { value: '600' } })
    fireEvent.change(screen.getByLabelText(/maximum article words/i), { target: { value: '800' } })
    confirmConstraints()

    return waitFor(() => {
      const [, init] = vi.mocked(fetch).mock.calls[0] as [string, RequestInit]
      const body = JSON.parse(init.body as string)
      expect(body.article_min_words).toBe(600)
      expect(body.article_max_words).toBe(800)
    })
  })

  it('keeps a half-typed number instead of destroying it', () => {
    // Clearing "18" to type "8" passes through "" and then "8". A number-typed state turns the
    // empty string into 0 or NaN and writes it back into the box, so the operator cannot get there.
    renderCard()
    fireEvent.click(screen.getByRole('button', { name: /review and confirm constraints/i }))

    fireEvent.change(words(), { target: { value: '' } })
    expect(words().value).toBe('')
    fireEvent.change(words(), { target: { value: '1' } })
    expect(words().value).toBe('1')
  })

  it('refuses a FRACTIONAL value instead of silently truncating it', async () => {
    // `Number.parseInt('12.5', 10)` is 12: it stops at the decimal point. The server validator's
    // `Number.isInteger` check would then never see the fraction, so the operator would get a
    // success toast for a limit of 12 — a number nobody chose, which is the class of defect this
    // whole feature exists to remove, arriving through the browser's parse rather than a regex's.
    renderCard()
    fireEvent.click(screen.getByRole('button', { name: /review and confirm constraints/i }))
    fireEvent.change(words(), { target: { value: '12.5' } })

    expect(screen.getByText(/must be a whole number/i)).toBeTruthy()
    const submit = screen.getByRole('button', { name: /confirm constraints/i }) as HTMLButtonElement
    expect(submit.disabled).toBe(true)
    fireEvent.click(submit)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('shows the confirmation immediately, without waiting for the refresh to land', async () => {
    // `state` is a server prop and does not change when the write succeeds. The card used to
    // collapse straight back to "Not confirmed — this client runs on house limits" under the
    // success toast, and stayed there for as long as the RSC refetch took — which reads as the
    // write having failed. The route already returns the values AS PERSISTED, so the card can show
    // the server's own answer rather than an optimistic guess.
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: async () => ({ constraints: { ...CONFIRMED, maxSentenceWords: 12 } }),
    } as Response)
    renderCard()
    fireEvent.click(screen.getByRole('button', { name: /review and confirm constraints/i }))
    fireEvent.change(words(), { target: { value: '12' } })
    confirmConstraints()

    await waitFor(() => expect(refreshSpy).toHaveBeenCalled())
    const text = document.body.textContent ?? ''
    expect(text).toContain('12 words per sentence')
    expect(text).not.toMatch(/not confirmed/i)
  })

  it('does not attach a late response to a version the card has since moved on from', async () => {
    // The cross-version leak, arriving through the fix for the stale-prop bug. The POST closes over
    // the version id at click time; if a re-generate lands while it is in flight, the re-seed clears
    // the local override — and then the response's continuation runs AFTER that clear and would put
    // the OLD version's numbers under the NEW version's name. That is exactly R4.
    let resolveFetch: (r: Response) => void = () => {}
    vi.mocked(fetch).mockReturnValue(
      new Promise<Response>((resolve) => {
        resolveFetch = resolve
      }),
    )

    const { rerender } = render(
      <WriterConstraintsCard
        workspaceId="w1"
        lensId="lens-1"
        currentVersionId="ver-1"
        currentVersionNumber={2}
        state={UNCONFIRMED}
        applied={{ versionId: 'ver-1', confirmationCoverage: null }}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /review and confirm constraints/i }))
    fireEvent.change(words(), { target: { value: '12' } })
    confirmConstraints()

    // The re-generate lands first: a new version, nothing confirmed against it.
    rerender(
      <WriterConstraintsCard
        workspaceId="w1"
        lensId="lens-1"
        currentVersionId="ver-2"
        currentVersionNumber={3}
        state={UNCONFIRMED}
        applied={{ versionId: 'ver-2', confirmationCoverage: null }}
      />,
    )

    // Only now does the write for ver-1 come back.
    resolveFetch({
      ok: true,
      json: async () => ({ constraints: { ...CONFIRMED, versionId: 'ver-1', maxSentenceWords: 12 } }),
    } as Response)

    await waitFor(() => expect(refreshSpy).toHaveBeenCalled())
    const text = document.body.textContent ?? ''
    // ver-2 has no confirmation, and ver-1's numbers must not stand in for one.
    expect(text).toMatch(/not confirmed/i)
    expect(text).not.toContain('12 words per sentence')
  })

  it('lets a fresher server answer for the same version supersede the local one', async () => {
    // The other inversion: held only until the refetch catches up. Another operator's later write to
    // the SAME version must not stay invisible behind this operator's own cache.
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: async () => ({
        constraints: { ...CONFIRMED, maxSentenceWords: 12, confirmedAt: '2026-08-07T00:00:00Z' },
      }),
    } as Response)
    const { rerender } = renderCard()
    fireEvent.click(screen.getByRole('button', { name: /review and confirm constraints/i }))
    fireEvent.change(words(), { target: { value: '12' } })
    confirmConstraints()
    await waitFor(() => expect(document.body.textContent).toContain('12 words per sentence'))

    // A refresh delivers a LATER confirmation for the same version.
    rerender(
      <WriterConstraintsCard
        workspaceId="w1"
        lensId="lens-1"
        currentVersionId="ver-1"
        currentVersionNumber={2}
        state={{
          ...UNCONFIRMED,
          confirmed: { ...CONFIRMED, maxSentenceWords: 9, confirmedAt: '2026-08-07T06:00:00Z' },
        }}
        applied={{ versionId: 'ver-1', confirmationCoverage: 'complete' }}
      />,
    )

    const text = document.body.textContent ?? ''
    expect(text).toContain('9 words per sentence')
    expect(text).not.toContain('12 words per sentence')
  })

  it('seeds edit from a same-version legacy-to-complete refresh, not stale suggestions', () => {
    const { rerender } = renderCard({
      state: { ...UNCONFIRMED, confirmed: LEGACY_CONFIRMED },
    })

    rerender(
      <WriterConstraintsCard
        workspaceId="w1"
        lensId="lens-1"
        currentVersionId="ver-1"
        currentVersionNumber={2}
        state={{
          ...UNCONFIRMED,
          confirmed: {
            ...CONFIRMED,
            maxParagraphWords: 72,
            openingSummaryEnabled: false,
            openingSummaryMaxWordsPerBullet: 28,
            researchPosture: 'current_news',
            articleMinWords: null,
            articleMaxWords: null,
            confirmedAt: '2026-08-07T06:00:00Z',
          },
        }}
        applied={{ versionId: 'ver-1', confirmationCoverage: 'complete' }}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /change these constraints/i }))
    expect(
      (screen.getByLabelText(/maximum words per paragraph/i) as HTMLInputElement).value,
    ).toBe('72')
    expect(
      (screen.getByLabelText(/maximum words per summary bullet/i) as HTMLInputElement).value,
    ).toBe('28')
    expect(
      (screen.getByLabelText(/require opening summary/i) as HTMLInputElement).checked,
    ).toBe(false)
    expect((screen.getByLabelText(/default research style/i) as HTMLSelectElement).value).toBe(
      'current_news',
    )
  })

  it('Cancel returns the form to the just-confirmed values, not to the suggestion', async () => {
    // Cancel reset from the raw prop, which straight after a write is still pre-refresh — so it
    // rewound the form past the operator's own confirmation and back to the regex's guess. Saving
    // again from there overwrites a real confirmation with that guess.
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: async () => ({ constraints: { ...CONFIRMED, maxSentenceWords: 12 } }),
    } as Response)
    renderCard()
    fireEvent.click(screen.getByRole('button', { name: /review and confirm constraints/i }))
    fireEvent.change(words(), { target: { value: '12' } })
    confirmConstraints()
    await waitFor(() => expect(refreshSpy).toHaveBeenCalled())

    fireEvent.click(screen.getByRole('button', { name: /change these constraints/i }))
    fireEvent.change(words(), { target: { value: '7' } })
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }))
    fireEvent.click(screen.getByRole('button', { name: /change these constraints/i }))

    // 12 is what was confirmed. 18 is the suggestion this must not fall back to.
    expect(words().value).toBe('12')
  })

  it('refuses to submit an out-of-band value, and names the bound', async () => {
    renderCard()
    fireEvent.click(screen.getByRole('button', { name: /review and confirm constraints/i }))
    fireEvent.change(words(), { target: { value: '900' } })

    expect(screen.getByText(/must be between \d+ and \d+/i)).toBeTruthy()
    const submit = screen.getByRole('button', { name: /confirm constraints/i }) as HTMLButtonElement
    expect(submit.disabled).toBe(true)
    fireEvent.click(submit)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('surfaces a server refusal and does not claim success', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({ error: 'maxSentenceWords must be between 5 and 60' }),
    } as Response)
    renderCard()
    fireEvent.click(screen.getByRole('button', { name: /review and confirm constraints/i }))
    confirmConstraints()

    await waitFor(() => expect(toastSpy.error).toHaveBeenCalled())
    expect(toastSpy.success).not.toHaveBeenCalled()
    expect(refreshSpy).not.toHaveBeenCalled()
  })
})

describe('the onboarding flow actually renders it (KTD2)', () => {
  it('mounts the card beside the client-confirmation card, outside the lens step', async () => {
    // A source-text grep for `<WriterConstraintsCard` cannot tell a rendered component from an
    // unused import, and it cannot see the early `return null`. Rendering the flow can.
    //
    // The placement claim is the point: `WizardAccordion` renders a step's content only while that
    // step is ACTIVE, so a card inside `PipelineStepper` would vanish the moment the operator
    // navigated away — and the "come back later" visit is the whole use case (R2). Here the stepper
    // is mocked to an empty div, so the card can only be visible if it sits OUTSIDE it.
    const { OnboardingFlow } = await import('@/components/mission-control/OnboardingFlow')

    render(
      <OnboardingFlow
        workspaceName="Client Co"
        basics={{
          workspaceId: 'w1',
          initialContentLanguage: 'en',
          initialContentLanguages: ['en'],
          initialWebsiteUrl: null,
          initialRegulated: false,
          initialJurisdiction: null,
          initialRegulator: null,
        }}
        pipeline={{} as never}
        completion={{
          state: 'live',
          lensId: 'lens-1',
          currentVersionId: 'ver-1',
          liveSince: null,
          liveBy: null,
        }}
        clientConfirmation={{ state: { ok: true, confirmation: null }, currentVersionNumber: 2 }}
        writerConstraints={{
          state: UNCONFIRMED,
          currentVersionNumber: 2,
          // The MASTER LENS's own id, which is what the flow must hand the card — not
          // `completion.lensId`, which comes from the denormalised workspace pointer.
          lensId: 'lens-1',
          applied: { versionId: 'ver-1', confirmationCoverage: null },
        }}
      />,
    )

    expect(screen.getByText('Writing constraints')).toBeTruthy()
    expect(screen.getByRole('button', { name: /review and confirm constraints/i })).toBeTruthy()
  })
})

describe('the card re-syncs when the version underneath it changes (R4)', () => {
  it('drops the previous version’s confirmation when a re-generate lands a new version', () => {
    // The failure this exists for: a re-generate replaces the version without unmounting the card.
    // Without a re-seed the operator sees v2's confirmed 22/5 while the card names v3, and
    // confirming posts numbers chosen against prose that no longer exists.
    const { rerender } = render(
      <WriterConstraintsCard
        workspaceId="w1"
        lensId="lens-1"
        currentVersionId="ver-1"
        currentVersionNumber={2}
        state={{ ...UNCONFIRMED, confirmed: CONFIRMED }}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /change these constraints/i }))
    expect(words().value).toBe('22')

    // The re-generate: new version id, new number, and nothing confirmed against it yet.
    rerender(
      <WriterConstraintsCard
        workspaceId="w1"
        lensId="lens-1"
        currentVersionId="ver-2"
        currentVersionNumber={3}
        state={UNCONFIRMED}
      />,
    )

    expect(screen.getByText(/not confirmed/i)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /review and confirm constraints/i }))
    // The SUGGESTION for the new version, not the confirmation from the old one.
    expect(words().value).toBe('18')
    expect(sentences().value).toBe('3')
  })

  it('does not discard an in-progress edit when the version is unchanged', () => {
    // The other direction, and the reason the re-seed is keyed on the version id rather than on the
    // state object. A parent re-render — `router.refresh()` fires one — must not wipe what the
    // operator is halfway through typing.
    const { rerender } = render(
      <WriterConstraintsCard
        workspaceId="w1"
        lensId="lens-1"
        currentVersionId="ver-1"
        currentVersionNumber={2}
        state={UNCONFIRMED}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /review and confirm constraints/i }))
    fireEvent.change(words(), { target: { value: '9' } })

    rerender(
      <WriterConstraintsCard
        workspaceId="w1"
        lensId="lens-1"
        currentVersionId="ver-1"
        currentVersionNumber={2}
        state={UNCONFIRMED}
      />,
    )

    expect(words().value).toBe('9')
  })
})

/**
 * ENG-326 R10–R13 — confirming DISCLOSES what it starts enforcing, and newly arming the structure
 * checker takes its own tick.
 *
 * The incident this closes: on 2026-08-17 one click on this button wrote five numbers AND switched on
 * a checker that had never run for that client, whose repair then destroyed three finished articles.
 * Nothing on the card said the button did the second thing. `CONCEPTS.md`'s "Capability switch" entry
 * names the rule — a field whose PRESENCE selects a code path gets its own consent.
 */
describe('the enforcement notice and the arming consent (ENG-326)', () => {
  it('states what confirming starts enforcing, in consequences rather than mechanics (R10, R12)', () => {
    renderCard()
    fireEvent.click(screen.getByRole('button', { name: /review and confirm constraints/i }))

    expect(screen.getByText(/what these rules do once confirmed/i)).toBeTruthy()
    expect(screen.getByText(/every future article for this client is checked/i)).toBeTruthy()
    // The sentence nobody could have guessed from a form full of numbers — and the one that says the
    // work is never lost (R1).
    expect(screen.getByText(/saved as written and flagged for a human to read/i)).toBeTruthy()
    // ENG-317 R7 — the blanket "nothing is blocked from publishing" claim was REMOVED, not
    // softened: a confirmed word band makes it false once the length check runs, and the two claims
    // must never render together. This is the one wording pin the convention allows, and it is
    // negative on purpose — if the sentence comes back, the card is lying beside the band tick.
    expect(screen.queryByText(/nothing is blocked from publishing/i)).toBeNull()
  })

  it.each([
    ['a legacy confirmation — non-null yet NOT armed, which was Daman’s exact state', 'legacy'],
    ['no confirmation on the promoted version', null],
  ] as const)('disables confirm until the tick when coverage is %s', (_label, coverage) => {
    renderCard({ applied: { versionId: 'ver-1', confirmationCoverage: coverage } })
    fireEvent.click(screen.getByRole('button', { name: /review and confirm constraints/i }))

    const acknowledgment = armingAcknowledgment()
    expect(acknowledgment).toBeTruthy()
    expect(confirmButton().disabled).toBe(true)
    fireEvent.click(confirmButton())
    expect(fetch).not.toHaveBeenCalled()

    fireEvent.click(acknowledgment!)
    expect(confirmButton().disabled).toBe(false)
  })

  it('asks for the tick when the promoted-version read FAILED (applied null) — fail toward asking', () => {
    renderCard({ applied: null })
    fireEvent.click(screen.getByRole('button', { name: /review and confirm constraints/i }))
    expect(armingAcknowledgment()).toBeTruthy()
    expect(confirmButton().disabled).toBe(true)
  })

  it('does NOT ask an already-armed client to tick again (R11)', () => {
    // The behaviour is already on for a `complete` client, so there is nothing new to consent to —
    // and a tick on every save is a tick people learn to click through.
    renderCard({ applied: { versionId: 'ver-1', confirmationCoverage: 'complete' } })
    fireEvent.click(screen.getByRole('button', { name: /review and confirm constraints/i }))

    expect(armingAcknowledgment()).toBeNull()
    expect(confirmButton().disabled).toBe(false)
  })

  it('forgets the tick on Cancel — consent is per sitting, not per session', () => {
    renderCard()
    fireEvent.click(screen.getByRole('button', { name: /review and confirm constraints/i }))
    fireEvent.click(armingAcknowledgment()!)
    expect(confirmButton().disabled).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: /cancel/i }))
    fireEvent.click(screen.getByRole('button', { name: /review and confirm constraints/i }))

    expect(armingAcknowledgment()!.checked).toBe(false)
    expect(confirmButton().disabled).toBe(true)
  })

  it('forgets the tick when the version changes underneath the card', () => {
    // A re-generate replaces the version without unmounting this card. A tick carried across it would
    // arm a checker against prose the operator never read.
    const { rerender } = render(
      <WriterConstraintsCard
        workspaceId="w1"
        lensId="lens-1"
        currentVersionId="ver-1"
        currentVersionNumber={2}
        state={UNCONFIRMED}
        applied={{ versionId: 'ver-1', confirmationCoverage: null }}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /review and confirm constraints/i }))
    fireEvent.click(armingAcknowledgment()!)

    rerender(
      <WriterConstraintsCard
        workspaceId="w1"
        lensId="lens-1"
        currentVersionId="ver-2"
        currentVersionNumber={3}
        state={UNCONFIRMED}
        applied={{ versionId: 'ver-1', confirmationCoverage: null }}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /review and confirm constraints/i }))
    expect(armingAcknowledgment()!.checked).toBe(false)
    expect(confirmButton().disabled).toBe(true)
  })

  it('leaves the §15 disagreement notice exactly as it was (R13)', () => {
    renderCard({
      state: {
        ...UNCONFIRMED,
        statedLimits: {
          maxSentenceWords: { value: 20, line: 'Sentences run to 20 words.' },
          maxParagraphWords: null,
          maxParagraphSentences: null,
          openingSummaryMaxWordsPerBullet: null,
          articleMinWords: null,
          articleMaxWords: null,
        },
      },
    })
    fireEvent.click(screen.getByRole('button', { name: /review and confirm constraints/i }))

    // Both notices, side by side: the amber one is about the NUMBERS disagreeing, the new one is
    // about what confirming DOES. Neither replaces the other.
    expect(screen.getByText(/this client’s §15 states different numbers/i)).toBeTruthy()
    expect(screen.getByText(/what these rules do once confirmed/i)).toBeTruthy()
  })

  it('adds NO field to the request — the tick is a UI gate, not a payload (KTD6)', async () => {
    vi.mocked(fetch).mockResolvedValue({ ok: true, json: async () => ({}) } as Response)
    renderCard()
    fireEvent.click(screen.getByRole('button', { name: /review and confirm constraints/i }))
    confirmConstraints()

    await waitFor(() => expect(fetch).toHaveBeenCalled())
    const [, init] = vi.mocked(fetch).mock.calls[0] as [string, RequestInit]
    expect(Object.keys(JSON.parse(init.body as string)).sort()).toEqual([
      'article_max_words',
      'article_min_words',
      'forbid_body_exclamations',
      'forbid_body_questions',
      'max_paragraph_sentences',
      'max_paragraph_words',
      'max_sentence_words',
      'opening_summary_bullet_count',
      'opening_summary_enabled',
      'opening_summary_max_words_per_bullet',
      'research_posture',
      'version_id',
    ])
  })
})

/**
 * ENG-317 — the article-length TARGET, its provenance, and the derived band suggestion.
 *
 * The starvation this closes: `writer_target_article_words` was stored, seeded from each client's
 * own samples and honoured by the writer, and the card had no input for it — so an operator could
 * not change it by clicking. One level down, 8 of 9 live client lenses carried no word BAND at all,
 * so the length check had nothing to judge on any workspace but one.
 *
 * Every negative assertion here imports the production string rather than re-spelling it: a
 * re-spelled needle keeps passing after the copy changes, which is how a label leaks onto every
 * edited target with a green suite.
 */
const SEED = { sampleCount: 6, avgWords: 198 }

/** The UNCONFIRMED state plus a threaded target — the shape the page hands down (U2). */
function withTarget(
  articleTarget: {
    stored: number | null
    seed: { sampleCount: number; avgWords: number } | null
    derivedFromSeed: boolean
  },
  overrides: Partial<Extract<WriterConstraintsState, { ok: true }>> = {},
): WriterConstraintsState {
  return { ...(UNCONFIRMED as Extract<WriterConstraintsState, { ok: true }>), ...overrides, articleTarget }
}

const targetInput = () => screen.getByLabelText(/target article words/i) as HTMLInputElement
const minInput = () => screen.getByLabelText(/minimum article words/i) as HTMLInputElement
const maxInput = () => screen.getByLabelText(/maximum article words/i) as HTMLInputElement
const openEditor = () =>
  fireEvent.click(screen.getByRole('button', { name: /review and confirm constraints/i }))

describe('the article-length target (R1, R2, R3)', () => {
  it('shows the stored target in an editable box (AE1)', () => {
    renderCard({ state: withTarget({ stored: 198, seed: SEED, derivedFromSeed: true }) })
    openEditor()

    expect(targetInput().value).toBe('198')
  })

  it('names the derivation with the real stored numbers while the seed still agrees (AE1)', () => {
    renderCard({ state: withTarget({ stored: 198, seed: SEED, derivedFromSeed: true }) })

    // Asserted through the production builder, not a re-spelled sentence.
    expect(screen.getAllByText(new RegExp(articleTargetProvenanceLabel(SEED), 'i')).length)
      .toBeGreaterThan(0)
  })

  it('goes silent once the stored value and the seed differ (AE1, second half)', () => {
    // An operator saved 250 over the seeded 198. The label deliberately claims nothing rather than
    // calling an edited number derived — the target carries no attribution columns by design.
    renderCard({ state: withTarget({ stored: 250, seed: SEED, derivedFromSeed: false }) })
    openEditor()

    expect(screen.queryByText(new RegExp(articleTargetProvenanceLabel(SEED), 'i'))).toBeNull()
    expect(targetInput().value).toBe('250')
  })

  it('renders an EMPTY box, never a house number, when the lens states no length (AE5)', () => {
    // There is no house article length and there must not be one: it would be this system
    // inventing the same figure the storyboard used to invent, earlier and with more authority.
    renderCard({ state: withTarget({ stored: null, seed: null, derivedFromSeed: false }) })
    openEditor()

    expect(targetInput().value).toBe('')
    expect(screen.getByText(/no target article length/i)).toBeTruthy()
  })

  it('offers the seed as a one-click prefill for a workspace whose target was lost', () => {
    // A lens regenerated before R9 landed dropped its seeded target. The authoritative number is a
    // click away rather than a database query — applied by the operator, never auto-saved.
    renderCard({ state: withTarget({ stored: null, seed: SEED, derivedFromSeed: false }) })
    openEditor()
    expect(targetInput().value).toBe('')

    fireEvent.click(screen.getByRole('button', { name: /use 198/i }))

    expect(targetInput().value).toBe('198')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('refuses a fractional target and a target outside the plausibility bounds (R2)', () => {
    renderCard({ state: withTarget({ stored: 198, seed: SEED, derivedFromSeed: true }) })
    openEditor()

    fireEvent.change(targetInput(), { target: { value: '250.5' } })
    expect(screen.getByText(/target article words must be a whole number/i)).toBeTruthy()
    expect(confirmButton().disabled).toBe(true)

    for (const bad of ['79', '3001']) {
      fireEvent.change(targetInput(), { target: { value: bad } })
      // The bounds are STATED, not merely refused — an error that does not name the band leaves
      // the operator guessing which direction to move.
      expect(screen.getByText(/target article words must be between 80 and 3000/i), bad).toBeTruthy()
      expect(confirmButton().disabled, bad).toBe(true)
    }
  })

  it('posts an emptied box as null — a cleared target is a real answer', async () => {
    vi.mocked(fetch).mockResolvedValue({ ok: true, json: async () => ({}) } as Response)
    renderCard({ state: withTarget({ stored: 198, seed: SEED, derivedFromSeed: true }) })
    openEditor()

    fireEvent.change(targetInput(), { target: { value: '' } })
    confirmConstraints()

    await waitFor(() => expect(fetch).toHaveBeenCalled())
    const [, init] = vi.mocked(fetch).mock.calls[0] as [string, RequestInit]
    expect(JSON.parse(init.body as string).target_article_words).toBeNull()
  })

  it('posts the edited target alongside the confirmation, in ONE request (KTD1)', async () => {
    vi.mocked(fetch).mockResolvedValue({ ok: true, json: async () => ({}) } as Response)
    renderCard({ state: withTarget({ stored: 198, seed: SEED, derivedFromSeed: true }) })
    openEditor()

    fireEvent.change(targetInput(), { target: { value: '250' } })
    confirmConstraints()

    await waitFor(() => expect(fetch).toHaveBeenCalled())
    expect(vi.mocked(fetch).mock.calls.length).toBe(1)
    const [, init] = vi.mocked(fetch).mock.calls[0] as [string, RequestInit]
    expect(JSON.parse(init.body as string).target_article_words).toBe(250)
  })

  it('omits the field ENTIRELY when the prop was never threaded', async () => {
    // A mis-threaded prop must never post null and wipe a seeded value. Absent means "this page did
    // not tell the card what the stored target is", which is not the same as "there is none".
    vi.mocked(fetch).mockResolvedValue({ ok: true, json: async () => ({}) } as Response)
    renderCard()
    openEditor()
    confirmConstraints()

    await waitFor(() => expect(fetch).toHaveBeenCalled())
    const [, init] = vi.mocked(fetch).mock.calls[0] as [string, RequestInit]
    expect(Object.keys(JSON.parse(init.body as string))).not.toContain('target_article_words')
    // …and no box is offered either, so nothing on screen implies a value the card cannot post.
    expect(screen.queryByLabelText(/target article words/i)).toBeNull()
  })

  it('shows the SAVED value and a matching provenance state between save and refresh (U3.7)', async () => {
    // `router.refresh()` is what delivers the new target — the response cannot echo it back, since
    // the route returns the CONFIRMATION and the target is deliberately not part of one. Without a
    // local bridge the card settles out of edit mode showing 198 with "derived from 6 onboarding
    // samples" beside it, for as long as the refetch takes.
    vi.mocked(fetch).mockResolvedValue({ ok: true, json: async () => ({}) } as Response)
    renderCard({ state: withTarget({ stored: 198, seed: SEED, derivedFromSeed: true }) })
    openEditor()

    fireEvent.change(targetInput(), { target: { value: '250' } })
    confirmConstraints()

    await waitFor(() => expect(refreshSpy).toHaveBeenCalled())
    expect(screen.getByText(/250 words/i)).toBeTruthy()
    expect(screen.queryByText(new RegExp(articleTargetProvenanceLabel(SEED), 'i'))).toBeNull()
  })
})

describe('the just-saved target is a bridge, not a second store', () => {
  it('releases the local value once the refreshed prop agrees with it', async () => {
    // Round 1's stale-prop bug inverted: a local override that never releases hides another
    // operator's later change behind this operator's own cache for as long as the card is mounted.
    vi.mocked(fetch).mockResolvedValue({ ok: true, json: async () => ({}) } as Response)
    const { rerender } = renderCard({
      state: withTarget({ stored: 198, seed: SEED, derivedFromSeed: true }),
    })
    openEditor()
    fireEvent.change(targetInput(), { target: { value: '250' } })
    confirmConstraints()
    await waitFor(() => expect(refreshSpy).toHaveBeenCalled())
    expect(screen.getByText(/250 words/i)).toBeTruthy()

    // The refetch lands with 250 — the bridge is released…
    rerender(
      <WriterConstraintsCard
        workspaceId="w1"
        lensId="lens-1"
        currentVersionId="ver-1"
        currentVersionNumber={2}
        state={withTarget({ stored: 250, seed: SEED, derivedFromSeed: false })}
        applied={{ versionId: 'ver-1', confirmationCoverage: null }}
      />,
    )
    expect(screen.getByText(/250 words/i)).toBeTruthy()

    // …so a LATER server value (another operator's edit) is shown, not swallowed.
    rerender(
      <WriterConstraintsCard
        workspaceId="w1"
        lensId="lens-1"
        currentVersionId="ver-1"
        currentVersionNumber={2}
        state={withTarget({ stored: 320, seed: SEED, derivedFromSeed: false })}
        applied={{ versionId: 'ver-1', confirmationCoverage: null }}
      />,
    )
    expect(screen.getByText(/320 words/i)).toBeTruthy()
  })
})

describe('the target’s promotion-state narration (U3.5)', () => {
  it('says the target is in force when this version IS the promoted one', () => {
    renderCard({
      state: withTarget({ stored: 198, seed: null, derivedFromSeed: false }),
      applied: { versionId: 'ver-1', confirmationCoverage: null },
    })

    expect(screen.getByText(/in force now/i)).toBeTruthy()
  })

  it('says a DRAFT version’s target waits for promotion', () => {
    // The open question this settles: the target gets its own copy table rather than a branch of
    // the confirmation narration, because the target is deliberately part of no confirmation.
    renderCard({
      state: withTarget({ stored: 198, seed: null, derivedFromSeed: false }),
      applied: { versionId: 'ver-definitive', confirmationCoverage: 'complete' },
    })

    expect(screen.getByText(/in force after promotion/i)).toBeTruthy()
  })

  it('claims nothing about the writer when the promoted-version read failed', () => {
    renderCard({ state: withTarget({ stored: 198, seed: null, derivedFromSeed: false }), applied: null })

    expect(screen.getByText(/could not check which version the writer generates from/i)).toBeTruthy()
    expect(screen.queryByText(/in force now/i)).toBeNull()
  })
})

describe('the derived band suggestion (R4, R5, R6)', () => {
  const suggestionBlock = () => screen.queryByText(/suggested from the target/i)

  it('suggests target ±15% rounded to 25 into empty band boxes, and applies on click (AE2, F2)', async () => {
    vi.mocked(fetch).mockResolvedValue({ ok: true, json: async () => ({}) } as Response)
    renderCard({ state: withTarget({ stored: 700, seed: null, derivedFromSeed: false }) })
    openEditor()

    expect(suggestionBlock()).toBeTruthy()
    expect(screen.getByText(/600–800 words/)).toBeTruthy()
    // Inert until clicked: the boxes are still empty, so nothing has been chosen.
    expect(minInput().value).toBe('')

    fireEvent.click(screen.getByRole('button', { name: /use this band/i }))
    expect(minInput().value).toBe('600')
    expect(maxInput().value).toBe('800')

    confirmConstraints()
    await waitFor(() => expect(fetch).toHaveBeenCalled())
    const [, init] = vi.mocked(fetch).mock.calls[0] as [string, RequestInit]
    const body = JSON.parse(init.body as string)
    expect(body.article_min_words).toBe(600)
    expect(body.article_max_words).toBe(800)
  })

  it('re-derives live from the DRAFT target, before any save (KTD3)', () => {
    // This is the whole reason the band formula is imported into the browser: a freshly typed
    // target produces its suggestion in one sitting instead of a save-reload-re-enter loop.
    renderCard({ state: withTarget({ stored: 700, seed: null, derivedFromSeed: false }) })
    openEditor()
    expect(screen.getByText(/600–800 words/)).toBeTruthy()

    fireEvent.change(targetInput(), { target: { value: '1000' } })
    expect(screen.getByText(/850–1150 words/)).toBeTruthy()
  })

  it('writes NOTHING when the suggestion is rendered and never applied (AE4)', async () => {
    vi.mocked(fetch).mockResolvedValue({ ok: true, json: async () => ({}) } as Response)
    renderCard({ state: withTarget({ stored: 700, seed: null, derivedFromSeed: false }) })
    openEditor()
    expect(suggestionBlock()).toBeTruthy()

    confirmConstraints()

    await waitFor(() => expect(fetch).toHaveBeenCalled())
    const [, init] = vi.mocked(fetch).mock.calls[0] as [string, RequestInit]
    const body = JSON.parse(init.body as string)
    expect(body.article_min_words).toBeNull()
    expect(body.article_max_words).toBeNull()
  })

  it('does not render beside a SAVED band value (AE3)', () => {
    // A saved max with no min is still a value somebody chose. Suggesting over it would offer to
    // replace half a confirmed rule with a number derived from an average.
    renderCard({
      state: withTarget(
        { stored: 700, seed: null, derivedFromSeed: false },
        { confirmed: { ...CONFIRMED, articleMaxWords: 800 } },
      ),
    })
    fireEvent.click(screen.getByRole('button', { name: /change these constraints/i }))

    expect(maxInput().value).toBe('800')
    expect(suggestionBlock()).toBeNull()
  })

  it('does not render beside a §15-stated prefill (AE8)', () => {
    // The client writing their own rule in their own document outranks a number derived from an
    // average — the same precedence the card already gives §15 over the lens regex.
    renderCard({
      state: withTarget(
        { stored: 700, seed: null, derivedFromSeed: false },
        {
          suggestion: { ...SUGGESTION, articleMinWords: 400, articleMaxWords: 500 },
          statedLimits: {
            maxSentenceWords: null,
            maxParagraphWords: null,
            maxParagraphSentences: null,
            openingSummaryMaxWordsPerBullet: null,
            articleMinWords: { value: 400, line: 'Articles run 400-500 words.' },
            articleMaxWords: { value: 500, line: 'Articles run 400-500 words.' },
          },
        },
      ),
    })
    openEditor()

    expect(minInput().value).toBe('400')
    expect(suggestionBlock()).toBeNull()
  })

  it('does not come back after the operator types a band and clears it', () => {
    // Emptiness alone cannot tell "never filled in" from "just deleted", and only the first should
    // be offered a suggestion — otherwise the card re-offers a number the operator just rejected.
    renderCard({ state: withTarget({ stored: 700, seed: null, derivedFromSeed: false }) })
    openEditor()
    expect(suggestionBlock()).toBeTruthy()

    fireEvent.change(minInput(), { target: { value: '500' } })
    expect(suggestionBlock()).toBeNull()
    fireEvent.change(minInput(), { target: { value: '' } })
    expect(suggestionBlock()).toBeNull()
  })

  it('suggests nothing for a workspace with no target (AE5)', () => {
    renderCard({ state: withTarget({ stored: null, seed: null, derivedFromSeed: false }) })
    openEditor()

    expect(suggestionBlock()).toBeNull()
  })
})

describe('the band-arming acknowledgment and the R10 conflict notice', () => {
  it('names what confirming a first band ARMS, and blocks the save until it is ticked (R7)', () => {
    renderCard({ state: withTarget({ stored: 700, seed: null, derivedFromSeed: false }) })
    openEditor()
    // No band typed yet: nothing is being armed, so nothing is asked.
    expect(bandArmingAcknowledgment()).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /use this band/i }))

    expect(bandArmingAcknowledgment()).toBeTruthy()
    // The consequence sentence itself, imported rather than re-spelled.
    expect(screen.getByText(new RegExp(BAND_ARMING_CONSEQUENCE.slice(0, 60), 'i'))).toBeTruthy()
    expect(confirmButton().disabled).toBe(true)

    // Ticking the BAND box alone is not enough: this client's structure checker is unarmed too,
    // and the two consequences are separate. One tick covering both is what the split prevents.
    fireEvent.click(bandArmingAcknowledgment()!)
    expect(confirmButton().disabled).toBe(true)
    fireEvent.click(armingAcknowledgment()!)
    expect(confirmButton().disabled).toBe(false)
  })

  it('does not ask again when the PROMOTED version already carries a band', () => {
    // Re-confirming an already-banded client does not re-ask: the behaviour is already on, and a
    // second tick trains people to click through the one that matters (the ENG-326 lesson).
    // It reads the PROMOTED version, not this draft — that is the version generation judges against.
    renderCard({
      state: withTarget({ stored: 700, seed: null, derivedFromSeed: false }),
      applied: {
        versionId: 'ver-1',
        confirmationCoverage: 'complete',
        articleBand: { min: 600, max: 800 },
      },
    })
    fireEvent.click(screen.getByRole('button', { name: /review and confirm constraints/i }))
    fireEvent.click(screen.getByRole('button', { name: /use this band/i }))

    expect(bandArmingAcknowledgment()).toBeNull()
    // `coverage: 'complete'` also means the structure checker is already armed, so neither tick is
    // asked for and the button is live.
    expect(confirmButton().disabled).toBe(false)
  })

  it('asks when the promoted-version read FAILED — arming on a read that did not work is the risk', () => {
    renderCard({ state: withTarget({ stored: 700, seed: null, derivedFromSeed: false }), applied: null })
    openEditor()
    fireEvent.click(screen.getByRole('button', { name: /use this band/i }))

    expect(bandArmingAcknowledgment()).toBeTruthy()
  })

  it('warns when the target sits outside the typed band, without blocking the save (AE9)', async () => {
    vi.mocked(fetch).mockResolvedValue({ ok: true, json: async () => ({}) } as Response)
    renderCard({ state: withTarget({ stored: 700, seed: null, derivedFromSeed: false }) })
    openEditor()

    fireEvent.change(minInput(), { target: { value: '200' } })
    fireEvent.change(maxInput(), { target: { value: '400' } })

    expect(screen.getByText(/every article would violate the band/i)).toBeTruthy()
    // Surfaced, never resolved: whichever number the operator meant, the other is stale, and only
    // they know which. A refusal here would make the form impossible to fill in natural order.
    confirmConstraints()
    await waitFor(() => expect(fetch).toHaveBeenCalled())
  })
})
