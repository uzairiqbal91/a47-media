/**
 * ENG-179 — an automation must not stack runs on top of a QUEUED graphic.
 *
 * `prepareRun`'s in-progress guard is what stops a per-minute automation running over itself. A
 * graphic run now ends its turn at `awaiting_image` rather than `completed`, so a guard that counted
 * only `generating` would see "nothing in progress" every minute and enqueue another graphic —
 * a runaway queue that a one-render-per-tick worker could never drain.
 */
import { describe, it, expect } from 'vitest'
import { prepareRun } from '@/lib/automation/orchestrator'
import { IN_FLIGHT_RUN_STATUSES } from '@/lib/content/graphics-queue-status'

/** Captures the statuses the in-progress guard asks about, and answers "one in progress". */
function clientCountingInFlight(): { client: any; asked: string[][] } {
  const asked: string[][] = []
  const client: any = {
    from(table: string) {
      if (table !== 'runs') throw new Error(`unexpected table ${table}`)
      const b: Record<string, unknown> = {}
      let counting = false
      Object.assign(b, {
        update: () => b,
        select: (_c: string, opts?: { count?: string }) => {
          counting = !!opts?.count
          return b
        },
        eq: () => b,
        lt: () => b,
        in: (_col: string, values: string[]) => {
          asked.push(values)
          return b
        },
        then: (onOk: (v: unknown) => unknown) =>
          Promise.resolve(onOk(counting ? { count: 1, error: null } : { data: [], error: null })),
      })
      return b
    },
  }
  return { client, asked }
}

describe('prepareRun in-progress guard', () => {
  it('skips when a graphic from the same automation is still queued', async () => {
    const { client, asked } = clientCountingInFlight()

    const result = await prepareRun(
      { publisherId: 'u1', lensId: 'lens-1', formatSpecId: 'fs-1', automationId: 'auto-1' },
      client,
    )

    expect(result).toEqual({ skipped: true, reason: 'run already in progress' })
    // …and it asked about the queued states, not just `generating`.
    expect(asked[0]).toEqual(expect.arrayContaining(['generating', 'awaiting_image', 'rendering']))
    expect(asked[0]).toEqual(Array.from(IN_FLIGHT_RUN_STATUSES))
  })
})
