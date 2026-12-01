/**
 * ENG-1541 — hold, settle, refund, the weekly cap, and run-on-A47.
 * No live database: the billing fake stands in for deduct_credits and the round rows.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { BillingFakeDb, seedWorkspace } from '@/lib/usage/__tests__/billing-fake-db'
import { formatResetForEmail } from '@/lib/usage/limit-email'
import { styleRedoHoldCents, styleSetHoldCents, usageCents } from '@/lib/usage/prices'
import {
  beginStyleSetCharge,
  countStyleRoundsThisWeek,
  finishStyleSetCharge,
  quoteStyleRound,
  styleRoundCap,
  styleRoundsAhead,
  styleRoundWindow,
} from '@/lib/usage/style-set-billing'

vi.mock('@/lib/ops/report-ops-alert', () => ({
  reportOpsAlert: vi.fn(async () => ({ outcome: 'inserted', alertId: 'alert-1', context: {}, status: 'open', occurrenceCount: 1 })),
}))

const NOW = Date.parse('2026-10-22T04:00:00.000Z')
const PERIOD = '2026-10-20T00:00:00.000Z'
const VARIATION = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const REDO = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2'
const ROUND = 'this-round'

/** A workspace with `rounds` finished rounds this week and, unless told not to, this round's own row. */
function ready(rounds: number, withRound = true): BillingFakeDb {
  const db = new BillingFakeDb()
  seedWorkspace(db)
  db.rows('credits').push({ publisher_id: 'client-1', balance: 0 })
  db.rows('usage_allowances').push({
    publisher_id: 'client-1',
    weekly_limit_cents: 5000,
    used_cents: 0,
    period_start: PERIOD,
    anchor_at: PERIOD,
  })
  db.left['client-1'] = 5000
  const window = styleRoundWindow(PERIOD, NOW)
  for (let i = 0; i < rounds; i += 1) {
    db.rows('brand_style_generations').push({
      id: `round-${i}`,
      client_workspace_id: 'ws-1',
      status: 'ready',
      created_at: new Date(Date.parse(window.windowStart) + 60_000 * (i + 1)).toISOString(),
    })
  }
  db.rows('brand_style_variations').push(
    { id: VARIATION, generation_id: ROUND, letter: 'A', version: 1, charge_status: null, charge: null },
    { id: REDO, generation_id: ROUND, letter: 'A', version: 2, charge_status: null, charge: null },
  )
  if (withRound) startRound(db)
  return db
}

/** This round's own row, started after the seeded ones. */
function startRound(db: BillingFakeDb, id = ROUND, minutes = 30): void {
  if (db.rows('brand_style_generations').some((row) => row.id === id)) return
  db.rows('brand_style_generations').push({
    id,
    client_workspace_id: 'ws-1',
    status: 'running',
    created_at: new Date(Date.parse(styleRoundWindow(PERIOD, NOW).windowStart) + 60_000 * minutes).toISOString(),
  })
}

function begin(db: BillingFakeDb, over: Partial<Parameters<typeof beginStyleSetCharge>[1]> = {}) {
  return beginStyleSetCharge(db as never, {
    workspaceId: 'ws-1',
    actorUserId: 'staff-actor',
    generationId: ROUND,
    variationId: VARIATION,
    now: NOW,
    ...over,
  })
}

