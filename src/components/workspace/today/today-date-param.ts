/**
 * ENG-533 (ENG-529 U3) — `?date=YYYY-MM-DD` on the Today page, and the href that carries it.
 *
 * ─── Why this is its own module ───
 *
 * `first-piece-param.ts` exists because a button shipped pointing at `?prompt=first-piece` and
 * NOTHING EVER READ IT — the string occurred once in `src/`, at the link that emitted it. The exit
 * was drawn and the destination was never built. The history strip on the card is the same shape of
 * risk: a row of dates that each add a query string, and one page that has to choose a plan from it.
 *
 * So the spelling lives here, the emitter (the history strip) and the readers (the page and the
 * `GET /today` route) all import it, and `__tests__/today-date-param-has-a-reader.test.ts` asserts a
 * consumer exists in a file other than the emitter. A named constant with no reader is the same dead
 * link with better spelling.
 *
 * ─── Fail closed ───
 *
 * A repeated param (`?date=a&date=b`) resolves to no date rather than an arbitrary one of them, and
 * anything that is not a real calendar date resolves to no date rather than to a `Date` the runtime
 * invented. "No date" means TODAY, which is the safe direction: the live card, with a deadline that
 * may be an hour away, is the one thing a client must never be shown a stale substitute for.
 */

/** The search param. Plain `date` — this page has exactly one and the URL is read by clients. */
export const TODAY_DATE_PARAM = 'date'

/** `YYYY-MM-DD`, the shape `daily_plans.plan_date` is stored and compared in. */
const PLAN_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/**
 * Is this a calendar date the plan store could match a row on?
 *
 * The regex alone accepts `2026-13-45`, which would reach PostgREST as a `plan_date` filter and come
 * back as a 22007 rather than an empty list — a 500 for what is a mistyped URL. So the parts are
 * range-checked and round-tripped through `Date.UTC`, which rejects 31 February by normalising it to
 * 3 March and failing the comparison.
 */
export function isPlanDate(value: string): boolean {
  if (!PLAN_DATE_RE.test(value)) return false
  const year = Number(value.slice(0, 4))
  const month = Number(value.slice(5, 7))
  const day = Number(value.slice(8, 10))
  if (month < 1 || month > 12 || day < 1 || day > 31) return false
  const utc = new Date(Date.UTC(year, month - 1, day))
  return (
    utc.getUTCFullYear() === year && utc.getUTCMonth() === month - 1 && utc.getUTCDate() === day
  )
}

/**
 * The Today page, optionally for one past date.
 *
 * Undefined/null/empty produces the bare route, NOT `?date=` — an empty param is a value the reader
 * would have to have an opinion about, and the live card is what the bare route already means.
 */
export function todayHref(workspaceId: string, date?: string | null): string {
  const base = `/w/${encodeURIComponent(workspaceId)}/today`
  const trimmed = (date ?? '').trim()
  if (!trimmed || !isPlanDate(trimmed)) return base
  return `${base}?${TODAY_DATE_PARAM}=${trimmed}`
}

/** The setup interview's route (U7 builds it). Emitted by the no-routine state, so the card and the
 *  interview cannot disagree about where "set up my newsroom" goes. */
export function todaySetupHref(workspaceId: string): string {
  return `/w/${encodeURIComponent(workspaceId)}/today/setup`
}

/**
 * ENG-539 (ENG-529 U8) — `?review=YYYY-MM-DD`, the MONDAY a weekly review starts on.
 *
 * Lives beside `?date=` rather than in a module of its own because it is the same page, the same
 * fail-closed rule and the same date shape — `editorial_weekly_reviews.week_start` is a calendar
 * date, so {@link isPlanDate} is exactly the right validator and a second copy of it would be one
 * more thing to keep in step.
 *
 * The EMITTER is the weekly notification (`weekly_review_ready` links here) and the review card's
 * own week list. The READERS are the Today page and `GET /api/w/[ws]/today/review`.
 * `today-review-param-has-a-reader.test.ts` asserts that pairing, for the reason
 * `?prompt=first-piece` exists as a warning: a link whose destination never reads it is a button
 * that has never done anything.
 *
 * Fail closed the same way: a repeated param, or anything that is not a real calendar date, means
 * NO week, which the route resolves to the LATEST review. That is the safe direction — the newest
 * report is the one worth reading, and a mistyped URL should not produce an empty screen.
 */
export const TODAY_REVIEW_PARAM = 'review'

/**
 * The same value's name on the API — `GET /api/w/[ws]/today/review?week=YYYY-MM-DD`.
 *
 * Two names for one value, deliberately, and this is the only place either is spelled. The PAGE's
 * URL is client-facing and has to say what the param selects (`/today?review=2026-08-31` reads);
 * the ROUTE is already `/today/review`, where `?review=` would name itself twice. What must not
 * differ is the VALIDATOR, so both readers are {@link readReviewWeek} and neither route parses a
 * date of its own.
 */
export const REVIEW_WEEK_PARAM = 'week'

/**
 * The Today page with its weekly review open at one week.
 *
 * A missing or unreadable week produces the bare route, exactly as {@link todayHref} does — except
 * that the review section resolves "no week" to the latest report rather than to today.
 */
export function todayReviewHref(workspaceId: string, weekStart?: string | null): string {
  const base = `/w/${encodeURIComponent(workspaceId)}/today`
  const trimmed = (weekStart ?? '').trim()
  if (!trimmed || !isPlanDate(trimmed)) return base
  return `${base}?${TODAY_REVIEW_PARAM}=${trimmed}`
}

/** The week a resolved search param asks for, or `null` for "the latest review". */
export function readReviewWeek(value: string | string[] | undefined | null): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed || !isPlanDate(trimmed)) return null
  return trimmed
}

/**
 * The date a resolved search param asks for, or `null` for "the live card".
 *
 * Fails closed on an array exactly as `readFirstPieceTopic` does, and on any string that is not a
 * real calendar date.
 */
export function readTodayDate(value: string | string[] | undefined | null): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed || !isPlanDate(trimmed)) return null
  return trimmed
}
