import type { ClarifyingAnswer, ClarifyingQuestion } from '@/lib/agent/clarifying-questions'
import type { GuidedQuestionSurface } from './guided-questions'

/**
 * ENG-485 / ENG-514 — whether the guided questions were worth their friction.
 *
 * ENG-478 could answer this from a table: chat's answers land in `agent_task_inputs` with their
 * `source`, so the share of asks answered by clicking is a query. The form surfaces have no such
 * row and are not getting one — the whole point of this half is that nothing is persisted, and a
 * table would be a migration bolted onto a feature whose entire claim is that it stores nothing.
 *
 * So it is a log line with a stable tag, which is what the rest of this codebase already does for
 * facts that need to be countable but not queryable at runtime.
 *
 * ─── There is no `abandoned` field, deliberately ───
 *
 * A flow the operator walks away from makes NO request — the tab closes, and nothing reaches the
 * server to report it. A boolean written at the only moment we are still listening could therefore
 * only ever say `false`, which is a metric that reports calm during exactly the incident it exists
 * to catch: every abandoned flow would be counted as a completed one.
 *
 * Abandonment is the DIFFERENCE between the two events below, joined on `flowId`. An `offered` with
 * no `answered` is a walk-away. That is one join in a log query and it cannot lie by construction.
 *
 * ─── What is never written ───
 *
 * Not the question, not the options, not the answer, not a character of the brand documents. On the
 * onboarding surface these are a person's account of a phone call with a client; the transcript
 * path carries an explicit no-log rule and this is the same class of data. Counts and shapes only.
 */

const TAG = '[guided-questions]'

/** A question set was put in front of someone. Half of the abandonment join. */
export function recordGuidedQuestionsOffered(input: {
  flowId: string
  surface: GuidedQuestionSurface
  questions: readonly ClarifyingQuestion[]
}): void {
  console.info(TAG, {
    event: 'offered',
    flowId: input.flowId,
    surface: input.surface,
    questions: input.questions.length,
    options: input.questions.map((question) => question.options.length),
  })
}

/** The set came back answered. The other half — and where the friction question is settled. */
export function recordGuidedQuestionsAnswered(input: {
  flowId: string
  surface: GuidedQuestionSurface
  questions: readonly ClarifyingQuestion[]
  answers: readonly ClarifyingAnswer[]
  /** Whether the model composed the result, or the deterministic join stood in for it. */
  composedBy: 'model' | 'fallback'
}): void {
  let clicked = 0
  let typedOwn = 0
  let skipped = 0
  for (const answer of input.answers) {
    if (answer.source === 'option') clicked += 1
    else if (answer.source === 'free_text') typedOwn += 1
    else skipped += 1
  }

  console.info(TAG, {
    event: 'answered',
    flowId: input.flowId,
    surface: input.surface,
    questions: input.questions.length,
    clicked,
    typedOwn,
    skipped,
    composedBy: input.composedBy,
  })
}

/**
 * The operator was offered nothing, because the question-writer could not produce a set.
 *
 * Counted so that "nobody uses the guided flow" can be told apart from "the guided flow is never
 * actually offered" — two very different problems with the same shape in the numbers above.
 */
export function recordGuidedQuestionsUnavailable(input: {
  surface: GuidedQuestionSurface
  reason: string
}): void {
  console.info(TAG, { event: 'unavailable', surface: input.surface, reason: input.reason })
}
