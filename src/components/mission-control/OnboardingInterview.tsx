'use client'

import { useCallback } from 'react'
import { useRouter } from 'next/navigation'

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
 */

export interface OnboardingInterviewProps {
  workspaceId: string
  workspaceName: string
  questionSections: Array<{ section: string; questions: string[] }>
  interviewId: string | null
  initialAnswers: Record<string, string>
  /** Once this is true the transcript has already done its job. */
  hasVoiceGuide: boolean
}

export function OnboardingInterview({
  workspaceId,
  workspaceName,
  questionSections,
  interviewId,
  initialAnswers,
  hasVoiceGuide,
}: OnboardingInterviewProps) {
  const router = useRouter()

  const advance = useCallback(() => {
    router.push(chapterHref('voice'))
  }, [router])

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

      <InterviewQuestionsCard sections={questionSections} clientName={workspaceName} />

      {hasVoiceGuide ? (
        <p
          className="border-t border-editorial-rule pt-6 font-sans text-sm text-editorial-muted"
          data-testid="transcript-already-used"
        >
          The transcript has been used. To replace it, go to their voice guide and rebuild from a
          new one.
        </p>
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
