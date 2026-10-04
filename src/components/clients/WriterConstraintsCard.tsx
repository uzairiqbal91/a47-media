'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Ruler } from 'lucide-react'
import { toast } from 'sonner'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import {
  confirmingWouldArmArticleBand,
  confirmingWouldArmRequirements,
  validateWriterConstraintValues,
  type AppliedWriterConstraints,
  type ConfirmedWriterConstraints,
  type WriterConstraintValues,
  type WriterConstraintsConfirmation,
} from '@/lib/clients/lens-writer-constraints'
import {
  guidelineLimitDisagreements,
  type GuidelineCountableLimits,
} from '@/lib/clients/guideline-countable-limits'
import {
  suggestedArticleWordBand,
  PLAUSIBLE_ARTICLE_WORDS,
  PLAUSIBLE_PARAGRAPH_SENTENCES,
  PLAUSIBLE_PARAGRAPH_WORDS,
  PLAUSIBLE_SENTENCE_WORDS,
  PLAUSIBLE_OPENING_SUMMARY_WORDS,
} from '@/lib/lens/writer-constraints'

/**
 * The R1/R2 surface: the four writing constraints, pre-filled, editable, and confirmable.
 *
 * ─── Why it lives in OnboardingFlow, not inside the Master Lens step (KTD2) ───
 *
 * Two reasons, both already paid for elsewhere in this component family. `WizardAccordion` renders a
 * step's content only while it is ACTIVE, so a card hung off the Master Lens step disappears the
 * moment the operator navigates to another step — and the "come back later and set these" visit is
 * the entire use case (R2 says the surface is reachable whenever the operator opens the client, not
 * only while promoting). And the promote dialog was the other candidate: `generate/route.ts`
 * auto-promotes workspaces that are not live yet, so that dialog usually never renders at all.
 *
 * It renders nothing until a master lens version exists: there is nothing to constrain before then.
 *
 * ─── It NEVER gates (R3, KD4) ───
 *
 * Promotion to Definitive, the workspace unlock and generation do not read these values as a
 * precondition for anything. A client with nothing confirmed runs on house defaults, which is a real
 * answer (R6) — so the copy offers this as worth doing, never as something the workspace waits on.
 * The card is also fully usable AFTER promotion, which is the ordinary case.
 *
 * ─── Separate card, not folded into the client-confirmation card ───
 *
 * The plan left this as a layout call. They are different acts by different people: that card
 * records that the CLIENT said the lens sounds like them; this one records what the OPERATOR
 * confirmed the machine-checkable limits are. Folding them would put two unrelated confirmations
 * behind one heading, and the one an operator skipped would be invisible.
 */

/**
 * ENG-317 — everything the card needs to render and edit the article-length TARGET.
 *
 * Computed on the server and handed down whole (KTD3), because the seed comes from the SAMPLE
 * lens's payload — a row this card has no business fetching. The one thing derived in the browser
 * is the suggested band, from the draft target via the single shared formula, so a freshly typed
 * target produces a live suggestion instead of a save-reload-re-enter loop.
 *
 * OPTIONAL on the state, like `statedLimits` beside it. Absent means "this page did not thread the
 * target" — and the card then posts no `target_article_words` at all rather than posting null,
 * because a mis-threaded prop must never wipe a seeded value.
 */
export interface ArticleTargetState {
  /** The stored target on the version this card shows. Null = this publication states no length. */
  stored: number | null
  /**
   * The seed recomputed from the CURRENT sample lens, or null when there is nothing to recompute
   * (no sample lens, no measured average, or an average outside the plausibility band).
   */
  seed: { sampleCount: number; avgWords: number } | null
  /**
   * R3 — does the stored value still equal the recomputed seed?
   *
   * Computed on the page, not here, and deliberately a heuristic: an operator who re-types the
   * exact seeded number gets the derived label. The alternative is an attribution column on a value
   * that carries none by design, and a wrong label is worse than no label.
   */
  derivedFromSeed: boolean
}

/**
 * The read's THREE-way result (KTD7), plus the pre-fill.
 *
 * `{ ok: false }` means the read failed and we do not know whether a confirmation exists. That is
 * not the same as `{ ok: true, confirmed: null }`, and collapsing them is what this shape exists to
 * prevent: the card would show a suggestion and offer to confirm it, and the write is an
 * unconditional UPDATE — so acting on it would overwrite values a person had already chosen, with
 * numbers a regex guessed.
 */
export type WriterConstraintsState =
  | {
      ok: true
      confirmed: WriterConstraintsConfirmation | null
      /** Best-effort extraction, or house defaults where it found nothing. NEVER a consumer's input (R5). */
      suggestion: WriterConstraintValues
      /** Which of the four the extraction actually recovered — the ones worth checking hardest. */
      suggestedFields: readonly string[]
      /**
       * The countable limits stated in the client's OWN §15 (R4, R5, F3).
       *
       * Two jobs: it pre-fills the boxes above (server-side, through `prefillFromExtraction`), and
       * it drives the disagreement notice below. Null when the workspace has no approved guideline
       * — the card then behaves exactly as it did before this shipped.
       */
      statedLimits?: GuidelineCountableLimits | null
      /** ENG-317 R1/R3 — the article-length target, its seed, and whether the two still agree. */
      articleTarget?: ArticleTargetState
    }
  | { ok: false }

export interface WriterConstraintsCardProps {
  workspaceId: string
  lensId: string | null
  currentVersionId: string | null
  currentVersionNumber: number | null
  state: WriterConstraintsState
  /**
   * Which version the WRITER generates from, and whether it carries a confirmation.
   *
   * This card is pinned to the CURRENT version; the writer reads the APPROVED (Definitive) one, and
   * for a live workspace whose lens was re-generated those are different rows. The confirmation is
   * still recorded correctly — it just is not in force yet — so the card reports which version is
   * live rather than asserting the writer was told something it was not.
   *
   * `null` means the page could not resolve it; the card then makes no claim in either direction.
   */
  applied?: AppliedWriterConstraints | null
  /**
   * Render with the form already open, pre-filled, waiting for one click.
   *
   * ENG-477. Andre, fourth run-through: *"Didn't we agree that the writing constraints section here
   * should already be open and ready, have stuff filled in, ready for confirmation, for the user to
   * click on that? In this case over here, it still shows 'Review and confirm constraints'."*
   *
   * Everywhere else this card is a standing tool an operator opens when they want it, and the
   * closed state is right: it keeps a long form out of the way of someone who came to read
   * something else. During onboarding it is the opposite — confirming these limits IS the step,
   * and making the operator find a link before they can do the thing the screen exists for put an
   * extra click in front of the one act that matters.
   *
   * Initial state only, deliberately. Cancel closes the form, and a later render must not shove it
   * back open under an operator who just closed it.
   */
  startOpen?: boolean
  /**
   * Staff confirm and change limits. Everyone else reads the same numbers.
   * ENG-885: external Mission Control users must not open the editor.
   */
  canEdit?: boolean
}

