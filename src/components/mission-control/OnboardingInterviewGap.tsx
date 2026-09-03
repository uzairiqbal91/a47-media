'use client'

import { useCallback, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { AlertCircle, Check, Loader2 } from 'lucide-react'

import { GuidedQuestionFlow } from '@/components/workspace/GuidedQuestionFlow'
import {
  INTERVIEW_SECTION_LABELS,
  listInterviewSections,
  type InterviewSectionKey,
} from '@/lib/clients/interview-sections'

/**
 * ENG-485 — the interview section the call never covered.
 *
 * ─── What this replaces ───
 *
 * Nothing. That is the point. A five-of-six extraction has always parked the chain as `needs_input`
 * naming the section, and ENG-421 deliberately hoisted `listInterviewSections` into a shared file so
 * the SERVER could name it in language a client could read. Then ENG-477 replaced the build board
 * with seven screens and the component that displayed that message was deleted — leaving the park
 * firing into a UI with no renderer for it.
 *
 * The visible symptom was not an error. Screen 3 sits on `Reading the transcript and building their
 * voice guide…` and polls every eight seconds for a voice guide that the chain has already refused
 * to build, during a screen-share with the client watching. Nothing times out, so it never stops.
 *
 * ─── The questions are an OFFER on top of the fix ───
 *
 * Naming the gap and taking typed answers needs no model and cannot fail. That half is the bug fix,
 * and it is what renders first. The clickable questions sit on top of it: `onUnavailable` drops
 * straight to the textarea, and the operator is never told a suggestion engine was involved.
 *
 * ─── One section at a time ───
 *
 * Three questions is the shared cap (`MAX_CLARIFYING_QUESTIONS`), and three sections' worth back to
 * back is the nine-question interrogation the cap exists to prevent. Each section saves on its own,
 * so an operator can close one and come back for the rest — and the server refuses to start the
 * voice-guide chain until none are left, because a chain started against a remaining gap can only
 * reproduce the same park.
 */

export interface OnboardingInterviewGapProps {
  workspaceId: string
  workspaceName: string
  /** The interview the answers belong to. Without it there is nothing to write to. */
  interviewId: string | null
  /** Server-derived, from `captured_answers`. Never a client guess. */
  missingSections: InterviewSectionKey[]
  /**
   * Every section is now filled and the voice-guide chain has been started.
   *
   * The parent latches and navigates — the same hand-off pasting a transcript already performs, so
   * the two ways of finishing the interview end identically rather than one of them dead-ending.
   */
  onAllFilled: () => void
}

type Phase = 'idle' | 'guided' | 'typing' | 'saving'

export function OnboardingInterviewGap({
  workspaceId,
  workspaceName,
  interviewId,
  missingSections,
  onAllFilled,
}: OnboardingInterviewGapProps) {
  const router = useRouter()
  const [phase, setPhase] = useState<Phase>('idle')
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)

  /**
   * Sections closed during THIS mount.
   *
   * `missingSections` is server truth and arrives a refresh behind the save that changed it, so the
   * remaining list is derived from both rather than copied into state. A local copy seeded from
   * props would be a second answer to "what is still missing", free to disagree with the server's —
   * and the disagreement would show up as the screen asking again for a section already answered.
   */
  const [closed, setClosed] = useState<Set<string>>(() => new Set())

  const remaining = useMemo(
    () => missingSections.filter((key) => !closed.has(key)),
    [closed, missingSections],
  )

  const current = remaining[0] ?? null
  const currentLabel = current ? INTERVIEW_SECTION_LABELS[current] ?? current : ''

  const save = useCallback(
    async (sectionKey: InterviewSectionKey, answer: string) => {
      if (!interviewId) {
        setError('This interview has not been created yet. Reload the page and try again.')
        setPhase('idle')
        return
      }
      const text = answer.trim()
      if (text.length === 0) {
        setError('Write something first — an empty answer leaves the section missing.')
        setPhase('typing')
        return
      }

      setPhase('saving')
      setError(null)
      try {
        const res = await fetch(`/api/clients/${workspaceId}/interview/fill-gap`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            interview_id: interviewId,
            answers: { [sectionKey]: text },
          }),
        })
        const data = (await res.json().catch(() => ({}))) as {
          error?: string
          missing_sections?: string[]
        }
        if (!res.ok) {
          throw new Error(data.error || 'That did not save. Try again.')
        }

        setClosed((previous) => new Set(previous).add(sectionKey))
        setDraft('')

        if ((data.missing_sections?.length ?? 0) === 0) {
          onAllFilled()
          return
        }
        // More gaps. Pick the server's list up and ask for the next one.
        setPhase('idle')
        router.refresh()
      } catch (err) {
        setError(err instanceof Error ? err.message : 'That did not save. Try again.')
        setPhase('typing')
      }
    },
    [interviewId, onAllFilled, router, workspaceId],
  )

  if (!current) return null

  const closedCount = closed.size
  const total = missingSections.length

  return (
    <div
      className="border-t border-editorial-rule pt-6"
      data-testid="interview-gap"
    >
      <p className="flex items-start gap-2.5 font-sans text-sm text-editorial-ink">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
        <span>
          {total === 1 ? (
            <>
              The call did not cover <strong>{currentLabel}</strong>. We cannot finish{' '}
              {workspaceName}&apos;s voice guide without it.
            </>
          ) : (
            <>
              The call did not cover {listInterviewSections(remaining)}. We cannot finish{' '}
              {workspaceName}&apos;s voice guide without {remaining.length === 1 ? 'it' : 'them'}.
            </>
          )}
        </span>
      </p>

      {total > 1 && (
        <ul className="mt-3 grid list-none gap-1 p-0 font-sans text-[13px]">
          {missingSections.map((key) => {
            const done = closed.has(key)
            return (
              <li key={key} className="flex items-center gap-2">
                {done ? (
                  <Check className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                ) : (
                  <span
                    className="h-3.5 w-3.5 rounded-full border border-editorial-rule"
                    aria-hidden="true"
                  />
                )}
                <span className={done ? 'text-editorial-muted line-through' : 'text-editorial-ink'}>
                  {INTERVIEW_SECTION_LABELS[key] ?? key}
                </span>
                {key === current && !done && (
                  <span className="font-sans text-[11px] uppercase tracking-wider text-editorial-muted">
                    next
                  </span>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {closedCount > 0 && phase === 'idle' && (
        <p className="mt-3 font-sans text-[13px] text-editorial-muted" aria-live="polite">
          Saved. {remaining.length} to go.
        </p>
      )}

      <div className="mt-5">
        {phase === 'idle' && (
          <div className="flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={() => { setError(null); setPhase('guided') }}
              className="rounded-md bg-primary px-4 py-2 font-sans text-sm font-medium text-white
                transition-colors hover:bg-primary/90"
            >
              Answer a few questions about {currentLabel}
            </button>
            <button
              type="button"
              onClick={() => { setError(null); setPhase('typing') }}
              className="font-sans text-[13px] text-editorial-muted underline
                decoration-editorial-rule underline-offset-[3px] transition-colors
                hover:text-primary"
            >
              Type it in myself
            </button>
          </div>
        )}

        {phase === 'guided' && (
          <GuidedQuestionFlow
            workspaceId={workspaceId}
            surface="interview_section"
            sectionKey={current}
            heading={
              <p className="font-sans text-[13px] text-editorial-muted">
                These are the questions we prepared for {currentLabel} before the call.
              </p>
            }
            onComposed={(text) => {
              if (text.trim().length === 0) {
                // Every question was skipped. There is nothing to save, and saving an empty
                // section would report the gap closed while leaving it exactly as it was.
                setPhase('typing')
                return
              }
              void save(current, text)
            }}
            onUnavailable={() => setPhase('typing')}
            footer={
              <button
                type="button"
                onClick={() => setPhase('typing')}
                className="justify-self-start font-sans text-xs text-editorial-muted underline
                  decoration-editorial-rule underline-offset-[3px] transition-colors
                  hover:text-primary"
              >
                Write it in my own words instead &rarr;
              </button>
            }
          />
        )}

        {(phase === 'typing' || phase === 'saving') && (
          <div className="grid gap-2">
            <label
              htmlFor="gap-answer"
              className="font-sans text-[13px] font-medium text-editorial-ink"
            >
              {currentLabel}
            </label>
            <textarea
              id="gap-answer"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              disabled={phase === 'saving'}
              rows={5}
              placeholder={`What ${workspaceName} said on the call about ${currentLabel.toLowerCase()}.`}
              className="w-full resize-y rounded-md border border-editorial-rule bg-card px-3 py-2
                font-sans text-sm outline-none transition-colors focus:border-primary
                focus:ring-2 focus:ring-primary/20 disabled:opacity-60"
            />
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => void save(current, draft)}
                disabled={phase === 'saving' || draft.trim().length === 0}
                className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 font-sans
                  text-sm font-medium text-white transition-colors hover:bg-primary/90
                  disabled:opacity-50"
              >
                {phase === 'saving' && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                )}
                {remaining.length === 1 ? 'Save and build their voice guide' : 'Save and continue'}
              </button>
              {phase === 'typing' && (
                <button
                  type="button"
                  onClick={() => { setError(null); setPhase('idle') }}
                  className="font-sans text-[13px] text-editorial-muted underline
                    decoration-editorial-rule underline-offset-[3px] transition-colors
                    hover:text-primary"
                >
                  Back
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {error && (
        <p className="mt-3 font-sans text-[13px] text-destructive" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