function variation(db: BillingFakeDb, id = VARIATION) {
  return db.rows('brand_style_variations').find((row) => row.id === id)
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.mocked(reportOpsAlert).mockClear()
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('ENG-1541 cap', () => {
  it('names the reset day once the brand has made 3 rounds, and a redo does not count', () => {
    const blocked = styleRoundCap({
      roundsThisWeek: 3,
      resetsAt: '2026-10-14T15:00:00.000Z',
      redo: false,
    })
    expect(blocked.ok).toBe(false)
    if (!blocked.ok) {
      expect(blocked.message).toContain('3 style rounds')
      expect(blocked.message).toContain('Wednesday 14 October at 15:00 UTC')
      expect(blocked.message).toContain('Redoing one set does not count')
    }
    expect(styleRoundCap({ roundsThisWeek: 3, resetsAt: '2026-10-14T15:00:00.000Z', redo: true }).ok).toBe(true)
    expect(styleRoundCap({ roundsThisWeek: 2, resetsAt: '2026-10-14T15:00:00.000Z', redo: false }).ok).toBe(true)
  })

  it('counts only rounds inside this week', async () => {
    const db = ready(2, false)
    const window = styleRoundWindow(PERIOD, NOW)
    db.rows('brand_style_generations').push({
      id: 'old',
      client_workspace_id: 'ws-1',
      created_at: '2026-10-01T00:00:00.000Z',
    })
    await expect(countStyleRoundsThisWeek(db as never, 'ws-1', window.windowStart, window.resetsAt)).resolves.toBe(2)
  })

  it('keeps reel rounds and carousel rounds apart: reels have their own ceiling of 10 (ENG-1759)', async () => {
    const window = styleRoundWindow(PERIOD, NOW)
    // Three carousel rounds this week (the carousel cap is full) plus nine reel rounds.
    const db = ready(3, false)
    for (let i = 0; i < 9; i += 1) {
      db.rows('brand_style_generations').push({
        id: `reel-${i}`, client_workspace_id: 'ws-1', status: 'ready', kind: 'reel',
        created_at: new Date(Date.parse(window.windowStart) + 60_000 * (10 + i)).toISOString(),
      })
    }
    await expect(countStyleRoundsThisWeek(db as never, 'ws-1', window.windowStart, window.resetsAt)).resolves.toBe(3)
    await expect(countStyleRoundsThisWeek(db as never, 'ws-1', window.windowStart, window.resetsAt, 'reel')).resolves.toBe(9)

    // The tenth reel round is still allowed although the carousel cap is full...
    db.rows('brand_style_generations').push({ id: 'reel-10th', client_workspace_id: 'ws-1', status: 'running', kind: 'reel', created_at: new Date(Date.parse(window.windowStart) + 60_000 * 30).toISOString() })
    db.rows('brand_style_variations').push({ id: 'reel-10th-A', generation_id: 'reel-10th', letter: 'A', version: 1, charge_status: null })
    expect(await begin(db, { generationId: 'reel-10th', variationId: 'reel-10th-A' })).toMatchObject({ ok: true })

    // ...the eleventh is refused with the reel wording...
    db.rows('brand_style_generations').push({ id: 'reel-11th', client_workspace_id: 'ws-1', status: 'running', kind: 'reel', created_at: new Date(Date.parse(window.windowStart) + 60_000 * 31).toISOString() })
    db.rows('brand_style_variations').push({ id: 'reel-11th-A', generation_id: 'reel-11th', letter: 'A', version: 1, charge_status: null })
    const eleventh = await begin(db, { generationId: 'reel-11th', variationId: 'reel-11th-A' })
    expect(eleventh).toMatchObject({ ok: false, outcome: 'cap' })
    expect((eleventh as { message: string }).message).toContain('10 reel rounds this week')

    // ...and a fourth carousel round is still refused: reels never freed a carousel place.
    startRound(db, 'fourth-carousel', 40)
    db.rows('brand_style_variations').push({ id: 'fourth-carousel-A', generation_id: 'fourth-carousel', letter: 'A', version: 1, charge_status: null })
    expect(await begin(db, { generationId: 'fourth-carousel', variationId: 'fourth-carousel-A' })).toMatchObject({ ok: false, outcome: 'cap' })
  })

  it('quotes reel rounds against 10 and carousel rounds against 3 (ENG-1759)', async () => {
    const window = styleRoundWindow(PERIOD, NOW)
    const db = ready(2, false)
    db.rows('brand_style_generations').push({ id: 'one-reel', client_workspace_id: 'ws-1', status: 'ready', kind: 'reel', created_at: new Date(Date.parse(window.windowStart) + 60_000 * 9).toISOString() })
    const carousel = await quoteStyleRound(db as never, { workspaceId: 'ws-1', actorUserId: 'staff-actor', now: NOW })
    const reel = await quoteStyleRound(db as never, { workspaceId: 'ws-1', actorUserId: 'staff-actor', now: NOW, kind: 'reel' })
    expect(carousel).toMatchObject({ roundsLeftThisWeek: 1, blocked: null })
    expect(reel).toMatchObject({ roundsLeftThisWeek: 9, blocked: null })
  })

  it('lets every set of the third round through and stops the fourth, never counting a round against itself', async () => {
    const db = ready(2)
    startRound(db)
    for (const letter of ['A', 'B', 'C', 'D', 'E']) {
      db.rows('brand_style_variations').push({ id: `set-${letter}`, generation_id: ROUND, letter, version: 1, charge_status: null })
      const set = await begin(db, { variationId: `set-${letter}` })
      expect(set.ok, `set ${letter}`).toBe(true)
    }
    startRound(db, 'fourth-round', 40)
    db.rows('brand_style_variations').push({ id: 'fourth-A', generation_id: 'fourth-round', letter: 'A', version: 1, charge_status: null })
    const fourth = await begin(db, { generationId: 'fourth-round', variationId: 'fourth-A' })
    expect(fourth).toMatchObject({ ok: false, outcome: 'cap' })
  })

  it('does not count a failed round, and ranks two rounds started together so only one gets the last place', async () => {
    const db = ready(3)
    db.rows('brand_style_generations')[0].status = 'failed'
    startRound(db, 'first-click', 30)
    startRound(db, 'second-click', 30)
    const window = styleRoundWindow(PERIOD, NOW)
    await expect(styleRoundsAhead(db as never, 'ws-1', 'first-click', window.windowStart, window.resetsAt)).resolves.toBe(2)
    await expect(styleRoundsAhead(db as never, 'ws-1', 'second-click', window.windowStart, window.resetsAt)).resolves.toBe(3)
    db.rows('brand_style_variations').push(
      { id: 'first-A', generation_id: 'first-click', letter: 'A', version: 1, charge_status: null },
      { id: 'second-A', generation_id: 'second-click', letter: 'A', version: 1, charge_status: null },
    )
    await expect(begin(db, { generationId: 'first-click', variationId: 'first-A' })).resolves.toMatchObject({ ok: true })
    await expect(begin(db, { generationId: 'second-click', variationId: 'second-A' })).resolves.toMatchObject({ ok: false, outcome: 'cap' })
  })

  it('lets a round started last week finish after the reset, even when this week is full', async () => {
    const db = ready(3)
    const lastWeek = new Date(Date.parse(styleRoundWindow(PERIOD, NOW).windowStart) - 60_000).toISOString()
    const row = db.rows('brand_style_generations').find((round) => round.id === ROUND)
    expect(row).toBeTruthy()
    row!.created_at = lastWeek
    await expect(begin(db)).resolves.toMatchObject({ ok: true })
  })

  it('stops with an error when the usage week cannot be read, instead of guessing a week', async () => {
    const db = ready(0)
    startRound(db)
    const from = db.from
    db.from = ((table: string) => {
      const query = from(table)
      if (table !== 'usage_allowances') return query
      return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: { message: 'boom' } }) }) }) }
    }) as never
    await expect(begin(db)).resolves.toMatchObject({ ok: false, outcome: 'error' })
    expect(db.deducts).toEqual([])
  })
})

