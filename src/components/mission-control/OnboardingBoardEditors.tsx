'use client'

import { useRouter } from 'next/navigation'

import { MasterLensCards } from '@/components/clients/MasterLensCards'
import {
  ClientConfirmationCard,
  type ClientConfirmationState,
} from '@/components/clients/ClientConfirmationCard'
import { LensReviewCard } from '@/components/clients/LensReviewCard'
import { LensVersionHistoryList } from '@/components/clients/LensVersionHistoryList'
import { WriterConstraintsCard } from '@/components/clients/WriterConstraintsCard'
import { WriterInputsPanel } from '@/components/clients/WriterInputsPanel'
import { RulesReviewNotice } from '@/components/clients/RulesReviewNotice'
import { GuidelineRefreshControl } from '@/components/clients/GuidelineRefreshControl'
import { WorkspaceBrandGuideline } from '@/components/workspace/WorkspaceBrandGuideline'
import type { RulesReviewState } from '@/lib/clients/rules-review-state'
import type { AppliedWriterConstraints } from '@/lib/clients/lens-writer-constraints'
import type { EditorialGuidelineVersion } from '@/types/database'

/**
 * ENG-421 U10 — the editors the build board's rows carry.
 *
 * ─── Why they live on the board at all ───
 *
 * R12 makes the Master Lens editable per-section and R13 puts its review beside it "on both
 * surfaces". After go-live that surface is the Brand Book. Before go-live there is no Brand Book to
 * reach: `/w/[id]` bounces a locked workspace straight back to onboarding. So the same editors
 * mount here, under the row they belong to.
 *
 * They are the SAME components, imported — not a second implementation. `OnboardingFlow`, which
 * this replaces, was a parallel arrangement of most of them, and the two surfaces drifted: the
 * ENG-122 optimistic-Definitive latch existed entirely because two places believed different
 * things about one promotion.
 *
 * ─── Two exports, not one ───
 *
 * The board mounts them under different ROWS, and a row only shows its editor once it has
 * something to edit. One combined component would have to be rendered somewhere neutral, which is
 * how a board becomes a long scroll again.
 */

export interface OnboardingLensEditorsProps {
  workspaceId: string
  lensId: string
  versionId: string
  versionNumber: number
  markdown: string
  isDefinitive: boolean
  /**
   * The card's own state union, not the raw row.
   *
   * It carries a read-FAILED arm as well as a confirmation, and collapsing that to `null` would
   * make "we could not check" render as "nobody has confirmed" — a claim about the client rather
   * than about our read.
   */
  clientConfirmation: ClientConfirmationState
  live: boolean
}

export function OnboardingLensEditors({
  workspaceId,
  lensId,
  versionId,
  versionNumber,
  markdown,
  isDefinitive,
  clientConfirmation,
  live,
}: OnboardingLensEditorsProps) {
  const router = useRouter()

  return (
    <div className="space-y-4">
      <MasterLensCards
        workspaceId={workspaceId}
        lensId={lensId}
        initialMd={markdown}
        initialVersion={versionNumber}
        isDefinitive={isDefinitive}
        onSaved={() => router.refresh()}
      />

      {/* R14/R13 — what a save sets off. Said plainly, because the operator is about to trigger a
          60-90 second rebuild and a frontier-model review by editing one paragraph. */}
      <p className="font-sans text-xs text-muted-foreground">
        Saving a section rebuilds this client&apos;s rules from it, and runs a review of the voice.
        Both happen in the background — you can keep working.
      </p>

      <ClientConfirmationCard
        workspaceId={workspaceId}
        lensId={lensId}
        currentVersionId={versionId}
        currentVersionNumber={versionNumber}
        state={clientConfirmation}
        isLive={live}
      />

      <LensReviewCard workspaceId={workspaceId} onApplied={() => router.refresh()} />

      {/* The same history the Brand Book's Voice chapter carries — an operator editing the voice
          during onboarding has the same reason to see what it said before. */}
      <LensVersionHistoryList workspaceId={workspaceId} lensType="master" />
    </div>
  )
}

export interface OnboardingRulesEditorsProps {
  workspaceId: string
  rulesReview: RulesReviewState
  guidelineVersion: EditorialGuidelineVersion | null
  currentUserDisplayName: string
  lensId: string | null
  currentVersionId: string | null
  currentVersionNumber: number | null
  writerConstraints: unknown
  applied: AppliedWriterConstraints | null
}

export function OnboardingRulesEditors({
  workspaceId,
  rulesReview,
  guidelineVersion,
  currentUserDisplayName,
  lensId,
  currentVersionId,
  currentVersionNumber,
  writerConstraints,
  applied,
}: OnboardingRulesEditorsProps) {
  const router = useRouter()

  return (
    <div className="space-y-4">
      {/* The notice renders WITHOUT the writing-limits half here: the constraints card is directly
          below, and saying the same thing twice within one screenful teaches people to skim both.
          The Brand Book, where the card sits further down its chapter, shows both. */}
      <RulesReviewNotice state={rulesReview} includeWritingRules={false} />

      <GuidelineRefreshControl workspaceId={workspaceId} onCompleted={() => router.refresh()} />

      <WorkspaceBrandGuideline
        workspaceId={workspaceId}
        currentGuidelineVersion={guidelineVersion}
        canApprove
        currentUserDisplayName={currentUserDisplayName}
        onboardingStatus="onboarding"
      />

      {/* The anchor lives on BOTH surfaces: the roster's nudge points here while a client is still
          onboarding, and at the Brand Book's Rules chapter once they are live. */}
      <div id="writer-constraints" className="scroll-mt-24">
        <WriterConstraintsCard
          workspaceId={workspaceId}
          lensId={lensId}
          currentVersionId={currentVersionId}
          currentVersionNumber={currentVersionNumber}
          state={writerConstraints as never}
          applied={applied}
        />
      </div>

      {/* R20 — "what the writer reads", during onboarding as well as after it. */}
      <WriterInputsPanel workspaceId={workspaceId} />
    </div>
  )
}