/**
 * The R3 provenance line, as ONE string both the card and its tests read.
 *
 * A negative assertion that re-spells the sentence rots silently: the copy changes, the test still
 * asserts the absence of a string nothing renders any more, and it stays green while the label
 * leaks onto every edited target. `test-needles-must-derive-from-the-production-string` is the
 * convention; this is the export it needs.
 */
export function articleTargetProvenanceLabel(seed: { sampleCount: number; avgWords: number }): string {
  return `derived from ${seed.sampleCount} onboarding sample${seed.sampleCount === 1 ? '' : 's'}, avg ${seed.avgWords} words`
}

/**
 * R7 — what confirming a word band ARMS, said before it is done.
 *
 * The honest tense matters and is the reason this sentence is not "is blocked from publishing": the
 * length check does not run on almost any output yet (ENG-371), so a band confirmed today changes
 * nothing until that lands. Claiming a live gate would be a lie in one direction; saying nothing
 * would be the ENG-326 failure in the other — an operator ticking a box that later starts holding
 * their client's work back.
 *
 * The writer currently overshoots its target by 7-23%, so day-one hold-backs are the expected
 * outcome once the check runs, not a surprise. That is stated too.
 */
export const BAND_ARMING_CONSEQUENCE =
  'Once the length check runs, an article outside this band is still saved but held back from '
  + 'publishing until someone clears it. The writer currently runs 7-23% over target, so expect '
  + 'held-back pieces on day one.'

/**
 * KTD7 — the target's own validator, deliberately NOT part of `validateWriterConstraintValues`.
 *
 * That validator's value shape is pinned by the confirmation-patch guard test: every key it returns
 * must be a column `buildConfirmationPatch` writes. The target is explicitly the one column a
 * confirmation does NOT write, so adding it there would either break the guard or route the target
 * into the attributed patch — which is the whole distinction this feature rests on.
 *
 * Message shape matches the existing band errors ("X must be between MIN and MAX") so one form
 * error line can carry either.
 */
export function validateTargetArticleWords(
  raw: string,
): { ok: true; value: number | null } | { ok: false; error: string } {
  if (raw.trim() === '') return { ok: true, value: null }
  // `Number`, not `parseInt`, for the reason the four voice rules use it: `parseInt('250.5')` is
  // 250, so an operator who typed a fraction would get a success toast for a number they never
  // chose. `Number` keeps the refusal on the integer check below.
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) {
    return { ok: false, error: 'Target article words must be a whole number' }
  }
  if (parsed < PLAUSIBLE_ARTICLE_WORDS.min || parsed > PLAUSIBLE_ARTICLE_WORDS.max) {
    return {
      ok: false,
      error: `Target article words must be between ${PLAUSIBLE_ARTICLE_WORDS.min} and ${PLAUSIBLE_ARTICLE_WORDS.max}`,
    }
  }
  return { ok: true, value: parsed }
}

/**
 * R10 — the target and the band contradicting each other, as a NON-blocking notice.
 *
 * Whichever number the operator meant, the other is stale: asking the writer for 700 words while
 * capping the piece at 400 manufactures a violation on every single article. It does not block the
 * save, because the operator may be mid-way through changing both and a refusal here would make the
 * form impossible to get through in the natural order.
 */
export function targetOutsideBandWarning(
  target: number | null,
  band: { min: number | null; max: number | null },
): string | null {
  if (target === null) return null
  if (band.min !== null && target < band.min) {
    return `The target (${target}) is below the minimum article words (${band.min}) — every article would violate the band.`
  }
  if (band.max !== null && target > band.max) {
    return `The target (${target}) is above the maximum article words (${band.max}) — every article would violate the band.`
  }
  return null
}

interface Draft {
  /**
   * The numerics are held as STRINGS while the operator types.
   *
   * Parsing on every keystroke destroys a half-typed value: clearing "20" to type "8" passes through
   * "" and "2", and a number-typed state turns those into 0 or 2 and re-renders them into the box.
   * The string is what the input shows; parsing happens once, on submit.
   */
  maxSentenceWords: string
  maxParagraphSentences: string
  maxParagraphWords: string
  forbidBodyQuestions: boolean
  forbidBodyExclamations: boolean
  openingSummaryEnabled: boolean
  openingSummaryBulletCount: string
  openingSummaryMaxWordsPerBullet: string
  researchPosture: 'evergreen' | 'current_news'
  /** §15 U9 — the article word band. Empty string means "this publication states no length". */
  articleMinWords: string
  articleMaxWords: string
  /**
   * ENG-317 R1 — the article-length TARGET, the number the writer is asked to aim at.
   *
   * A string like every numeric above, and an empty box means "this publication states no length" —
   * never a zero and never a house number. There is no house article length and there must not be
   * one: it would be this system inventing the same figure the storyboard used to invent.
   */
  targetArticleWords: string
}

function draftFrom(state: WriterConstraintsState): Draft {
  const values: WriterConstraintValues = state.ok
    ? state.confirmed?.confirmationCoverage === 'complete'
      ? state.confirmed
      : state.confirmed
        ? {
            // Preserve the four decisions that were actually confirmed before the migration. New
            // fields come from the visible suggestion and remain unapproved until this form saves.
            ...state.suggestion,
            maxSentenceWords: state.confirmed.maxSentenceWords,
            maxParagraphSentences: state.confirmed.maxParagraphSentences,
            forbidBodyQuestions: state.confirmed.forbidBodyQuestions,
            forbidBodyExclamations: state.confirmed.forbidBodyExclamations,
          }
        : state.suggestion
    : // Unreachable: the read-failed arm returns before a draft is needed. A neutral value here
      // rather than a throw, because a render-time crash in a card is a lost onboarding page.
      {
        maxSentenceWords: 0,
        maxParagraphSentences: 0,
        maxParagraphWords: 100,
        forbidBodyQuestions: false,
        forbidBodyExclamations: false,
        openingSummaryEnabled: false,
        openingSummaryBulletCount: 3,
        openingSummaryMaxWordsPerBullet: 35,
        researchPosture: 'evergreen',
        articleMinWords: null,
        articleMaxWords: null,
      }
  return {
    maxSentenceWords: String(values.maxSentenceWords),
    maxParagraphSentences: String(values.maxParagraphSentences),
    maxParagraphWords: String(values.maxParagraphWords),
    forbidBodyQuestions: values.forbidBodyQuestions,
    forbidBodyExclamations: values.forbidBodyExclamations,
    openingSummaryEnabled: values.openingSummaryEnabled,
    openingSummaryBulletCount: String(values.openingSummaryBulletCount),
    openingSummaryMaxWordsPerBullet: String(values.openingSummaryMaxWordsPerBullet),
    researchPosture: values.researchPosture,
    // An unset bound stays an EMPTY BOX, never a 0 or a house number. The box is the difference
    // between "this publication states no length" and "this publication caps articles at N", and a
    // number nobody typed would be confirmed as the second.
    articleMinWords: values.articleMinWords === null ? '' : String(values.articleMinWords),
    articleMaxWords: values.articleMaxWords === null ? '' : String(values.articleMaxWords),
    // From the TARGET prop, not from `values`: the target is not part of the confirmation, so it
    // does not travel with the confirmed values or the extraction's suggestion. An absent prop and
    // a null stored value both render an empty box; what tells them apart is the POST, which omits
    // the field entirely when the prop was never supplied.
    targetArticleWords:
      state.ok && state.articleTarget?.stored != null ? String(state.articleTarget.stored) : '',
  }
}

