'use client'

import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { GuideRenderer } from '@/components/handbook/GuideRenderer'
import {
  MASTER_LENS_SECTIONS,
  MasterLensCards,
  lensSectionAnchorId,
} from '@/components/clients/MasterLensCards'
import { LensReviewCard } from '@/components/clients/LensReviewCard'
import { RailList, ScreenFrame } from '@/components/workspace/brand/BrandScreen'
import type { BrandBookData } from '@/lib/clients/brand-book'
import type { LensReviewGateState } from '@/lib/clients/lens-review-open-findings'

/**
 * ENG-481 — the Voice screen: the voice guide, its editor, and the review offered after an edit.
 *
 * This is where ENG-477's "No — fix their voice" lands, straight off a screen-share where the
 * client has just read their first article and disagreed with it. It shows the voice guide and
 * nothing else — no rulebook, no limits, no learned rules in the way.
 *
 * ─── The rail ───
 *
 * The guide is nine sections long. The rail lists them (the same list the editor renders, so the
 * two cannot disagree) and jumps to each; the column beside it is 720px so a section reads as a
 * page, not a banner.
 *
 * ─── A live edit is a held draft (round 2) ───
 *
 * Andre, after editing a live client's voice and watching the rules change before he had run the
 * review: *"if I have not done the Lens review, then nothing should change."* So on a live
 * workspace a save is stored as a DRAFT: the editor shows it, the writer keeps the previous
 * version, the rules stay as they are. The rail says so, and offers the two ways out — run the
 * review (applying or clearing it promotes the draft and rebuilds the rules), or apply without
 * one. The second is deliberate and named: it posts the version it rendered against, so a draft
 * someone else saved a minute ago cannot be sent to the writer under this person's name.
 *
 * ─── Editing here is the only place editing happens ───
 *
 * R22: no post-live adjustment ever requires the onboarding page. `MasterLensCards` and
 * `LensReviewCard` are the SAME components `OnboardingVoiceGuide` mounts.
 */

export interface VoiceScreenProps {
  workspaceId: string
  live: boolean
  /** Staff see the editor; a non-staff owner sees the same document, read-only. */
  canEdit: boolean
  masterLens: BrandBookData['masterLens']
  /** Where the lens review stands for the current version. Null when there is no guide. */
  reviewGate: LensReviewGateState | null
}

export function VoiceScreen({ workspaceId, live, canEdit, masterLens, reviewGate }: VoiceScreenProps) {
  const router = useRouter()
  const [editedThisSession, setEditedThisSession] = useState(false)
  const reviewRef = useRef<HTMLDivElement>(null)

  if (!masterLens) {
    return (
      <p className="max-w-[720px] rounded-lg border border-dashed border-border px-4 py-6 text-center font-sans text-sm text-muted-foreground">
        There is no voice guide yet. It is built from the interview during onboarding.
      </p>
    )
  }

  const heldDraft = live && !masterLens.isDefinitive
  // A held draft is worth a review whether or not THIS session edited it: the last session may
  // have saved and walked away.
  const reviewRevealed = editedThisSession || heldDraft

  return (
    <ScreenFrame
      rail={
        <>
          <RailList
            heading="In this guide"
            items={MASTER_LENS_SECTIONS.map((s) => ({
              href: `#${lensSectionAnchorId(s.id)}`,
              label: s.label,
            }))}
          />
          {heldDraft ? (
            <DraftBlock
              workspaceId={workspaceId}
              versionId={masterLens.versionId}
              versionNumber={masterLens.versionNumber}
              writerVersionNumber={masterLens.definitiveVersionNumber}
              reviewGate={reviewGate}
              canEdit={canEdit}
              onRunReview={() => {
                setEditedThisSession(true)
                reviewRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
              }}
              onApplied={() => router.refresh()}
            />
          ) : (
            <p className="px-3 font-sans type-micro text-muted-foreground">
              Version {masterLens.versionNumber}
              {masterLens.isDefinitive ? ' · the writer uses this' : ' · saved'}
            </p>
          )}
        </>
      }
    >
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

      {canEdit && (
        <p className="font-sans text-xs text-muted-foreground">
          {live
            ? 'Saving a section here stores a draft. The writer and the rules keep the current version until the review is applied, or you apply without one.'
            : 'Saving a section here rebuilds the rules underneath it. Nothing reaches the writer until this client goes live.'}
        </p>
      )}

      {canEdit && (
        <div ref={reviewRef} className="scroll-mt-24">
          <LensReviewCard
            workspaceId={workspaceId}
            revealed={reviewRevealed}
            onApplied={() => router.refresh()}
          />
        </div>
      )}
    </ScreenFrame>
  )
}

