'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowRight, Loader2, Lock } from 'lucide-react'

import { MasterLensCards } from '@/components/clients/MasterLensCards'
import { LensReviewCard } from '@/components/clients/LensReviewCard'
import { LensVersionHistoryList } from '@/components/clients/LensVersionHistoryList'
import { CHAPTER_BODY_CLASS, ChapterHeader } from '@/components/mission-control/journey-chrome'
import { chapterHref } from '@/lib/clients/onboarding-step-param'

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
 * `deriveChapters` holds the way forward shut until its findings are cleared.
 *
 * ─── Leaving this screen is what SETTLES the guide ───
 *
 * Andre, fourth run-through: *"Where in the house lens screen do we mark the house lens as
 * definitive? For me, something would become definitive once it passes the lens review."*
 *
 * So this screen owns its own way forward rather than using the frame's Next: the button settles
 * the guide (`POST …/voice-guide/settle`) and only then moves on. Nothing goes live here — that is
 * screen 7's button, three screens later. The two acts were fused before, which is why screens 5
 * and 6 kept telling the operator to "mark it Definitive first" with no way to do it.
 *
 * The gate itself is not decided here. `canAdvance` arrives from `deriveChapters`, and the route
 * re-checks the same predicate at the write — the screen's copy is a courtesy, the route's is
 * the rule.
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
  /** From `deriveChapters` — false while a review has findings nobody has decided on. */
  canAdvance: boolean
  /** Why not, in the operator's language. Null when the way forward is open. */
  blockedReason: string | null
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
  canAdvance,
  blockedReason,
}: OnboardingVoiceGuideProps) {
  const router = useRouter()
  const [editedThisSession, setEditedThisSession] = useState(false)
  const [settling, setSettling] = useState(false)
  const [settleError, setSettleError] = useState<string | null>(null)
  /**
   * Whether the operator has said yes to changing a document that is already settled.
   *
   * Andre chose this over both alternatives: an edit that silently un-settles the guide, and one
   * that leaves it settled while its text changes underneath. *"Warn me that I'm changing a settled
   * document"* — then behave exactly as the first edit did, review and all.
   *
   * Session-only by design. Coming back to this screen asks again, because the warning is about
   * this act, not about this operator.
   */
  const [editUnlocked, setEditUnlocked] = useState(false)

  const compiling = !lensId || !versionId || versionNumber === null
  const locked = isDefinitive && !editUnlocked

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

  async function settleAndContinue() {
    setSettling(true)
    setSettleError(null)
    try {
      const res = await fetch(`/api/clients/${workspaceId}/voice-guide/settle`, { method: 'POST' })
      const body = (await res.json().catch(() => ({}))) as { error?: string; status?: string }

      if (!res.ok) {
        // Named states get their own sentence, because each wants a different act from the operator.
        setSettleError(
          body.error === 'open_findings'
            ? 'The review still has findings nobody has decided on. Clear those first.'
            : body.status === 'no_am'
              ? 'Nobody is named as this client’s account manager, and the system will not settle a voice guide without one.'
              : body.status === 'stale'
                ? 'The voice guide changed while you were reading it. Refresh the page and try again.'
                : 'The voice guide could not be settled. Try again in a moment.',
        )
        return
      }

      router.push(chapterHref('guideline'))
    } catch {
      setSettleError('The voice guide could not be settled — the request did not complete.')
    } finally {
      setSettling(false)
    }
  }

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

      {locked && (
        <div
          className="border border-editorial-rule bg-white px-5 py-4"
          data-testid="voice-guide-settled-notice"
        >
          <p className="flex items-center gap-2 font-sans text-sm font-semibold text-editorial-ink">
            <Lock className="h-4 w-4 text-editorial-rust" aria-hidden="true" />
            This voice guide is settled.
          </p>
          <p className="mt-1.5 font-sans text-sm text-editorial-muted">
            It has passed its review, and everything written for {workspaceName} is built from it.
            Changing it now raises a fresh review that has to be cleared before you can move on.
          </p>
          <button
            type="button"
            onClick={() => setEditUnlocked(true)}
            className="mt-3 font-sans text-sm font-semibold text-editorial-rust underline underline-offset-4 hover:text-editorial-rust-hover"
          >
            Change it anyway
          </button>
        </div>
      )}

      {/*
        `inert` rather than a disabled copy of the cards: it takes the whole subtree out of reach of
        the mouse, the keyboard and a screen reader at once, so there is no path to an editor the
        notice above says is closed. React 19 passes it through as the real attribute.
      */}
      <div inert={locked || undefined} className={locked ? 'opacity-60' : undefined}>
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
      </div>

      <LensReviewCard
        workspaceId={workspaceId}
        revealed={editedThisSession}
        onApplied={() => router.refresh()}
      />

      <LensVersionHistoryList workspaceId={workspaceId} lensType="master" />

      <div className="border-t border-editorial-rule pt-6">
        {settleError && (
          <p
            className="mb-3 font-sans text-sm text-editorial-rust"
            role="alert"
            data-testid="voice-guide-settle-error"
          >
            {settleError}
          </p>
        )}

        {!canAdvance && blockedReason && (
          <p className="mb-3 font-sans text-sm text-editorial-muted">{blockedReason}</p>
        )}

        <button
          type="button"
          onClick={settleAndContinue}
          disabled={!canAdvance || settling}
          className="inline-flex items-center gap-2 bg-editorial-rust px-5 py-2.5 font-sans text-sm font-semibold text-white hover:bg-editorial-rust-hover disabled:cursor-not-allowed disabled:bg-editorial-rule disabled:text-editorial-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-editorial-rust"
          data-testid="voice-guide-settle"
        >
          {settling ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Settling their voice guide…
            </>
          ) : (
            <>
              This is right — go to guideline
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </>
          )}
        </button>

        <p className="mt-2.5 font-sans text-sm text-editorial-muted">
          This settles their voice guide. {workspaceName} does not go live until the last screen.
        </p>
      </div>
    </div>
  )
}
