import { describe, expect, it } from 'vitest'

import {
  QUEUE_MAX_WAIT_MS,
  QUEUE_RETRY_BASE_MS,
  QUEUE_RETRY_JITTER_MS,
  QUEUE_RETRY_MAX_MS,
  queueExpired,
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

describe('chat send queue — deadline', () => {
  it('holds while the wait is short', () => {
    expect(queueExpired({ startedAt: 1_000 }, 1_000 + QUEUE_MAX_WAIT_MS - 1)).toBe(false)
  })

  it('gives up once the wait is spent', () => {
    // The turn being waited on may itself be stuck. Without this the operator's message is held by
    // a loop that never reports, and is recoverable from nowhere.
    expect(queueExpired({ startedAt: 1_000 }, 1_000 + QUEUE_MAX_WAIT_MS)).toBe(true)
  })
})
