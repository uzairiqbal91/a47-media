import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createChargeOrderLog } from '@/lib/ai/__tests__/_charge-order'

// Run the advisory-locked work inline; assert no lease plumbing needed.
vi.mock('@/lib/api/advisory-lock', () => ({
  hashLockKey: () => 0,
  withAdvisoryLock: vi.fn(async (_c: unknown, _k: unknown, work: () => Promise<unknown>) => ({
    acquired: true,
    result: await work(),
  })),
}))
vi.mock('@/lib/ai/drain-pending-jobs', () => ({ drainPendingJobs: vi.fn(async () => ({ submitted: 1, failed: 0, skipped: 0 })) }))
vi.mock('@/lib/agent/media-bridge', () => ({ linkGenerationToWorkspace: vi.fn(async () => ({ linked: true, created: true })) }))
vi.mock('@/lib/credits/refund-video-credits', () => ({ refundVideoCredits: vi.fn(async () => true) }))

import { withAdvisoryLock } from '@/lib/api/advisory-lock'
import { drainPendingJobs } from '@/lib/ai/drain-pending-jobs'
import { linkGenerationToWorkspace } from '@/lib/agent/media-bridge'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'
import { submitSingleScene, AGENT_VIDEO_SOURCE } from '../submit-single-scene'

const WS = 'ws-1'
const ACTOR = 'actor-1'

function makeClient(opts: { deductError?: string | null; recentCount?: number; insertError?: string } = {}) {
  const inserts: Array<Record<string, unknown>> = []
  const updates: Array<Record<string, unknown>> = []
  const rpcs: Array<{ fn: string; args: Record<string, unknown> }> = []
  const order = createChargeOrderLog()

  const client = {
    from() {
      return {
        // Hourly-cap count query: .select('id',{count}).eq().eq().gte() → { count }.
        select() {
          const b: Record<string, unknown> = {}
          b.eq = () => b
          b.gte = () => Promise.resolve({ count: opts.recentCount ?? 0, error: null })
          return b
        },
        insert(payload: Record<string, unknown>) {
          inserts.push(payload)
          if (payload.status === 'pending') order.recordPendingInsert(payload.id as string | undefined)
          return {
            select: () => ({
              single: async () =>
                opts.insertError
                  ? { data: null, error: { message: opts.insertError } }
                  : { data: { id: (payload.id as string) ?? 'gen-1' }, error: null },
            }),
          }
        },
        update(payload: Record<string, unknown>) {
          updates.push(payload)
          return { eq: () => Promise.resolve({ error: null }) }
        },
      }
    },
    rpc(fn: string, args: Record<string, unknown>) {
      rpcs.push({ fn, args })
      if (fn === 'deduct_credits') {
        order.recordDeduct(args.p_dedupe_id as string | undefined)
        return Promise.resolve({ error: opts.deductError ? { message: opts.deductError } : null })
      }
      return Promise.resolve({ data: null, error: null })
    },
  } as unknown as SupabaseClient

  return { client, inserts, updates, rpcs, order }
}

beforeEach(() => vi.clearAllMocks())

