/**
 * Tests for the credit-safety invariants of `submitShotRender`
 * (src/lib/story-studio/submit-shot-render.ts), the path the review flagged as
 * untested (testing P1) and where the credit-leak / orphaned-shot bugs lived.
 *
 * Covered:
 *  - A post-charge failure (drainPendingJobs throws) REFUNDS the credit and the
 *    response reflects "refunded" — the bug was: cancel the row, no refund,
 *    message falsely claims "no credits were kept".
 *  - A pre-charge failure (bridgeImage throws) does NOT refund (nothing charged).
 *  - DEDUCT-FIRST (#383): the charge is committed BEFORE the drain-visible `pending`
 *    gen row is inserted, and the shot is linked to the new gen after the CAS claim.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

// ── module mocks (heavy collaborators) ─────────────────────────────────────
// vi.hoisted so these are defined before the hoisted vi.mock factories run.
const { refundVideoCredits, drainPendingJobs, bridgeImage, BridgeError } = vi.hoisted(() => {
  class BridgeError extends Error {}
  return {
    refundVideoCredits: vi.fn((..._a: unknown[]) => Promise.resolve(true)),
    drainPendingJobs: vi.fn((..._a: unknown[]) => Promise.resolve()),
    bridgeImage: vi.fn((..._a: unknown[]) => Promise.resolve('https://x.supabase.co/storage/v1/object/public/ai_videos/u1/img.png')),
    BridgeError,
  }
})

vi.mock('@/lib/credits/refund-video-credits', () => ({
  refundVideoCredits: (...a: unknown[]) => refundVideoCredits(...a),
}))

// run the locked work inline so we exercise the real body
vi.mock('@/lib/api/advisory-lock', () => ({
  hashLockKey: (s: string) => s,
  withAdvisoryLock: async (_c: unknown, _k: unknown, work: () => Promise<unknown>) => ({
    acquired: true, result: await work(),
  }),
}))

vi.mock('@/lib/ai/drain-pending-jobs', () => ({ drainPendingJobs: () => drainPendingJobs() }))

vi.mock('@/lib/story-studio/bucket-bridge', () => ({
  bridgeImage: (...a: unknown[]) => bridgeImage(...a),
  BridgeError,
}))

vi.mock('@/lib/story-studio/optimize-render-prompt', () => ({
  optimizeRenderPrompt: async (_m: unknown, p: string) => p,
}))
vi.mock('@/lib/story-studio/generate-shot-motion-board', () => ({
  generateShotMotionBoard: async () => ({ imageUrl: 'u', storagePath: 'p' }),
}))
vi.mock('@/lib/story-studio/shot-neighbors', () => ({
  orderedEpisodeShots: async () => [],
  successorOf: () => null,
}))

import { submitShotRender } from '@/lib/story-studio/submit-shot-render'
import { createChargeOrderLog } from '@/lib/ai/__tests__/_charge-order'

// ── minimal chainable Supabase mock ────────────────────────────────────────
// Records story_shots updates so tests can assert the link / status writes.
type Row = Record<string, unknown>
function makeClient(opts: { linkError?: boolean; claimLost?: boolean; deductError?: string; insertError?: string } = {}) {
  const shotUpdates: Row[] = []
  const order = createChargeOrderLog()
  /** Coarse sequence of the money-relevant steps: 'link' (pre-charge claim) and 'deduct'. */
  const seq: string[] = []
  const deduct = vi.fn(async (args?: Row) => {
    order.recordDeduct(args?.p_dedupe_id as string | undefined)
    seq.push('deduct')
    return { error: opts.deductError ? { message: opts.deductError } : (null as null | { message: string }) }
  })

  const shot: Row = {
    id: 's1', episode_id: 'e1', duration_sec: 8, video_prompt: 'a man walks',
    keyframe_status: 'approved', keyframe_storage_path: 'u1/kf.png', video_status: 'queued',
    stale: false, render_model: null, motion_board_path: 'u1/board.png',
    end_keyframe_status: null, end_keyframe_storage_path: null, story_shot_references: [],
  }

  function builder(table: string) {
    const state: { op: 'select' | 'update' | 'insert'; payload?: Row } = { op: 'select' }
    const chain: Record<string, unknown> = {}
    const ret = () => chain
    for (const m of ['select', 'eq', 'in', 'not', 'is', 'lt', 'order', 'neq']) chain[m] = ret
    chain.update = (p: Row) => {
      state.op = 'update'; state.payload = p
      if (table === 'story_shots') {
        shotUpdates.push(p)
        if (p.video_generation_id) seq.push('link')
      }
      return chain
    }
    chain.insert = (p: Row) => { state.op = 'insert'; state.payload = p; if (table === 'ai_video_generations' && p.status === 'pending') order.recordPendingInsert(p.id as string | undefined); return chain }
    chain.single = async () => resolve()
    chain.maybeSingle = async () => resolve()
    // awaiting the builder directly (e.g. the active-count head select)
    ;(chain as { then: unknown }).then = (res: (v: unknown) => unknown) => res(resolveList())

    function resolve(): { data: Row | null; error: { message: string } | null } {
      if (table === 'story_shots' && state.op === 'select') return { data: shot, error: null }
      if (table === 'story_episodes') return { data: { story_projects: { generate_audio: true, aspect_ratio: '9:16' } }, error: null }
      if (table === 'story_shots' && state.op === 'update') return { data: opts.claimLost ? null : { id: 's1' }, error: null } // CAS claim
      if (table === 'ai_video_generations' && state.op === 'insert') {
        return opts.insertError
          ? { data: null, error: { message: opts.insertError } }
          : { data: { id: (state.payload?.id as string) ?? 'gen1' }, error: null }
      }
      return { data: { id: 's1' }, error: null }
    }
    function resolveList() {
      if (table === 'ai_video_generations') return { count: 0, data: [], error: null } // 0 active slots
      // the pre-charge link write (the only story_shots update with a truthy video_generation_id)
      if (table === 'story_shots' && state.op === 'update' && state.payload?.video_generation_id && opts.linkError) {
        return { data: null, error: { message: 'link write failed' }, count: 0 }
      }
      return { data: [], error: null, count: 0 }
    }
    return chain
  }

  return {
    client: {
      from: (t: string) => builder(t),
      rpc: (name: string, args?: Row) => (name === 'deduct_credits' ? deduct(args) : Promise.resolve({ data: 1, error: null })),
    },
    shotUpdates, deduct, order, seq,
  }
}

