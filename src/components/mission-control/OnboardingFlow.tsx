'use client'

import Link from 'next/link'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { OnboardingBasicsStep } from './OnboardingBasicsStep'
import { WriterInputsPanel } from '@/components/clients/WriterInputsPanel'
import { LensReviewCard } from '@/components/clients/LensReviewCard'
import { PipelineStepper, type PipelineStepperProps } from '@/components/clients/PipelineStepper'
import { EditorialGuidelineStep } from '@/components/clients/EditorialGuidelineStep'
import { BrandSources } from '@/components/workspace/BrandSources'
import { GuidelineRefreshControl } from '@/components/clients/GuidelineRefreshControl'
import {
  ClientConfirmationCard,
  type ClientConfirmationState,
} from '@/components/clients/ClientConfirmationCard'
import {
  WriterConstraintsCard,
  type WriterConstraintsState,
} from '@/components/clients/WriterConstraintsCard'
import {
  WorkspaceCompletionBanner,
  type WorkspaceCompletionState,
} from '@/components/clients/WorkspaceCompletionBanner'
import { Lock } from 'lucide-react'
import { WORKSPACE_LOCKED_REFUSAL, UNLOCK_RULE } from '@/lib/clients/onboarding-copy'
import { RulesReviewNotice } from '@/components/clients/RulesReviewNotice'
import type { AppliedWriterConstraints } from '@/lib/clients/lens-writer-constraints'
import type { RulesReviewState } from '@/lib/clients/rules-review-state'

/**
 * O4 — the client onboarding flow, hosted at `/mission-control/onboard/[workspaceId]`.
 *
 * A guided, resumable sequence whose single deliverable is a verified, APPROVED editorial
 * guideline (Decision 5). It re-mounts the existing pipeline (`PipelineStepper` — a move, not a
 * rebuild) as the visible spine, with the two onboarding-only prerequisites stacked above it:
 *
 *   1. Basics        — content language + regulated flag.
 *   2. Sources       — IG / YouTube / site ingest → visual identity (reuses BrandSources).
 *   3. Master Lens   — samples → interview → master lens (PipelineStepper's three steps).
 *   4. Deep research — staff-triggered multi-source pass (inserted by O5).
 *
 * Plus ONE unnumbered section between 3 and 4: the Editorial Guideline. R36 took it out of the
 * numbered sequence because under KD13 it is optional post-launch configuration a client may never
 * approve — numbered, it made every finished client read as permanently unfinished.
 *
 * U9a moved the hard gate: PROMOTING the Master Lens to Definitive is what flips the workspace to
 * `onboarded` and opens its full surface (R15). Approving the guideline no longer does — it is
 * optional configuration that switches on the agent's brand document and the per-masthead anti-slop
 * check (R21, R29, KD13).
 */

