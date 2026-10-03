/**
 * ENG-917 (staging, 30 Sep) — a handler's explicit refusal made BEFORE it touched any provider: the
 * call's preconditions did not hold (a wrong or stale render, a slide that cannot be chosen, a lock
 * held by another answer). Throw it (or a subclass) through `markFailed` so the operator reads the
 * refusal as it is.
 *
 * Since ENG-923 it is no longer special to settlement: ANY failure a handler settles `failed` before
 * its submission, on an effect's first operation, settles the effect `failed` too (see the executor).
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
