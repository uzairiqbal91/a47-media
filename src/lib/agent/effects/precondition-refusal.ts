/**
 * ENG-917 (staging, 30 Sep) — a handler's explicit refusal made BEFORE it touched any provider: the
 * call's preconditions did not hold (a wrong or stale render, a slide that cannot be chosen, a lock
 * held by another answer). Throw it (or a subclass) through `markFailed`, and the executor may settle
 * the whole effect `failed` — but only on an effect none of whose operations has started a submission
 * or succeeded (see the executor). Any other failure, even before `beginSubmission`, keeps today's
 * settlement: some operations call providers without a submission flag (research, compliance, TTS),
 * so "no submission" alone does not mean "nothing was sent".
 *
 * Dependency-free: handlers and the executor both read it.
 */
export class PreconditionRefusal extends Error {
  readonly preconditionRefusal = true as const

  constructor(message: string) {
    super(message)
    this.name = 'PreconditionRefusal'
  }
}

export function isPreconditionRefusal(error: unknown): boolean {
  return error instanceof PreconditionRefusal
    || (typeof error === 'object' && error !== null && (error as { preconditionRefusal?: unknown }).preconditionRefusal === true)
}
