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

/**
 * ENG-1598 — a PostgREST error's words for a log or a thrown Error, never "undefined". postgrest-js
 * returns an error with no `message` when a non-2xx response's body is JSON that is not a PostgREST
 * error object (something in front of the database answering in its place); the HTTP status and
 * whatever the body did carry are then all there is to diagnose it by.
 */
export function postgrestErrorText(error: unknown, status?: number): string {
  const record = error && typeof error === 'object' ? error as Record<string, unknown> : {}
  const field = (key: string) => (typeof record[key] === 'string' ? (record[key] as string).trim() : '')
  const extra = [field('code') && `code ${field('code')}`, field('details'), field('hint')].filter(Boolean)
  if (field('message')) return [field('message'), ...extra].join('; ')
  let body = ''
  try {
    body = error == null ? '' : JSON.stringify(error) ?? ''
  } catch {
    body = ''
  }
  return [
    'no error message',
    typeof status === 'number' && status > 0 ? `HTTP ${status}` : '',
    body && body !== '{}' ? `body ${body.slice(0, 200)}` : '',
  ].filter(Boolean).join('; ')
}
