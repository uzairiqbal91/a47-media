import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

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

import { withAdvisoryLock } from '@/lib/api/advisory-lock'
import { drainPendingJobs } from '@/lib/ai/drain-pending-jobs'
import { linkGenerationToWorkspace } from '@/lib/agent/media-bridge'
import { submitSingleScene, AGENT_VIDEO_SOURCE } from '../submit-single-scene'

const WS = 'ws-1'
const ACTOR = 'actor-1'

function makeClient(opts: { deductError?: string | null; recentCount?: number } = {}) {
  const inserts: Array<Record<string, unknown>> = []
  const updates: Array<Record<string, unknown>> = []
  const rpcs: Array<{ fn: string; args: Record<string, unknown> }> = []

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
          return { select: () => ({ single: async () => ({ data: { id: 'gen-1' }, error: null }) }) }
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
        return Promise.resolve({ error: opts.deductError ? { message: opts.deductError } : null })
      }
      return Promise.resolve({ data: null, error: null })
    },
  } as unknown as SupabaseClient

  return { client, inserts, updates, rpcs }
}

beforeEach(() => vi.clearAllMocks())

describe('submitSingleScene', () => {
  it('happy path: inserts a pending row, charges, drains, bridges, returns 202', async () => {
    const { client, inserts, rpcs } = makeClient()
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
    expect(res.body.generationId).toBe('gen-1')
    expect(res.body.durationSec).toBe(6)

    // Pending row is workspace-scoped, marked with the agent source, and priced by routeShot.
    expect(inserts[0]).toMatchObject({
      publisher_id: ACTOR,
      status: 'pending',
      client_workspace_id: WS,
      source: AGENT_VIDEO_SOURCE,
    })
    expect(inserts[0].credit_cost).toBeGreaterThan(0)

    // Charged upfront, then drained, then bridged.
    expect(rpcs.find((r) => r.fn === 'deduct_credits')).toBeTruthy()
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

  it('insufficient credits → 402, row cancelled, not drained', async () => {
    const { client, updates } = makeClient({ deductError: 'Insufficient credits for this operation' })
    const res = await submitSingleScene({
      serviceClient: client,
      workspaceId: WS,
      actorUserId: ACTOR,
      prompt: 'A skyline',
      aspectRatio: '9:16',
      visualStyle: null,
    })
    expect(res.status).toBe(402)
    expect(updates.some((u) => u.status === 'cancelled')).toBe(true)
    expect(drainPendingJobs).not.toHaveBeenCalled()
    expect(linkGenerationToWorkspace).not.toHaveBeenCalled()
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
    // credit_cost is duration-based at 720p (1cr/s) → clamped to 10.
    expect(inserts[0].credit_cost).toBe(10)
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
