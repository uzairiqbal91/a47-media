/**
 * ENG-478 — the shape of a clarifying question set, and every cap that governs it.
 *
 * ONE home for the caps on purpose. The tool's `inputSchema`, the durable store, the API route and
 * the React component all read them from here, so they cannot drift apart. A cap that lives in two
 * files is a cap that eventually disagrees with itself.
 *
 * Why the caps are what they are — see docs/CLARIFYING-QUESTIONS.md:
 *
 * - **Three questions** (D2). The ticket's own friction rule is "one question at the start of a
 *   piece of work, not a five-question interrogation". Three is already the stretch.
 * - **72 characters an option** (D13). The model writes these. An 80-character option is four
 *   wrapped lines in a 390px chat column, and nothing else in the system would stop it.
 * - **No `repairToolCall`** (trap 4). A repair hook is a function and the durable runtime
 *   serialises step arguments; that route took production chat down once. So all leniency about
 *   how the model phrases things lives in the transforms below — trim, drop blanks, de-duplicate —
 *   and everything past that is a hard reject.
 *
 * NOTE the transforms only run because `ask_operator` is in the re-parse list in
 * `agent-tool-adapters.ts`. WorkflowAgent serialises Zod to JSON Schema before its durable step, so
 * a schema that is never re-parsed silently loses every transform on it.
 */

import { z } from 'zod'
import { INTENT_BOUNDS } from '@/lib/content/format-intent'

export const MAX_CLARIFYING_QUESTIONS = 3
export const MIN_CLARIFYING_OPTIONS = 2
export const MAX_CLARIFYING_OPTIONS = 4
export const MAX_CLARIFYING_QUESTION_CHARS = 120
export const MAX_CLARIFYING_OPTION_CHARS = 72
export const MAX_CLARIFYING_ANSWER_CHARS = 2_000

/** Matches `APPROVAL_EXPIRY_HOURS`. Unlike an approval's, this one is actually raced. */
export const CLARIFYING_QUESTION_EXPIRY_HOURS = 24

function dedupeInsensitive(values: string[]): string[] {
  const seen = new Set<string>()
  const kept: string[] = []
  for (const value of values) {
    const key = value.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    kept.push(value)
  }
  return kept
}

const optionListSchema = z
  .array(z.string())
  .transform((options) => dedupeInsensitive(
    options.map((option) => option.trim()).filter((option) => option.length > 0),
  ))
  .pipe(
    z.array(z.string().max(MAX_CLARIFYING_OPTION_CHARS))
      .min(MIN_CLARIFYING_OPTIONS)
      .max(MAX_CLARIFYING_OPTIONS),
  )

export const clarifyingQuestionSchema = z.object({
  question: z.string().trim().min(1).max(MAX_CLARIFYING_QUESTION_CHARS)
    .describe('One short question, in the operator\'s language. Never two questions in one string.'),
  options: optionListSchema
    .describe(
      `${MIN_CLARIFYING_OPTIONS}-${MAX_CLARIFYING_OPTIONS} distinct answers the operator can click. `
      + `Each at most ${MAX_CLARIFYING_OPTION_CHARS} characters — they are one line in a narrow `
      + 'chat column. Do NOT add an "other" or "something else" option; the interface always '
      + 'provides one.',
    ),
})

export const clarifyingQuestionSetSchema = z
  .array(clarifyingQuestionSchema)
  .min(1)
  .max(MAX_CLARIFYING_QUESTIONS)

export type ClarifyingQuestion = z.infer<typeof clarifyingQuestionSchema>

/**
 * One answer. `source` records whether the operator clicked or typed, because D9 measures whether
 * the offered options were any good — an ask answered in free text every time is a badly written
 * ask, not a working feature.
 */
export const clarifyingAnswerSchema = z.strictObject({
  questionIndex: z.number().int().min(0).max(MAX_CLARIFYING_QUESTIONS - 1),
  source: z.enum(['option', 'free_text', 'skipped']),
  optionIndex: z.number().int().min(0).max(MAX_CLARIFYING_OPTIONS - 1).nullable().default(null),
  answer: z.string().trim().max(MAX_CLARIFYING_ANSWER_CHARS),
})

export type ClarifyingAnswer = z.infer<typeof clarifyingAnswerSchema>

export const clarifyingAnswerSetSchema = z
  .array(clarifyingAnswerSchema)
  .min(1)
  .max(MAX_CLARIFYING_QUESTIONS)
  .superRefine((answers, context) => {
    const seen = new Set<number>()
    for (const answer of answers) {
      if (seen.has(answer.questionIndex)) {
        context.addIssue({ code: 'custom', message: 'duplicate questionIndex in answer set' })
      }
      seen.add(answer.questionIndex)
    }
    for (const answer of answers) {
      if (answer.source === 'skipped') {
        if (answer.answer.length > 0) {
          context.addIssue({ code: 'custom', message: 'a skipped answer carries no text' })
        }
        continue
      }
      if (answer.answer.length === 0) {
        context.addIssue({ code: 'custom', message: 'an answer must carry text' })
      }
      if (answer.source === 'option' && answer.optionIndex === null) {
        context.addIssue({ code: 'custom', message: 'an option answer must name its optionIndex' })
      }
    }
  })

