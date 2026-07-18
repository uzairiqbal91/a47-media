import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createChargeOrderLog, type ChargeOrderLog } from '@/lib/ai/__tests__/_charge-order'

// Advisory-locked work runs inline.
vi.mock('@/lib/api/advisory-lock', () => ({
  hashLockKey: () => 0,
  withAdvisoryLock: vi.fn(async (_c: unknown, _k: unknown, work: () => Promise<unknown>) => ({
    acquired: true,
    result: await work(),
  })),
}))
vi.mock('@/lib/ai/drain-pending-jobs', () => ({ drainPendingJobs: vi.fn(async () => ({ submitted: 1, failed: 0, skipped: 0 })) }))
vi.mock('@/lib/credits/refund-video-credits', () => ({ refundVideoCredits: vi.fn(async () => true) }))
vi.mock('@/lib/story-studio/bucket-bridge', () => ({
  bridgeImage: vi.fn(async () => 'https://cdn/bridged.png'),
  BridgeError: class BridgeError extends Error {},
}))
vi.mock('@/lib/story-studio/model-routing', () => ({
  routeShot: vi.fn(() => ({
    model: 'seedance-2-0',
    provider: 'byteplus',
    creditCost: 5,
    options: { ratio: '9:16', duration: 5, resolution: '720p' },
  })),
}))
vi.mock('@/lib/story-studio/optimize-render-prompt', () => ({ optimizeRenderPrompt: vi.fn(async () => 'optimized prompt') }))
vi.mock('@/lib/story-studio/shot-neighbors', () => ({
  orderedEpisodeShots: vi.fn(async () => []),
  successorOf: vi.fn(() => null),
}))

import { drainPendingJobs } from '@/lib/ai/drain-pending-jobs'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'
import { submitShotRender } from '../submit-shot-render'

const USER = 'user-1'
const SHOT = 'shot-1'

interface ClientOpts {
  claimLost?: boolean
  deductError?: string
  insertError?: string
  drainThrows?: boolean
  /** The pre-charge video_generation_id link write fails. */
  linkError?: boolean
}

// A chainable mock that dispatches by table + verb. Records the deduct/pending-insert order and
// every story_shots update payload.
function makeClient(opts: ClientOpts = {}) {
  const order: ChargeOrderLog = createChargeOrderLog()
  const rpcs: Array<{ fn: string; args: Record<string, unknown> }> = []
  const shotUpdates: Array<Record<string, unknown>> = []
  const genInserts: Array<Record<string, unknown>> = []
  /** Coarse sequence of the money-relevant steps: 'link' (pre-charge claim) and 'deduct'. */
  const seq: string[] = []

  const shot = {
    id: SHOT,
    episode_id: 'ep-1',
    duration_sec: 5,
    video_prompt: 'a wave crashes',
    keyframe_status: 'approved',
    keyframe_storage_path: 'kf/path.png',
    video_status: 'queued',
    stale: false,
    render_model: null,
    motion_board_path: null,
    end_keyframe_status: null,
    end_keyframe_storage_path: null,
    story_shot_references: [],
  }
  const ep = { story_projects: { generate_audio: true, aspect_ratio: '9:16', visual_style: 'cinematic' } }

  function builder(table: string) {
    const state: { verb: string; payload?: Record<string, unknown>; selectCalled: boolean } = {
      verb: 'select',
      selectCalled: false,
    }
    const b: Record<string, unknown> = {}
    b.select = () => {
      state.selectCalled = true
      return b
    }
    b.insert = (payload: Record<string, unknown>) => {
      state.verb = 'insert'
      state.payload = payload
      if (table === 'ai_video_generations' && payload.status === 'pending') order.recordPendingInsert()
      if (table === 'ai_video_generations') genInserts.push(payload)
      return b
    }
    b.update = (payload: Record<string, unknown>) => {
      state.verb = 'update'
      state.payload = payload
      if (table === 'story_shots') {
        shotUpdates.push(payload)
        if (payload.video_generation_id) seq.push('link')
      }
      return b
    }
    b.eq = () => b
    b.in = () => b
    b.single = async () => resolve(table, state)
    b.maybeSingle = async () => resolve(table, state)
    // thenable: awaiting the builder directly (updates with no .single())
    b.then = (onFulfilled: (v: unknown) => unknown) => Promise.resolve(resolveAwait(table, state)).then(onFulfilled)
    return b
  }

  function resolve(table: string, state: { verb: string; payload?: Record<string, unknown>; selectCalled: boolean }) {
    if (table === 'story_shots' && state.verb === 'select') return { data: shot, error: null }
    if (table === 'story_episodes') return { data: ep, error: null }
    if (table === 'ai_video_generations' && state.verb === 'insert') {
      return opts.insertError
        ? { data: null, error: { message: opts.insertError } }
        : { data: { id: (state.payload?.id as string) ?? 'gen-1' }, error: null }
    }
    if (table === 'story_shots' && state.verb === 'update') {
      // CAS claim (has .select().maybeSingle())
      return { data: opts.claimLost ? null : { id: SHOT }, error: null }
    }
    return { data: null, error: null }
  }

  function resolveAwait(table: string, state: { verb: string; payload?: Record<string, unknown>; selectCalled: boolean }) {
    // ai_video_generations active-slot count query
    if (table === 'ai_video_generations' && state.verb === 'select') return { count: 0, error: null }
    // the pre-charge link write (the only story_shots update with a truthy video_generation_id)
    if (table === 'story_shots' && state.verb === 'update' && state.payload?.video_generation_id && opts.linkError) {
      return { error: { message: 'link write failed' } }
    }
    return { error: null }
  }

  const client = {
    from: (table: string) => builder(table),
    rpc: (fn: string, args: Record<string, unknown>) => {
      rpcs.push({ fn, args })
      if (fn === 'deduct_credits') {
        order.recordDeduct(args.p_dedupe_id as string | undefined)
        seq.push('deduct')
        if (opts.drainThrows) {
          // deduct succeeds; drain will throw below.
          return Promise.resolve({ error: null })
        }
        return Promise.resolve({ error: opts.deductError ? { message: opts.deductError } : null })
      }
      return Promise.resolve({ data: null, error: null })
    },
  } as unknown as SupabaseClient

  return { client, order, rpcs, shotUpdates, genInserts, seq }
}

