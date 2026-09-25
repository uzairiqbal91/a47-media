/**
 * ENG-828 — Studio has no daily spending ceiling. The drain admits waiting jobs against the
 * Higgsfield concurrency ceiling and the per-person rendering limit only, so a day's jobs may cost
 * any amount; the per-person limit (kept at 4 by Andre, 2026-09-25) still makes extras wait.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const higgsfield = vi.hoisted(() => ({
  estimateGeneration: vi.fn(),
  submitGeneration: vi.fn(),
}))

vi.mock('../higgsfield-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../higgsfield-client')>()),
  estimateGeneration: higgsfield.estimateGeneration,
  submitGeneration: higgsfield.submitGeneration,
}))
vi.mock('@/lib/net/public-base-url', () => ({ callbackUrl: (path: string) => `https://stg.a47media.com${path}` }))

import { drainQueue } from '../queue'

interface Row {
  id: string
  created_by: string
  status: string
  model_id: string
  endpoint: string
  kind: string
  prompt: string
  options: Record<string, unknown>
  inputs: unknown[]
  cost_estimate_usd: number
  webhook_secret: string
}

function job(id: string, createdBy: string, usd: number): Row {
  return {
    id,
    created_by: createdBy,
    status: 'waiting',
    model_id: 'kling-3.0',
    endpoint: 'kling-3.0',
    kind: 'video',
    prompt: 'A slow dolly past a night market after rain',
    options: { aspect_ratio: '16:9', duration: 15, sound: 'on', pro: true },
    inputs: [],
    cost_estimate_usd: usd,
    webhook_secret: 'secret',
  }
}

/** Just enough of the PostgREST builder for `drainQueue`: every call chains, awaiting resolves. */
function service(rows: Row[], settings: { per_person_max_active: number; max_concurrent: number }) {
  const statusWrites: { id: string; status: unknown }[] = []
  function builder(table: string) {
    const ops: { update?: Record<string, unknown>; eq: [string, unknown][] } = { eq: [] }
    const resolve = () => {
      // The column outlives the cap (prod code reads it until promotion), so the row still says $50.
      if (table === 'studio_settings') return { data: { ...settings, daily_cap_usd: 50, higgsfield_balance_usd: null, higgsfield_balance_confirmed_at: null, updated_at: '' } }
      if (ops.update) {
        const id = ops.eq.find(([column]) => column === 'id')?.[1] as string
        const row = rows.find((r) => r.id === id)
        if (row && 'status' in ops.update) {
          row.status = String(ops.update.status)
          statusWrites.push({ id, status: ops.update.status })
        }
        return { data: row ? { id } : null, error: null }
      }
      if (ops.eq.some(([column, value]) => column === 'status' && value === 'waiting')) {
        return { data: rows.filter((r) => r.status === 'waiting') }
      }
      return { data: rows.filter((r) => ['waiting', 'rendering', 'saving'].includes(r.status)) }
    }
    const chain: Record<string, unknown> = {
      select: () => chain,
      in: () => chain,
      gte: () => chain,
      order: () => chain,
      limit: () => chain,
      update: (patch: Record<string, unknown>) => {
        ops.update = patch
        return chain
      },
      eq: (column: string, value: unknown) => {
        ops.eq.push([column, value])
        return chain
      },
      maybeSingle: async () => resolve(),
      then: (onFulfilled: (value: unknown) => unknown) => Promise.resolve(resolve()).then(onFulfilled),
    }
    return chain
  }
  return { client: { from: builder } as never, statusWrites }
}

describe('drainQueue', () => {
  beforeEach(() => {
    higgsfield.estimateGeneration.mockReset().mockResolvedValue({ usd: 30, credits: null, description: null })
    let n = 0
    higgsfield.submitGeneration.mockReset().mockImplementation(async () => {
      n += 1
      return { requestId: `req-${n}`, statusUrl: `https://api.higgsfield.ai/requests/req-${n}/status`, cancelUrl: `https://api.higgsfield.ai/requests/req-${n}/cancel` }
    })
  })

  it('sends every waiting job even when the day adds up to far more than the old $50 cap', async () => {
    const rows = [job('a', 'andre', 30), job('b', 'ken', 30), job('c', 'haris', 30)]
    const { client, statusWrites } = service(rows, { per_person_max_active: 4, max_concurrent: 20 })

    const result = await drainQueue(client)

    expect(result).toEqual({ submitted: 3, failed: 0, heldForSlots: 0 })
    expect(higgsfield.submitGeneration).toHaveBeenCalledTimes(3)
    expect(statusWrites.filter((w) => w.status === 'waiting')).toEqual([])
    expect(rows.map((r) => r.status)).toEqual(['rendering', 'rendering', 'rendering'])
  })

  it('still holds a fifth job from the same person until one of their four finishes', async () => {
    const rows = ['a', 'b', 'c', 'd', 'e'].map((id) => job(id, 'andre', 30))
    const { client } = service(rows, { per_person_max_active: 4, max_concurrent: 20 })

    const result = await drainQueue(client)

    expect(result).toEqual({ submitted: 4, failed: 0, heldForSlots: 1 })
    expect(rows.map((r) => r.status)).toEqual(['rendering', 'rendering', 'rendering', 'rendering', 'waiting'])
  })
})
