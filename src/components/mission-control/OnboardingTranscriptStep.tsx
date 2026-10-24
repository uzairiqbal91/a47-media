'use client'

import { useCallback, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Loader2, Sparkles } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { useDraft } from '@/components/mission-control/useDraft'

/**
 * ENG-421 U6/U2 (R7, R11) — the one place on the board where a human is expected to act.
 *
 * ─── ENG-477: paste, and it builds. One action ───
 *
 * This used to be paste → "Read the transcript" → six editable boxes → "Confirm and build". Andre,
 * from the Torchlight AI run-through: *"I argue that we don't need any of these six sections, and
 * we don't have to make it editable as well. It just flows in directly to building the voice guide.
 * No need for the confirm and note button."*
 *
 * He is right about the cost. Those six boxes made the operator proofread a machine's reading of a
 * call they had just been on, in the middle of a client screen-share, before anything would move —
 * and every one of them is editable later in the voice guide, which is the document that actually
 * steers the writer. Reviewing the intermediate artifact is reviewing the wrong thing.
 *
 * **What that trades away, stated plainly:** nobody checks the extraction before it becomes their
 * voice. If the model misreads the call, the first sign is the voice guide reading wrong — one step
 * later, where it is still completely fixable, but no longer at the point of cause. Accepted
 * knowingly.
 *
 * ─── Still two requests, still one click ───
 *
 * Extraction and confirmation remain separate endpoints — `extract-from-transcript` writes nothing
 * and `confirm-extraction` is what starts the chain (R11). Collapsing them server-side would have
 * meant a third route duplicating both. The button runs them in sequence and reports once.
 *
 * ─── An incomplete extraction is still not an error here ───
 *
 * Five of six sections still proceeds. Completeness is decided ONCE, by the Q&A step, which parks
 * the board row as `needs_input` naming the gap (AE9). That has not changed — it is now the only
 * place a gap is ever raised, which is what the rule always intended.
 */

type Answers = Partial<Record<string, string>>

export interface OnboardingTranscriptStepProps {
  workspaceId: string
  /** The interview row the questions were written into. Null before that has happened. */
  interviewId: string | null
  /** Whatever is already captured — an operator returning to a half-filled interview. */
  initialAnswers?: Answers
  /**
   * Called the moment the transcript is accepted, BEFORE the voice guide exists.
   *
   * ENG-477 — this is what carries the operator to the next screen immediately. From the second
   * run-through: *"I expect that it will advance automatically to a page where the master lens is
   * being compiled. There were nothing."* Staying here left them on a cleared textarea with no
   * evidence anything had happened — and free to type a second transcript and submit it again.
   */
  onSubmitted?: () => void
}

export function OnboardingTranscriptStep({
  workspaceId,
  interviewId,
  initialAnswers,
  onSubmitted,
}: OnboardingTranscriptStepProps) {
  const router = useRouter()
  /**
   * ENG-477 — the transcript survives the browser closing.
   *
   * Andre: *"if the user turns off the computer or it automatically breaks, whatever changes are
   * in progress should still stay."* A pasted transcript is the most expensive thing on this screen
   * to lose — it comes from a call that has already happened and cannot be re-run.
   *
   * Held in the browser only, and cleared the moment the server has it. Nothing half-finished ever
   * becomes a database row.
   */
  const [transcript, setTranscript, clearTranscript] = useDraft(`transcript:${workspaceId}`)
  const [working, setWorking] = useState(false)

  const alreadyCaptured = Boolean(initialAnswers && Object.keys(initialAnswers).length > 0)

  const handleBuild = useCallback(async () => {
    if (!interviewId) return
    setWorking(true)
    try {
      const extractRes = await fetch(
        `/api/clients/${workspaceId}/interview/extract-from-transcript`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ transcript, interview_id: interviewId }),
        },
      )
      const extractBody = (await extractRes.json().catch(() => ({}))) as {
        extracted_answers?: Answers
        error?: string
      }
      if (!extractRes.ok) {
        toast.error(extractBody.error ?? 'Could not read that transcript.')
        return
      }

      // MERGED over what is already there, not replacing it: an operator returning to a
      // half-captured interview must not lose a section a re-run leaves blank.
      const answers = { ...(initialAnswers ?? {}), ...(extractBody.extracted_answers ?? {}) }

      const confirmRes = await fetch(`/api/clients/${workspaceId}/interview/confirm-extraction`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          interview_id: interviewId,
          captured_answers: answers,
          // Nothing was hand-edited on this screen any more, so every section the extraction
          // produced is still the model's words. Reporting them all keeps that provenance signal
          // TRUE — the alternative, claiming a human confirmed them, is the one thing removing the
          // boxes must not silently assert.
          unedited_sections: Object.keys(extractBody.extracted_answers ?? {}),
        }),
      })
      const confirmBody = (await confirmRes.json().catch(() => ({}))) as {
        error?: string
        chain_started?: boolean
      }
      if (!confirmRes.ok) {
        toast.error(confirmBody.error ?? 'Could not save those answers.')
        return
      }

      // Only now: the server has it, so the local copy is no longer the only copy.
      clearTranscript()
      toast.success('Transcript read — building their voice guide now.')
      // Move them on FIRST. The next screen shows the guide being compiled, which is the evidence
      // that their click did something; a refresh in place would leave them here looking at an
      // empty box wondering whether to paste it again.
      onSubmitted?.()
      router.refresh()
    } catch {
      toast.error('Could not read that transcript.')
    } finally {
      setWorking(false)
    }
  }, [workspaceId, interviewId, transcript, initialAnswers, clearTranscript, onSubmitted, router])

  if (!interviewId) {
    return (
      <p className="font-sans text-sm text-muted-foreground">
        The interview questions are still being written. This opens as soon as they are ready.
      </p>
    )
  }

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="transcript" className="font-sans text-sm">
          Paste the interview transcript
        </Label>
        <Textarea
          id="transcript"
          value={transcript}
          onChange={(e) => setTranscript(e.target.value)}
          rows={8}
          placeholder="Paste the whole transcript — we pull their voice straight out of it."
        />
        <p className="font-sans text-xs text-muted-foreground">
          This builds their voice guide directly. You can change any of it afterwards.
        </p>
      </div>

      <Button
        onClick={handleBuild}
        disabled={working || transcript.trim().length === 0}
        className="gap-2"
      >
        {working ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : (
          <Sparkles className="h-4 w-4" aria-hidden="true" />
        )}
        {working ? 'Reading the transcript…' : 'Build their voice guide'}
      </Button>

      {alreadyCaptured && (
        <p className="font-sans text-xs text-muted-foreground" data-testid="transcript-already-read">
          A transcript has already been read for this client. Pasting another replaces what it found.
        </p>
      )}
    </div>
  )
}
