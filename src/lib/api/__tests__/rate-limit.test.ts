import { describe, it, expect, beforeEach } from 'vitest'
import { checkRateLimit, __resetRateLimitForTests } from '@/lib/api/rate-limit'

describe('checkRateLimit', () => {
  beforeEach(() => __resetRateLimitForTests())

  it('allows up to maxInWindow calls, then blocks', () => {
    const key = 'user-1'
    for (let i = 0; i < 5; i++) {
      expect(checkRateLimit(key, 5, 60_000).allowed).toBe(true)
    }
    const blocked = checkRateLimit(key, 5, 60_000)
    expect(blocked.allowed).toBe(false)
    expect(blocked.retryAfterSec).toBeGreaterThanOrEqual(1)
  })

  it('scopes limits per key (per user)', () => {
    for (let i = 0; i < 5; i++) checkRateLimit('user-a', 5, 60_000)
    expect(checkRateLimit('user-a', 5, 60_000).allowed).toBe(false)
    // A different key has its own fresh budget.
    expect(checkRateLimit('user-b', 5, 60_000).allowed).toBe(true)
  })

  it('does not record a blocked call (blocked attempts do not inflate the recorded count)', () => {
    const key = 'user-2'
    for (let i = 0; i < 3; i++) checkRateLimit(key, 3, 60_000) // 3 recorded
    // Blocked attempts at the same cap must NOT be recorded.
    expect(checkRateLimit(key, 3, 60_000).allowed).toBe(false)
    expect(checkRateLimit(key, 3, 60_000).allowed).toBe(false)
    // Recorded count is still 3, so raising the cap to 4 allows exactly one more.
    expect(checkRateLimit(key, 4, 60_000).allowed).toBe(true) // 4th recorded
    expect(checkRateLimit(key, 4, 60_000).allowed).toBe(false)
  })

  it('a zero-length window immediately drains (every call allowed)', () => {
    const key = 'user-3'
    // With windowMs=0 every prior timestamp is already outside the window.
    expect(checkRateLimit(key, 1, 0).allowed).toBe(true)
    expect(checkRateLimit(key, 1, 0).allowed).toBe(true)
  })
})
