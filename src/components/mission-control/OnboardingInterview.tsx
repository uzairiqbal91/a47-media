'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'

import { InterviewQuestionsCard } from '@/components/mission-control/InterviewQuestionsCard'
import { OnboardingTranscriptStep } from '@/components/mission-control/OnboardingTranscriptStep'
import {
  OnboardingInterviewGap,
  VoiceGuideRetry,
} from '@/components/mission-control/OnboardingInterviewGap'
import { CHAPTER_BODY_CLASS, ChapterHeader } from '@/components/mission-control/journey-chrome'
import { chapterHref } from '@/lib/clients/onboarding-step-param'
import type { InterviewSectionKey } from '@/lib/clients/interview-sections'
import {
  clearTranscriptLatch,
  latchTranscriptSubmitted,
  transcriptSubmittedRecently,
} from '@/lib/clients/transcript-submitted-latch'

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
 *
 * ─── The box goes away on the CLICK, not on the next server render ───
 *
 * Andre, fifth run-through: *"I could still click back or go to another page and come back here,
 * but what I see is that the text box is filled up with the transcript, and the button for 'Build
 * your voice guide' is available to click... By right, there should be no text block. There should
 * be no button there at all."*
 *
 * `building` is server-derived so it survives a refresh — but for the ten seconds before a fresh
 * render reaches the browser, a navigation away and back is served from the router cache and the
 * screen still offers the box. An operator looking at a filled box and a live button submits again,
 * which starts a second voice-guide chain for a client who already has one.
 *
 * So the browser remembers the click too (`transcript-submitted-latch.ts`), and the two are ORed.
 * The latch expires, deliberately: a submission that died must give the box back rather than hide
 * the only control that can retry it.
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
  /**
   * ENG-485 — sections the transcript was read for but did not cover.
   *
   * Server-derived and EMPTY unless the extraction was partial: an interview with nothing captured
   * has all six "missing", and the right screen for that is the transcript box, not a gap notice.
   * The page decides that, so this component never has to distinguish "not started" from "stuck".
   */
  gapSections: InterviewSectionKey[]
  /**
   * The interview is COMPLETE, no voice guide exists, and nothing is running to build one.
   *
   * Server-derived from the same board the chapters are. This is `building`'s third reading, and
   * the one that had no screen: a chain that failed to enqueue, was beaten to its own run slot, or
   * died for a reason nobody was watching for leaves exactly this state — and `building` says
   * "working" about all of them, forever, because it only knows that answers exist and a guide does
   * not. A stuck spinner is never an end state; this is the control that ends it.
   */
  voiceGuideStalled: boolean
}

export function OnboardingInterview({
  workspaceId,
  workspaceName,
  questionSections,
  interviewId,
  initialAnswers,
  hasVoiceGuide,
  building,
  gapSections,
  voiceGuideStalled,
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

  /**
   * This browser's own memory of the click, read after mount.
   *
   * In an effect rather than `useState`'s initialiser for the same reason `useDraft` does it: the
   * server render has no `sessionStorage`, and seeding state from it would make the first client
   * render disagree with the server's.
   */
  const [latched, setLatched] = useState(false)
  useEffect(() => {
    setLatched(transcriptSubmittedRecently(workspaceId))
  }, [workspaceId])

  /**
   * Once the guide exists AND this screen has carried the operator forward, the latch is spent.
   *
   * Cleared in the cleanup rather than on sight, because the latch is also what tells the effect
   * above that this mount is the hand-off rather than a return visit. Clearing it while still
   * mounted would race that navigation and strand the operator here.
   */
  useEffect(() => {
    if (!hasVoiceGuide) return
    return () => clearTranscriptLatch(workspaceId)
  }, [hasVoiceGuide, workspaceId])

  /** Server truth OR this browser's memory of the click. Either one hides the box. */
  const inFlight = building || (latched && !hasVoiceGuide)

  /**
   * The chain has stopped and is waiting on a person (ENG-485).
   *
   * This is `building`'s honest other half. `building` means "answers exist and no voice guide
   * does", which is true both while the chain works AND after it has refused to — and until now
   * only the first reading was ever rendered, so a refused chain wore the working chain's spinner
   * forever.
   */
  const hasGap = !hasVoiceGuide && gapSections.length > 0

  /** Nothing is missing and nothing is running. Offer the restart rather than a spinner. */
  const stalled = !hasVoiceGuide && !hasGap && voiceGuideStalled

  const advance = useCallback(() => {
    // Latch BEFORE navigating. The server has the transcript by this point — `onSubmitted` fires
    // after the confirm call succeeds — so this only ever anticipates a render, never a write.
    latchTranscriptSubmitted(workspaceId)
    setLatched(true)
    router.push(chapterHref('voice'))
  }, [router, workspaceId])

  /**
   * While it builds: poll, and LEAVE the moment the guide exists.
   *
   * Two reported defects in one. *"It still stays on the interview page, when it should
   * automatically advance to the voice guide page"* — the navigation only ever fired from the click
   * handler, so an operator who refreshed, or whose click landed before the guide did, was stranded
   * here with no way forward but the rail.
   */
  useEffect(() => {
    /**
     * Leave ONLY on the transition, never on arrival.
     *
     * `sentThisSession` is this browser's own memory of having submitted the transcript here. It is
     * what separates "the guide just finished, carry the operator forward" from "the operator came
     * back to re-read the questions".
     *
     * Without that distinction this pushed to `?step=voice` on every mount where a voice guide
     * existed — which made Back from screen 4 and the rail's Interview entry both dead. Both are
     * rendered (the chapter is `done`, not `pending`), both mount this screen, and this screen
     * immediately threw the operator forward again. That is precisely the "the screen advanced
     * because the work finished" defect the URL pinning was added to remove, reintroduced one
     * component lower.
     */
    if (hasVoiceGuide) {
      if (latched) router.push(chapterHref('voice'))
      return
    }
    // A gap is not work in progress — nothing is being made and no amount of refreshing will
    // change that. Polling through it would re-render the screen under an operator who is typing
    // into it, every eight seconds, forever.
    if (hasGap || stalled) return
    // Poll while ANYTHING this screen renders is still being made — the questions above as well as
    // the guide below. Keying it on `building` alone is what left the questions permanently absent
    // for an operator who had not pasted a transcript yet.
    if (!inFlight && !questionsPending) return
    const id = setInterval(() => router.refresh(), POLL_MS)
    return () => clearInterval(id)
  }, [hasVoiceGuide, latched, inFlight, questionsPending, hasGap, stalled, router])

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
      ) : hasGap ? (
        <OnboardingInterviewGap
          workspaceId={workspaceId}
          workspaceName={workspaceName}
          interviewId={interviewId}
          missingSections={gapSections}
          onAllFilled={advance}
        />
      ) : stalled ? (
        <VoiceGuideRetry
          workspaceId={workspaceId}
          workspaceName={workspaceName}
          lede={`Their interview is complete, but ${workspaceName}'s voice guide is not being built. Nothing is lost — start it again.`}
          onStarted={advance}
          testId="voice-guide-stalled"
        />
      ) : inFlight ? (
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