describe('ENG-1541 hold, settle, refund', () => {
  it('holds one set as media usage, then settles down to the exact cost', async () => {
    const db = ready(0)
    const begun = await beginStyleSetCharge(db as never, {
      workspaceId: 'ws-1',
      actorUserId: 'staff-actor',
      generationId: ROUND,
      variationId: VARIATION,
      now: NOW,
    })
    expect(begun.ok).toBe(true)
    if (!begun.ok) return
    expect(begun.holdCents).toBe(styleSetHoldCents())
    expect(begun.charge.cents).toBe(53)
    expect(db.deducts).toEqual([expect.objectContaining({ amount: 53, publisherId: 'client-1' })])
    expect(db.rows('workspace_usage_events')[0]).toMatchObject({ kind: 'media', cents: 53, paid_by: 'client' })
    expect(variation(db)).toMatchObject({ charge_status: 'held', charge_cents: 53, charge_dedupe_key: `style-set:${VARIATION}` })

    const finished = await finishStyleSetCharge(db as never, {
      charge: begun.charge,
      variationId: VARIATION,
      letter: 'A',
      version: 1,
      result: 'painted',
      costUsd: 0.1,
      costComplete: true,
    })
    expect(finished).toEqual({ outcome: 'settled', chargedCents: usageCents(0.1), refundedCents: 53 - usageCents(0.1) })
    expect(db.refunds.map((refund) => refund.fn)).toEqual(['refund_usage_difference'])
    expect(vi.mocked(reportOpsAlert)).not.toHaveBeenCalled()
    expect(variation(db)?.charge_status).toBe('settled')

    // A late "failed" for a set that already settled moves no money.
    const late = await finishStyleSetCharge(db as never, {
      charge: begun.charge, variationId: VARIATION, letter: 'A', version: 1, result: 'failed',
    })
    expect(late).toEqual({ outcome: 'already_finished' })
    expect(db.refunds.map((refund) => refund.fn)).toEqual(['refund_usage_difference'])
  })

  it('refunds a retried failure once, and a retry after the refund does not paint for free', async () => {
    const db = ready(0)
    startRound(db)
    const first = await begin(db)
    if (!first.ok) throw new Error('hold should succeed')
    const fail = () => finishStyleSetCharge(db as never, {
      charge: first.charge, variationId: VARIATION, letter: 'D', version: 1, result: 'failed',
    })
    await expect(fail()).resolves.toEqual({ outcome: 'refunded', refunded: true })
    await expect(fail()).resolves.toEqual({ outcome: 'already_finished' })
    expect(db.refunds.map((refund) => refund.fn)).toEqual(['refund_credits'])
    expect(db.left['client-1']).toBe(5000)

    const again = await begin(db)
    expect(again).toMatchObject({ ok: false, outcome: 'error' })
    expect(db.deducts).toHaveLength(1)
  })

  it('records a refund that may not have gone through as indeterminate and alerts', async () => {
    const db = ready(0)
    startRound(db)
    const begun = await begin(db)
    if (!begun.ok) throw new Error('hold should succeed')
    const rpc = db.rpc
    db.rpc = (async (fn: string, args: Record<string, unknown>) => (
      fn === 'refund_credits' ? { data: null, error: { message: 'timeout' } } : rpc(fn, args)
    )) as typeof db.rpc
    await expect(finishStyleSetCharge(db as never, {
      charge: begun.charge, variationId: VARIATION, letter: 'A', version: 1, result: 'failed',
    })).resolves.toEqual({ outcome: 'refunded', refunded: false })
    expect(variation(db)?.charge_status).toBe('indeterminate')
  })

  it('refunds a definite failure once, and does not refund an unknown result', async () => {
    const db = ready(0)
    const begun = await beginStyleSetCharge(db as never, {
      workspaceId: 'ws-1',
      actorUserId: 'staff-actor',
      generationId: ROUND,
      variationId: VARIATION,
      now: NOW,
    })
    if (!begun.ok) throw new Error('hold should succeed')
    const failed = await finishStyleSetCharge(db as never, {
      charge: begun.charge,
      variationId: VARIATION,
      letter: 'B',
      version: 1,
      result: 'failed',
    })
    expect(failed).toEqual({ outcome: 'refunded', refunded: true })
    expect(db.refunds.map((refund) => refund.fn)).toEqual(['refund_credits'])
    expect(db.left['client-1']).toBe(5000)

    expect(variation(db)?.charge_status).toBe('refunded')

    // Another set whose result is unknown: indeterminate, alerted, never refunded.
    const other = ready(0)
    const held = await beginStyleSetCharge(other as never, {
      workspaceId: 'ws-1',
      actorUserId: 'staff-actor',
      generationId: ROUND,
      variationId: VARIATION,
      now: NOW,
    })
    if (!held.ok) throw new Error('hold should succeed')
    const unknown = await finishStyleSetCharge(other as never, {
      charge: held.charge,
      variationId: VARIATION,
      letter: 'B',
      version: 1,
      result: 'unknown',
    })
    expect(unknown).toEqual({ outcome: 'indeterminate' })
    expect(variation(other)?.charge_status).toBe('indeterminate')
    expect(other.refunds).toEqual([])
    expect(vi.mocked(reportOpsAlert)).toHaveBeenCalledWith(other, expect.objectContaining({
      kind: 'style_set_charge_indeterminate',
      dedupeKey: `style-set:${VARIATION}`,
    }))
  })

  it('stops at 3 rounds, lets a redo through, and lets staff run on A47 when the client is out of usage', async () => {
    const capped = ready(3)
    const blocked = await beginStyleSetCharge(capped as never, {
      workspaceId: 'ws-1',
      actorUserId: 'staff-actor',
      generationId: ROUND,
      variationId: VARIATION,
      now: NOW,
    })
    expect(blocked.ok).toBe(false)
    if (!blocked.ok) {
      expect(blocked.outcome).toBe('cap')
      expect(blocked.message).toContain(formatResetForEmail(styleRoundWindow(PERIOD, NOW).resetsAt))
      expect(blocked.message).toContain('3 style rounds')
    }
    expect(capped.deducts).toEqual([])

    const redo = await beginStyleSetCharge(capped as never, {
      workspaceId: 'ws-1',
      actorUserId: 'staff-actor',
      generationId: ROUND,
      variationId: REDO,
      now: NOW,
    })
    expect(redo.ok).toBe(true)
    if (redo.ok) expect(redo.holdCents).toBe(styleRedoHoldCents())

    const broke = ready(0)
    broke.left['client-1'] = 0
    broke.rows('usage_allowances')[0].used_cents = 5000
    const refused = await beginStyleSetCharge(broke as never, {
      workspaceId: 'ws-1',
      actorUserId: 'staff-actor',
      generationId: ROUND,
      variationId: VARIATION,
      now: NOW,
    })
    expect(refused).toMatchObject({ ok: false, outcome: 'out_of_usage', canRunOnA47: true })
    expect(broke.deducts).toEqual([])

    const onA47 = await beginStyleSetCharge(broke as never, {
      workspaceId: 'ws-1',
      actorUserId: 'staff-actor',
      generationId: ROUND,
      variationId: VARIATION,
      runOnA47: true,
      now: NOW,
    })
    expect(onA47.ok).toBe(true)
    if (onA47.ok) {
      expect(onA47.charge).toMatchObject({ paidBy: 'a47', a47Reason: 'staff_confirmed' })
    }
  })

  it('a retried set that is already held keeps its hold: no second deduct, no cap, no balance check', async () => {
    const db = ready(2)
    db.left['client-1'] = 60
    const first = await begin(db)
    if (!first.ok) throw new Error('hold should succeed')
    expect(db.left['client-1']).toBe(7)
    // The week fills up and the balance is nearly gone; the retry still gets the same hold back.
    startRound(db, 'later-round', 5)
    const retry = await begin(db, { runOnA47: true })
    expect(retry).toMatchObject({ ok: true, holdCents: 53, charge: { cents: 53, chargedTo: 'client-1', paidBy: 'client' } })
    expect(db.deducts).toHaveLength(1)
  })

  it('a retry after a crash mid-deduct replays the payer chosen first, never a new one', async () => {
    const db = ready(0)
    // The first attempt chose Run on A47, recorded it, and stopped before the deduct answered.
    Object.assign(variation(db)!, {
      charge_status: 'held',
      charge_cents: 53,
      charge: { payer: { paidBy: 'a47', a47Reason: 'staff_confirmed', chargeTo: 'staff-actor', billingPublisherId: 'client-1' }, holdCents: 53, attempt: 'first' },
    })
    const retry = await begin(db)
    expect(retry).toMatchObject({ ok: true, charge: { paidBy: 'a47', chargedTo: 'staff-actor' } })
    expect(db.deducts.map((call) => call.publisherId)).toEqual(['staff-actor'])
    expect(db.left['client-1']).toBe(5000)
    expect((variation(db)?.charge as { result?: unknown }).result).toBeDefined()
  })

  it('takes the redo price and skips the cap from the stored version, not from the caller', async () => {
    const capped = ready(3)
    const first = await begin(capped, { variationId: VARIATION })
    expect(first).toMatchObject({ ok: false, outcome: 'cap' })
    const redo = await begin(capped, { variationId: REDO })
    expect(redo).toMatchObject({ ok: true, holdCents: styleRedoHoldCents() })
  })

  it("a stale retry that finds its payer out of usage cannot release a newer payer's hold", async () => {
    const db = ready(0)
    Object.assign(variation(db)!, {
      charge_status: 'held',
      charge_cents: 53,
      charge: { payer: { paidBy: 'client', a47Reason: null, chargeTo: 'client-1', billingPublisherId: 'client-1' }, holdCents: 53, attempt: 'old' },
    })
    db.left['client-1'] = 0
    const rpc = db.rpc
    db.rpc = (async (fn: string, args: Record<string, unknown>) => {
      // Meanwhile the first call switched to Run on A47 and recorded that newer decision.
      if (fn === 'deduct_credits') {
        variation(db)!.charge = { payer: { paidBy: 'a47', a47Reason: 'staff_confirmed', chargeTo: 'staff-actor', billingPublisherId: 'client-1' }, holdCents: 53, attempt: 'new' }
      }
      return rpc(fn, args)
    }) as typeof db.rpc
    await expect(begin(db)).resolves.toMatchObject({ ok: false, outcome: 'out_of_usage' })
    expect(variation(db)).toMatchObject({ charge_status: 'held', charge: { attempt: 'new' } })
  })

  it('releases its own hold decision when its payer is out of usage', async () => {
    const db = ready(0)
    Object.assign(variation(db)!, {
      charge_status: 'held',
      charge_cents: 53,
      charge: { payer: { paidBy: 'client', a47Reason: null, chargeTo: 'client-1', billingPublisherId: 'client-1' }, holdCents: 53, attempt: 'only' },
    })
    db.left['client-1'] = 0
    await expect(begin(db)).resolves.toMatchObject({ ok: false, outcome: 'out_of_usage' })
    expect(variation(db)).toMatchObject({ charge_status: null, charge: null })
  })

  it('a settle whose RPC fails stays settling and settles when finished again', async () => {
    const db = ready(0)
    const begun = await begin(db)
    if (!begun.ok) throw new Error('hold should succeed')
    const rpc = db.rpc
    let down = true
    db.rpc = (async (fn: string, args: Record<string, unknown>) => (
      fn === 'refund_usage_difference' && down ? { data: null, error: { message: 'timeout' } } : rpc(fn, args)
    )) as typeof db.rpc
    const paint = () => finishStyleSetCharge(db as never, {
      charge: begun.charge, variationId: VARIATION, letter: 'A', version: 1, result: 'painted', costUsd: 0.1, costComplete: true,
    })
    await expect(paint()).resolves.toMatchObject({ outcome: 'settled', chargedCents: 53, settlePending: true })
    expect(variation(db)?.charge_status).toBe('settling')
    down = false
    await expect(paint()).resolves.toEqual({ outcome: 'settled', chargedCents: usageCents(0.1), refundedCents: 53 - usageCents(0.1) })
    expect(variation(db)?.charge_status).toBe('settled')
  })

  it('an unknown result for a set already finished is not reported as an unrefunded hold', async () => {
    const db = ready(0)
    const begun = await begin(db)
    if (!begun.ok) throw new Error('hold should succeed')
    variation(db)!.charge_status = 'settled'
    await expect(finishStyleSetCharge(db as never, {
      charge: begun.charge, variationId: VARIATION, letter: 'A', version: 1, result: 'unknown',
    })).resolves.toEqual({ outcome: 'already_finished' })
    expect(vi.mocked(reportOpsAlert)).not.toHaveBeenCalled()
  })

  it('tells ops when a retry finds a refund or settle that never finished', async () => {
    const db = ready(0)
    variation(db)!.charge_status = 'refunding'
    await expect(begin(db)).resolves.toMatchObject({ ok: false, outcome: 'error' })
    expect(vi.mocked(reportOpsAlert)).toHaveBeenCalledWith(db, expect.objectContaining({ kind: 'style_set_charge_indeterminate' }))
  })

  it('a refund in flight is visible, and a second failure report moves nothing', async () => {
    const db = ready(0)
    const begun = await begin(db)
    if (!begun.ok) throw new Error('hold should succeed')
    variation(db)!.charge_status = 'refunding'
    await expect(finishStyleSetCharge(db as never, {
      charge: begun.charge, variationId: VARIATION, letter: 'A', version: 1, result: 'failed',
    })).resolves.toEqual({ outcome: 'already_finished' })
    expect(db.refunds).toEqual([])
  })

  it('a settle interrupted after its claim can be finished again (the settle RPC is deduplicated)', async () => {
    const db = ready(0)
    const begun = await begin(db)
    if (!begun.ok) throw new Error('hold should succeed')
    variation(db)!.charge_status = 'settling'
    const finished = await finishStyleSetCharge(db as never, {
      charge: begun.charge, variationId: VARIATION, letter: 'A', version: 1, result: 'painted', costUsd: 0.1, costComplete: true,
    })
    expect(finished).toMatchObject({ outcome: 'settled' })
    expect(variation(db)?.charge_status).toBe('settled')
  })

  it('never names the option as the ledger run (related_run_id is a foreign key to runs)', async () => {
    const db = ready(0)
    const rpc = db.rpc
    const deductArgs: Array<Record<string, unknown>> = []
    db.rpc = (async (fn: string, args: Record<string, unknown>) => {
      if (fn === 'deduct_credits') deductArgs.push(args)
      return rpc(fn, args)
    }) as typeof db.rpc
    await expect(begin(db)).resolves.toMatchObject({ ok: true })
    expect(deductArgs).toHaveLength(1)
    expect(deductArgs[0].p_related_id).toBeNull()
  })

  it("will not charge an option from another round or another workspace's round", async () => {
    const db = ready(0)
    startRound(db)
    db.rows('brand_style_generations').push({ id: 'elsewhere', client_workspace_id: 'ws-2', status: 'running', created_at: PERIOD })
    db.rows('brand_style_variations').push({ id: 'elsewhere-A', generation_id: 'elsewhere', letter: 'A', version: 1, charge_status: null })
    await expect(begin(db, { variationId: 'elsewhere-A' })).resolves.toMatchObject({ ok: false, outcome: 'error' })
    await expect(begin(db, { generationId: 'elsewhere', variationId: 'elsewhere-A' })).resolves.toMatchObject({ ok: false, outcome: 'error' })
    expect(db.deducts).toEqual([])
  })

  it('keeps Run on A47 when the usage read said there was room and the charge then refused', async () => {
    const db = ready(0)
    startRound(db)
    // The read-only check sees room; deduct_credits, under its lock, does not.
    db.rows('usage_allowances')[0].used_cents = 0
    db.left['client-1'] = 0
    const rpc = db.rpc
    db.rpc = (async (fn: string, args: Record<string, unknown>) => (
      fn === 'usage_remaining' ? { data: 5000, error: null } : rpc(fn, args)
    )) as typeof db.rpc
    const onA47 = await begin(db, { runOnA47: true })
    expect(onA47).toMatchObject({ ok: true, charge: { paidBy: 'a47', a47Reason: 'staff_confirmed' } })
  })
})