beforeEach(() => vi.clearAllMocks())

describe('submitShotRender — deduct-first (#383)', () => {
  it('happy path: charges before the pending insert, links shot, drains, 202', async () => {
    const { client, order, rpcs, genInserts } = makeClient()
    const res = await submitShotRender(client, USER, SHOT)

    expect(res.status).toBe(202)
    expect(genInserts[0]).toMatchObject({ status: 'pending', publisher_id: USER, story_shot_id: SHOT })
    // pre-generated id used as both the row id and the dedupe key
    const deduct = rpcs.find((r) => r.fn === 'deduct_credits')
    expect(deduct?.args.p_dedupe_id).toBe(genInserts[0].id)
    order.assertChargeFirst()
    expect(drainPendingJobs).toHaveBeenCalledTimes(1)
  })

  it('CAS claim lost (already rendering) → 409, no charge, no insert', async () => {
    const { client, rpcs, genInserts } = makeClient({ claimLost: true })
    const res = await submitShotRender(client, USER, SHOT)
    expect(res.status).toBe(409)
    expect(rpcs.find((r) => r.fn === 'deduct_credits')).toBeUndefined()
    expect(genInserts.length).toBe(0)
  })

  it('insufficient credits → 402, shot reset to none, no gen row', async () => {
    const { client, genInserts, shotUpdates } = makeClient({ deductError: 'Insufficient credits' })
    const res = await submitShotRender(client, USER, SHOT)
    expect(res.status).toBe(402)
    expect(genInserts.length).toBe(0)
    expect(shotUpdates.some((u) => u.video_status === 'none')).toBe(true)
    expect(refundVideoCredits).not.toHaveBeenCalled()
  })

  it('insert failure after deduct → refund(genId) + shot none, 500', async () => {
    const { client, rpcs, shotUpdates } = makeClient({ insertError: 'duplicate key' })
    const res = await submitShotRender(client, USER, SHOT)
    expect(res.status).toBe(500)
    expect(refundVideoCredits).toHaveBeenCalledTimes(1)
    const deduct = rpcs.find((r) => r.fn === 'deduct_credits')
    expect(vi.mocked(refundVideoCredits).mock.calls[0][1]).toBe(deduct?.args.p_dedupe_id)
    expect(shotUpdates.some((u) => u.video_status === 'none')).toBe(true)
    expect(drainPendingJobs).not.toHaveBeenCalled()
  })

  it('post-charge throw (drain throws) → outer catch refunds + shot failed, 502', async () => {
    vi.mocked(drainPendingJobs).mockRejectedValueOnce(new Error('drain boom'))
    const { client, shotUpdates } = makeClient({ drainThrows: true })
    const res = await submitShotRender(client, USER, SHOT)
    expect(res.status).toBe(502)
    expect(refundVideoCredits).toHaveBeenCalledTimes(1)
    expect(shotUpdates.some((u) => u.video_status === 'failed')).toBe(true)
  })

  it('pre-links the shot to the minted id BEFORE the charge (crash window stays traceable)', async () => {
    const { client, rpcs, shotUpdates, seq } = makeClient()
    await submitShotRender(client, USER, SHOT)
    const deduct = rpcs.find((r) => r.fn === 'deduct_credits')
    // The link write precedes the deduct, and carries the SAME id used as the dedupe key — so a
    // crash after the charge leaves the dedupe id on the shot for the drain's crash-heal to refund.
    expect(seq.indexOf('link')).toBeGreaterThanOrEqual(0)
    expect(seq.indexOf('link')).toBeLessThan(seq.indexOf('deduct'))
    expect(shotUpdates.some((u) => u.video_generation_id === deduct?.args.p_dedupe_id)).toBe(true)
  })

  it('pre-link write failure → 500, NO charge, no gen row', async () => {
    const { client, rpcs, genInserts } = makeClient({ linkError: true })
    const res = await submitShotRender(client, USER, SHOT)
    expect(res.status).toBe(500)
    expect(rpcs.find((r) => r.fn === 'deduct_credits')).toBeUndefined()
    expect(genInserts.length).toBe(0)
  })

  it('ordering invariant: no pending insert before deduct_credits (#383 regression)', async () => {
    const { client, order } = makeClient()
    await submitShotRender(client, USER, SHOT)
    expect(order.events[0]).toBe('deduct')
    order.assertChargeFirst()
  })
})
