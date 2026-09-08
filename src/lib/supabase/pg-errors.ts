/**
 * Postgres error codes this codebase treats as CONTROL FLOW rather than as failures.
 *
 * A unique violation on an insert-first claim is the normal, expected answer to "did someone else
 * get here first?" — `guideline_regen_runs`' one-running index, `daily_plans (routine_id,
 * plan_date)`, `agent_task_questions`' per-wait uniqueness. Every one of those call sites was
 * spelling the string `'23505'` inline, which is fine right up until one of them is typed `'23305'`
 * and the claim silently becomes a crash.
 */

/** `unique_violation` — https://www.postgresql.org/docs/current/errcodes-appendix.html */
export const UNIQUE_VIOLATION = '23505'

/**
 * Is this the error a race on a unique index produces?
 *
 * Takes the whole error object rather than a code string so a caller cannot forget the `?.` on a
 * PostgREST error that came back null.
 */
export function isUniqueViolation(error: { code?: string | null } | null | undefined): boolean {
  return error?.code === UNIQUE_VIOLATION
}