describe('ENG-1553 a client owner sees "out of usage" before starting, not after the reading', () => {
  // The usage left is read against the clock; hold it at the fixture's week.
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW) })
  afterEach(() => { vi.useRealTimers() })

  /** A brand the client made for themselves and pays for (`is_personal`, no picked payer). */
  function ownBrand(leftCents: number): BillingFakeDb {
    const db = ready(0, false)
    db.rows('client_workspaces')[0] = { ...db.rows('client_workspaces')[0], created_by: 'client-1', is_personal: true, billing_publisher_id: null }
    db.left['client-1'] = leftCents
    db.rows('usage_allowances')[0].used_cents = 5000 - leftCents
    return db
  }

  it('quotes the round, unblocked, when the owner can cover it', async () => {
    const quote = await quoteStyleRound(ownBrand(5000) as never, { workspaceId: 'ws-1', actorUserId: 'client-1', now: NOW })
    expect(quote).toMatchObject({ blocked: null, billing: { paidBy: 'client', billingPublisherId: 'client-1' } })
  })

  it('blocks the start in words when the owner\'s usage left does not cover the whole round', async () => {
    const quote = await quoteStyleRound(ownBrand(100) as never, { workspaceId: 'ws-1', actorUserId: 'client-1', now: NOW })
    expect(quote.blocked?.message).toMatch(/^Your usage left does not cover a round of five style sets \(\$\d+\.\d\d\)\. It comes back when your week resets/)
    const reel = await quoteStyleRound(ownBrand(100) as never, { workspaceId: 'ws-1', actorUserId: 'client-1', now: NOW, kind: 'reel' })
    expect(reel.blocked?.message).toMatch(/^Your usage left does not cover/)
  })

  it('never blocks staff who can still choose Run on A47 when the client is out', async () => {
    const db = ready(0, false)
    db.left['client-1'] = 0
    db.rows('usage_allowances')[0].used_cents = 5000
    const quote = await quoteStyleRound(db as never, { workspaceId: 'ws-1', actorUserId: 'staff-actor', now: NOW })
    expect(quote.blocked).toBeNull()
  })

  it('the weekly cap still wins when both apply', async () => {
    const db = ownBrand(0)
    const window = styleRoundWindow(PERIOD, NOW)
    for (let i = 0; i < 3; i += 1) {
      db.rows('brand_style_generations').push({ id: `cap-${i}`, client_workspace_id: 'ws-1', status: 'ready', created_at: new Date(Date.parse(window.windowStart) + 60_000 * (i + 1)).toISOString() })
    }
    const quote = await quoteStyleRound(db as never, { workspaceId: 'ws-1', actorUserId: 'client-1', now: NOW })
    expect(quote.blocked?.message).toContain('3 style rounds this week')
  })
})

