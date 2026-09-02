'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'

import { GuideRenderer } from '@/components/handbook/GuideRenderer'
import { MasterLensCards } from '@/components/clients/MasterLensCards'
import { LensReviewCard } from '@/components/clients/LensReviewCard'
import type { BrandBookData } from '@/lib/clients/brand-book'

/**
 * ENG-481 — the Voice screen: the voice guide, its editor, and the review offered after an edit.
 *
 * This is where ENG-477's "No — fix their voice" lands, straight off a screen-share where the
 * client has just read their first article and disagreed with it. It shows the voice guide and
 * nothing else — no rulebook, no limits, no learned rules in the way.
 *
 * ─── Editing here is the only place editing happens ───
 *
 * R22: no post-live adjustment ever requires the onboarding page. `MasterLensCards` and
 * `LensReviewCard` are the SAME components `OnboardingVoiceGuide` mounts, and behave the same way:
 * the review is offered only after a human edits (`editedThisSession`), here as there. A live
 * client whose Brand Setup showed a permanent review invitation while onboarding did not would be
 * the old bug with a smaller audience.
 *
 * Version history left this screen for Agent Config: a record of what the guide used to say is a
 * staff tool, and the editor above it is what someone comes here for.
 */

export interface VoiceScreenProps {
  workspaceId: string
  live: boolean
  /** Staff see the editor; a non-staff owner sees the same document, read-only. */
  canEdit: boolean
  masterLens: BrandBookData['masterLens']
}

export function VoiceScreen({ workspaceId, live, canEdit, masterLens }: VoiceScreenProps) {
  const router = useRouter()
  const [editedThisSession, setEditedThisSession] = useState(false)

  if (!masterLens) {
    return (
      <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center font-sans text-sm text-muted-foreground">
        There is no voice guide yet. It is built from the interview during onboarding.
      </p>
    )
  }

  return (
    <div className="space-y-6">
      {canEdit ? (
        <MasterLensCards
          workspaceId={workspaceId}
          lensId={masterLens.lensId}
          initialMd={masterLens.markdown}
          initialVersion={masterLens.versionNumber}
          isDefinitive={masterLens.isDefinitive}
          onSaved={() => {
            setEditedThisSession(true)
            router.refresh()
          }}
        />
      ) : (
        <div className="rounded-lg border border-border bg-card p-4" data-testid="voice-readonly">
          <GuideRenderer markdown={masterLens.markdown} />
        </div>
      )}

      {/* R24: a lens save on a live workspace goes live ON SAVE — the workflow promotes the saved
          version, rebuilds the rules from it, and runs the review. There is no separate promote
          step to forget. */}
      <p className="font-sans text-xs text-muted-foreground">
        {live
          ? 'Saving a section here reaches the writer straight away, and rebuilds the rules underneath it.'
          : 'Saving a section here rebuilds the rules underneath it. Nothing reaches the writer until this client goes live.'}
      </p>

      <LensReviewCard
        workspaceId={workspaceId}
        revealed={editedThisSession}
        onApplied={() => router.refresh()}
      />
    </div>
  )
}
