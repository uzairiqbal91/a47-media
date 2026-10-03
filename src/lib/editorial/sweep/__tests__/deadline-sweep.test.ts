import { describe, expect, it } from 'vitest'

import { HELD_REASONS } from '@/lib/editorial/types'

import { runDeadlineSweep } from '../deadline-sweep'
import {
  CLIENT,
  NOW,
  OWNER,
  ROUTINE,
  WS,
  buildContext,
  buildDb,
  eventsOfType,
  itemRow,
  notifications,
  planRow,
  routineRow,
} from './world'

/**
 * ENG-537 — the reversal, and the narrowing that pays for it.
 *
 * Every test here is about ONE product decision: silence at 11:00 publishes. The ones that matter
 * most are the refusals — a paused routine, an untouched risk flag, the cap — because those are what
 * make the reversal something other than "we removed the human".
 */

const items = (rows: Record<string, unknown>[]) => rows.map((row) => itemRow(row as never))

describe('the 11:00 deadline sweep (ENG-537)', () => {
  it('confirms a day nobody answered, queues the picks, and says so', async () => {
    const db = buildDb({
      plans: [planRow()],
      items: items([
        { id: 'item-1', position: 1 },
        { id: 'item-2', position: 2, headline: 'Second story' },
      ]),
    })

    const summary = await runDeadlineSweep(await buildContext(db))

    expect(summary).toMatchObject({ due: 1, confirmed: 1, repaired: 0, queued: 2, held: 0 })
    expect(db.row('daily_plans', 'plan-1')).toMatchObject({
      status: 'confirmed',
      confirmation_kind: 'silence',
      // NOBODY is recorded as the confirmer. `silence` is its own actor and must never be attributed
      // to the routine owner — that number is what tells us later whether D5 was wrong.
      confirmed_by: null,
    })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({
      execution_status: 'queued',
      decision: 'keep',
      auto_approved: true,
      decided_by: null,
    })

    expect(eventsOfType(db, 'confirmed_silence')).toHaveLength(1)
    const bell = notifications(db)
    expect(bell).toHaveLength(1)
    expect(bell[0]).toMatchObject({ type: 'morning_card_confirmed', publisher_id: OWNER })
    // The HOUR is in the sentence: a client who reads "went out as proposed" with no time cannot
    // tell whether a window exists that they missed.
    expect(String(bell[0].message)).toContain('11:00')
    expect(String((bell[0].preview_data as { href: string }).href)).toBe(`/w/${WS}/today`)
  })

  it('HOLDS a risk-flagged pick nobody touched, and tells the client why in plain words', async () => {
    const db = buildDb({
      plans: [planRow()],
      items: items([
        { id: 'item-1', position: 1 },
        { id: 'item-2', position: 2, headline: 'A court case naming someone', risk_flag: true, risk_note: 'names a private individual' },
      ]),
    })

    const summary = await runDeadlineSweep(await buildContext(db))

    expect(summary).toMatchObject({ queued: 1, held: 1 })
    expect(db.row('daily_plan_items', 'item-2')).toMatchObject({
      execution_status: 'held',
      held_reason: HELD_REASONS.riskFlaggedOnSilence,
    })

    const held = notifications(db).find((row) => row.type === 'morning_card_held')
    expect(held).toBeDefined()
    expect(String(held?.message)).toContain('A court case naming someone')
    // The client is told the REASON, not the code.
    expect(String(held?.message)).toContain('flagged it as sensitive')
    expect(String(held?.message)).not.toContain('risk_flagged_on_silence')
  })

  it('ENG-1007 — on a "don\'t post it" routine, holds every pick and never says the day went ahead', async () => {
    const db = buildDb({
      routines: [routineRow({ deadline_silence_action: 'hold' })],
      plans: [planRow()],
      items: items([
        { id: 'item-1', position: 1, headline: 'First story' },
        { id: 'item-2', position: 2, headline: 'Second story' },
      ]),
    })

    const summary = await runDeadlineSweep(await buildContext(db))

    expect(summary).toMatchObject({ confirmed: 1, queued: 0, held: 2 })
    for (const id of ['item-1', 'item-2']) {
      expect(db.row('daily_plan_items', id)).toMatchObject({
        execution_status: 'held',
        held_reason: HELD_REASONS.noApproval,
        auto_approved: false,
      })
    }

    const bell = notifications(db)
    const confirmed = bell.find((row) => row.type === 'morning_card_confirmed')
    expect(confirmed?.title).toBe("Today's plan was not posted")
    expect(String(confirmed?.message)).toContain('Nobody approved today')
    expect(String(confirmed?.message)).toContain('11:00')
    expect(String(confirmed?.message)).not.toContain('went ahead')
    const held = bell.find((row) => row.type === 'morning_card_held')
    expect(String(held?.message)).toContain('First story — nobody approved it by the deadline')
  })

  it('ENG-1007 — a routine left on the default still approves the day exactly as before', async () => {
    const db = buildDb({
      routines: [routineRow({ deadline_silence_action: 'publish' })],
      plans: [planRow()],
      items: items([{ id: 'item-1', position: 1 }]),
    })

    await runDeadlineSweep(await buildContext(db))

    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({
      execution_status: 'queued',
      decision: 'keep',
      auto_approved: true,
      held_reason: null,
    })
  })

  it('lets a risk-flagged pick the client explicitly kept go out', async () => {
    // Andre's rule: the narrowing exists because nobody looked. A pick a person answered HAS been
    // looked at, so the flag stops being a reason to hold it.
    const db = buildDb({
      plans: [planRow()],
      items: items([
        { id: 'item-1', risk_flag: true, decision: 'keep', decided_by: CLIENT, decided_at: '2026-09-06T06:00:00.000Z' },
      ]),
    })

    await runDeadlineSweep(await buildContext(db))

    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({
      execution_status: 'queued',
      // Not auto-approved: a human decided this one, and marking it auto would corrupt the count.
      auto_approved: false,
      decided_by: CLIENT,
    })
  })

  it('applies the silence cap, and a held-for-risk piece does not consume it', async () => {
    const db = buildDb({
      routines: [routineRow({ silence_cap: 1 })],
      plans: [planRow()],
      items: items([
        { id: 'item-1', position: 1, risk_flag: true },
        { id: 'item-2', position: 2, headline: 'Second' },
        { id: 'item-3', position: 3, headline: 'Third' },
      ]),
    })

    const summary = await runDeadlineSweep(await buildContext(db))

    expect(summary).toMatchObject({ queued: 1, held: 2 })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ held_reason: HELD_REASONS.riskFlaggedOnSilence })
    // The cap counts what silence PUBLISHES, so item-2 spends the one slot and item-3 is capped.
    expect(db.row('daily_plan_items', 'item-2')).toMatchObject({ execution_status: 'queued' })
    expect(db.row('daily_plan_items', 'item-3')).toMatchObject({
      execution_status: 'held',
      held_reason: HELD_REASONS.silenceCap,
    })
  })

  it('a silence cap of zero publishes NOTHING', async () => {
    const db = buildDb({
      routines: [routineRow({ silence_cap: 0 })],
      plans: [planRow()],
      items: items([{ id: 'item-1' }]),
    })

    const summary = await runDeadlineSweep(await buildContext(db))
    expect(summary).toMatchObject({ queued: 0, held: 1 })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ held_reason: HELD_REASONS.silenceCap })
  })

  it('leaves a PAUSED routine’s card alone', async () => {
    // §7's first cheap protection: "I'm away this week" and "I did not open the card" are different
    // states, and only the second one publishes.
    const db = buildDb({
      routines: [routineRow({ status: 'paused', paused_at: '2026-09-05T00:00:00.000Z' })],
      plans: [planRow()],
      items: items([{ id: 'item-1' }]),
    })

    const summary = await runDeadlineSweep(await buildContext(db))

    expect(summary).toMatchObject({ due: 0, confirmed: 0, skipped: 1 })
    expect(db.row('daily_plans', 'plan-1')).toMatchObject({ status: 'proposed' })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'pending' })
    expect(notifications(db)).toHaveLength(0)
  })

  it('leaves an ARCHIVED workspace’s card alone even though the routine says active', async () => {
    const db = buildDb({
      workspaces: [{ id: WS, archived_at: '2026-09-05T00:00:00.000Z', created_by: OWNER }],
      plans: [planRow()],
      items: items([{ id: 'item-1' }]),
    })

    const summary = await runDeadlineSweep(await buildContext(db))
    expect(summary).toMatchObject({ confirmed: 0, skipped: 1 })
    expect(db.row('daily_plans', 'plan-1')).toMatchObject({ status: 'proposed' })
  })

  it('does not confirm a card whose deadline has not arrived', async () => {
    const db = buildDb({
      plans: [planRow({ deadline_at: '2026-09-06T13:00:00.000Z' })],
      items: items([{ id: 'item-1' }]),
    })

    const summary = await runDeadlineSweep(await buildContext(db, NOW))
    expect(summary).toMatchObject({ due: 0, confirmed: 0 })
    expect(db.row('daily_plans', 'plan-1')).toMatchObject({ status: 'proposed' })
  })

  it('finishes a confirmation that died between the plan flip and its items', async () => {
    // The crash shape: the plan says `confirmed` and its picks are still `pending`. The plan CAS
    // refuses it on a second attempt, so without the repair pass the day never happens — with the
    // card showing "confirmed".
    const db = buildDb({
      plans: [
        planRow({
          status: 'confirmed',
          confirmation_kind: 'human',
          confirmed_by: CLIENT,
          confirmed_at: '2026-09-06T06:00:00.000Z',
        }),
      ],
      items: items([
        { id: 'item-1', decision: 'keep', decided_by: CLIENT },
        { id: 'item-2', position: 2, headline: 'Risky one', risk_flag: true },
      ]),
    })

    const summary = await runDeadlineSweep(await buildContext(db))

    expect(summary).toMatchObject({ repaired: 1, confirmed: 0 })
    // The plan's OWN stored kind governs: a HUMAN confirmed this day, so silence's risk narrowing
    // must not be applied to it and both pieces run.
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'queued' })
    expect(db.row('daily_plan_items', 'item-2')).toMatchObject({
      execution_status: 'queued',
      held_reason: null,
      auto_approved: false,
    })
    expect(db.row('daily_plans', 'plan-1')).toMatchObject({ confirmed_by: CLIENT, confirmation_kind: 'human' })
  })

  it('a repair that finds nothing left to do announces nothing', async () => {
    const db = buildDb({
      plans: [planRow({ status: 'confirmed', confirmation_kind: 'silence', confirmed_at: '2026-09-06T07:00:00.000Z' })],
      items: items([{ id: 'item-1', execution_status: 'queued', decision: 'keep' }]),
    })

    const summary = await runDeadlineSweep(await buildContext(db))
    expect(summary.repaired).toBe(0)
    expect(notifications(db)).toHaveLength(0)
  })

  it('opens exactly one run row for the routine and closes it succeeded', async () => {
    const db = buildDb({ plans: [planRow()], items: items([{ id: 'item-1' }]) })
    const ctx = await buildContext(db)

    await runDeadlineSweep(ctx)
    await ctx.ledger.closeAll()

    const runs = db.rows('editorial_routine_runs')
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({
      routine_id: ROUTINE,
      client_workspace_id: WS,
      plan_id: 'plan-1',
      kind: 'deadline_sweep',
      status: 'succeeded',
    })
    expect(runs[0].summary).toMatchObject({ confirmed: 1, queued: 1 })
  })

  it('writes NO run row for a tick that did nothing', async () => {
    // A row per routine per tick would bury the ticks where something happened under thousands of
    // empty ones, in the table U8's weekly review reads.
    const db = buildDb({ plans: [], items: [] })
    const ctx = await buildContext(db)
    await runDeadlineSweep(ctx)
    await ctx.ledger.closeAll()
    expect(db.rows('editorial_routine_runs')).toHaveLength(0)
  })
})