describe('ENG-1553 the owner of a brand A47 pays for (Andre, 1 Dec 2026): A47 is charged, never the owner', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW) })
  afterEach(() => { vi.useRealTimers() })

  /** A brand a client owns that A47 pays for, the owner's own usage empty. */
  function a47PaidBrand(over: Record<string, unknown>): BillingFakeDb {
    const db = ready(0)
    db.rows('client_workspaces')[0] = { ...db.rows('client_workspaces')[0], created_by: 'client-1', is_personal: false, billing_publisher_id: null, ...over }
    db.left['client-1'] = 0
    db.rows('usage_allowances')[0].used_cents = 5000
    return db
  }

  for (const [name, over, reason] of [
    ['a preview brand', { workspace_kind: 'preview' }, 'preview_workspace'],
    ['a brand with no client account picked', {}, 'no_billing_account'],
  ] as const) {
    it(`${name}: the quote is not blocked by the owner's own empty usage`, async () => {
      const quote = await quoteStyleRound(a47PaidBrand(over) as never, { workspaceId: 'ws-1', actorUserId: 'client-1', now: NOW })
      expect(quote.blocked).toBeNull()
      expect(quote.billing).toMatchObject({ paidBy: 'a47', a47Reason: reason, chargeTo: null, actorIsStaff: false })
      const reel = await quoteStyleRound(a47PaidBrand(over) as never, { workspaceId: 'ws-1', actorUserId: 'client-1', now: NOW, kind: 'reel' })
      expect(reel.blocked).toBeNull()
    })

    it(`${name}: the set is held as A47-paid usage and the owner's usage is never touched`, async () => {
      const db = a47PaidBrand(over)
      const begun = await begin(db, { actorUserId: 'client-1' })
      expect(begun).toMatchObject({ ok: true, billing: { paidBy: 'a47', a47Reason: reason, chargeTo: null }, charge: { paidBy: 'a47', chargedTo: null } })
      expect(db.deducts).toEqual([])
      expect(db.left['client-1']).toBe(0)
      expect(variation(db)).toMatchObject({ charge_status: 'held', charge: { payer: { paidBy: 'a47', chargeTo: null } } })
      // Recorded as A47's cost (the same row staff "Run on A47" writes), not dropped.
      expect(db.rows('workspace_usage_events')).toEqual([
        expect.objectContaining({ workspace_id: 'ws-1', paid_by: 'a47', a47_reason: reason, actor_user_id: 'client-1', cents: styleSetHoldCents() }),
      ])
    })
  }

  it('an owner who has unlimited usage keeps the cost on their own (never decremented) ledger, as staff do', async () => {
    const db = a47PaidBrand({ workspace_kind: 'preview' })
    db.rows('publishers').find((row) => row.id === 'client-1')!.unlimited_usage = true
    // The fake's never-decremented accounts are its `staff` set; this owner is still not staff.
    db.staff.add('client-1')
    const begun = await begin(db, { actorUserId: 'client-1' })
    expect(begun).toMatchObject({ ok: true, billing: { paidBy: 'a47', chargeTo: 'client-1', actorIsStaff: false } })
    expect(db.left['client-1']).toBe(0)
  })

  it('a Run on A47 flag from an owner is ignored on a brand billed to them', async () => {
    const db = ready(0)
    db.rows('client_workspaces')[0] = { ...db.rows('client_workspaces')[0], created_by: 'client-1', is_personal: true, billing_publisher_id: null }
    db.left['client-1'] = 0
    db.rows('usage_allowances')[0].used_cents = 5000
    expect(await begin(db, { actorUserId: 'client-1', runOnA47: true })).toMatchObject({ ok: false, outcome: 'out_of_usage', canRunOnA47: false })
    expect(db.rows('workspace_usage_events')).toEqual([])
  })
})