/**
 * What the writer is doing with this lens, as one derived state.
 *
 * `in_force` — the version this card shows IS the promoted one the writer generates from.
 * `other_confirmed` / `other_house` — a DIFFERENT version is promoted, with or without its own
 *   confirmation. Both are ordinary for a live workspace whose lens was re-generated, because
 *   auto-promotion is skipped once a workspace is live.
 * `nothing_promoted` — no version is promoted at all; `prepareRun` refuses rather than falling back.
 * `unknown` — the approved-version read failed. Not collapsed into any of the above.
 */
type WriterStatus = 'unknown' | 'nothing_promoted' | 'in_force' | 'other_confirmed' | 'other_house'

/**
 * The two renderings, keyed by the SAME state so neither can be taught a case the other misses.
 *
 * A `Record<WriterStatus, string>` is the enforcement: add a member to the union and TypeScript
 * fails both tables until both answer it. That is the point — three review rounds in a row added a
 * case to one branch and left its twin asserting something false.
 */
const CONFIRMED_STATUS_COPY: Record<WriterStatus, string> = {
  in_force: "The writer is told these came from this publication's lens.",
  other_confirmed:
    'Not in force yet — the writer generates from the promoted version, using the constraints confirmed against that one. Promoting this version to Definitive is what puts these in effect.',
  other_house:
    'Not in force yet — the writer still generates from the promoted version, on house limits. Promoting this version to Definitive is what puts these in effect.',
  nothing_promoted:
    'Not in force yet — no version of this lens is promoted, so nothing generates from it at all. Promoting this version to Definitive is what puts these in effect.',
  unknown: 'Could not check which version the writer is currently generating from.',
}

/**
 * ENG-317 U3.5 — the target's OWN promotion-state sentence, as a third table.
 *
 * A dedicated entry rather than a branch of the two tables below, and the plan left this call open.
 * Those two are about the CONFIRMATION — which version a person vouched for — and the target is
 * deliberately not part of any confirmation: it is a lens fact that carries no attribution. Wedging
 * a target sentence into either would make one string answer two different questions, which is the
 * exact shape that taught a case to one twin and not the other, three review rounds running.
 *
 * Keyed on the SAME `WriterStatus`, so adding a member still forces all three tables to answer.
 */
const TARGET_STATUS_COPY: Record<WriterStatus, string> = {
  in_force: 'in force now — the writer is asked for this length.',
  // Both "other" cases collapse ON PURPOSE: `applied` carries the promoted version's BAND (KTD4),
  // not its target, so the honest sentence for either is the same one. Naming a promoted target we
  // did not read would be a confident claim backed by evidence about a different row.
  other_confirmed:
    'saved on this draft version; in force after promotion. The writer currently uses whatever length the promoted version states.',
  other_house:
    'saved on this draft version; in force after promotion. The writer currently uses whatever length the promoted version states.',
  nothing_promoted:
    'saved on this draft version; no version of this lens is promoted, so nothing generates from it at all.',
  unknown: 'saved on this version; we could not check which version the writer generates from.',
}

const UNCONFIRMED_STATUS_COPY: Record<WriterStatus, string> = {
  in_force: 'this client runs on house limits',
  other_confirmed:
    'the writer generates from the promoted version, using the constraints confirmed against that one',
  other_house: 'this client runs on house limits',
  nothing_promoted: 'no version of this lens is promoted, so nothing generates from it at all',
  unknown: 'we could not check what the writer generates from',
}

function CardShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <div className="flex items-start gap-3">
        <Ruler className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
        <div className="flex-1 space-y-2">
          <p className="font-display text-sm font-semibold text-foreground">Writing constraints</p>
          {children}
        </div>
      </div>
    </div>
  )
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    })
  } catch {
    return iso
  }
}