export interface OnboardingFlowProps {
  /**
   * True when the operator was BOUNCED here off a locked workspace (`?locked=master_lens`, appended
   * by the `/w/[workspaceId]` layout and the `/dashboard/clients/[workspaceId]` redirect). Renders
   * the one-line explanation notice below the header. The copy is the CANONICAL pair from
   * `onboarding-copy.ts` — never a hand-written causal claim here (R29; the scan in
   * `unlock-gate-moves-to-lens.test.ts` polices exactly that).
   */
  showLockedNotice?: boolean
  /** ENG-316 (R2) — the client's current guideline draft is not approved, so the agent runs
   *  without it. Server-derived on every page load from the SILENT classifier (KTD1/KTD4), never
   *  inferred here: this component cannot see the guideline's approval state. */
  /**
   * ENG-421 U4 (R15, R16) — the review state of the rulebook and the writing limits.
   *
   * Replaces the `guidelineNeverApproved` boolean. A boolean could only say "reviewed / not", which
   * under U3 is "not" for every actively-maintained client forever; the four-way state is what
   * distinguishes "nobody has ever checked" from "rebuilt since it was last checked".
   */
  rulesReview?: RulesReviewState | null
  workspaceName: string
  basics: {
    workspaceId: string
    initialContentLanguage: string | null
    /** ENG-404 — the language MENU; null for a workspace whose language was never set. */
    initialContentLanguages: string[] | null
    /** ENG-404 R16 — the client website, moved up from the Sources step. */
    initialWebsiteUrl: string | null
    initialRegulated: boolean
    initialJurisdiction: string | null
    initialRegulator: string | null
  }
  /**
   * Everything `PipelineStepper` needs EXCEPT the promotion callback, which this component supplies
   * because it owns the ENG-122 latch. The server page keeps supplying `masterLensDefinitiveSet` as
   * server truth; this component OR's the latch into it before passing it down, so the page never
   * has to know about a piece of client-side optimistic state it cannot meaningfully produce.
   */
  pipeline: Omit<PipelineStepperProps, 'onOptimisticDefinitive'>
  /**
   * U9a / R32 — derived on the server, never from a promotion response. See
   * `WorkspaceCompletionBanner` for why the response-threaded version does not work.
   */
  completion: {
    state: WorkspaceCompletionState
    lensId: string | null
    currentVersionId: string | null
    liveSince: string | null
    liveBy: string | null
  }
  /**
   * R35 — the client's confirmation of the current master lens.
   *
   * `state` is the read's THREE-way result, not `ClientConfirmation | null`: a failed read must not
   * render as "none recorded", because the record action's write is an unconditional UPDATE.
   */
  clientConfirmation: {
    state: ClientConfirmationState
    currentVersionNumber: number | null
  }
  /**
   * R1/R2 — the four writing constraints an operator confirmed for the current master version.
   *
   * Same three-way shape and the same reason: a failed read must not render as "not confirmed"
   * beside an action whose write is an unconditional UPDATE. It never gates anything (R3) — a
   * client with nothing confirmed generates on house defaults.
   */
  writerConstraints: {
    state: WriterConstraintsState
    currentVersionNumber: number | null
    /**
     * The master lens's own id, from the same read that produced the version. Deliberately NOT
     * `completion.lensId`, which comes from the denormalised `workspace.lens_id` pointer: a version
     * id and a lens id resolved by two different reads are a pair that can disagree.
     */
    lensId: string | null
    /**
     * Which version the WRITER will generate from, and whether that version carries a confirmation.
     * `null` when the page could not resolve it — the card then makes no claim either way.
     */
    applied: AppliedWriterConstraints | null
  }
}

function OnboardingSection({
  index,
  title,
  description,
  children,
}: {
  index: number
  title: string
  description: string
  children: React.ReactNode
}) {
  return (
    <section className="space-y-4">
      <div className="flex items-baseline gap-3">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border font-mono text-xs text-muted-foreground">
          {index}
        </span>
        <div>
          <h3 className="font-display text-base font-semibold text-foreground">{title}</h3>
          <p className="font-sans text-sm text-muted-foreground">{description}</p>
        </div>
      </div>
      <div className="pl-9">{children}</div>
    </section>
  )
}

