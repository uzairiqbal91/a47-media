/**
 * ENG-1927 — every watch fits inside its 330-second lease.
 *
 * The executor holds a `watch_video` claim for 330 s; past that the step can be claimed again and the
 * whole paid watch runs twice. These tests pin the arithmetic: the watch's one clock, plus one
 * stage's overrun, plus the charge and refund, fits inside the tool's own timeout, which fits inside
 * the lease, and walking every stage at its worst case under that clock never runs past it.
 */
import { describe, expect, it } from 'vitest'

import { getAgentToolRegistration } from '@/lib/agent/tool-registry'
import {
  APIFY_SETTLE_RESERVE_MS,
  MIN_MODEL_ATTEMPT_MS,
  MONID_RESERVE_MS,
  startWatchDeadline,
  WATCH_BILLING_MARGIN_MS,
  WATCH_DEADLINE_MS,
  WATCH_STAGE_OVERRUN_MS,
  WATCH_VIDEO_LEASE_SECONDS,
  WATCH_VIDEO_TOOL_TIMEOUT_MS,
} from '@/lib/agent/watch-deadline'
import { WatchVideoError, YOUTUBE_WATCH_TIMEOUT_MS } from '@/lib/agent/watch-video'
import { capToDeadline, MIN_PAID_RUN_MS, paidRunBudget, stageBudgetMs } from '@/lib/net/stage-deadline'

interface Stage {
  name: string
  capMs: number
  /** Clean-up a stage needs after its own timer fires, reserved before it starts. */
  reserveMs?: number
  minMs?: number
}

// Every stage a TikTok watch can run, in order, each at its own fixed limit (the ENG-1927 audit).
const TIKTOK_STAGES: Stage[] = [
  { name: 'short-link resolve', capMs: 15_000 },
  { name: 'Apify TikTok actor', capMs: 100_000, reserveMs: APIFY_SETTLE_RESERVE_MS },
  { name: 'Monid backup', capMs: 45_000, reserveMs: MONID_RESERVE_MS },
  { name: 'download', capMs: 90_000 },
  { name: 'captions', capMs: 15_000 },
  { name: 'HDR probe', capMs: 30_000 },
  { name: 'shrink probe', capMs: 30_000 },
  { name: 'ffmpeg (tone-mapped)', capMs: 120_000 },
  { name: 'ffmpeg (plain fallback)', capMs: 120_000 },
  { name: 'Gemini', capMs: 200_000, minMs: MIN_MODEL_ATTEMPT_MS },
  { name: 'Gemini safety retry', capMs: 200_000, minMs: MIN_MODEL_ATTEMPT_MS },
]

const YOUTUBE_STAGES: Stage[] = [
  { name: 'length check (three 8 s reads)', capMs: 24_000 },
  { name: 'Gemini', capMs: YOUTUBE_WATCH_TIMEOUT_MS, minMs: MIN_MODEL_ATTEMPT_MS },
  { name: 'Gemini safety retry', capMs: YOUTUBE_WATCH_TIMEOUT_MS, minMs: MIN_MODEL_ATTEMPT_MS },
  { name: 'Monid captions', capMs: 45_000, reserveMs: MONID_RESERVE_MS },
]

const leaseMs = WATCH_VIDEO_LEASE_SECONDS * 1000
const naiveSum = (stages: Stage[]) => stages.reduce((sum, s) => sum + s.capMs + (s.reserveMs ?? 0), 0)

/** Run every stage for ALL the time it is given (and its full clean-up); return when the watch ends. */
function walkWorstCase(stages: Stage[]): { elapsedMs: number; ran: string[]; timedOut: boolean } {
  let clock = 0
  const deadline = startWatchDeadline(WATCH_DEADLINE_MS, () => clock)
  const ran: string[] = []
  for (const stage of stages) {
    let granted: number
    try {
      granted = deadline.stageMs(stage.capMs, { reserveMs: stage.reserveMs, minMs: stage.minMs })
    } catch (error) {
      expect(error).toBeInstanceOf(WatchVideoError)
      expect((error as WatchVideoError).code).toBe('timed_out')
      return { elapsedMs: clock, ran, timedOut: true }
    }
    ran.push(stage.name)
    clock += granted + (stage.reserveMs ?? 0)
  }
  return { elapsedMs: clock, ran, timedOut: false }
}

describe('ENG-1927 — the limits nest', () => {
  it('watch clock + one overrun + charge and refund ≤ the tool timeout ≤ the lease', () => {
    expect(WATCH_DEADLINE_MS + WATCH_STAGE_OVERRUN_MS + WATCH_BILLING_MARGIN_MS).toBeLessThanOrEqual(WATCH_VIDEO_TOOL_TIMEOUT_MS)
    expect(WATCH_VIDEO_TOOL_TIMEOUT_MS).toBeLessThanOrEqual(leaseMs)
  })

  it('the registry uses the same tool timeout', () => {
    expect(getAgentToolRegistration('watch_video')?.timeoutMs).toBe(WATCH_VIDEO_TOOL_TIMEOUT_MS)
  })
})

