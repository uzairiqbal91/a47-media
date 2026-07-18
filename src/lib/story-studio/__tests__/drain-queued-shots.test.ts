import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/story-studio/submit-shot-render', () => ({ submitShotRender: vi.fn(async () => ({ status: 202, body: {} })) }))

import { drainStoryShots } from '../drain-queued-shots'

const STALE = new Date(Date.now() - 10 * 60 * 1000).toISOString() // past ORPHAN_AGE_MS (5 min)
const RECENT = new Date(Date.now() - 30 * 1000).toISOString()

interface Scenario {
  reconcileShots?: Array<Record<string, unknown>>
  genRows?: Array<Record<string, unknown>>
  genReadError?: boolean
  txn?: { amount: number } | null
  txnReadError?: boolean
}

/** Minimal dispatching mock covering exactly the queries drainStoryShots makes; passes 2-6 resolve empty. */
function makeClient(scenario: Scenario) {
  const rpcs: Array<{ fn: string; args: Record<string, unknown> }> = []
  const shotUpdates: Array<{ payload: Record<string, unknown>; filters: Record<string, unknown> }> = []

  function resolve(table: string, state: { verb: string; payload: Record<string, unknown> | null; eqs: Record<string, unknown>; ins: Record<string, unknown> }) {
    if (table === 'story_shots' && state.verb === 'select') {
      if (state.ins.video_status) return { data: scenario.reconcileShots ?? [], error: null } // pass 1
      return { data: [], error: null } // passes 2/3/4/5
    }
    if (table === 'story_shots' && state.verb === 'update') {
      shotUpdates.push({ payload: state.payload!, filters: { ...state.eqs } })
      return { data: { id: state.eqs.id }, error: null } // CAS claims succeed
    }
    if (table === 'ai_video_generations') {
      return scenario.genReadError
        ? { data: null, error: { message: 'gen read failed' } }
        : { data: scenario.genRows ?? [], error: null }
    }
    if (table === 'credit_transactions') {
      return scenario.txnReadError
        ? { data: null, error: { message: 'txn read failed' } }
        : { data: scenario.txn ?? null, error: null }
    }
    return { data: [], error: null } // ai_image_generations etc.
  }

  function builder(table: string) {
    const state = { verb: 'select', payload: null as Record<string, unknown> | null, eqs: {} as Record<string, unknown>, ins: {} as Record<string, unknown> }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const b: any = {}
    b.select = () => b
    b.update = (p: Record<string, unknown>) => { state.verb = 'update'; state.payload = p; return b }
    b.eq = (c: string, v: unknown) => { state.eqs[c] = v; return b }
    b.is = (c: string, v: unknown) => { state.eqs[c] = v; return b }
    b.in = (c: string, v: unknown) => { state.ins[c] = v; return b }
    b.not = () => b
    b.lt = () => b
    b.order = () => b
    b.limit = () => b
    b.maybeSingle = async () => resolve(table, state)
    b.then = (onF: (v: unknown) => unknown) => Promise.resolve(resolve(table, state)).then(onF)
    return b
  }

  const client = {
    from: (table: string) => builder(table),
    rpc: async (fn: string, args: Record<string, unknown>) => { rpcs.push({ fn, args }); return { data: null, error: null } },
  } as unknown as SupabaseClient

  return { client, rpcs, shotUpdates }
}

const orphanShot = (over: Record<string, unknown> = {}) => ({
  id: 'shot-1',
  publisher_id: 'user-1',
  video_status: 'rendering',
  video_generation_id: 'gen-x',
  updated_at: STALE,
  ...over,
})

beforeEach(() => vi.clearAllMocks())

describe('drainStoryShots — linked-but-rowless crash-heal (#383 deduct-first window)', () => {
  it('past the orphan age with a landed charge: CAS-resets the shot and refunds the EXACT charged amount', async () => {
    const { client, rpcs, shotUpdates } = makeClient({ reconcileShots: [orphanShot()], genRows: [], txn: { amount: -5 } })
    const res = await drainStoryShots(client)
    expect(res.healed).toBe(1)
    const reset = shotUpdates.find((u) => u.payload.video_status === 'failed' && u.payload.video_generation_id === null)
    expect(reset).toBeTruthy()
    expect(reset!.filters.video_generation_id).toBe('gen-x') // CAS on the link we read
    const refund = rpcs.find((r) => r.fn === 'refund_credits')
    expect(refund?.args.p_amount).toBe(5) // from the dedupe-id transaction, not a guess
    expect(refund?.args.p_video_gen_id).toBeNull() // no gen row exists to key on
  })

  it('no charge transaction (death before the deduct): resets the shot but refunds NOTHING', async () => {
    const { client, rpcs } = makeClient({ reconcileShots: [orphanShot()], genRows: [], txn: null })
    const res = await drainStoryShots(client)
    expect(res.healed).toBe(1)
    expect(rpcs.find((r) => r.fn === 'refund_credits')).toBeUndefined()
  })

  it('a FAILED gen-row chunk read is NOT a missing row — no heal, no refund', async () => {
    const { client, rpcs, shotUpdates } = makeClient({ reconcileShots: [orphanShot()], genReadError: true, txn: { amount: -5 } })
    const res = await drainStoryShots(client)
    expect(res.healed).toBe(0)
    expect(rpcs.find((r) => r.fn === 'refund_credits')).toBeUndefined()
    expect(shotUpdates.filter((u) => u.payload.video_status === 'failed')).toHaveLength(0)
  })

  it('inside the orphan age: left alone (an in-flight submit is not an orphan)', async () => {
    const { client, rpcs, shotUpdates } = makeClient({ reconcileShots: [orphanShot({ updated_at: RECENT })], genRows: [], txn: { amount: -5 } })
    const res = await drainStoryShots(client)
    expect(res.healed).toBe(0)
    expect(rpcs.find((r) => r.fn === 'refund_credits')).toBeUndefined()
    expect(shotUpdates).toHaveLength(0)
  })

  it('unknown charge state (transaction read failed): left for the next pass', async () => {
    const { client, rpcs, shotUpdates } = makeClient({ reconcileShots: [orphanShot()], genRows: [], txnReadError: true })
    const res = await drainStoryShots(client)
    expect(res.healed).toBe(0)
    expect(rpcs.find((r) => r.fn === 'refund_credits')).toBeUndefined()
    expect(shotUpdates).toHaveLength(0)
  })

  it('a linked shot whose gen row EXISTS goes through normal reconcile, never the heal', async () => {
    const { client, rpcs } = makeClient({
      reconcileShots: [orphanShot()],
      genRows: [{ id: 'gen-x', status: 'completed', video_url: 'https://perm/x.mp4', storage_path: 'px' }],
      txn: { amount: -5 },
    })
    const res = await drainStoryShots(client)
    expect(rpcs.find((r) => r.fn === 'refund_credits')).toBeUndefined()
    expect(res.reconciled).toBe(1) // completed via the normal path
    expect(res.healed).toBe(0)
  })
})