export function OnboardingFlow({
  showLockedNotice = false,
  rulesReview = null,
  workspaceName,
  basics,
  pipeline,
  completion,
  clientConfirmation,
  writerConstraints,
}: OnboardingFlowProps) {
  const router = useRouter()

  /**
   * The ENG-122 optimistic-Definitive latch, lifted here by R36.
   *
   * It used to live inside `PipelineStepper`, which was fine while that component rendered BOTH
   * consumers — the master step and the guideline step. R36 moves the guideline out, so the state
   * had to rise to their nearest common parent. Keeping a second copy in either child would give
   * them separate beliefs about the same promotion, which is the drift ENG-122 already paid for.
   *
   * It exists because the Definitive promotion commits server-side before the route answers, while
   * `masterLensDefinitiveSet` is a server prop that does not update until the RSC refetch lands.
   * Without the latch the operator promotes and the guideline below still reads "locked".
   *
   * It clears only on POSITIVE evidence that a DIFFERENT version is now current — never on absence.
   * Both escape hatches are lag rather than staleness we may ignore:
   *   - `masterLens == null`: the window after a chained generation, before the server reports the
   *     version just promoted.
   *   - `propVersionIdAtPromotion`: the master step's local state can LEAD the props (re-generate,
   *     then promote before the refetch). Seeing that same old id return is the lag we already knew
   *     about, not supersession.
   */
  const [optimisticDefinitive, setOptimisticDefinitive] = useState<{
    promotedVersionId: string
    propVersionIdAtPromotion: string | null
  } | null>(null)

  /**
   * The ONE place definitive-ness is decided. Both consumers read this same value: the guideline
   * section below directly, and the master card via `PipelineStepper`'s `masterLensDefinitiveSet`
   * prop. Neither re-derives it — a second copy of this rule would let the two surfaces disagree
   * about one promotion, which is the drift the lift above exists to prevent.
   */
  const definitiveSet =
    pipeline.masterLensDefinitiveSet ||
    (optimisticDefinitive !== null &&
      (pipeline.masterLens == null ||
        pipeline.masterLens.versionId === optimisticDefinitive.promotedVersionId ||
        pipeline.masterLens.versionId === optimisticDefinitive.propVersionIdAtPromotion))
  return (
    <div className="mx-auto max-w-4xl space-y-8">
      <div className="space-y-2">
        <Link
          href="/mission-control"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          Mission Control
        </Link>
        <div>
          <h1 className="font-display text-2xl font-bold text-foreground">
            Onboarding {workspaceName}
          </h1>
          <p className="mt-1 font-sans text-sm text-muted-foreground">
            Build this client&apos;s Master Lens. It goes live automatically the moment the lens
            reaches Definitive — no approval step in between.
          </p>
        </div>
        {/* Why the operator landed here, when they were bounced off the locked workspace. Static
            by design — it explains a redirect that just happened, and it disappears with the param
            on the next ordinary visit. Canonical copy only (R29). */}
        {showLockedNotice && (
          <div
            role="status"
            className="flex items-start gap-2 rounded-lg border border-border bg-muted/30 px-4 py-3"
          >
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <p className="font-sans text-sm text-muted-foreground">
              {WORKSPACE_LOCKED_REFUSAL} {UNLOCK_RULE}
            </p>
          </div>
        )}
        {/* ENG-421 U4 (R15, R16) — above the fold, on the page where the review action lives. */}
        {rulesReview && <RulesReviewNotice state={rulesReview} />}
      </div>

      <OnboardingSection
        index={1}
        title="Basics"
        description="The languages the agent writes in, the client's website, and whether this client is regulated."
      >
        <OnboardingBasicsStep {...basics} />
      </OnboardingSection>

      <OnboardingSection
        index={2}
        title="Sources"
        description="Scrape the client's own social channels — Instagram, YouTube — for their real voice and imagery. Their website lives in Basics."
      >
        <BrandSources workspaceId={basics.workspaceId} />
      </OnboardingSection>

      <WorkspaceCompletionBanner
        state={completion.state}
        workspaceId={basics.workspaceId}
        lensId={completion.lensId}
        currentVersionId={completion.currentVersionId}
        liveSince={completion.liveSince}
        liveBy={completion.liveBy}
        constraintsApplied={writerConstraints.applied}
      />

      <ClientConfirmationCard
        workspaceId={basics.workspaceId}
        lensId={completion.lensId}
        currentVersionId={completion.currentVersionId}
        currentVersionNumber={clientConfirmation.currentVersionNumber}
        state={clientConfirmation.state}
        isLive={completion.state === 'live'}
      />

      {/* U15 · R45 — the banner's go-live follow-up and the roster's nudge both link here.
          `scroll-mt` keeps the card clear of the viewport edge when the anchor lands. */}
      <div id="writer-constraints" className="scroll-mt-8">
        <WriterConstraintsCard
          workspaceId={basics.workspaceId}
          lensId={writerConstraints.lensId}
          currentVersionId={completion.currentVersionId}
          currentVersionNumber={writerConstraints.currentVersionNumber}
          state={writerConstraints.state}
          applied={writerConstraints.applied}
        />
        {/* The card renders nothing without a CURRENT version — but the roster's nudge can still
            land here in the saver's stranding window (a promoted version exists, no current row).
            An anchor that scrolls to blank space reads as a broken link, so that one state gets an
            honest line instead. Narrow on purpose: a promoted version must EXIST (else this is a
            lens-less workspace where the surrounding steps already explain everything). */}
        {completion.currentVersionId === null && writerConstraints.applied?.versionId != null && (
          <p className="font-sans text-sm text-muted-foreground">
            Writing constraints cannot be reviewed right now: this lens has a promoted version but
            no current draft. Re-generate the Master Lens below, then confirm the constraints
            against it.
          </p>
        )}
      </div>

      <OnboardingSection
        index={3}
        title="Build the Master Lens"
        description="Paste writing samples, run the interview, then generate the Master Lens. Promoting it to Definitive is what takes the workspace live — these three steps are all that onboarding requires."
      >
        <PipelineStepper
          {...pipeline}
          masterLensDefinitiveSet={definitiveSet}
          onOptimisticDefinitive={setOptimisticDefinitive}
        />
      </OnboardingSection>

      {/*
        R36 / KD13 — the Editorial Guideline sits OUTSIDE the numbered steps.
        It is optional post-launch configuration, not a step of onboarding: the workspace is already
        live by the time anyone gets here, and a client may never approve one. Numbering it made every
        finished client read as permanently unfinished, which is the whole complaint KD13 records.
        Rendered here rather than in `PipelineStepper` so the three required steps can all show
        complete, and so the optimistic-Definitive latch has one owner across both consumers.
      */}
      <section className="space-y-4 border-t border-border pt-8">
        <div>
          <h3 className="font-display text-base font-semibold text-foreground">
            Editorial Guideline
          </h3>
          <p className="font-sans text-sm text-muted-foreground">
            Optional, and not part of onboarding. Approving it switches on the agent&apos;s brand
            document and the per-masthead anti-slop check. You can add it at any time.
          </p>
        </div>
        <EditorialGuidelineStep
          workspaceId={pipeline.workspaceId}
          currentGuidelineVersion={pipeline.currentGuidelineVersion}
          guidelineVersions={pipeline.guidelineVersions}
          masterLensDefinitiveSet={definitiveSet}
          masterLensDefinitiveAt={pipeline.masterLensDefinitiveAt}
          sampleInputsUpdatedAt={pipeline.sampleInputsUpdatedAt}
          currentUserId={pipeline.currentUserId}
          currentUserDisplayName={pipeline.currentUserDisplayName}
        />
      </section>

      <OnboardingSection
        index={4}
        title="Deep research (optional)"
        description="Run this AFTER the guideline exists — it sweeps the live web to enrich §17 competitors with cited, needs-validation findings, then flags the guideline for a quick re-approval."
      >
        <GuidelineRefreshControl workspaceId={basics.workspaceId} onCompleted={() => router.refresh()} />
      </OnboardingSection>

      {/*
        ENG-404 U7 (R9, R11) — OUTSIDE the numbered steps, for the same reason the Editorial
        Guideline is: this is not a step of onboarding. It is the standing answer to "did my edit
        reach the writer?", and it is most useful long after a client is live — an operator who
        edits a guideline on day 90 needs it more than one who is setting the client up on day 1.
      */}
      <section className="space-y-3">
        <div>
          <h2 className="font-display text-base font-semibold text-foreground">
            What the writer reads
          </h2>
          <p className="font-sans text-sm text-muted-foreground">
            Every standing input feeding this client&apos;s generated content, and whether your
            latest saves are actually live.
          </p>
        </div>
        <WriterInputsPanel workspaceId={basics.workspaceId} />
      </section>

      {/*
        ENG-404 U13 — the lens review, directly under "what the writer reads".

        The two answer adjacent questions and are most useful together: the panel says WHETHER the
        Lens is reaching the writer, and this says whether the Lens is worth reaching them. Both
        stay valuable long after onboarding, which is why neither sits inside the numbered setup
        steps above.
      */}
      <section className="space-y-3">
        <div>
          <h2 className="font-display text-base font-semibold text-foreground">
            Is the Lens any good?
          </h2>
          <p className="font-sans text-sm text-muted-foreground">
            Where this client&apos;s Master Lens contradicts itself, disagrees with their own
            writing, or is too vague for a writer to follow.
          </p>
        </div>
        <LensReviewCard workspaceId={basics.workspaceId} />
      </section>
    </div>
  )
}
