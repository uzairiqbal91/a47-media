/**
 * ENG-1927 — fitting the stages of one job inside one deadline (a video watch: scraper, backup
 * scraper, download, probe, ffmpeg, model call).
 *
 * A stage's limit is the smaller of its own cap and the time left before the job's deadline, less
 * the stage's clean-up after its own timer fires (`reserveMs`). With no deadline it is the cap, so
 * callers that pass none keep their old timings exactly. Pure.
 */

/** A stage with less than this left is not started. */
export const MIN_STAGE_MS = 3_000
/** Apify's abort-and-settle after a run's wait ends (an abort, three reads, a cost recheck). */
export const APIFY_SETTLE_RESERVE_MS = 10_000
/** Monid's start call (20 s) and one poll (15 s) are not covered by its own wait. */
export const MONID_RESERVE_MS = 35_000

export function capToDeadline(capMs: number, deadlineAt?: number, reserveMs = 0, now = Date.now()): number {
  if (deadlineAt === undefined) return capMs
  return Math.max(0, Math.min(capMs, deadlineAt - now - reserveMs))
}

/** {@link capToDeadline}, or `null` when too little is left to start the stage at all. */
export function stageBudgetMs(capMs: number, deadlineAt?: number, reserveMs = 0, now = Date.now()): number | null {
  const ms = capToDeadline(capMs, deadlineAt, reserveMs, now)
  return ms < MIN_STAGE_MS ? null : ms
}

/**
 * A paid vendor run (an Apify actor) shorter than this still bills its start fee and cannot finish.
 * Distinct from {@link MIN_STAGE_MS}, which is only "enough to begin a cheap local step".
 */
export const MIN_PAID_RUN_MS = 25_000
/**
 * The actor's own timeout ends this long before our wait. If the two end together, the wait aborts
 * a run that is still settling and the result comes back unknown (`indeterminate`) instead of timed out.
 */
export const PAID_RUN_TIMEOUT_GAP_MS = 5_000

/**
 * Budget for one paid actor run. `null` means do not start it: either almost no time is left, or the
 * actor timeout cannot end strictly before the wait.
 */
export function paidRunBudget(
  waitCapMs: number,
  timeoutCapSecs: number,
  deadlineAt?: number,
  reserveMs = 0,
  now = Date.now(),
): { waitMs: number; timeoutSecs: number } | null {
  const waitMs = stageBudgetMs(waitCapMs, deadlineAt, reserveMs, now)
  if (waitMs === null || waitMs < MIN_PAID_RUN_MS) return null
  const timeoutSecs = Math.min(timeoutCapSecs, Math.floor((waitMs - PAID_RUN_TIMEOUT_GAP_MS) / 1000))
  if (timeoutSecs < 1 || timeoutSecs * 1000 >= waitMs) return null
  return { waitMs, timeoutSecs }
}
