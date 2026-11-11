/**
 * ENG-1927 — one deadline for a whole video watch.
 *
 * `watch_video` holds its ledger claim for {@link WATCH_VIDEO_LEASE_SECONDS}. A claim that expires
 * mid-watch lets the step be claimed again and the whole paid sequence run a second time while the
 * first run still holds a charge it can no longer refund (the executor's own note on the lease).
 * Each stage used to carry its own fixed limit, and on a TikTok link those added up to well over
 * ten minutes (lookup 15 s, scraper 100 s, backup scraper 45 s, download 90 s, two probes, ffmpeg
 * 120 s twice, Gemini 200 s); a YouTube link could spend 270 s on Gemini and 45 s more on captions.
 *
 * Now a watch starts ONE clock. Every stage gets the smaller of its own limit and the time left,
 * a backup step (the fallback model, the safety-filter retry, a backup scraper) is skipped when
 * there is not enough time for it, and a watch that runs out of time fails with a named,
 * refundable error ({@link watchTimedOut}) instead of being cut off by the lease. A fast watch is
 * untouched: the clock only ever shortens a limit that would have run past it.
 *
 * No Node built-ins, but it reaches `watch-video.ts`; the registry and the executor read the plain
 * numbers from `watch-video-limits.ts` instead.
 */
import { APIFY_SETTLE_RESERVE_MS, capToDeadline, MIN_STAGE_MS, MONID_RESERVE_MS } from '@/lib/net/stage-deadline'

import { WatchVideoError } from './watch-video'
import { WATCH_DEADLINE_MS } from './watch-video-limits'

export {
  WATCH_BILLING_MARGIN_MS,
  WATCH_DEADLINE_MS,
  WATCH_STAGE_OVERRUN_MS,
  WATCH_VIDEO_LEASE_SECONDS,
  WATCH_VIDEO_TOOL_TIMEOUT_MS,
} from './watch-video-limits'

/** A model attempt with less than this left is not started: from Vercel a clip takes 30–45 s. */
export const MIN_MODEL_ATTEMPT_MS = 45_000
export { APIFY_SETTLE_RESERVE_MS, MIN_STAGE_MS, MONID_RESERVE_MS }

const TIMED_OUT_MESSAGE =
  'Watching this video took too long, so it was stopped before its time limit (it is never run twice). Try again in a minute, or attach a shorter clip to the chat.'

export function watchTimedOut(): WatchVideoError {
  return new WatchVideoError('timed_out', TIMED_OUT_MESSAGE)
}

export interface WatchDeadline {
  /** Epoch ms the watch must be finished by. */
  readonly at: number
  remainingMs(): number
  /** Whether a stage that needs `ms` can still start. */
  allows(ms: number): boolean
  /**
   * The time a stage may take: its cap, cut to what is left less `reserveMs`. Throws
   * {@link watchTimedOut} when less than `minMs` would be left, so the stage is never started.
   */
  stageMs(capMs: number, opts?: { reserveMs?: number; minMs?: number }): number
}

export function startWatchDeadline(budgetMs = WATCH_DEADLINE_MS, now: () => number = Date.now): WatchDeadline {
  const at = now() + budgetMs
  return {
    at,
    remainingMs: () => Math.max(0, at - now()),
    allows: (ms) => at - now() >= ms,
    stageMs(capMs, opts = {}) {
      const ms = capToDeadline(capMs, at, opts.reserveMs ?? 0, now())
      if (ms < (opts.minMs ?? MIN_STAGE_MS)) throw watchTimedOut()
      return ms
    },
  }
}
