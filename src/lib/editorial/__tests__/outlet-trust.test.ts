/**
 * ENG-1070 — the owner's one-click "can this website be trusted?" (Andre, 6 Oct 2026): remembered
 * for this workspace, applied at once to stories waiting on the site on a card that is still open,
 * through the same silence rules the confirm applies. Each review finding has its own case.
 */
import { describe, expect, it } from 'vitest'

import { OutletNotAskedError, recordOutletTrust } from '../outlet-trust'
import { pendingOutletsNote } from '../morning-validate'
import { decideConfirmation } from '../plan-store'
import { HELD_REASONS } from '../types'

const WS = 'ws-1'
const DUBAIWEEK = { host: 'dubaiweek.ae', publisher: 'Dubai Week', url: 'https://www.dubaiweek.ae/x' }
const SHEER = { host: 'sheerluxe.me', publisher: 'SheerLuxe', url: 'https://www.sheerluxe.me/y' }

type Row = Record<string, unknown>

/** A tiny in-memory stand-in for the three tables the recorder touches. */
function fakeDb(seed: { items: Row[]; plans?: Row[]; silenceCap?: number; clashOnce?: boolean; routineStatus?: string }) {
  const items = new Map(seed.items.map((row) => [row.id as string, { ...row }]))
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
  const plans: Row[] = (seed.plans ?? [{ id: 'p1', status: 'executing' }]).map((p) => ({ routine_id: 'r1', plan_date: today, timezone: 'Asia/Dubai', confirmation_kind: 'human', ...p }))
  const trust: Row[] = []
  let clash = seed.clashOnce ?? false
  let tick = 0
  const client = {
    from(table: string) {
      const filters: [string, string, unknown][] = []
      let pendingUpdate: Row | null = null
      let head = false
      const run = () => {
        if (table === 'daily_plans') return plans.filter((p) => filters.every(([op, c, v]) => (op === 'in' ? (v as unknown[]).includes(p[c]) : p[c] === v)))
        if (table === 'editorial_routines') return [{ id: 'r1', status: seed.routineStatus ?? 'active', silence_cap: seed.silenceCap ?? 3 }]
        return [...items.values()].filter((row) => filters.every(([op, c, v]) => op === 'contains'
          || (op === 'notFormat' ? !(v as string[]).includes(row.format as string) : op === 'in' ? (v as unknown[]).includes(row[c]) : row[c] === v)))
      }
      const chain: Record<string, unknown> = {
        select: (_cols?: string, opts?: { count?: string; head?: boolean }) => {
          if (opts?.head) { head = true; return chain }
          if (pendingUpdate) {
            const matched = run()
            if (clash) { clash = false; return Promise.resolve({ data: [], error: null }) }
            for (const row of matched) Object.assign(row, pendingUpdate, { updated_at: `t${++tick}` })
            return Promise.resolve({ data: matched.map((r) => ({ id: r.id })), error: null })
          }
          return chain
        },
        eq: (c: string, v: unknown) => { filters.push(['eq', c, v]); return chain },
        in: (c: string, v: unknown[]) => { filters.push(['in', c, v]); return chain },
        // ENG-1030 — the cap count leaves videos out: `format.is.null,format.not.in.(…)`.
        or: (expr: string) => {
          const excluded = /format\.not\.in\.\(([^)]*)\)/.exec(expr)?.[1].split(',') ?? []
          filters.push(['notFormat', 'format', excluded])
          return chain
        },
        contains: () => { filters.push(['contains', '', null]); return Promise.resolve({ data: run(), error: null }) },
        maybeSingle: () => Promise.resolve({ data: run()[0] ?? null, error: null }),
        upsert: (row: Row) => { trust.push(row); return Promise.resolve({ error: null }) },
        update: (patch: Row) => { pendingUpdate = patch; return chain },
        then: (resolve: (v: unknown) => unknown) => {
          if (pendingUpdate && table === 'daily_plans') for (const plan of run()) Object.assign(plan, pendingUpdate)
          return resolve(head ? { count: run().length, error: null } : { data: run(), error: null })
        },
      }
      return chain
    },
  }
  return { client: client as never, items, trust, plans }
}