/**
 * The rail's draft block: what is held, what the writer is still on, and the two ways out.
 *
 * "Apply without review" confirms inline (no browser dialog), names the version, and is disabled
 * while a review is running — applying mid-run would promote text the run is about to comment on.
 */
function DraftBlock({
  workspaceId,
  versionId,
  versionNumber,
  writerVersionNumber,
  reviewGate,
  canEdit,
  onRunReview,
  onApplied,
}: {
  workspaceId: string
  versionId: string
  versionNumber: number
  writerVersionNumber: number | null
  reviewGate: LensReviewGateState | null
  canEdit: boolean
  onRunReview: () => void
  onApplied: () => void
}) {
  const [confirming, setConfirming] = useState(false)
  const [applying, setApplying] = useState(false)
  const running = reviewGate === 'running'

  async function applyWithoutReview() {
    setApplying(true)
    try {
      const res = await fetch(`/api/clients/${workspaceId}/voice-guide/settle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ skipReview: true, versionId }),
      })
      const body = (await res.json().catch(() => ({}))) as { error?: string; status?: string; detail?: string }
      if (!res.ok) {
        throw new Error(
          body.error === 'stale'
            ? 'The voice guide changed since this page loaded. Reload and read it again.'
            : body.detail || body.error || 'Could not apply the draft.',
        )
      }
      toast.success(`Version ${versionNumber} is live. The rules are being rebuilt from it.`)
      setConfirming(false)
      onApplied()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not apply the draft.')
    } finally {
      setApplying(false)
    }
  }

  return (
    <div
      role="status"
      data-testid="voice-draft-block"
      className="space-y-2.5 rounded-md border border-warning/30 bg-warning/[0.08] p-3 font-sans text-xs text-warning"
    >
      <p className="font-semibold">Draft, not live</p>
      <p>
        Version {versionNumber} is saved but not in use.
        {writerVersionNumber !== null
          ? ` The writer and the rules keep version ${writerVersionNumber}`
          : ' The writer and the rules keep the previous version'}
        {running ? ' while the review runs.' : ' until this is reviewed.'}
      </p>
      {canEdit && (
        <div className="space-y-1.5">
          <Button size="sm" className="w-full" onClick={onRunReview} disabled={running}>
            {running ? 'Review in progress' : 'Run the review'}
          </Button>
          {confirming ? (
            <div className="space-y-1.5 rounded border border-warning/30 bg-white/60 p-2">
              <p>Send version {versionNumber} to the writer now, without a review? The rules rebuild from it.</p>
              <div className="flex gap-1.5">
                <Button size="sm" variant="outline" className="flex-1" onClick={applyWithoutReview} disabled={applying}>
                  {applying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Apply now'}
                </Button>
                <Button size="sm" variant="ghost" className="flex-1" onClick={() => setConfirming(false)} disabled={applying}>
                  Keep the draft
                </Button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirming(true)}
              disabled={running}
              className="w-full text-center type-micro underline underline-offset-2 disabled:opacity-50"
            >
              Apply without review
            </button>
          )}
        </div>
      )}
    </div>
  )
}
