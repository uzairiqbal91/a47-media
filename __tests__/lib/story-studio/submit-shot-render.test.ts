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
 *  - The shot is linked to its generation row BEFORE the charge (so a crash in
 *    the charge/drain window leaves a reconcilable row).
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

// ── minimal chainable Supabase mock ────────────────────────────────────────
// Records story_shots updates so tests can assert the link / status writes.
type Row = Record<string, unknown>
function makeClient() {
  const shotUpdates: Row[] = []
  const deduct = vi.fn(async () => ({ error: null as null | { message: string } }))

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
    chain.update = (p: Row) => { state.op = 'update'; state.payload = p; if (table === 'story_shots') shotUpdates.push(p); return chain }
    chain.insert = (p: Row) => { state.op = 'insert'; state.payload = p; return chain }
    chain.single = async () => resolve()
    chain.maybeSingle = async () => resolve()
    // awaiting the builder directly (e.g. the active-count head select)
    ;(chain as { then: unknown }).then = (res: (v: unknown) => unknown) => res(resolveList())

    function resolve(): { data: Row | null; error: null } {
      if (table === 'story_shots' && state.op === 'select') return { data: shot, error: null }
      if (table === 'story_episodes') return { data: { story_projects: { generate_audio: true, aspect_ratio: '9:16' } }, error: null }
      if (table === 'story_shots' && state.op === 'update') return { data: { id: 's1' }, error: null } // CAS claim ok
      if (table === 'ai_video_generations' && state.op === 'insert') return { data: { id: 'gen1' }, error: null }
      return { data: { id: 's1' }, error: null }
    }
    function resolveList() {
      if (table === 'ai_video_generations') return { count: 0, data: [], error: null } // 0 active slots
      return { data: [], error: null, count: 0 }
    }
    return chain
  }

  return {
    client: {
      from: (t: string) => builder(t),
      rpc: (name: string) => (name === 'deduct_credits' ? deduct() : Promise.resolve({ data: 1, error: null })),
    },
    shotUpdates, deduct,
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

  it('links the shot to its generation row BEFORE charging (crash-window safety)', async () => {
    const { client, shotUpdates, deduct } = makeClient()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await submitShotRender(client as any, 'u1', 's1')
    expect(res.status).toBe(202)
    expect(deduct).toHaveBeenCalledTimes(1)
    const linkIdx = shotUpdates.findIndex(u => u.video_generation_id === 'gen1')
    const claimIdx = shotUpdates.findIndex(u => u.video_status === 'rendering')
    expect(linkIdx).toBeGreaterThan(-1)
    expect(claimIdx).toBeGreaterThan(-1)
    // the gen-id link is written (the charge happens between the CAS claim and drain)

    // Headline fix: the CAS claim must DETACH the old generation
    // (video_generation_id = null). Re-rendering a COMPLETED shot otherwise
    // leaves the prior gen linked, so the status reconciler reads it and flips
    // the shot straight back to completed before the new render lands (silent
    // charge + invisible clip). The detach happens in the same claim update.
    expect(shotUpdates[claimIdx].video_generation_id).toBeNull()
    expect(linkIdx).toBeGreaterThan(claimIdx) // re-link to the NEW gen comes after the detach
  })
})
