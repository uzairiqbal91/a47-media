'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'

import { ClarifyingQuestions } from '@/components/workspace/ClarifyingQuestions'
import type { ClarifyingAnswer, ClarifyingQuestion } from '@/lib/agent/clarifying-questions'

/**
 * ENG-485 — the guided walk-through, on a surface with no agent behind it.
 *
 * `ClarifyingQuestions` is the same component chat renders, imported rather than copied: the
 * ticket's "not a second look-alike" criterion is only met by the import, and a fork would drift on
 * the first styling change either side asked for. This wrapper adds the only two things a form
 * surface needs that chat gets from its runtime — where the questions come from, and what happens
 * to the answers — and nothing else.
 *
 * ─── It fails by disappearing ───
 *
 * There is no error state on this component, on purpose. Every failure calls `onUnavailable` and
 * the parent shows its plain form, because a question nobody asked for cannot be allowed to become
 * an error message about a feature the operator never invoked. That is the acceptance criterion
 * "if question generation fails, the surface falls back to the plain form silently — it never
 * errors the page", and it is why the parent owns the fallback rather than this component drawing
 * a retry nobody wants.
 *
 * ─── The answers survive a failed compose ───
 *
 * If composition fails, this joins the answers locally rather than returning nothing. Three lines
 * of string handling, and the alternative is that an operator answers three questions and is handed
 * an empty box — losing work they did, at the one moment the feature had already spent its friction.
 * The server does the same thing for the same reason (`composeGuidedAnswer`); the duplication is
 * two independent safety nets under the one step that must not drop anything, not a shared helper
 * split in half.
 */

export type GuidedQuestionSurface = 'automation_instruction' | 'interview_section'

export interface GuidedQuestionFlowProps {
  workspaceId: string
  surface: GuidedQuestionSurface
  /** Required by the `interview_section` surface; ignored by the other. */
  sectionKey?: string | null
  /** The finished text. The parent puts it in its own editable field — never saves it directly. */
  onComposed: (text: string) => void
  /**
   * No questions could be written, or the walk-through could not start.
   *
   * Called at most once per mount. The parent's job is to show the plain form and say nothing.
   */
  onUnavailable: () => void
  /** Rendered under the options — the parent's "I'll write it myself" escape. */
  footer?: React.ReactNode
  /** Shown above the first question. Names what is being filled in. */
  heading?: React.ReactNode
}

type Phase = 'loading' | 'asking' | 'composing'

export function GuidedQuestionFlow({
  workspaceId,
  surface,
  sectionKey = null,
  onComposed,
  onUnavailable,
  footer,
  heading,
}: GuidedQuestionFlowProps) {
  const [phase, setPhase] = useState<Phase>('loading')
  const [questions, setQuestions] = useState<ClarifyingQuestion[]>([])

  /**
   * One flow id per mount, so the server's `offered` and `answered` log lines join.
   *
   * `useRef` and not `useState`: it must be stable across renders but nothing renders it, and it
   * must be the SAME id for the two requests — a regenerated id would make every completed flow
   * look like an abandoned one plus an orphaned answer.
   */
  const flowId = useRef<string>(
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`,
  )

  /**
   * StrictMode mounts effects twice in development. Without this the dialog asks the model for two
   * question sets, logs two `offered` lines for one opening, and shows whichever landed second.
   */
  const started = useRef(false)

  /** The parent must hear "unavailable" exactly once, whatever order the failures arrive in. */
  const gaveUp = useRef(false)
  const giveUp = useCallback(() => {
    if (gaveUp.current) return
    gaveUp.current = true
    onUnavailable()
  }, [onUnavailable])

  useEffect(() => {
    if (started.current) return
    started.current = true

    let cancelled = false
    const controller = new AbortController()

    void (async () => {
      try {
        const res = await fetch(`/api/w/${workspaceId}/guided-questions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            surface,
            action: 'questions',
            section_key: sectionKey,
            flow_id: flowId.current,
          }),
        })
        if (cancelled) return
        if (!res.ok) return giveUp()

        const data = (await res.json()) as {
          available?: boolean
          questions?: ClarifyingQuestion[]
        }
        if (cancelled) return
        if (!data.available || !Array.isArray(data.questions) || data.questions.length === 0) {
          return giveUp()
        }

        setQuestions(data.questions)
        setPhase('asking')
      } catch {
        // Includes the abort on unmount, which reaches nobody: `cancelled` is already true and the
        // parent has moved on. Every other cause is a network failure, handled identically.
        if (!cancelled) giveUp()
      }
    })()

    return () => {
      cancelled = true
      controller.abort()
    }
  }, [giveUp, sectionKey, surface, workspaceId])

  const submit = useCallback(
    async (answers: ClarifyingAnswer[]) => {
      setPhase('composing')
      try {
        const res = await fetch(`/api/w/${workspaceId}/guided-questions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            surface,
            action: 'compose',
            section_key: sectionKey,
            flow_id: flowId.current,
            questions,
            answers,
          }),
        })
        const data = res.ok ? ((await res.json()) as { text?: unknown }) : null
        const text = typeof data?.text === 'string' ? data.text.trim() : ''
        onComposed(text.length > 0 ? text : joinAnswers(answers))
      } catch {
        onComposed(joinAnswers(answers))
      }
    },
    [onComposed, questions, sectionKey, surface, workspaceId],
  )

  if (phase === 'loading') {
    return (
      <p
        className="flex items-center gap-2.5 py-2 text-sm text-muted-foreground"
        aria-live="polite"
      >
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        <span>Writing a few questions…</span>
      </p>
    )
  }

  return (
    <div className="grid gap-3">
      {heading}
      <ClarifyingQuestions
        questions={questions}
        submitting={phase === 'composing'}
        onSubmit={(answers) => void submit(answers)}
      />
      {phase === 'composing' && (
        <p
          className="flex items-center gap-2.5 text-xs text-muted-foreground"
          aria-live="polite"
        >
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          <span>Putting your answers together…</span>
        </p>
      )}
      {phase === 'asking' && footer}
    </div>
  )
}

/** The local last resort. Same shape as the server's fallback, and never empty unless all skipped. */
function joinAnswers(answers: readonly ClarifyingAnswer[]): string {
  return answers
    .filter((answer) => answer.source !== 'skipped' && answer.answer.trim().length > 0)
    .map((answer) => {
      const text = answer.answer.trim()
      return /[.!?]$/.test(text) ? text : `${text}.`
    })
    .join(' ')
}
