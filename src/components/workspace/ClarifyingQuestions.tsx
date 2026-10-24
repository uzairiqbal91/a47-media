'use client'

/**
 * ENG-478 — the agent's clarifying questions, walked one at a time.
 *
 * DELIBERATELY has no idea it is in a chat. No workspace id, no task id, no fetch. It takes
 * questions and hands back answers; the caller does the posting. ENG-485 reuses it on the
 * onboarding and automation forms, which have no durable task to pause — if this file ever reaches
 * for a task id, that reuse is dead and the ticket's "reusable component" criterion is satisfied in
 * name only.
 *
 * Two sizing rules, and they are NOT the same rule:
 *
 * - **Width** is a container query. The chat panel is a column inside a wider app, so its width and
 *   the window's width are different numbers — a viewport breakpoint would put phone styling on a
 *   wide window with a narrow chat, and desktop styling on a narrow window whose chat fills it.
 *   The `cq-*` classes below are defined under `@container chat` in `globals.css`; `ChatPanel` puts
 *   `.chat-container` on the region that owns the width.
 * - **Touch** is `@media (hover: none)`, a device capability. Every hover-revealed affordance
 *   becomes permanent there, or it does not exist at all on a phone — the component would be
 *   complete and unusable, which is the exact failure ENG-439's dead Reject button was.
 *
 * See docs/CLARIFYING-QUESTIONS.md D2, D11, D12.
 */

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Check, Pencil } from 'lucide-react'

import {
  MAX_CLARIFYING_ANSWER_CHARS,
  type ClarifyingAnswer,
  type ClarifyingQuestion,
} from '@/lib/agent/clarifying-questions'
import { cn } from '@/lib/utils'

/**
 * No `expired` state, deliberately.
 *
 * A set that expires closes as `expired` and its task is marked FAILED, so it is no longer an
 * ACTIVE task — `/active-task` returns nothing and this component is not rendered at all. An
 * `expired` variant would have been unreachable UI carrying copy nobody could ever see. The
 * operator learns about it from the failed turn and from Mission Control's stuck lane, which is
 * where D6 said the flag belongs.
 */
export type ClarifyingQuestionsState = 'pending' | 'locked'

/**
 * The imperative half, and it exists for exactly one reason: D4 says typing in the normal message
 * box answers the question on screen. The box lives in ChatPanel, the answers live here, and
 * lifting the whole walk-through into ChatPanel to share them would put step state in a component
 * that has no business knowing about steps. So the composer hands its text DOWN, and it lands in
 * the same `commit` a click lands in — one code path for a clicked answer and a typed one, which
 * is an acceptance criterion, not a preference.
 */
export interface ClarifyingQuestionsHandle {
  /** Answers the question currently on screen. Returns false if it could not be accepted. */
  answerCurrent: (text: string) => boolean
}

export interface ClarifyingQuestionsProps {
  questions: readonly ClarifyingQuestion[]
  state?: ClarifyingQuestionsState
  /** Whose task it is, when someone else is looking at it. Only used by `locked`. */
  ownerName?: string | null
  submitting?: boolean
  error?: string | null
  onSubmit: (answers: ClarifyingAnswer[]) => void
  /**
   * Raised whenever the visible step changes, so the composer can say which question a typed reply
   * will answer. Without it the operator types into the box and is surprised where it lands.
   */
  onStepChange?: (step: { index: number; total: number }) => void
}

const OPTION_ROW = 'grid w-full grid-cols-[26px_1fr_auto] items-center gap-2.5 border-b '
  + 'border-l-2 border-b-black/10 border-l-transparent bg-card px-2.5 py-2.5 text-left '
  + 'text-[13.5px] text-foreground transition-colors last:border-b-0 '
  + 'hover:border-l-primary hover:bg-accent focus-visible:border-l-primary '
  + 'focus-visible:bg-accent focus-visible:outline-none active:bg-accent '
  // 44px on a narrow column, matching `min-h-[44px] lg:min-h-0` used across ChatPanel.
  + 'cq-tap-target'

export const ClarifyingQuestions = forwardRef<
  ClarifyingQuestionsHandle,
  ClarifyingQuestionsProps