describe('ENG-1927 — every stage at its worst case still ends inside the lease', () => {
  for (const [platform, stages] of [['TikTok', TIKTOK_STAGES], ['YouTube', YOUTUBE_STAGES]] as const) {
    it(`${platform}: the fixed limits alone would overrun the lease; under the clock the watch ends in time`, () => {
      // Why the clock exists: the stage limits, end to end, are more than the lease.
      expect(naiveSum(stages)).toBeGreaterThan(leaseMs)

      const walk = walkWorstCase(stages)
      expect(walk.timedOut).toBe(true) // it ends with the named, refundable error…
      expect(walk.elapsedMs).toBeLessThanOrEqual(WATCH_DEADLINE_MS) // …on its own clock…
      expect(walk.elapsedMs + WATCH_STAGE_OVERRUN_MS + WATCH_BILLING_MARGIN_MS).toBeLessThanOrEqual(leaseMs) // …inside the lease
    })
  }

  it('a backup model attempt is not started with less than a real attempt left', () => {
    let clock = 0
    const deadline = startWatchDeadline(WATCH_DEADLINE_MS, () => clock)
    clock = WATCH_DEADLINE_MS - MIN_MODEL_ATTEMPT_MS + 1
    expect(() => deadline.stageMs(200_000, { minMs: MIN_MODEL_ATTEMPT_MS })).toThrow(/took too long/)
    expect(deadline.allows(MIN_MODEL_ATTEMPT_MS)).toBe(false)
  })

  it('a fast watch keeps every limit exactly as it was', () => {
    const clock = 0
    const deadline = startWatchDeadline(WATCH_DEADLINE_MS, () => clock)
    expect(deadline.stageMs(100_000, { reserveMs: APIFY_SETTLE_RESERVE_MS })).toBe(100_000)
    expect(deadline.stageMs(200_000, { minMs: MIN_MODEL_ATTEMPT_MS })).toBe(200_000)
  })
})

describe('stage-deadline', () => {
  it('no deadline: the cap, untouched', () => {
    expect(capToDeadline(90_000)).toBe(90_000)
    expect(stageBudgetMs(45_000, undefined, MONID_RESERVE_MS)).toBe(45_000)
  })

  it('cuts to what is left less the reserve, never negative, and refuses a stage with almost nothing left', () => {
    expect(capToDeadline(90_000, 1_060_000, 0, 1_000_000)).toBe(60_000)
    expect(capToDeadline(45_000, 1_060_000, MONID_RESERVE_MS, 1_000_000)).toBe(25_000)
    expect(capToDeadline(90_000, 1_000_000, 0, 1_010_000)).toBe(0)
    expect(stageBudgetMs(90_000, 1_002_000, 0, 1_000_000)).toBeNull()
  })

  it('a paid run is not started with only a few seconds left, and its timeout ends before the wait', () => {
    const now = 1_000_000
    // Full TikTok budget: the actor keeps its 90 s timeout inside the 100 s wait.
    expect(paidRunBudget(100_000, 90, undefined, APIFY_SETTLE_RESERVE_MS, now)).toEqual({ waitMs: 100_000, timeoutSecs: 90 })
    // Facebook video used to set the actor timeout equal to (or past) the wait, so the two ended together.
    const facebook = paidRunBudget(75_000, 90, undefined, APIFY_SETTLE_RESERVE_MS, now)
    expect(facebook).not.toBeNull()
    expect(facebook!.timeoutSecs * 1000).toBeLessThan(facebook!.waitMs)
    // A few seconds left still clears the 3 s stage minimum, and must not start a billed run.
    const fewSecondsLeft = now + APIFY_SETTLE_RESERVE_MS + 8_000
    expect(stageBudgetMs(100_000, fewSecondsLeft, APIFY_SETTLE_RESERVE_MS, now)).toBe(8_000)
    expect(paidRunBudget(100_000, 90, fewSecondsLeft, APIFY_SETTLE_RESERVE_MS, now)).toBeNull()
    // Just enough time: started, and the actor times out before we stop waiting.
    const tight = paidRunBudget(100_000, 90, now + APIFY_SETTLE_RESERVE_MS + MIN_PAID_RUN_MS, APIFY_SETTLE_RESERVE_MS, now)
    expect(tight).not.toBeNull()
    expect(tight!.waitMs).toBe(MIN_PAID_RUN_MS)
    expect(tight!.timeoutSecs * 1000).toBeLessThan(tight!.waitMs)
  })
})
