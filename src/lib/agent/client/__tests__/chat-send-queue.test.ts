import { describe, expect, it } from 'vitest'

import {
  QUEUE_MAX_UNEXPLAINED_REFUSALS,
  QUEUE_MAX_WAIT_MS,
  QUEUE_RETRY_BASE_MS,
  QUEUE_RETRY_JITTER_MS,
  QUEUE_RETRY_MAX_MS,
  queueGiveUpReason,
  retryDelayMs,
} from '@/lib/agent/client/chat-send-queue'

describe('chat send queue — backoff', () => {
  it('waits before the first re-attempt', () => {
    // Zero would be a busy loop against a route that just refused us.
    expect(retryDelayMs(0, () => 0)).toBe(QUEUE_RETRY_BASE_MS)
  })

  it('lengthens the gap as the wait goes on', () => {
    const gaps = [0, 1, 2, 3].map((attempt) => retryDelayMs(attempt, () => 0))
    expect(gaps).toEqual([...gaps].sort((a, b) => a - b))
    expect(new Set(gaps).size).toBe(gaps.length)
  })

  it('caps the gap, so a long turn is still picked up promptly when it ends', () => {
    expect(retryDelayMs(50, () => 0)).toBe(QUEUE_RETRY_MAX_MS)
  })

  it('spreads two tabs apart', () => {
    // Without jitter, two tabs refused by the same turn retry in lockstep forever: one wins, the
    // other is refused at the identical instant, and the pattern repeats.
    const tabA = retryDelayMs(0, () => 0)
    const tabB = retryDelayMs(0, () => 0.99)
    expect(tabB).toBeGreaterThan(tabA)
    expect(tabB - tabA).toBeLessThan(QUEUE_RETRY_JITTER_MS)
  })
})

describe('chat send queue — when to stop waiting', () => {
  const START = 1_000
  const waited = (ms: number) => START + ms

  it('keeps waiting while a running turn explains every refusal', () => {
    // The regression this replaces: a flat two-minute clock gave up on a healthy article turn and
    // handed the operator their text back while the work they were waiting for was still going.
    const nineMinutes = 9 * 60_000
    expect(queueGiveUpReason({ startedAt: START, unexplainedRefusals: 0 }, waited(nineMinutes)))
      .toBeNull()
  })

  it('stops at the backstop, so a stuck turn cannot hold a message forever', () => {
    expect(queueGiveUpReason({ startedAt: START, unexplainedRefusals: 0 }, waited(QUEUE_MAX_WAIT_MS)))
      .toBe('expired')
    expect(
      queueGiveUpReason({ startedAt: START, unexplainedRefusals: 0 }, waited(QUEUE_MAX_WAIT_MS - 1)),
    ).toBeNull()
  })

  it('stops quickly when nothing running explains the refusal', () => {
    // Seconds, not ten minutes. There is nothing to wait for, so waiting is just silence.
    expect(
      queueGiveUpReason(
        { startedAt: START, unexplainedRefusals: QUEUE_MAX_UNEXPLAINED_REFUSALS },
        waited(20_000),
      ),
    ).toBe('unexplained')
  })

  it('tolerates a single disagreement between the refusal and the task view', () => {
    // The endpoint reports a turn as running for seconds after its stream ends, and answers null in
    // the gap before a new one is visible. One mismatch is timing, not a reason to give up.
    expect(
      queueGiveUpReason(
        { startedAt: START, unexplainedRefusals: QUEUE_MAX_UNEXPLAINED_REFUSALS - 1 },
        waited(20_000),
      ),
    ).toBeNull()
  })
})