>(function ClarifyingQuestions({
  questions,
  state = 'pending',
  ownerName,
  submitting = false,
  error = null,
  onSubmit,
  onStepChange,
}, ref) {
  const total = questions.length
  const [answers, setAnswers] = useState<(ClarifyingAnswer | null)[]>(
    () => questions.map(() => null),
  )
  const [step, setStep] = useState(0)
  const [writing, setWriting] = useState(false)
  const [draft, setDraft] = useState('')
  const [direction, setDirection] = useState<'forward' | 'back'>('forward')
  // Mirrors `answers` so `commit` and the imperative handle read the latest set without depending
  // on a closure that may be a render behind.
  const answersRef = useRef<(ClarifyingAnswer | null)[]>(answers)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const optionsRef = useRef<HTMLDivElement | null>(null)
  const interactive = state === 'pending' && !submitting

  useEffect(() => { answersRef.current = answers }, [answers])
  useEffect(() => { onStepChange?.({ index: step, total }) }, [step, total, onStepChange])
  useEffect(() => { if (writing) textareaRef.current?.focus() }, [writing])

  const firstUnanswered = useMemo(() => {
    const index = answers.findIndex((answer) => answer === null)
    return index
  }, [answers])

  /**
   * ONE rule for what happens after an answer: go to the first still-unanswered question; if there
   * is none, submit. It reads as a plain walk-through going forward, and it also means going back
   * to change an earlier answer returns you to the end rather than re-walking what you already did.
   *
   * The next state is computed BEFORE `setAnswers`, never inside its updater. An updater runs
   * during render and React double-invokes it under StrictMode, so calling `onSubmit` in there
   * POSTed the final answer twice — the second landing after a successful send as "Could not send
   * your answers" — and updated ChatPanel's state while this component was rendering.
   */
  const commit = useCallback((answer: ClarifyingAnswer) => {
    const next = [...answersRef.current]
    next[answer.questionIndex] = answer
    answersRef.current = next
    setAnswers(next)
    setWriting(false)
    setDraft('')
    const pending = next.findIndex((value) => value === null)
    if (pending === -1) {
      onSubmit(next.filter((value): value is ClarifyingAnswer => value !== null))
      return
    }
    setDirection(pending > answer.questionIndex ? 'forward' : 'back')
    setStep(pending)
  }, [onSubmit])

  const pickOption = useCallback((optionIndex: number) => {
    if (!interactive) return
    commit({
      questionIndex: step,
      source: 'option',
      optionIndex,
      answer: questions[step].options[optionIndex],
    })
  }, [commit, interactive, questions, step])

  const sendDraft = useCallback(() => {
    const value = draft.trim()
    if (!value || !interactive) return
    commit({ questionIndex: step, source: 'free_text', optionIndex: null, answer: value })
  }, [commit, draft, interactive, step])

  /** Sends what is answered and marks the rest skipped, so the agent states what it assumed. */
  const skipRest = useCallback(() => {
    if (!interactive) return
    onSubmit(questions.map((_, index) => answers[index] ?? {
      questionIndex: index,
      source: 'skipped' as const,
      optionIndex: null,
      answer: '',
    }))
  }, [answers, interactive, onSubmit, questions])

  useImperativeHandle(ref, () => ({
    answerCurrent(text: string) {
      const value = text.trim()
      if (!value || !interactive) return false
      commit({ questionIndex: step, source: 'free_text', optionIndex: null, answer: value })
      return true
    },
  }), [commit, interactive, step])

  /** Desktop only by construction — a phone has no keys to press. */
  const onKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!interactive || writing) return
    const buttons = Array.from(
      optionsRef.current?.querySelectorAll<HTMLButtonElement>('button[data-option]') ?? [],
    )
    if (/^[1-9]$/.test(event.key)) {
      const index = Number(event.key) - 1
      if (index < questions[step].options.length) {
        event.preventDefault()
        pickOption(index)
      }
      return
    }
    if (event.key === 'ArrowLeft' && step > 0) {
      event.preventDefault()
      setDirection('back')
      setStep(step - 1)
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
      const start = current === -1 ? (event.key === 'ArrowDown' ? -1 : 0) : current
      const next = (start + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
      buttons[next]?.focus()
    }
  }, [interactive, pickOption, questions, step, writing])

  if (total === 0) return null
  const question = questions[step]
  const chosen = answers[step]
  const isLastOutstanding = firstUnanswered === step && step === total - 1
  const answeredElsewhere = answers
    .map((answer, index) => ({ answer, index }))
    .filter((entry) => entry.index !== step && entry.answer !== null)

  return (
    <div className="grid gap-2.5" onKeyDown={onKeyDown}>
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <span className="text-[10.5px] font-semibold uppercase tracking-[0.13em] text-primary">
          {total === 1 ? 'One quick thing' : isLastOutstanding ? 'Last one' : 'A few quick things'}
        </span>
        {total > 1 && (
          <span className="flex items-center gap-2">
            <span className="flex gap-[3px]" aria-hidden>
              {questions.map((_, index) => (
                <span
                  key={index}
                  className={cn(
                    'h-[3px] w-4 rounded-sm transition-colors',
                    index <= step ? 'bg-primary' : 'bg-border',
                  )}
                />
              ))}
            </span>
            <span className="font-mono text-[10.5px] tabular-nums tracking-wide text-muted-foreground">
              {step + 1} of {total}
            </span>
          </span>
        )}
      </div>

      {answeredElsewhere.length > 0 && (
        <div className="grid gap-0.5">
          {answeredElsewhere.map(({ answer, index }) => (
            <button
              key={index}
              type="button"
              disabled={!interactive}
              onClick={() => { setDirection(index < step ? 'back' : 'forward'); setStep(index) }}
              className="cq-tap-target group grid w-full grid-cols-[13px_1fr] items-center gap-2
                border-l-2 border-border py-1 pl-2.5 pr-1.5 text-left text-[12.5px] leading-snug
                text-muted-foreground transition-colors hover:border-l-primary hover:bg-accent
                focus-visible:border-l-primary focus-visible:bg-accent focus-visible:outline-none
                disabled:cursor-default"
            >
              <Check className="h-3 w-3 text-emerald-700" aria-hidden />
              <span className="min-w-0">
                <span className="truncate">{questions[index].question} → </span>
                <span className="font-medium text-foreground">{answer?.answer}</span>
                {/* Permanent on touch: there is no hover to reveal it. */}
                <span className="ml-1.5 text-[11px] text-primary opacity-0
                  group-hover:opacity-100 group-focus-visible:opacity-100
                  [@media(hover:none)]:opacity-100">
                  change
                </span>
              </span>
            </button>
          ))}
        </div>
      )}

      <p
        key={`${step}-${direction}`}
        className={cn(
          'm-0 text-balance text-[14.5px] font-medium leading-snug text-foreground',
          'motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200',
          direction === 'forward'
            ? 'motion-safe:slide-in-from-right-3'
            : 'motion-safe:slide-in-from-left-3',
        )}
      >
        {question.question}
      </p>

      {writing ? (
        <div className="grid gap-1.5">
          <textarea
            ref={textareaRef}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                event.preventDefault()
                sendDraft()
              }
            }}
            maxLength={MAX_CLARIFYING_ANSWER_CHARS}
            placeholder="Answer in your own words…"
            disabled={!interactive}
            // 16px below 480px stops iOS zooming the page on focus. Tolerable at a pinned
            // composer; disorienting halfway up a conversation, which is where this sits.
            className="cq-free-text min-h-[62px] w-full resize-y rounded-md border border-border
              px-2.5 py-2 text-[13.5px] outline-none transition-colors focus:border-primary
              focus:ring-2 focus:ring-primary/20"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={sendDraft}
              disabled={!draft.trim() || !interactive}
              className="cq-tap-target rounded-md bg-primary px-4 py-1.5 text-[12.5px]
                font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
            >
              {isLastOutstanding ? 'Send' : 'Next'}
            </button>
            <button
              type="button"
              onClick={() => { setWriting(false); setDraft('') }}
              className="cq-tap-target rounded-md border border-border px-4 py-1.5 text-[12.5px]
                font-medium text-muted-foreground transition-colors hover:bg-accent
                hover:text-foreground"
            >
              Back to the options
            </button>
          </div>
        </div>
      ) : (
        <div
          ref={optionsRef}
          className={cn(
            'grid overflow-hidden rounded-md border border-border bg-card',
            state !== 'pending' && 'opacity-50',
          )}
        >
          {question.options.map((option, index) => (
            <button
              key={option}
              type="button"
              data-option
              disabled={!interactive}
              onClick={() => pickOption(index)}
              className={cn(
                OPTION_ROW,
                chosen?.optionIndex === index && 'border-l-primary',
                !interactive && 'cursor-not-allowed',
              )}
            >
              <span className={cn(
                'text-center font-mono text-[11px] tabular-nums',
                chosen?.optionIndex === index ? 'text-primary' : 'text-muted-foreground',
              )}>
                {index + 1}
              </span>
              <span className="min-w-0">{option}</span>
              <span className={cn(
                'text-xs text-muted-foreground opacity-0 transition-opacity',
                'group-hover:opacity-100 [@media(hover:none)]:opacity-100',
                chosen?.optionIndex === index && 'text-primary opacity-100',
              )} aria-hidden>
                {chosen?.optionIndex === index ? '✓' : '↵'}
              </span>
            </button>
          ))}
          {state === 'pending' && (
            <button
              type="button"
              disabled={!interactive}
              onClick={() => setWriting(true)}
              className={cn(OPTION_ROW, 'text-muted-foreground')}
            >
              <Pencil className="mx-auto h-3 w-3" aria-hidden />
              <span className="min-w-0">Something else…</span>
              <span aria-hidden />
            </button>
          )}
        </div>
      )}

      {state === 'locked' && (
        <p className="m-0 text-[11.5px] text-muted-foreground">
          Only {ownerName ?? 'the person who started this task'} can answer this.
        </p>
      )}

      {state === 'pending' && !writing && (
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-[11.5px]
          text-muted-foreground">
          {step > 0 && (
            <button
              type="button"
              onClick={() => { setDirection('back'); setStep(step - 1) }}
              className="cq-tap-target inline-flex items-center underline decoration-border
                underline-offset-[3px] transition-colors hover:text-primary
                hover:decoration-primary"
            >
              ← Back
            </button>
          )}
          {/* No keyboard on a phone, and at 390px these cost three lines of the card. */}
          <span className="cq-key-hints flex flex-wrap gap-x-2.5 gap-y-1">
            <span>
              <Key>1</Key>–<Key>{question.options.length}</Key> to pick
            </span>
            <span><Key>↑</Key><Key>↓</Key> then <Key>Enter</Key></span>
          </span>
          <span className="flex-1" />
          {total > 1 && step > 0 && (
            // Opposite end from Back on purpose: two adjacent 44px targets, one of which ends the
            // questions, is a fat-finger waiting to happen.
            <button
              type="button"
              onClick={skipRest}
              className="cq-tap-target inline-flex items-center underline decoration-border
                underline-offset-[3px] transition-colors hover:text-primary
                hover:decoration-primary"
            >
              Skip the rest
            </button>
          )}
        </div>
      )}

      {error && <p className="m-0 text-[11.5px] text-destructive">{error}</p>}
    </div>
  )
})

function Key({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="rounded-sm border border-border bg-card px-1 font-mono text-[10.5px]
      text-foreground">
      {children}
    </kbd>
  )
}

/** The collapsed transcript line an answered set leaves behind. */
export function ClarifyingQuestionsSummary({
  questions,
  answers,
}: {
  questions: readonly ClarifyingQuestion[]
  answers: readonly ClarifyingAnswer[]
}) {
  const byIndex = new Map(answers.map((answer) => [answer.questionIndex, answer]))
  return (
    <div className="grid grid-cols-[14px_1fr] items-start gap-2.5 border-l-2 border-border
      px-2.5 py-2 text-[13px] leading-relaxed text-muted-foreground">
      <Check className="mt-1 h-3 w-3 text-emerald-700" aria-hidden />
      <ul className="m-0 grid list-none gap-0.5 p-0">
        {questions.map((question, index) => {
          const answer = byIndex.get(index)
          const skipped = !answer || answer.source === 'skipped'
          return (
            <li key={index}>
              {question.question} →{' '}
              <span className={cn(
                skipped ? 'italic' : 'font-medium text-foreground',
              )}>
                {skipped ? 'skipped' : answer.answer}
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