beforeEach(() => {
  refundVideoCredits.mockClear(); drainPendingJobs.mockClear(); bridgeImage.mockClear()
  drainPendingJobs.mockImplementation(async () => {})
  bridgeImage.mockImplementation(async () => 'https://x.supabase.co/storage/v1/object/public/ai_videos/u1/img.png')
})

describe('submitShotRender — credit safety', () => {
  it('refunds the charge when a post-deduct step (drainPendingJobs) throws', async () => {
    drainPendingJobs.mockImplementationOnce(async () => { throw new Error('queue boom') })
    const { client } = makeClient()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await submitShotRender(client as any, 'u1', 's1')
    expect(res.status).toBe(502)
    expect(refundVideoCredits).toHaveBeenCalledTimes(1)
    // creditCost (4th arg) is the routed cost, > 0
    expect(refundVideoCredits.mock.calls[0][3]).toBeGreaterThan(0)
    expect(String(res.body.error)).toMatch(/refunded/i)
  })

  it('does NOT refund when the failure happens before the charge (bridge fails)', async () => {
    bridgeImage.mockImplementationOnce(async () => { throw new BridgeError('bridge down') })
    const { client } = makeClient()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await submitShotRender(client as any, 'u1', 's1')
    expect(res.status).toBe(502)
    expect(refundVideoCredits).not.toHaveBeenCalled()
    expect(String(res.body.error)).toMatch(/no credits were kept/i)
  })

  it('DEDUCT-FIRST (#383): charges before the pending insert, then links the shot after the CAS claim', async () => {
    const { client, shotUpdates, deduct, order } = makeClient()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await submitShotRender(client as any, 'u1', 's1')
    expect(res.status).toBe(202)
    expect(deduct).toHaveBeenCalledTimes(1)

    // #383 invariant: the charge is recorded strictly before the drain-visible `pending` insert.
    order.assertChargeFirst()
    expect(order.events[0]).toBe('deduct')

    // The shot is linked to the NEW gen (a truthy id, matching the returned generationId), written
    // AFTER the CAS claim that detaches the old generation.
    const claimIdx = shotUpdates.findIndex(u => u.video_status === 'rendering')
    const linkIdx = shotUpdates.findIndex(u => typeof u.video_generation_id === 'string' && u.video_generation_id)
    expect(claimIdx).toBeGreaterThan(-1)
    expect(linkIdx).toBeGreaterThan(-1)

    // Headline fix (unchanged): the CAS claim DETACHES the old generation (video_generation_id = null)
    // so the reconciler can't flip a re-rendered COMPLETED shot straight back to completed.
    expect(shotUpdates[claimIdx].video_generation_id).toBeNull()
    expect(linkIdx).toBeGreaterThan(claimIdx) // the re-link to the NEW gen comes after the detach
    expect(shotUpdates[linkIdx].video_generation_id).toBe(res.body.generationId)
  })

  it('pre-links the shot to the minted id BEFORE the charge (crash window stays traceable)', async () => {
    const { client, deduct, seq, shotUpdates } = makeClient()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await submitShotRender(client as any, 'u1', 's1')
    // The link write precedes the deduct, and carries the SAME id used as the dedupe key — so a
    // crash after the charge leaves the dedupe id on the shot for the drain's crash-heal to refund.
    expect(seq.indexOf('link')).toBeGreaterThanOrEqual(0)
    expect(seq.indexOf('link')).toBeLessThan(seq.indexOf('deduct'))
    const dedupeId = (deduct.mock.calls[0]?.[0] as Row | undefined)?.p_dedupe_id
    expect(dedupeId).toBeTruthy()
    expect(shotUpdates.some(u => u.video_generation_id === dedupeId)).toBe(true)
  })

  it('pre-link write failure → 500, NO charge', async () => {
    const { client, deduct, order } = makeClient({ linkError: true })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await submitShotRender(client as any, 'u1', 's1')
    expect(res.status).toBe(500)
    expect(deduct).not.toHaveBeenCalled()
    expect(order.entries.filter(e => e.type === 'pending-insert')).toHaveLength(0)
  })

  // ── #383 money-path regressions (ported from the consolidated src/lib test file) ──

  it('CAS claim lost (already rendering) → 409, no charge, no insert', async () => {
    const { client, deduct, order } = makeClient({ claimLost: true })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await submitShotRender(client as any, 'u1', 's1')
    expect(res.status).toBe(409)
    expect(deduct).not.toHaveBeenCalled()
    expect(order.entries.filter(e => e.type === 'pending-insert')).toHaveLength(0)
  })

  it('insufficient credits → 402, shot released, no refund, no pending insert', async () => {
    const { client, shotUpdates, order } = makeClient({ deductError: 'Insufficient credits' })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await submitShotRender(client as any, 'u1', 's1')
    expect(res.status).toBe(402)
    expect(order.entries.filter(e => e.type === 'pending-insert')).toHaveLength(0)
    expect(refundVideoCredits).not.toHaveBeenCalled()
    expect(shotUpdates.some(u => u.video_status === 'none')).toBe(true)
  })

  it('insert failure after deduct → 500, refund keyed to the dedupe id, no drain', async () => {
    const { client, deduct, shotUpdates } = makeClient({ insertError: 'duplicate key' })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await submitShotRender(client as any, 'u1', 's1')
    expect(res.status).toBe(500)
    expect(refundVideoCredits).toHaveBeenCalledTimes(1)
    const dedupeId = (deduct.mock.calls[0]?.[0] as Row | undefined)?.p_dedupe_id
    expect(refundVideoCredits.mock.calls[0][1]).toBe(dedupeId)
    expect(drainPendingJobs).not.toHaveBeenCalled()
    expect(shotUpdates.some(u => u.video_status === 'none')).toBe(true)
  })
})
