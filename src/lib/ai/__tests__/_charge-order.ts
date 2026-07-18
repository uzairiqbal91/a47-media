/**
 * U4 (#383) — shared charge-order invariant harness.
 *
 * The free-render window closes only if every video-render site charges (`deduct_credits`) BEFORE it
 * inserts a drain-visible `ai_video_generations {status:'pending'}` row. `drainPendingJobs` submits any
 * `pending` row to the paid provider with no charged-state check, so a `pending` row that exists before
 * its charge commits is a free render.
 *
 * Each site's mock Supabase pushes an event into a shared log: `recordDeduct(dedupeId)` on the
 * `deduct_credits` RPC, `recordPendingInsert(rowId)` when an `ai_video_generations` insert carries
 * `status:'pending'`. Pass the ids the call sites already have (`p_dedupe_id` / the inserted `id`) —
 * they are what lets {@link ChargeOrderLog.assertChargeFirst} pair each insert with ITS OWN charge.
 * A global first-deduct-before-first-insert check is NOT enough: a multi-scene site emitting
 * `[deduct A, insert A, insert B, deduct B]` has scene B drain-visible before its charge (the reopened
 * free-render window) yet passes the global check. The assertion therefore requires, for every pending
 * insert, an EARLIER deduct with the SAME id (falling back to any earlier deduct for id-less events).
 */

import { expect } from 'vitest'

export type ChargeOrderEvent = 'deduct' | 'pending-insert'

export interface ChargeOrderEntry {
  type: ChargeOrderEvent
  id?: string
}

export interface ChargeOrderLog {
  /** Bare event types in order (back-compat convenience for `events[0]`-style assertions). */
  events: ChargeOrderEvent[]
  /** Full entries with the pairing id, in order. */
  entries: ChargeOrderEntry[]
  recordDeduct: (id?: string) => void
  recordPendingInsert: (id?: string) => void
  /** Fail if ANY `pending` insert was recorded before its own `deduct` (the reopened free-render window). */
  assertChargeFirst: () => void
}

export function createChargeOrderLog(): ChargeOrderLog {
  const events: ChargeOrderEvent[] = []
  const entries: ChargeOrderEntry[] = []
  const record = (type: ChargeOrderEvent, id?: string) => {
    events.push(type)
    entries.push({ type, id })
  }
  return {
    events,
    entries,
    recordDeduct: (id?: string) => record('deduct', id),
    recordPendingInsert: (id?: string) => record('pending-insert', id),
    assertChargeFirst: () => {
      const trace = entries.map((e) => e.type + (e.id ? `:${e.id.slice(0, 8)}` : '')).join(' → ')
      entries.forEach((entry, idx) => {
        if (entry.type !== 'pending-insert') return
        const before = entries.slice(0, idx)
        const paired = entry.id
          ? before.some((e) => e.type === 'deduct' && e.id === entry.id)
          : before.some((e) => e.type === 'deduct')
        expect(
          paired,
          `a 'pending' ai_video_generations row${entry.id ? ` (${entry.id.slice(0, 8)})` : ''} was inserted before its deduct_credits — free-render window reopened (events: ${trace})`,
        ).toBe(true)
      })
    },
  }
}