export function WriterConstraintsCard({
  workspaceId,
  lensId,
  currentVersionId,
  currentVersionNumber,
  state,
  applied = null,
  startOpen = false,
  canEdit = true,
}: WriterConstraintsCardProps) {
  const router = useRouter()
  const [draft, setDraft] = useState<Draft>(() => draftFrom(state))
  const [editing, setEditing] = useState(startOpen && canEdit)
  const [isSubmitting, setIsSubmitting] = useState(false)
  /**
   * ENG-326 R11 — consent to ARMING the structure checker, separate from consent to the numbers.
   *
   * Only asked for when confirming would newly arm it. Never persisted, never sent to the server:
   * this gates the button, and the server's job is unchanged (KTD6 — `buildConfirmationPatch` sends
   * exactly what it sent before).
   */
  const [armingAcknowledged, setArmingAcknowledged] = useState(false)
  /**
   * ENG-317 R7 / KTD4 — consent to ARMING a word band, separate from the structure tick.
   *
   * Two consequences, two ticks. Folding the band into the structure acknowledgment would put one
   * checkbox in front of two different behaviours, which is how a consent prompt becomes a
   * formality — the ENG-326 lesson pointed at itself.
   */
  const [bandArmingAcknowledged, setBandArmingAcknowledged] = useState(false)
  /**
   * R4 — has the operator touched a band box in THIS sitting?
   *
   * The suggestion must never overwrite or shadow a value someone typed, including one they typed
   * and then cleared. Emptiness alone cannot tell "never filled in" from "just deleted", and only
   * the first of those should be offered a suggestion.
   */
  const [bandTouched, setBandTouched] = useState(false)
  /**
   * The TARGET the server just persisted, held until `router.refresh()` delivers it as a prop.
   *
   * The save response cannot echo it back — the route returns the CONFIRMATION, and the target is
   * deliberately not part of that (it carries no attribution). Without this the card would settle
   * out of edit mode showing the pre-save number, and the provenance line beside it would describe
   * that stale number: the operator saves 250 over a seeded 198 and is told their 198 is derived,
   * for as long as the refetch takes.
   *
   * Version-tagged for the same reason `justConfirmed` is: a response landing after a re-generate
   * is about a version this card no longer shows.
   */
  const [justSavedTarget, setJustSavedTarget] = useState<{
    versionId: string
    value: number | null
  } | null>(null)

  /**
   * The confirmation the SERVER just persisted, held until `router.refresh()` delivers it as a prop.
   *
   * `state` is a server prop and does not update when the write succeeds — it updates when the RSC
   * refetch lands. Without this the card collapsed straight back to "Not confirmed — this client
   * runs on house limits" immediately after the success toast, which reads as the write having
   * failed, and reads that way for exactly as long as the refresh takes.
   *
   * The route already returns the values AS PERSISTED (read back from the row it wrote, not echoed
   * from the request), so this is the server's answer rather than an optimistic guess. It is cleared
   * by the version re-seed above: a new version's confirmation is a different question, and holding
   * the old answer across that boundary is the R4 failure this card exists to avoid.
   */
  const [justConfirmed, setJustConfirmed] = useState<{
    /** The version this write was FOR, captured at submit time. */
    versionId: string
    values: ConfirmedWriterConstraints
  } | null>(null)

  /**
   * RE-SYNC ON VERSION CHANGE.
   *
   * `draft` is seeded from a prop, and a re-generate replaces the version underneath this card
   * without unmounting it — so without this the operator would be looking at the PREVIOUS version's
   * confirmation while the heading named the new one, and confirming would post values chosen
   * against prose that no longer exists. That failure has recurred three times in this component
   * family, which is why it is written as an explicit re-seed rather than left to a `key` the
   * parent has to remember.
   *
   * The set-state-during-render form is React's documented way to adjust state when a prop changes;
   * it re-renders immediately without an extra commit, and it works regardless of how the parent
   * mounts this component.
   */
  const [seededForVersionId, setSeededForVersionId] = useState<string | null>(currentVersionId)
  if (seededForVersionId !== currentVersionId) {
    setSeededForVersionId(currentVersionId)
    setDraft(draftFrom(state))
    setEditing(false)
    setJustConfirmed(null)
    // A tick belongs to the version and the sitting it was given in. Carrying it across a
    // re-generate would arm a checker for prose the operator never saw (ENG-326 R11).
    setArmingAcknowledged(false)
    setBandArmingAcknowledged(false)
    setBandTouched(false)
    setJustSavedTarget(null)
  }

  if (!lensId || !currentVersionId || currentVersionNumber == null) return null

  // The read failed. Say so, and offer NO confirm action: the write is an unconditional UPDATE, so
  // confirming from this state could replace values a person already chose with a regex's guess.
  if (!state.ok) {
    return (
      <CardShell>
        <p className="font-sans text-sm text-amber-700">
          Could not check which writing constraints are confirmed. Reload to try again — confirming
          now could overwrite values that are already set.
        </p>
      </CardShell>
    )
  }

  const { suggestion, suggestedFields } = state

  /**
   * The confirmation to DISPLAY: the server's, unless our own write is newer and still about this
   * version.
   *
   * Two guards, and the local value loses both ties — a local override is a bridge across one
   * refresh, not a second store.
   *
   * VERSION-TAGGED. `handleSubmit` closes over `currentVersionId` at click time, so a response that
   * lands after a re-generate is about a version this card no longer shows. Clearing on the version
   * change is not enough on its own: the in-flight continuation runs AFTER that clear and would
   * resurrect the old values under the new version's name — the cross-version leak R4 exists to
   * prevent, arriving through the fix for the stale-prop bug.
   *
   * SUPERSEDED BY A FRESHER SERVER ANSWER. Held only until the refetch catches up, compared on
   * `confirmedAt`. Without that, another operator's later write to the same version stays invisible
   * behind this operator's own cache for as long as the card is mounted — round 1's stale-prop bug
   * inverted into a stale-local-state bug.
   */
  const pending =
    justConfirmed && justConfirmed.versionId === currentVersionId ? justConfirmed.values : null
  const confirmed =
    pending && (!state.confirmed || state.confirmed.confirmedAt < pending.confirmedAt)
      ? pending
      : state.confirmed

  /** The state as DISPLAYED — what any reset must return to, so Cancel cannot rewind past a write. */
  const effectiveState: WriterConstraintsState = { ...state, confirmed }

  /**
   * `Number`, not `parseInt`. `parseInt('12.5', 10)` is `12`: it stops at the decimal point and
   * hands the validator a whole number, so an operator who typed 12.5 would be shown a success
   * toast for a limit of 12 — a value neither the client nor the operator chose, which is the exact
   * defect confirmation exists to remove. `Number('12.5')` is `12.5`, which the validator's
   * `Number.isInteger` check then refuses, keeping the refusal on the server's definition of
   * plausible rather than on the browser's parse.
   *
   * The empty string maps to NaN rather than `Number('')`'s 0, so a cleared field reports "must be
   * a whole number" instead of a confusing band error about zero.
   */
  const numeric = (raw: string) => (raw.trim() === '' ? Number.NaN : Number(raw))

  const parsed = validateWriterConstraintValues({
    maxSentenceWords: numeric(draft.maxSentenceWords),
    maxParagraphSentences: numeric(draft.maxParagraphSentences),
    maxParagraphWords: numeric(draft.maxParagraphWords),
    forbidBodyQuestions: draft.forbidBodyQuestions,
    forbidBodyExclamations: draft.forbidBodyExclamations,
    openingSummaryEnabled: draft.openingSummaryEnabled,
    openingSummaryBulletCount: numeric(draft.openingSummaryBulletCount),
    openingSummaryMaxWordsPerBullet: numeric(draft.openingSummaryMaxWordsPerBullet),
    researchPosture: draft.researchPosture,
    // An empty box is `null` — no bound — not NaN. `numeric` maps '' to NaN, which the validator
    // correctly refuses, and refusing an untouched optional field would block every confirmation.
    articleMinWords: draft.articleMinWords.trim() === '' ? null : numeric(draft.articleMinWords),
    articleMaxWords: draft.articleMaxWords.trim() === '' ? null : numeric(draft.articleMaxWords),
  })

  /**
   * Where the boxes currently disagree with the client's own §15 (R5).
   *
   * Compared against the DRAFT, not the persisted confirmation, so the notice clears the moment the
   * operator changes the number — a warning that stays up after you have fixed the thing it warned
   * about is the kind nobody reads, which is the failure mode this replaces.
   */
  const statedDisagreements = state.ok && state.statedLimits
    ? guidelineLimitDisagreements(state.statedLimits, {
        maxSentenceWords: numeric(draft.maxSentenceWords),
        maxParagraphWords: numeric(draft.maxParagraphWords),
        maxParagraphSentences: numeric(draft.maxParagraphSentences),
        openingSummaryMaxWordsPerBullet: numeric(draft.openingSummaryMaxWordsPerBullet),
        articleMinWords: draft.articleMinWords.trim() === '' ? null : numeric(draft.articleMinWords),
        articleMaxWords: draft.articleMaxWords.trim() === '' ? null : numeric(draft.articleMaxWords),
      }).filter((d) => Number.isFinite(d.confirmed))
    : []

  /**
   * ENG-326 R11 / KTD6 — does confirming from HERE switch the structure checker on?
   *
   * Read from `applied` (the PROMOTED version's coverage), which is the version the writer actually
   * generates from. `state.confirmed` is about the version this card shows and would answer a
   * different question.
   */
  const armingWouldStart = confirmingWouldArmRequirements(applied)

  // ─── ENG-317: the article-length target ───

  /**
   * Absent means "this page did not thread the target", and the card then leaves the column alone
   * entirely (see the POST body). A mis-threaded prop must never post null over a seeded value.
   */
  const articleTarget = state.articleTarget
  const targetThreaded = articleTarget !== undefined
  const targetParsed = validateTargetArticleWords(draft.targetArticleWords)

  /**
   * The target to DISPLAY: our own just-saved value while it is still newer than the prop.
   *
   * Same bridge as `justConfirmed` above and cleared the same way. The provenance line below is
   * derived from whichever value this resolves to, so the label and the number can never describe
   * different things.
   */
  const pendingTarget =
    justSavedTarget && justSavedTarget.versionId === currentVersionId ? justSavedTarget : null
  /**
   * RELEASED the moment the refetch catches up.
   *
   * A bridge across one refresh, not a second store. `justConfirmed` beside it settles the same
   * question with a `confirmedAt` comparison; the target has no timestamp, so the release condition
   * is the prop simply agreeing with what we wrote. Without it, another operator's later change to
   * the same version stays invisible behind this operator's own cache for as long as the card is
   * mounted — round 1's stale-prop bug inverted into a stale-local-state bug.
   */
  if (pendingTarget && articleTarget && articleTarget.stored === pendingTarget.value) {
    setJustSavedTarget(null)
  }
  const displayedTarget = pendingTarget ? pendingTarget.value : (articleTarget?.stored ?? null)
  const targetSeed = articleTarget?.seed ?? null
  /**
   * R3 — the provenance line renders only while the stored target still equals the recomputed seed.
   *
   * The page computes that equality for the STORED value (KTD3). For a value we have just written
   * and the refetch has not delivered, the same one-line comparison is made here against the same
   * `seed.avgWords`, so the two cannot answer differently — and the label never describes a number
   * that is no longer on screen.
   */
  const targetProvenance =
    targetSeed && (pendingTarget ? pendingTarget.value === targetSeed.avgWords : articleTarget?.derivedFromSeed)
      ? articleTargetProvenanceLabel(targetSeed)
      : null

  /**
   * R4 — the derived band suggestion, offered only into genuinely empty band boxes.
   *
   * Three exclusions, and each is a value somebody chose: a SAVED band, a §15-stated prefill (the
   * client's own written rule, which outranks a number derived from an average), and anything the
   * operator typed this sitting. All three land in the draft fields, so a non-empty box is the
   * common signal — `bandTouched` covers the one case emptiness cannot, a value typed and deleted.
   *
   * Derived from the DRAFT target, not the stored one (KTD3): typing a target and seeing its band
   * appear is what makes this usable in one sitting instead of a save-reload-re-enter loop.
   */
  const bandBoxesEmpty =
    draft.articleMinWords.trim() === '' && draft.articleMaxWords.trim() === ''
  const bandSuggestion =
    bandBoxesEmpty && !bandTouched && targetParsed.ok
      ? suggestedArticleWordBand(targetParsed.value)
      : null

  /** The band the form is about to WRITE — what the arming question is really about. */
  const draftBand = parsed.ok
    ? { min: parsed.values.articleMinWords, max: parsed.values.articleMaxWords }
    : { min: null, max: null }
  const bandArmingWouldStart = confirmingWouldArmArticleBand(applied, draftBand)

  /** R10 — the target and the band contradicting each other. Surfaced, never blocking. */
  const targetBandConflict = targetParsed.ok
    ? targetOutsideBandWarning(targetParsed.value, draftBand)
    : null

  /**
   * The single form-error line (KTD7): the four voice rules' validator, then the target's.
   *
   * Merged rather than rendered twice, so an operator with two problems reads one sentence at a
   * time and the button's disabled reason is never ambiguous.
   */
  const formError = !parsed.ok ? parsed.error : !targetParsed.ok ? targetParsed.error : null
  const canSubmit =
    formError === null
    && !isSubmitting
    && !(armingWouldStart && !armingAcknowledged)
    && !(bandArmingWouldStart && !bandArmingAcknowledged)

  async function handleSubmit() {
    // The arming consent is re-checked here, not only on the button's `disabled`: a disabled button
    // is a UI affordance, and this is the write that arms a checker which can flag a client's work.
    // BOTH ticks, on the same reasoning — a band that holds a client's article back from publishing
    // is exactly as consequential as the structure checker that flags it.
    if (!parsed.ok || !targetParsed.ok || isSubmitting) return
    if (armingWouldStart && !armingAcknowledged) return
    if (bandArmingWouldStart && !bandArmingAcknowledged) return
    setIsSubmitting(true)
    try {
      const res = await fetch(
        `/api/clients/${workspaceId}/master-lens/${lensId}/writer-constraints`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // Exactly the constraint values and the version they belong to. Nothing derived client-side —
          // the timestamp and the confirming user are the server's to decide, and sending a
          // provenance or derived-fields hint would let the browser influence what the block claims.
          body: JSON.stringify({
            version_id: currentVersionId,
            max_sentence_words: parsed.values.maxSentenceWords,
            max_paragraph_sentences: parsed.values.maxParagraphSentences,
            max_paragraph_words: parsed.values.maxParagraphWords,
            forbid_body_questions: parsed.values.forbidBodyQuestions,
            forbid_body_exclamations: parsed.values.forbidBodyExclamations,
            opening_summary_enabled: parsed.values.openingSummaryEnabled,
            opening_summary_bullet_count: parsed.values.openingSummaryBulletCount,
            opening_summary_max_words_per_bullet: parsed.values.openingSummaryMaxWordsPerBullet,
            research_posture: parsed.values.researchPosture,
            article_min_words: parsed.values.articleMinWords,
            article_max_words: parsed.values.articleMaxWords,
            // ENG-317 KTD1 — the target rides the SAME confirm action, and the route writes it
            // outside the attributed patch.
            //
            // Included only when the prop was threaded. Absent means this page never told the card
            // what the stored target is, and posting `null` from that state would clear a seeded
            // value on every unrelated confirm — the failure that made a target-only save path
            // unnecessary in the first place. With the prop present, an empty box IS null: the
            // operator cleared it, which is a real answer meaning "this publication states no
            // length".
            ...(targetThreaded ? { target_article_words: targetParsed.value } : {}),
          }),
          signal: AbortSignal.timeout(60_000),
        },
      )

      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        toast.error(body?.error ?? `Could not save the constraints (${res.status})`)
        return
      }

      // The values AS PERSISTED, so the summary below can show the confirmation immediately instead
      // of reverting to "Not confirmed" until the refetch lands. A body we cannot parse is not an
      // error — the write succeeded — so the card simply waits for `router.refresh()` as before.
      const body = (await res.json().catch(() => ({}))) as {
        constraints?: ConfirmedWriterConstraints
      }
      // Tagged with the version this write was FOR — `currentVersionId` as closed over at click
      // time, not as it may be by the time the response lands.
      if (body?.constraints && currentVersionId) {
        setJustConfirmed({ versionId: currentVersionId, values: body.constraints })
      }

      // The target has no echo in the response (the route returns the confirmation, which the
      // target is deliberately not part of), so the card holds what it POSTED until the refetch
      // lands — otherwise it settles out of edit mode showing the pre-save number with a provenance
      // line describing it.
      if (targetThreaded && currentVersionId) {
        setJustSavedTarget({ versionId: currentVersionId, value: targetParsed.value })
      }

      toast.success('Writing constraints confirmed')
      setEditing(false)
      router.refresh()
    } catch (err) {
      toast.error((err as Error).message || 'Could not save the constraints')
    } finally {
      setIsSubmitting(false)
    }
  }

  const numberField = (
    id: string,
    label: string,
    key: 'maxSentenceWords' | 'maxParagraphSentences' | 'maxParagraphWords' | 'openingSummaryBulletCount' | 'openingSummaryMaxWordsPerBullet' | 'articleMinWords' | 'articleMaxWords' | 'targetArticleWords',
    band: { min: number; max: number },
    /** Optional fields render a blank box for "no bound", never a zero or a house number. */
    optional = false,
    /**
     * ENG-317 R3 — an extra line under the bounds, for something true about THIS field's value.
     *
     * Currently one caller: the target's provenance line. A slot rather than a special-cased branch
     * because the alternative is a second copy of this input markup, and two number inputs that
     * drift is how a field acquires different disabled or bound behaviour by accident.
     */
    helperText: React.ReactNode = null,
    /** Notified on every change, so a caller can tell "never filled in" from "typed and cleared". */
    onEdited?: () => void,
  ) => (
    <div className="space-y-1">
      <label htmlFor={id} className="font-sans text-xs text-muted-foreground">
        {label}
      </label>
      <Input
        id={id}
        type="number"
        inputMode="numeric"
        min={band.min}
        max={band.max}
        value={draft[key]}
        // The raw string, unparsed. See the `Draft` docblock.
        onChange={(e) => {
          onEdited?.()
          setDraft((d) => ({ ...d, [key]: e.target.value }))
        }}
        disabled={isSubmitting || !canEdit}
      />
      <p className="font-sans text-xs text-muted-foreground">
        {band.min}–{band.max}{optional ? ' · leave blank for none' : ''}
      </p>
      {helperText}
    </div>
  )

  const toggleField = (
    id: string,
    label: string,
    key: 'forbidBodyQuestions' | 'forbidBodyExclamations' | 'openingSummaryEnabled',
  ) => (
    <label htmlFor={id} className="flex items-center gap-2 font-sans text-sm text-foreground">
      <input
        id={id}
        type="checkbox"
        checked={draft[key]}
        onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.checked }))}
        disabled={isSubmitting || !canEdit}
        className="h-4 w-4 rounded border-border"
      />
      {label}
    </label>
  )

  /**
   * Is the confirmation the operator is looking at the one the writer actually applies?
   *
   * `true` only on positive evidence that the applied version IS this version. `false` on positive
   * evidence that it is a different one. `null` when we could not find out — never collapsed into
   * either, because "we don't know" and "yes" are exactly the two the provenance claim must not
   * confuse.
   *
   * `justConfirmed` is deliberately not consulted: a write to the current version does not promote
   * it, so a confirmation made moments ago is in force only if the current version was already the
   * approved one — which is precisely what `applied.versionId` reports.
   *
   * Applied confirmation coverage is the SECOND thing the not-in-force branch needs, and getting
   * it wrong is
   * its own false claim. The promoted version may carry a confirmation of its own — an earlier
   * round of this same card — in which case the writer is on THOSE limits, not house limits. Saying
   * "on house limits" there is the same shape of error as claiming provenance that does not exist,
   * just pointing the other way.
   */
  /**
   * WHAT THE WRITER IS ACTUALLY DOING — derived ONCE, for both branches below.
   *
   * This started as a boolean on the confirmed branch. Then applied confirmation coverage had to
   * be handled,
   * and was added to both branches. Then "nothing is promoted at all" had to be handled, and was
   * added to ONE — leaving the unconfirmed branch telling an operator "this client runs on house
   * limits … generation works either way" for a workspace where `prepareRun` actually refuses.
   *
   * Three rounds, the same shape each time: a new case taught to one of two twins. A single derived
   * state is what stops the fourth — adding a case here forces both renderers to answer it, because
   * the union is exhaustive and TypeScript will not let either quietly fall through.
   */
  const writerStatus: WriterStatus =
    applied === null
      ? 'unknown'
      : applied.versionId === null
        ? 'nothing_promoted'
        : applied.versionId === currentVersionId
          ? 'in_force'
          : applied.confirmationCoverage !== null
            ? 'other_confirmed'
            : 'other_house'

  const legacySummary = (values: WriterConstraintsConfirmation) =>
    `${values.maxSentenceWords} words per sentence · ${values.maxParagraphSentences} sentences per paragraph · ` +
    `rhetorical questions ${values.forbidBodyQuestions ? 'forbidden' : 'allowed'} in body · ` +
    `exclamation points ${values.forbidBodyExclamations ? 'forbidden' : 'allowed'} in body`
  const summary = (values: WriterConstraintValues) =>
    `${values.maxSentenceWords} words per sentence · ${values.maxParagraphSentences} sentences per paragraph · ${values.maxParagraphWords} words per paragraph · ` +
    `rhetorical questions ${values.forbidBodyQuestions ? 'forbidden' : 'allowed'} in body · ` +
    `exclamation points ${values.forbidBodyExclamations ? 'forbidden' : 'allowed'} in body`

  return (
    <CardShell>
      {confirmed?.confirmationCoverage === 'legacy' ? (
        <p className="font-sans text-sm text-muted-foreground">
          Confirmed{confirmed.confirmedByName ? ` by ${confirmed.confirmedByName}` : ''} on{' '}
          {formatDate(confirmed.confirmedAt)}, against{' '}
          <strong className="text-foreground">v{confirmed.versionNumber}</strong> — the earlier
          writing limits remain confirmed: {legacySummary(confirmed)}. Article requirements and
          research style need staff review before they are treated as confirmed; their form values
          are suggestions until you save.{' '}
          {CONFIRMED_STATUS_COPY[writerStatus]}
        </p>
      ) : confirmed ? (
        <p className="font-sans text-sm text-muted-foreground">
          Confirmed{confirmed.confirmedByName ? ` by ${confirmed.confirmedByName}` : ''} on{' '}
          {formatDate(confirmed.confirmedAt)}, against{' '}
          <strong className="text-foreground">v{confirmed.versionNumber}</strong> —{' '}
          {summary(confirmed)}.{' '}
          {/*
            The provenance claim, made ONLY when the version the writer reads is the version these
            values are on. Anything else would be the failure this whole feature removes: a
            confident sentence about what the writer was told, backed by evidence about a different
            row. `inForce` is false in the live-workspace re-generate window, and `applied === null`
            when the page could not resolve the approved version at all.
          */}
          {CONFIRMED_STATUS_COPY[writerStatus]}
        </p>
      ) : (
        <p className="font-sans text-sm text-muted-foreground">
          {/*
            The SAME five states as the confirmed branch, read off the SAME derivation. Both false
            claims this branch used to make came from answering the question separately: it said
            "house limits" when the promoted version had its own confirmation, and again when
            nothing was promoted at all — where generation does not fall back, it refuses.
          */}
          Not confirmed — {UNCONFIRMED_STATUS_COPY[writerStatus]} ({summary(suggestion)} is only a
          suggestion).
          {/*
            "Generation works either way" is true of every state EXCEPT the one where nothing is
            promoted, in which case generation does not run at all — and this card is not the reason.
          */}
          {writerStatus === 'nothing_promoted'
            ? ' Confirming is optional and the workspace does not wait on it.'
            : ' Optional: the workspace does not wait on it, and generation works either way.'}
          {suggestedFields.length > 0
            ? ' The values below were read out of the lens automatically and are often wrong — check each one.'
            : ' Nothing could be read out of the lens, so the values below are house defaults.'}
        </p>
      )}

      {/*
        ENG-317 — the target, always visible, with its own promotion-state sentence.

        Rendered from `displayedTarget`, which is our just-saved value until the refetch lands: the
        card must never settle out of edit mode showing the pre-save number, and the provenance line
        is derived from the same value so the two cannot describe different things.
      */}
      {targetThreaded ? (
        <p className="font-sans text-sm text-muted-foreground">
          {displayedTarget === null ? (
            <>No target article length — the writer is asked for no length.</>
          ) : (
            <>
              Target article length:{' '}
              <strong className="text-foreground">{displayedTarget} words</strong> —{' '}
              {TARGET_STATUS_COPY[writerStatus]}
              {targetProvenance ? ` (${targetProvenance})` : ''}
            </>
          )}
        </p>
      ) : null}

      {editing && canEdit ? (
        <div className="space-y-3 pt-1">
          <div className="grid gap-3 sm:grid-cols-2">
            {numberField(
              'writer-max-sentence-words',
              'Max words per sentence',
              'maxSentenceWords',
              PLAUSIBLE_SENTENCE_WORDS,
            )}
            {numberField(
              'writer-max-paragraph-words',
              'Maximum words per paragraph',
              'maxParagraphWords',
              PLAUSIBLE_PARAGRAPH_WORDS,
            )}
            {numberField(
              'writer-max-paragraph-sentences',
              'Max sentences per paragraph',
              'maxParagraphSentences',
              PLAUSIBLE_PARAGRAPH_SENTENCES,
            )}
          </div>
          <div className="space-y-1.5">
            {toggleField(
              'writer-forbid-questions',
              'Forbid rhetorical questions in body text',
              'forbidBodyQuestions',
            )}
            {toggleField(
              'writer-forbid-exclamations',
              'Forbid exclamation points in body text',
              'forbidBodyExclamations',
            )}
            {toggleField(
              'writer-opening-summary-enabled',
              'Require opening summary',
              'openingSummaryEnabled',
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {numberField(
              'writer-opening-summary-bullet-count',
              'Opening-summary bullets',
              'openingSummaryBulletCount',
              { min: 3, max: 3 },
            )}
            {numberField(
              'writer-opening-summary-max-words',
              'Maximum words per summary bullet',
              'openingSummaryMaxWordsPerBullet',
              PLAUSIBLE_OPENING_SUMMARY_WORDS,
            )}
          </div>
          {/*
            ENG-317 R1 — the TARGET, the number the writer is asked to aim at.
            Rendered only when the page threaded the prop: without it the card cannot tell a null
            stored value from a value it was never told about, and offering a box for the second
            would post a clear over a seeded number.
          */}
          {targetThreaded ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {numberField(
                'writer-target-article-words',
                'Target article words',
                'targetArticleWords',
                PLAUSIBLE_ARTICLE_WORDS,
                true,
                <>
                  {targetProvenance ? (
                    <p className="font-sans text-xs text-muted-foreground">{targetProvenance}</p>
                  ) : null}
                  {/*
                    The SEED offered back into an empty box (U3.1). A workspace regenerated before
                    R9 landed lost its seeded target, and the authoritative number is one click away
                    rather than a database query — applied by the operator, never auto-saved.
                  */}
                  {draft.targetArticleWords.trim() === '' && targetSeed ? (
                    <button
                      type="button"
                      onClick={() =>
                        setDraft((d) => ({ ...d, targetArticleWords: String(targetSeed.avgWords) }))
                      }
                      disabled={isSubmitting}
                      className="font-sans text-xs text-foreground underline underline-offset-2"
                    >
                      Use {targetSeed.avgWords} ({articleTargetProvenanceLabel(targetSeed)})
                    </button>
                  ) : null}
                </>,
              )}
            </div>
          ) : null}

          {/*
            §15 U9 — the article word band. Optional on BOTH bounds: a publication that states no
            length confirms none, and `validateArticleLength` then checks nothing. A house default
            here would refuse a client's article on a cap they never agreed to.
          */}
          <div className="grid gap-3 sm:grid-cols-2">
            {numberField(
              'writer-article-min-words',
              'Minimum article words',
              'articleMinWords',
              PLAUSIBLE_ARTICLE_WORDS,
              true,
              null,
              () => setBandTouched(true),
            )}
            {numberField(
              'writer-article-max-words',
              'Maximum article words',
              'articleMaxWords',
              PLAUSIBLE_ARTICLE_WORDS,
              true,
              null,
              () => setBandTouched(true),
            )}
          </div>

          {/*
            R4/R5/R6 — the DERIVED band suggestion.

            Visually distinct from a saved value (the dashed-border precedent from
            `EditorialGuidelineFieldControl`) and inert until clicked: nothing is written, and an
            unapplied suggestion is never posted. KTD2 is the reason it lives outside the draft —
            the form posts the band fields unconditionally, so a prefilled suggestion would be
            written by any unrelated confirm, as a band nobody chose.
          */}
          {bandSuggestion ? (
            <div className="rounded-md border border-dashed border-amber-400 bg-amber-50/60 p-3">
              <p className="font-sans text-xs text-amber-900">
                No word band is set for this client. Suggested from the target:{' '}
                <strong>
                  {bandSuggestion.min}–{bandSuggestion.max} words
                </strong>{' '}
                (±15%, rounded to the nearest 25).
              </p>
              <button
                type="button"
                onClick={() => {
                  setBandTouched(true)
                  setDraft((d) => ({
                    ...d,
                    articleMinWords: String(bandSuggestion.min),
                    articleMaxWords: String(bandSuggestion.max),
                  }))
                }}
                disabled={isSubmitting}
                className="mt-1.5 font-sans text-xs font-semibold text-amber-900 underline underline-offset-2"
              >
                Use this band
              </button>
            </div>
          ) : null}

          {/* R10 — the two numbers contradicting each other. Never blocks the save. */}
          {targetBandConflict ? (
            <p className="font-sans text-xs text-amber-700">{targetBandConflict}</p>
          ) : null}

          {/*
            R5 / F3 — the client's own §15 disagreeing with what is currently in these boxes.
            SURFACED, never resolved: the operator confirms one value while looking at what the
            client wrote. Daman Markets' 20-vs-25 word sentence cap sat live and unnoticed for
            weeks, which is why a warning nobody reads was rejected as the fix.
          */}
          {statedDisagreements.length > 0 ? (
            <div className="rounded-md border border-amber-300 bg-amber-50 p-3">
              <p className="font-sans text-xs font-semibold text-amber-900">
                This client&rsquo;s §15 states different numbers
              </p>
              <ul className="mt-1.5 space-y-1.5">
                {statedDisagreements.map((d) => (
                  <li key={d.field} className="font-sans text-xs text-amber-900">
                    <span className="font-semibold">{d.label}:</span> their guideline says{' '}
                    {d.stated}, this card has {d.confirmed}.
                    <span className="mt-0.5 block italic text-amber-800">&ldquo;{d.line}&rdquo;</span>
                  </li>
                ))}
              </ul>
              <p className="mt-1.5 font-sans text-xs text-amber-800">
                Nothing is changed for you. Set the value you want and confirm.
              </p>
            </div>
          ) : null}

          <div className="space-y-1">
            <label htmlFor="writer-research-posture" className="font-sans text-xs text-muted-foreground">
              Default research style
            </label>
            <select
              id="writer-research-posture"
              value={draft.researchPosture}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  researchPosture: e.target.value as 'evergreen' | 'current_news',
                }))
              }
              disabled={isSubmitting}
              className="h-9 w-full rounded-md border border-input bg-background px-3 font-sans text-sm text-foreground"
            >
              <option value="evergreen">Evergreen explainer</option>
              <option value="current_news">Current news</option>
            </select>
          </div>

          {formError ? (
            <p className="font-sans text-sm text-amber-700">{formError}</p>
          ) : null}

          {/*
            ENG-326 R10, R12 — WHAT CONFIRMING STARTS DOING, before it is done.
            Shown always, whether or not the client is already armed: an operator changing numbers on
            a live client is entitled to know what the numbers do. Plain consequences, no mechanics —
            "a piece that cannot be repaired is saved and flagged" is the sentence that matters,
            because it is the one nobody could have guessed from a form full of numbers.
          */}
          <div className="rounded-md border border-border bg-muted/40 p-3">
            <p className="font-sans text-xs font-semibold text-foreground">
              What these rules do once confirmed
            </p>
            <ul className="mt-1.5 list-disc space-y-1 pl-4 font-sans text-xs text-muted-foreground">
              <li>
                Every future article for this client is checked against the paragraph length, the
                opening summary, the number of summary bullets, and the words per bullet.
              </li>
              <li>
                A piece that breaks one gets one automatic fix attempt. If the fix would change any
                fact, the piece is saved as written and flagged for a human to read — nothing is
                thrown away.
              </li>
              {/*
                R7 — the claim that used to close the bullet above ("and nothing is blocked from
                publishing") was removed, not softened. It is a blanket statement about the whole
                card, and a confirmed word band makes it false: once the length check runs, a piece
                outside the band is held back. The two claims must never render together, so the
                absolute one is gone and the band's consequence is stated where the band is armed.
              */}
            </ul>
          </div>

          {/*
            R11 — the separate tick, shown only when confirming would NEWLY arm the checker.
            Re-confirming an already-armed client does not ask again: the behaviour is already on, so
            a second tick would train people to click through the one that matters. KTD6: the
            predicate reads `applied.confirmationCoverage`, because a legacy confirmation is non-null
            and NOT armed — that was Daman's exact state.
          */}
          {armingWouldStart ? (
            <label className="flex cursor-pointer items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3">
              <input
                type="checkbox"
                checked={armingAcknowledged}
                onChange={(e) => setArmingAcknowledged(e.target.checked)}
                disabled={isSubmitting}
                className="mt-0.5 h-4 w-4 shrink-0"
              />
              <span className="font-sans text-xs text-amber-900">
                I understand these rules will start being checked on every article for this client.
                This client is not being checked today.
              </span>
            </label>
          ) : null}

          {/*
            ENG-317 R7 / KTD4 — the SECOND tick, for the word band.

            Its own predicate and its own box, deliberately stacked below the structure one rather
            than merged: they arm different behaviours, and both can fire in the same sitting for
            exactly the clients the operator sweep targets. Stacked, each consequence is read on its
            own; merged, one tick would cover two things nobody read separately.

            Shown only when the PROMOTED version — the one generation judges against — holds no
            band and this form is about to write one. Re-confirming an already-banded client does
            not ask again, on the same reasoning as the structure tick.
          */}
          {bandArmingWouldStart ? (
            <label className="flex cursor-pointer items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3">
              <input
                type="checkbox"
                checked={bandArmingAcknowledged}
                onChange={(e) => setBandArmingAcknowledged(e.target.checked)}
                disabled={isSubmitting}
                className="mt-0.5 h-4 w-4 shrink-0"
              />
              <span className="font-sans text-xs text-amber-900">
                I understand I am setting this client&rsquo;s first word band. {BAND_ARMING_CONSEQUENCE}
              </span>
            </label>
          ) : null}

          <p className="font-sans text-xs text-muted-foreground">
            Confirming records these against v{currentVersionNumber}. Editing the lens later creates
            a new version, which starts unconfirmed.
          </p>

          <div className="flex gap-2">
            <Button onClick={handleSubmit} disabled={!canSubmit}>
              {isSubmitting ? 'Saving…' : 'Confirm constraints'}
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                // From what the card DISPLAYS, not from the raw prop. Straight after a confirm the
                // prop is still pre-refresh, so resetting from it would rewind the form past the
                // operator's own write and back to the regex's suggestion — and a second save from
                // there overwrites a real confirmation with a guess.
                setDraft(draftFrom(effectiveState))
                setEditing(false)
                setArmingAcknowledged(false)
                setBandArmingAcknowledged(false)
                setBandTouched(false)
              }}
              disabled={isSubmitting}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : canEdit ? (
        <button
          type="button"
          onClick={() => {
            // A server refresh can advance legacy → complete without changing the version id.
            // Seed when editing starts so a newer confirmation cannot be overwritten by stale
            // suggested fields. This button is absent during an active edit, so typed work stays.
            setDraft(draftFrom(effectiveState))
            setEditing(true)
            // Fresh consent per sitting (R11): a tick left over from an abandoned edit must never
            // arm a checker in the next one.
            setArmingAcknowledged(false)
            setBandArmingAcknowledged(false)
            setBandTouched(false)
          }}
          className="pt-1 font-sans text-sm text-foreground underline underline-offset-4 transition-colors hover:text-muted-foreground"
        >
          {confirmed?.confirmationCoverage === 'legacy'
            ? 'Review new requirements'
            : confirmed
              ? 'Change these constraints'
              : 'Review and confirm constraints'}
        </button>
      ) : null}
    </CardShell>
  )
}
