'use client'

import { useCallback, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Loader2, Sparkles } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { INTERVIEW_SECTION_KEYS, INTERVIEW_SECTION_LABELS } from '@/lib/clients/interview-sections'

/**
 * ENG-421 U6/U2 (R7, R11) — the one place on the board where a human is expected to act.
 *
 * ─── Paste, check, confirm. Three states, no generate button ───
 *
 * The operator holds the interview call, pastes the transcript, reads what the extraction pulled
 * out, and confirms it. That confirmation is the LAST click of onboarding's build phase: it writes
 * the answers and starts the Q&A voice and the Master Lens behind it, server-side (R11).
 *
 * What it replaced: paste → Extract → merge UI → Save answers → scroll → "Generate House Lens" →
 * a React component running two fetches with an AbortController wired to unmount. Closing the tab
 * discarded a generation the client had already paid three minutes of frontier-model time for.
 *
 * ─── An incomplete extraction is not an error here ───
 *
 * Five of six sections still confirms and still starts the chain. Completeness is decided ONCE, by
 * the Q&A step, which parks the board row as `needs_input` naming the gap (AE9). Refusing here as
 * well would put the same rule in two places, free to disagree — and would strand an operator whose
 * transcript genuinely did not cover one section.
 */

type Answers = Partial<Record<string, string>>

export interface OnboardingTranscriptStepProps {
  workspaceId: string
  /** The interview row the questions were written into. Null before that has happened. */
  interviewId: string | null
  /** Whatever is already captured — an operator returning to a half-filled interview. */
  initialAnswers?: Answers
}

export function OnboardingTranscriptStep({
  workspaceId,
  interviewId,
  initialAnswers,
}: OnboardingTranscriptStepProps) {
  const router = useRouter()
  const [transcript, setTranscript] = useState('')
  const [answers, setAnswers] = useState<Answers>(initialAnswers ?? {})
  const [extracting, setExtracting] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [extracted, setExtracted] = useState(Boolean(initialAnswers && Object.keys(initialAnswers).length > 0))
  const [extractedSnapshot, setExtractedSnapshot] = useState<Answers>({})

  const handleExtract = useCallback(async () => {
    if (!interviewId) return
    setExtracting(true)
    try {
      const res = await fetch(`/api/clients/${workspaceId}/interview/extract-from-transcript`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transcript, interview_id: interviewId }),
      })
      const body = (await res.json().catch(() => ({}))) as {
        extracted_answers?: Answers
        error?: string
      }
      if (!res.ok) {
        toast.error(body.error ?? 'Could not read that transcript.')
        return
      }
      // MERGED over what is already there, not replacing it: an operator who typed an answer by
      // hand before pasting a transcript must not lose it to a section the extraction left blank.
      const extracted = body.extracted_answers ?? {}
      setAnswers((prev) => ({ ...prev, ...extracted }))
      // Remembered VERBATIM so the confirm can say which sections are still the model's words.
      // Every box below is editable, so "it came from the transcript" stops being true the moment
      // the operator does what the screen asks and corrects one.
      setExtractedSnapshot(extracted)
      setExtracted(true)
    } catch {
      toast.error('Could not read that transcript.')
    } finally {
      setExtracting(false)
    }
  }, [workspaceId, interviewId, transcript])

  const handleConfirm = useCallback(async () => {
    if (!interviewId) return
    setConfirming(true)
    try {
      const res = await fetch(`/api/clients/${workspaceId}/interview/confirm-extraction`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          interview_id: interviewId,
          captured_answers: answers,
          // Only the sections still identical to what the extraction produced are the model's.
          unedited_sections: Object.keys(answers).filter(
            (key) => extractedSnapshot[key] !== undefined && extractedSnapshot[key] === answers[key],
          ),
        }),
      })
      const body = (await res.json().catch(() => ({}))) as {
        error?: string
        chain_started?: boolean
      }
      if (!res.ok) {
        toast.error(body.error ?? 'Could not save those answers.')
        return
      }
      toast.success(
        body.chain_started === false
          ? 'Answers saved. Start the voice guide from the board when you are ready.'
          : 'Answers saved — building the voice guide now. You can close the tab.',
      )
      router.refresh()
    } catch {
      toast.error('Could not save those answers.')
    } finally {
      setConfirming(false)
    }
  }, [workspaceId, interviewId, answers, extractedSnapshot, router])

  if (!interviewId) {
    return (
      <p className="font-sans text-sm text-muted-foreground">
        The interview questions are still being written. This opens as soon as they are ready.
      </p>
    )
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="transcript" className="font-sans text-sm">
          Paste the interview transcript
        </Label>
        <Textarea
          id="transcript"
          value={transcript}
          onChange={(e) => setTranscript(e.target.value)}
          rows={6}
          placeholder="Paste the whole transcript — we pull the answers out of it."
        />
        <Button
          size="sm"
          variant="outline"
          onClick={handleExtract}
          disabled={extracting || transcript.trim().length === 0}
          className="gap-2"
        >
          {extracting ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Sparkles className="h-4 w-4" aria-hidden="true" />
          )}
          {extracting ? 'Reading…' : 'Read the transcript'}
        </Button>
      </div>

      {extracted && (
        <div className="space-y-3" data-testid="extracted-answers">
          <p className="font-sans text-xs text-muted-foreground">
            Check these over — correct anything that does not sound right, then confirm. A section
            left blank is fine; we will ask you for it afterwards.
          </p>
          {INTERVIEW_SECTION_KEYS.map((key) => (
            <div key={key} className="space-y-1">
              <Label htmlFor={`answer-${key}`} className="font-sans text-xs text-muted-foreground">
                {INTERVIEW_SECTION_LABELS[key]}
              </Label>
              <Textarea
                id={`answer-${key}`}
                value={answers[key] ?? ''}
                onChange={(e) => setAnswers((prev) => ({ ...prev, [key]: e.target.value }))}
                rows={3}
              />
            </div>
          ))}
          <Button onClick={handleConfirm} disabled={confirming} className="gap-2">
            {confirming && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {confirming ? 'Saving…' : 'Confirm and build the voice guide'}
          </Button>
        </div>
      )}
    </div>
  )
}
