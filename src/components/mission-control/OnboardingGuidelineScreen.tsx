'use client'

import { useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'

import { RulesReviewNotice } from '@/components/clients/RulesReviewNotice'
import { WorkspaceBrandGuideline } from '@/components/workspace/WorkspaceBrandGuideline'
import { WriterConstraintsCard } from '@/components/clients/WriterConstraintsCard'
import { WriterInputsPanel } from '@/components/clients/WriterInputsPanel'
import { GuidelineCoherenceGate } from '@/components/mission-control/GuidelineCoherenceGate'
import {
  CHAPTER_BODY_CLASS,
  ChapterHeader,
  JourneySection,
} from '@/components/mission-control/journey-chrome'
import type { RulesReviewState } from '@/lib/clients/rules-review-state'
import type { AppliedWriterConstraints } from '@/lib/clients/lens-writer-constraints'
import type { EditorialGuidelineVersion } from '@/types/database'

/**
 * ENG-477 screen 5 — their editorial rules, and the limits the writer works inside.
 *
 * ─── The writing limits are ON this screen, not buried under it ───
 *
 * Andre, from the second run-through: *"The important part here is the writing constraints. It's
 * all the way at the bottom here, which I have to review and confirm. These writing constraints
 * should be like a prerequisite."* And then: *"I would say the writing constraints are on the same
 * page as the editorial guideline, and writing constraints are part of the editorial guideline
 * itself."*
 *
 * So they are a named section of this screen, and `deriveChapters` will not release it until they
 * are confirmed. They were previously the last thing on a long page, below every editor, which is
 * how something the writer obeys on every article became the thing nobody scrolled to.
 *
 * ─── Saving is checked against the voice guide, and a conflict refuses ───
 *
 * `GuidelineCoherenceGate` runs before the save lands. Both documents reach the writer and the
 * writer cannot arbitrate between them, so a conflict does not produce an error — it produces
 * articles that are subtly wrong in a way nobody can point at.
 *
 * ─── No manual rebuild button ───
 *
 * "Refresh these rules" is gone from onboarding. Reaching this screen is what generates the
 * guideline, and the button's only contribution during a real run was an error telling the operator
 * to do something the flow had already done.
 */

export interface OnboardingGuidelineScreenProps {
  workspaceId: string
  workspaceName: string
  rulesReview: RulesReviewState
  guidelineVersion: EditorialGuidelineVersion | null
  currentUserDisplayName: string
  lensId: string | null
  currentVersionId: string | null
  currentVersionNumber: number | null
  writerConstraints: unknown
  applied: AppliedWriterConstraints | null
  /**
   * Whether a person has confirmed the writing limits on the current version.
   *
   * Passed down rather than inferred from `applied` — see the call site — and it is the same value
   * `deriveChapters` gates this screen on, so the card and the gate agree by construction.
   */
  constraintsConfirmed: boolean
}

export function OnboardingGuidelineScreen({
  workspaceId,
  workspaceName,
  rulesReview,
  guidelineVersion,
  currentUserDisplayName,
  lensId,
  currentVersionId,
  currentVersionNumber,
  writerConstraints,
  applied,
  constraintsConfirmed,
}: OnboardingGuidelineScreenProps) {
  const router = useRouter()

  // Written from the voice guide the moment that screen is finished with. Until the version row
  // exists there is nothing to edit, and saying so beats an empty editor.
  if (!guidelineVersion) {
    return (
      <div className={CHAPTER_BODY_CLASS}>
        <ChapterHeader
          kicker="Their rules"
          title={`Writing ${workspaceName}'s editorial rules.`}
          lede="Built from their voice guide, their interview and their own writing. About a minute."
        />
        <p
          className="flex items-center gap-2.5 font-sans text-sm text-editorial-muted"
          aria-live="polite"
          data-testid="guideline-compiling"
        >
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          <span>Writing their rules…</span>
        </p>
      </div>
    )
  }

  return (
    <div className={CHAPTER_BODY_CLASS}>
      <ChapterHeader
        kicker="Their rules"
        title={`What ${workspaceName}'s writer must and must not do.`}
        lede="Built from their voice guide. Change anything that is wrong — it is checked against that guide before it saves."
      />

      {/* Without the writing-limits half: the card is a named section directly below, and saying
          the same thing twice within one screenful teaches people to skim both. */}
      <RulesReviewNotice state={rulesReview} includeWritingRules={false} />

      <WorkspaceBrandGuideline
        workspaceId={workspaceId}
        currentGuidelineVersion={guidelineVersion}
        canApprove
        currentUserDisplayName={currentUserDisplayName}
        onboardingStatus="onboarding"
      />

      {/*
        The check that stands between these rules and the voice guide.
        `guidelineText` is the STORED prose: the editor above saves its own sections, so by the time
        an operator reaches this control the text to check is what the server holds.
      */}
      <GuidelineCoherenceGate
        workspaceId={workspaceId}
        guidelineText={guidelineProseOf(guidelineVersion)}
        onCleared={() => router.refresh()}
      />

      {/* The anchor lives on BOTH surfaces: the roster's nudge points here while a client is still
          onboarding, and at the Brand Book's Rules chapter once they are live. */}
      <div id="writer-constraints" className="scroll-mt-24">
        <JourneySection
          title="Their writing limits"
          hint="Sentence and paragraph lengths, article length, and what the writer may never do. Confirm these before moving on — the writer obeys them on every article."
        >
          <WriterConstraintsCard
            workspaceId={workspaceId}
            lensId={lensId}
            currentVersionId={currentVersionId}
            currentVersionNumber={currentVersionNumber}
            state={writerConstraints as never}
            applied={applied}
            // ENG-477 — open and pre-filled, because confirming these IS this step. Only while
            // nothing is confirmed yet: once it is, the card is a record to read, and reopening the
            // form on every visit would invite an accidental re-save of a settled attestation.
            //
            // The flag comes from the page, which computes it once for the chapter gate as well —
            // so the form cannot be open on a screen whose gate believes the click already
            // happened. It is NOT `!applied`: a non-null `applied` only means the approved-version
            // read succeeded, which is true long before anyone confirms anything.
            startOpen={!constraintsConfirmed}
          />
        </JourneySection>
      </div>

      {/* R20 — "what the writer reads", during onboarding as well as after it. */}
      <WriterInputsPanel workspaceId={workspaceId} />
    </div>
  )
}

/**
 * The guideline as plain prose, for the coherence check to read.
 *
 * Tolerant on purpose: the payload is jsonb and has held more than one shape. An unreadable one
 * yields an empty string, which the check treats as "nothing to compare" rather than as a conflict —
 * refusing a save because we could not read one side would block the screen on our own bug.
 */
function guidelineProseOf(version: EditorialGuidelineVersion | null): string {
  const payload = (version as { payload?: unknown } | null)?.payload
  if (!payload || typeof payload !== 'object') return ''
  try {
    return JSON.stringify(payload)
  } catch {
    return ''
  }
}