/**
 * What the model reads when the task wakes up.
 *
 * D10: this string is appended to the turn's messages BEFORE any generation tool runs. A question
 * whose answer only lands in a conversation the writer never reads is worse than no question.
 * Skipped questions are stated as skipped rather than omitted, so the model knows to say what it
 * assumed instead of silently inventing an answer the operator never gave.
 */
export function formatAnswersForModel(
  questions: readonly ClarifyingQuestion[],
  answers: readonly ClarifyingAnswer[],
): string {
  const byIndex = new Map(answers.map((answer) => [answer.questionIndex, answer]))
  const lines = questions.map((question, index) => {
    const answer = byIndex.get(index)
    if (!answer || answer.source === 'skipped') {
      return `- ${question.question} — SKIPPED. Proceed on your best assumption and say what you assumed.`
    }
    return `- ${question.question} — ${answer.answer}`
  })
  return `The operator answered your questions:\n${lines.join('\n')}`
}

/**
 * What the transcript keeps after an interview, live and on reload.
 *
 * Distinct from `formatAnswersForModel`: that string is instructions for the next model step, and
 * must not become the bubble the operator re-reads. The row is `structured_choice` so history
 * does not feed it back to the model; this prefix is display copy, not a join key.
 */
export const INTERVIEW_TRANSCRIPT_PREFIX = 'Asked and answered:'

export function formatInterviewForTranscript(
  questions: readonly ClarifyingQuestion[],
  answers: readonly ClarifyingAnswer[],
): string {
  const byIndex = new Map(answers.map((answer) => [answer.questionIndex, answer]))
  const lines = questions.map((question, index) => {
    const answer = byIndex.get(index)
    if (!answer || answer.source === 'skipped') {
      return `- ${question.question} → skipped`
    }
    return `- ${question.question} → ${answer.answer}`
  })
  return `${INTERVIEW_TRANSCRIPT_PREFIX}\n${lines.join('\n')}`
}

export function formatProseInterviewForTranscript(message: string): string {
  return `${INTERVIEW_TRANSCRIPT_PREFIX}\n- ${message.trim()}`
}

/**
 * ENG-893 — the OPERATOR'S side of a transcript body (the text after {@link INTERVIEW_TRANSCRIPT_PREFIX}):
 * each answer, never the agent's question. `- <question> → <answer>` gives what follows the last arrow
 * on its first line, plus any lines under it (a pasted draft spans lines); a prose reply (`- <message>`,
 * no arrow) is all theirs. A skipped question is no answer. The agent's question words ("Is this a
 * storytelling piece?") are never read as something the operator said.
 */
export function operatorAnswersFromTranscript(body: string): string[] {
  const answers: string[] = []
  let current: string | null = null
  for (const line of body.split('\n')) {
    const entry = /^- (.*)$/.exec(line)
    if (entry && (entry[1].includes(' → ') || current === null)) {
      if (current !== null) answers.push(current)
      const arrow = entry[1].lastIndexOf(' → ')
      current = arrow >= 0 ? entry[1].slice(arrow + ' → '.length) : entry[1]
      continue
    }
    if (current !== null) current += `\n${line}`
  }
  if (current !== null) answers.push(current)
  return answers.map((answer) => answer.trim()).filter((answer) => answer.length > 0 && answer !== 'skipped')
}

/** True when the operator left at least one question unanswered. Drives the "say what you assumed" copy. */
export function hasSkippedAnswer(answers: readonly ClarifyingAnswer[]): boolean {
  return answers.some((answer) => answer.source === 'skipped')
}

/**
 * ENG-1205 — the writer never sees the chat transcript. If the pick only lives on the chip, the
 * article can ignore it. These words go into `generate_full_pipeline.instructions`, which the
 * writer reads as OPERATOR DIRECTION.
 */
export const PIPELINE_OPERATOR_ANSWERS_PREFIX =
  'OPERATOR ANSWERS — the piece MUST follow these:'

/** `ask_operator`'s tool result `data.answers`, or empty when there is nothing to follow. */
export function askResultAnswersForPipeline(result: unknown): string {
  if (!result || typeof result !== 'object') return ''
  const data = (result as { data?: { answers?: unknown } }).data
  return typeof data?.answers === 'string' ? data.answers.trim() : ''
}

/**
 * Put the operator's pick on `generate_full_pipeline.instructions` so the writer follows it, even
 * when the model omits `instructions`. Idempotent. Empty answers leave the call alone.
 */
export function applyOperatorAnswersToPipelineArgs(args: unknown, answers: string): unknown {
  const text = answers.trim()
  if (!text) return args
  const obj =
    args && typeof args === 'object' && !Array.isArray(args)
      ? { ...(args as Record<string, unknown>) }
      : {}
  const existing = typeof obj.instructions === 'string' ? obj.instructions.trim() : ''
  if (existing.includes(text)) return obj
  const prefix = `${PIPELINE_OPERATOR_ANSWERS_PREFIX}\n${text}`
  const merged = existing ? `${prefix}\n\n${existing}` : prefix
  obj.instructions = merged.slice(0, INTENT_BOUNDS.instructionsMaxChars)
  return obj
}
