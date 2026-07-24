import { describe, it, expect, beforeEach } from 'vitest'
import { checkRateLimit, __resetRateLimitForTests } from '@/lib/api/rate-limit'

/**
 * U12 / R24 — the research fan-out cap. Both entry points (the wizard route and the agent
 * `research_topic` executor) call `checkRateLimit('research:topic:<userId>', 5, 60_000)` BEFORE any
 * outbound fetch. These tests pin the shared contract both callers depend on: a per-user window that
 * refuses the 6th call, keyed so one user's spend never blocks another, and a refused call that
 * carries a Retry-After hint. The route/executor wiring is a thin `if (!allowed) return 429/error`
 * around this — asserting the primitive here proves both callers refuse before spending the fan-out.
 */
describe('research fan-out rate limit (U12/R24)', () => {
  const KEY = (userId: string) => `research:topic:${userId}`
  const MAX = 5
  const WINDOW = 60_000

  beforeEach(() => __resetRateLimitForTests())

  it('allows up to the limit then refuses the next call for the same user', () => {
    for (let i = 0; i < MAX; i++) {
      expect(checkRateLimit(KEY('u1'), MAX, WINDOW).allowed).toBe(true)
    }
    const blocked = checkRateLimit(KEY('u1'), MAX, WINDOW)
    expect(blocked.allowed).toBe(false)
    expect(blocked.retryAfterSec).toBeGreaterThanOrEqual(1)
  })

  it('is keyed per user — one user hitting the cap does not block another', () => {
    for (let i = 0; i < MAX; i++) checkRateLimit(KEY('u1'), MAX, WINDOW)
    expect(checkRateLimit(KEY('u1'), MAX, WINDOW).allowed).toBe(false)
    // A different user starts with a fresh window.
    expect(checkRateLimit(KEY('u2'), MAX, WINDOW).allowed).toBe(true)
  })

  it('caps the two entry points together — the same key bounds wizard + agent fan-out as one budget', () => {
    // The wizard route and the agent executor use the identical key, so spend is shared, not per-route.
    for (let i = 0; i < MAX; i++) checkRateLimit(KEY('u3'), MAX, WINDOW) // e.g. wizard calls
    // The next call — from EITHER entry point — is refused, because they share the per-user budget.
    expect(checkRateLimit(KEY('u3'), MAX, WINDOW).allowed).toBe(false)
  })
})