const held = (pending: (typeof DUBAIWEEK)[], over: Row = {}): Row => ({
  id: 'i1', plan_id: 'p1', client_workspace_id: WS, kind: 'pick', decision: 'keep', decided_by: null, auto_approved: false, execution_status: 'held',
  held_reason: HELD_REASONS.outletTrustPending, risk_flag: true, risk_note: pendingOutletsNote(pending), updated_at: 't0',
  material: { story_from: 'watch_list', via_web: true, pending_outlets: pending, outlet_flag_only: true },
  ...over,
})
const answer = (trusted: boolean, host = 'dubaiweek.ae') => ({ workspaceId: WS, host, trusted, actorUserId: 'u1' })

describe('recordOutletTrust', () => {
  it('YES on the last pending site remembers it and releases the held story, flag cleared', async () => {
    const db = fakeDb({ items: [held([DUBAIWEEK])] })
    expect(await recordOutletTrust(db.client, answer(true))).toEqual({ released: 1, dropped: 0, updated: 1 })
    expect(db.trust[0]).toMatchObject({ client_workspace_id: WS, host: 'dubaiweek.ae', trusted: true })
    expect(db.items.get('i1')).toMatchObject({ execution_status: 'queued', held_reason: null, risk_flag: false, risk_note: null })
  })

  it('YES with another site still pending keeps it held and names only the one left', async () => {
    const db = fakeDb({ items: [held([DUBAIWEEK, SHEER])] })
    expect((await recordOutletTrust(db.client, answer(true))).released).toBe(0)
    expect(db.items.get('i1')).toMatchObject({ execution_status: 'held', risk_note: pendingOutletsNote([SHEER]) })
  })

  it('⚠ review 1: a story on an EARLIER day\'s closed card is never released by a later YES', async () => {
    const db = fakeDb({ items: [held([DUBAIWEEK])], plans: [{ id: 'p1', status: 'completed', plan_date: '2026-10-01' }] })
    expect((await recordOutletTrust(db.client, answer(true))).updated).toBe(0)
    expect(db.items.get('i1')).toMatchObject({ execution_status: 'held' })
    expect(db.trust).toHaveLength(1) // the answer itself is still remembered
  })

  it('⚠ review round 2 A: TODAY\'s card the completion sweep already closed is reopened, and the story released', async () => {
    const db = fakeDb({ items: [held([DUBAIWEEK])], plans: [{ id: 'p1', status: 'completed' }] })
    expect((await recordOutletTrust(db.client, answer(true))).released).toBe(1)
    expect(db.items.get('i1')).toMatchObject({ execution_status: 'queued' })
    expect(db.plans[0].status).toBe('executing')
  })

  it('⚠ review 2: on a SILENCE card, a pick the MODEL flagged and nobody touched stays held for its risk', async () => {
    const db = fakeDb({
      items: [held([DUBAIWEEK], { auto_approved: true, material: { story_from: 'watch_list', via_web: true, pending_outlets: [DUBAIWEEK] } })],
      plans: [{ id: 'p1', status: 'executing', confirmation_kind: 'silence' }],
    })
    expect((await recordOutletTrust(db.client, answer(true))).released).toBe(0)
    expect(db.items.get('i1')).toMatchObject({ execution_status: 'held', held_reason: HELD_REASONS.riskFlaggedOnSilence })
  })

  it('⚠ review 2: on a SILENCE card, a piece past the silence cap stays held for the cap — even one a person kept', async () => {
    // Counted like the confirm counts: every piece already on its way out, kept by a person or not.
    const already = { id: 'q', plan_id: 'p1', client_workspace_id: WS, kind: 'pick', auto_approved: false, execution_status: 'published', material: {}, updated_at: 't0' }
    const db = fakeDb({ items: [held([DUBAIWEEK], { decided_by: 'u1' }), already], silenceCap: 1, plans: [{ id: 'p1', status: 'executing', confirmation_kind: 'silence' }] })
    await recordOutletTrust(db.client, answer(true))
    expect(db.items.get('i1')).toMatchObject({ execution_status: 'held', held_reason: HELD_REASONS.silenceCap })
  })

  it('ENG-1030: a VIDEO released by a YES still waits for a person to watch it', async () => {
    const db = fakeDb({ items: [held([DUBAIWEEK], { format: 'clip_reel', video_approved_at: null })] })
    expect((await recordOutletTrust(db.client, answer(true))).released).toBe(0)
    expect(db.items.get('i1')).toMatchObject({ execution_status: 'held', held_reason: HELD_REASONS.videoNotWatched })
  })

  it('ENG-1030: an APPROVED video is released, with no silence rule — a person watched it', async () => {
    const db = fakeDb({
      items: [held([DUBAIWEEK], { format: 'clip_reel', video_approved_at: '2026-10-07T02:00:00Z' })],
      silenceCap: 0,
      plans: [{ id: 'p1', status: 'executing', confirmation_kind: 'silence' }],
    })
    expect((await recordOutletTrust(db.client, answer(true))).released).toBe(1)
    expect(db.items.get('i1')).toMatchObject({ execution_status: 'queued' })
  })

  it('ENG-1030: a video already on its way out spends no silence slot for a carousel released later', async () => {
    const video = { id: 'v', plan_id: 'p1', client_workspace_id: WS, kind: 'pick', format: 'clip_reel', execution_status: 'queued', material: {}, updated_at: 't0' }
    const db = fakeDb({ items: [held([DUBAIWEEK], { decided_by: 'u1', format: 'carousel' }), video], silenceCap: 1, plans: [{ id: 'p1', status: 'executing', confirmation_kind: 'silence' }] })
    await recordOutletTrust(db.client, answer(true))
    expect(db.items.get('i1')).toMatchObject({ execution_status: 'queued' })
  })

  it('⚠ review round 3: a PAUSED routine\'s held story is not released — it would post late on resume', async () => {
    const db = fakeDb({ items: [held([DUBAIWEEK])], routineStatus: 'paused' })
    expect((await recordOutletTrust(db.client, answer(true))).released).toBe(0)
    expect(db.items.get('i1')).toMatchObject({ execution_status: 'held' })
    expect(db.trust).toHaveLength(1)
  })

  it('NO cancels a held pick and records the refusal', async () => {
    const db = fakeDb({ items: [held([DUBAIWEEK])] })
    expect(await recordOutletTrust(db.client, answer(false))).toEqual({ released: 0, dropped: 1, updated: 1 })
    expect(db.items.get('i1')).toMatchObject({ decision: 'drop', execution_status: 'cancelled' })
    expect((db.items.get('i1')!.material as Row).outlet_refused).toEqual(['dubaiweek.ae'])
  })

  it('⚠ review 3: NO then a Keep cannot revive it — the confirm cancels a refused story', () => {
    const revived = { id: 'i1', kind: 'pick', decision: 'keep', execution_status: 'pending', risk_flag: false, swapped_from_item_id: null, swapped_with_item_id: null, position: 1, material: { outlet_refused: ['dubaiweek.ae'] } }
    const [decision] = decideConfirmation([revived as never], 'human', 3, 'publish')
    expect(decision.target).toBe('cancelled')
  })

  it('⚠ review 5: a clash with another write is re-read and decided again, not overwritten', async () => {
    const db = fakeDb({ items: [held([DUBAIWEEK])], clashOnce: true })
    expect(await recordOutletTrust(db.client, answer(true))).toMatchObject({ released: 1, updated: 1 })
  })

  it('refuses a site no story in this workspace was ever asked about', async () => {
    const db = fakeDb({ items: [] })
    await expect(recordOutletTrust(db.client, answer(true, 'anything.example'))).rejects.toBeInstanceOf(OutletNotAskedError)
    expect(db.trust).toHaveLength(0)
  })

  it('never touches an item already being made, or held for another reason', async () => {
    const db = fakeDb({ items: [
      held([DUBAIWEEK], { id: 'a', execution_status: 'making', held_reason: null }),
      held([DUBAIWEEK], { id: 'b', held_reason: HELD_REASONS.silenceCap }),
    ] })
    expect((await recordOutletTrust(db.client, answer(true))).updated).toBe(0)
  })
})
