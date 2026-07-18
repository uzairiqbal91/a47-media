/**
 * U4 (#383) — shared charge-order invariant harness.
 *
 * The free-render window closes only if every video-render site charges (`deduct_credits`) BEFORE it
 * inserts a drain-visible `ai_video_generations {status:'pending'}` row. `drainPendingJobs` submits any
 * `pending` row to the paid provider with no charged-state check, so a `pending` row that exists before
 * its charge commits is a free render.
 *
 * Each site's mock Supabase pushes an event into a shared log: `recordDeduct()` on the `deduct_credits`
 * RPC, `recordPendingInsert()` when an `ai_video_generations` insert carries `status:'pending'`.
 * {@link ChargeOrderLog.assertChargeFirst} then fails the test if any pending insert was recorded before
 * the first deduct — documenting the invariant so a future refactor can't silently reopen the window.
 */

import { expect } from 'vitest'

export type ChargeOrderEvent = 'deduct' | 'pending-insert'

export interface ChargeOrderLog {
  events: ChargeOrderEvent[]
  recordDeduct: () => void
  recordPendingInsert: () => void
  /** Fail if a `pending` insert was recorded before the first `deduct` (the reopened free-render window). */
  assertChargeFirst: () => void
}

export function createChargeOrderLog(): ChargeOrderLog {
  const events: ChargeOrderEvent[] = []
  return {
    events,
    recordDeduct: () => events.push('deduct'),
    recordPendingInsert: () => events.push('pending-insert'),
    assertChargeFirst: () => {
      const firstPending = events.indexOf('pending-insert')
      if (firstPending === -1) return // no pending insert happened (e.g. insufficient credits) — nothing to order
      const firstDeduct = events.indexOf('deduct')
      expect(
        firstDeduct,
        `a 'pending' ai_video_generations row was inserted before deduct_credits — free-render window reopened (events: ${events.join(' → ')})`,
      ).toBeGreaterThanOrEqual(0)
      expect(firstDeduct).toBeLessThan(firstPending)
    },
  }
}