describe('submitSingleScene', () => {
  it('happy path: charges BEFORE inserting the pending row, drains, bridges, returns 202', async () => {
    const { client, inserts, rpcs, order } = makeClient()
    const res = await submitSingleScene({
      serviceClient: client,
      workspaceId: WS,
      actorUserId: ACTOR,
      prompt: 'A skyline at dawn',
      aspectRatio: '9:16',
      visualStyle: null,
      durationSec: 6,
    })

    expect(res.status).toBe(202)
    expect(res.body.generationId).toBeTruthy()
    expect(res.body.durationSec).toBe(6)

    // Pending row is workspace-scoped, marked with the agent source, priced by routeShot, and carries
    // the PRE-GENERATED id used as the dedupe key (deduct-first, #383).
    expect(inserts[0]).toMatchObject({
      publisher_id: ACTOR,
      status: 'pending',
      client_workspace_id: WS,
      source: AGENT_VIDEO_SOURCE,
    })
    expect(inserts[0].id).toBe(res.body.generationId)
    expect(inserts[0].credit_cost).toBeGreaterThan(0)

    // Deduct dedupes on the pre-generated gen id, and is charged BEFORE the pending insert.
    const deduct = rpcs.find((r) => r.fn === 'deduct_credits')
    expect(deduct?.args.p_dedupe_id).toBe(res.body.generationId)
    order.assertChargeFirst()

    expect(drainPendingJobs).toHaveBeenCalledTimes(1)
    expect(linkGenerationToWorkspace).toHaveBeenCalledTimes(1)
  })

  it('empty prompt → 400, no charge', async () => {
    const { client, rpcs } = makeClient()
    const res = await submitSingleScene({
      serviceClient: client,
      workspaceId: WS,
      actorUserId: ACTOR,
      prompt: '   ',
      aspectRatio: '9:16',
      visualStyle: null,
    })
    expect(res.status).toBe(400)
    expect(rpcs.find((r) => r.fn === 'deduct_credits')).toBeUndefined()
  })

  it('insufficient credits → 402, NO pending row inserted, not drained', async () => {
    const { client, inserts } = makeClient({ deductError: 'Insufficient credits for this operation' })
    const res = await submitSingleScene({
      serviceClient: client,
      workspaceId: WS,
      actorUserId: ACTOR,
      prompt: 'A skyline',
      aspectRatio: '9:16',
      visualStyle: null,
    })
    expect(res.status).toBe(402)
    // Deduct-first: the charge fails before any row exists, so there is nothing to insert or cancel.
    expect(inserts.length).toBe(0)
    expect(refundVideoCredits).not.toHaveBeenCalled()
    expect(drainPendingJobs).not.toHaveBeenCalled()
    expect(linkGenerationToWorkspace).not.toHaveBeenCalled()
  })

  it('insert failure after a successful charge → refundVideoCredits(genId), 500, no free render', async () => {
    const { client, rpcs } = makeClient({ insertError: 'duplicate key' })
    const res = await submitSingleScene({
      serviceClient: client,
      workspaceId: WS,
      actorUserId: ACTOR,
      prompt: 'A skyline',
      aspectRatio: '9:16',
      visualStyle: null,
    })
    expect(res.status).toBe(500)
    // The charge landed; compensation refunds the pre-generated id.
    const deduct = rpcs.find((r) => r.fn === 'deduct_credits')
    expect(refundVideoCredits).toHaveBeenCalledTimes(1)
    expect(vi.mocked(refundVideoCredits).mock.calls[0][1]).toBe(deduct?.args.p_dedupe_id)
    expect(drainPendingJobs).not.toHaveBeenCalled()
  })

  it('ordering invariant: deduct_credits is recorded before any pending insert (#383 regression)', async () => {
    const { client, order } = makeClient()
    await submitSingleScene({
      serviceClient: client,
      workspaceId: WS,
      actorUserId: ACTOR,
      prompt: 'A skyline',
      aspectRatio: '9:16',
      visualStyle: null,
    })
    expect(order.events[0]).toBe('deduct')
    order.assertChargeFirst()
  })

  it('lock not acquired → 429, nothing submitted', async () => {
    vi.mocked(withAdvisoryLock).mockResolvedValueOnce({ acquired: false })
    const { client } = makeClient()
    const res = await submitSingleScene({
      serviceClient: client,
      workspaceId: WS,
      actorUserId: ACTOR,
      prompt: 'A skyline',
      aspectRatio: '9:16',
      visualStyle: null,
    })
    expect(res.status).toBe(429)
    expect(drainPendingJobs).not.toHaveBeenCalled()
  })

  it('clamps duration into [3,10] seconds', async () => {
    const { client, inserts } = makeClient()
    await submitSingleScene({
      serviceClient: client,
      workspaceId: WS,
      actorUserId: ACTOR,
      prompt: 'A skyline',
      aspectRatio: '9:16',
      visualStyle: null,
      durationSec: 999,
    })
    // credit_cost is duration-based at 720p (ENG-1142: Seedance 2.0 usage cents) → 10 s → 368.
    expect(inserts[0].credit_cost).toBe(368)
  })

  it('over the hourly cap → 429, nothing charged or submitted', async () => {
    const { client, inserts, rpcs } = makeClient({ recentCount: 30 })
    const res = await submitSingleScene({
      serviceClient: client,
      workspaceId: WS,
      actorUserId: ACTOR,
      prompt: 'A skyline',
      aspectRatio: '9:16',
      visualStyle: null,
    })
    expect(res.status).toBe(429)
    expect(inserts.length).toBe(0)
    expect(rpcs.find((r) => r.fn === 'deduct_credits')).toBeUndefined()
    expect(drainPendingJobs).not.toHaveBeenCalled()
  })
})
