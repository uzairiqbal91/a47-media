'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'

import { MasterLensCards } from '@/components/clients/MasterLensCards'
import { LensReviewCard } from '@/components/clients/LensReviewCard'
import { LensVersionHistoryList } from '@/components/clients/LensVersionHistoryList'
import { CHAPTER_BODY_CLASS, ChapterHeader } from '@/components/mission-control/journey-chrome'

/**
 * ENG-477 screen 4 — their voice guide.
 *
 * ─── The compiling state is the point of this screen existing ───
 *
 * From the second run-through: *"I expect that it will advance automatically to a page where the
 * master lens is being compiled. There were nothing."* Submitting the transcript now lands you
 * here immediately, and this screen says it is working until it is not. The previous flow had no
 * screen for the one step that takes the longest, so the operator was left on a cleared textarea
 * with no evidence anything had happened — and could type into it and submit a second time.
 *
 * ─── Read it and move on, or edit it and clear the review ───
 *
 * Andre: *"This page can be edited if they choose Edit. If they don't choose to edit and simply go
 * Next with it, then the editorial guideline would be generated. If the user chooses to edit any
 * part here within the house lens, then the lens review section would come up."*
 *
 * A freshly generated guide has already been checked for contradictions during generation
 * (`master-lens-coherence.ts`), so an untouched one needs no review and shows none. Editing is what
 * introduces text nothing has checked — so editing is what summons the review, and
 * `deriveChapters` holds Next shut until its findings are cleared.
 *
 * This component does not enforce that gate; it renders the work. The gate lives with the other
 * gates, in one place, because two things deciding when a screen may be left is how they disagree.
 */

export interface OnboardingVoiceGuideProps {
  workspaceId: string
  workspaceName: string
  /** Null while the guide is still being compiled from the transcript. */
  lensId: string | null
  versionId: string | null
  versionNumber: number | null
  markdown: string | null
  isDefinitive: boolean
}

/** How often to look for the finished guide while it compiles. Matches the board's cadence. */
const POLL_MS = 8_000

export function OnboardingVoiceGuide({
  workspaceId,
  workspaceName,
  lensId,
  versionId,
  versionNumber,
  markdown,
  isDefinitive,
}: OnboardingVoiceGuideProps) {
  const router = useRouter()
  const [editedThisSession, setEditedThisSession] = useState(false)

  const compiling = !lensId || !versionId || versionNumber === null

  /**
   * While it compiles, ask the server for a fresh render.
   *
   * The guide arrives as a server-rendered prop, so nothing on this screen can produce it —
   * `router.refresh()` is the only way it appears without the operator pressing F5. That was the
   * defect: the previous flow left them refreshing by hand to discover work had finished.
   */
  useEffect(() => {
    if (!compiling) return
    const id = setInterval(() => router.refresh(), POLL_MS)
    return () => clearInterval(id)
  }, [compiling, router])

  if (compiling) {
    return (
      <div className={CHAPTER_BODY_CLASS}>
        <ChapterHeader
          kicker="Their voice guide"
          title={`Building ${workspaceName}'s voice guide.`}
          lede="Combining the interview with their own writing. This takes about a minute — you can leave this open."
        />
        <p
          className="flex items-center gap-2.5 font-sans text-sm text-editorial-muted"
          aria-live="polite"
          data-testid="voice-guide-compiling"
        >
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          <span>Compiling from the transcript and their samples…</span>
        </p>
      </div>
    )
  }

  return (
    <div className={CHAPTER_BODY_CLASS}>
      <ChapterHeader
        kicker="Their voice guide"
        title={`This is how ${workspaceName} sounds.`}
        lede="Everything they publish is written in this. Read it over — edit it only if something is wrong."
      />

      <MasterLensCards
        workspaceId={workspaceId}
        lensId={lensId}
        initialMd={markdown ?? ''}
        initialVersion={versionNumber}
        isDefinitive={isDefinitive}
        onSaved={() => {
          // Editing is what summons the review: this guide now contains text nothing has checked.
          setEditedThisSession(true)
          router.refresh()
        }}
      />

      <LensReviewCard
        workspaceId={workspaceId}
        revealed={editedThisSession}
        onApplied={() => router.refresh()}
      />

      <LensVersionHistoryList workspaceId={workspaceId} lensType="master" />
    </div>
  )
}
