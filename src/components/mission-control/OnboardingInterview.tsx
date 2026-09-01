'use client'

import { useCallback, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'

import { InterviewQuestionsCard } from '@/components/mission-control/InterviewQuestionsCard'
import { OnboardingTranscriptStep } from '@/components/mission-control/OnboardingTranscriptStep'
import { CHAPTER_BODY_CLASS, ChapterHeader } from '@/components/mission-control/journey-chrome'
import { chapterHref } from '@/lib/clients/onboarding-step-param'

/**
 * ENG-477 screen 3 — the interview.
 *
 * Questions to take to the call, then the transcript that comes back from it. Andre's flow:
 * *"the interview questions should be generated, and there's this transcript box down there where
 * the user could put in the interview transcript."*
 *
 * ─── Submitting carries you forward ───
 *
 * The click navigates to the voice-guide screen, which shows the guide being compiled. That is the
 * whole fix for the worst moment of the second run-through: the operator clicked, the box cleared,
 * and nothing else happened — so they could type into it again and submit a second transcript for
 * a client whose guide was already building.
 *
 * ─── And it does not come back ───
 *
 * Once a voice guide exists, the box is gone. Returning to this screen shows what the transcript
 * produced and a link forward, not a second chance to submit — replacing a transcript is a
 * deliberate act that belongs where the voice guide is, not an accident available to anyone who
 * presses Back.
 *
 * ─── The questions arrive here too, and that has to be visible ───
 *
 * Andre, fourth run-through: *"it says 'no questions yet' and 'still being written'... no spinners
 * whatsoever, so I don't know if anything is even loading."* Refreshing by hand made them appear.
 *
 * Two faults, one cause. The questions are written by the same background chain that reads the
 * samples, so they land AFTER this screen first renders — and this screen only polled while a
 * transcript was being read. With no transcript in yet, nothing here ever asked the server again,
 * so the empty state was permanent until the operator pressed F5, and it never said it was waiting
 * for anything.
 *
 * Now the wait is a first-class state: it polls whenever something it renders is still being made,
 * and it says so with the same spinner the other screens use.
 */

/** How often to look for the finished voice guide. Matches the other long-run surfaces. */
const POLL_MS = 8_000

export interface OnboardingInterviewProps {
  workspaceId: string
  workspaceName: string
  questionSections: Array<{ section: string; questions: string[] }>
  interviewId: string | null
  initialAnswers: Record<string, string>
  /** Once this is true the transcript has already done its job. */
  hasVoiceGuide: boolean
  /**
   * The transcript has been read and the voice guide is being built from it.
   *
   * Derived on the SERVER — the interview has captured answers and no master lens exists yet — so
   * it survives a refresh. From the third run-through: *"I refresh the page and nothing happens...
   * Even after we refresh this page here, the reading and transcript progress should still be
   * reading and in progress."* Local state could not do that; it died with the page.
   */
  building: boolean
}

export function OnboardingInterview({
  workspaceId,
  workspaceName,
  questionSections,
  interviewId,
  initialAnswers,
  hasVoiceGuide,
  building,
}: OnboardingInterviewProps) {
  const router = useRouter()

  /**
   * The questions are still being written.
   *
   * Server-derived, like `building`: it is the absence of a question set, not a flag this component
   * sets when it starts something. Nothing here starts the generation — the chain that reads their
   * samples does — so a local "loading" flag would be a guess about someone else's work, and would
   * die on a refresh, which is exactly how the previous version lost the fact that it was waiting.
   *
   * Not shown once a voice guide exists: by then the interview is behind us, and an empty question
   * set is history rather than something to wait for.
   */
  const questionsPending = questionSections.length === 0 && !hasVoiceGuide

  const advance = useCallback(() => {
    router.push(chapterHref('voice'))
  }, [router])

  /**
   * While it builds: poll, and LEAVE the moment the guide exists.
   *
   * Two reported defects in one. *"It still stays on the interview page, when it should
   * automatically advance to the voice guide page"* — the navigation only ever fired from the click
   * handler, so an operator who refreshed, or whose click landed before the guide did, was stranded
   * here with no way forward but the rail.
   */
  useEffect(() => {
    if (hasVoiceGuide) {
      router.push(chapterHref('voice'))
      return
    }
    // Poll while ANYTHING this screen renders is still being made — the questions above as well as
    // the guide below. Keying it on `building` alone is what left the questions permanently absent
    // for an operator who had not pasted a transcript yet.
    if (!building && !questionsPending) return
    const id = setInterval(() => router.refresh(), POLL_MS)
    return () => clearInterval(id)
  }, [hasVoiceGuide, building, questionsPending, router])

  return (
    <div className={CHAPTER_BODY_CLASS}>
      <ChapterHeader
        kicker="The interview"
        title={
          hasVoiceGuide ? `You have interviewed ${workspaceName}.` : `Interview ${workspaceName}.`
        }
        lede={
          hasVoiceGuide
            ? 'Their transcript has been read and their voice guide built from it.'
            : 'Take these questions to the call. Afterwards, paste the transcript below and it builds their voice guide.'
        }
      />

      {questionsPending ? (
        <div data-testid="interview-questions-pending">
          <p
            className="flex items-center gap-2.5 font-sans text-sm text-editorial-ink"
            aria-live="polite"
          >
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>Writing the questions to ask {workspaceName}…</span>
          </p>
          <p className="mt-2 font-sans text-sm text-editorial-muted">
            They come from what we read in their writing, so they arrive a few seconds after it.
            This page picks them up on its own.
          </p>
        </div>
      ) : (
        <InterviewQuestionsCard sections={questionSections} clientName={workspaceName} />
      )}

      {/*
        Three states, and the middle one is the fix.
        Once a transcript is in, nothing on this screen can be clicked. Reported: *"I could click
        the 'Reading the transcript' button... By right, if a transcript has been pasted in already,
        we should not be able to change it. We should not be able to click anything here at all
        until the house lens is generated."*
      */}
      {hasVoiceGuide ? (
        <p
          className="border-t border-editorial-rule pt-6 font-sans text-sm text-editorial-muted"
          data-testid="transcript-already-used"
        >
          Their transcript has been read. Taking you to their voice guide…
        </p>
      ) : building ? (
        <div className="border-t border-editorial-rule pt-6" data-testid="transcript-building">
          <p
            className="flex items-center gap-2.5 font-sans text-sm text-editorial-ink"
            aria-live="polite"
          >
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>Reading the transcript and building their voice guide…</span>
          </p>
          <p className="mt-2 font-sans text-sm text-editorial-muted">
            About a minute. This carries on if you close the tab, and this page moves on by itself
            when it is ready.
          </p>
        </div>
      ) : (
        <div className="border-t border-editorial-rule pt-6">
          <OnboardingTranscriptStep
            workspaceId={workspaceId}
            interviewId={interviewId}
            initialAnswers={initialAnswers}
            onSubmitted={advance}
          />
        </div>
      )}
    </div>
  )
}
