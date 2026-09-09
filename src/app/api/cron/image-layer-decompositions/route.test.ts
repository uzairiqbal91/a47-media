import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createServiceClient: vi.fn(),
  dispatch: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({ createServiceClient: mocks.createServiceClient }))
vi.mock('@/lib/ai/seedream-layer-dispatch', () => ({
  dispatchSeedreamLayerJobSafely: mocks.dispatch,
}))

import { GET } from './route'

function recoveryQuery(rows: Array<{ id: string }>) {
  const query = {
    select: vi.fn(), in: vi.fn(), is: vi.fn(), or: vi.fn(), order: vi.fn(), limit: vi.fn(),
  }
  query.select.mockReturnValue(query)
  query.in.mockReturnValue(query)
  query.is.mockReturnValue(query)
  query.or.mockReturnValue(query)
  query.order.mockReturnValue(query)
  query.limit.mockResolvedValue({ data: rows, error: null })
  return query
}

describe('Seedream layer recovery cron', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('CRON_SECRET', 'cron-test')
    vi.stubEnv('VERCEL_ENV', 'development')
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://tizwxetsanhgrwuzldim.supabase.co')
  })

  it('scopes reconciliation and restarts only unbound staging jobs', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [{ requeued: 1, persistence_resumed: 0, reconciliation_required: 0 }],
      error: null,
    })
    const query = recoveryQuery([{ id: 'job-1' }, { id: 'job-2' }])
    mocks.createServiceClient.mockResolvedValue({ rpc, from: vi.fn(() => query) })
    mocks.dispatch.mockResolvedValue({ started: true, bound: true, runId: 'run-1' })

    const response = await GET(new NextRequest('http://localhost/api/cron/image-layer-decompositions', {
      headers: { authorization: 'Bearer cron-test' },
    }))

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({
      success: true, originEnv: 'development', scanned: 2, started: 2,
    })
    expect(rpc).toHaveBeenCalledWith('reconcile_stale_image_layer_decompositions', {
      p_origin_env: 'development',
    })
    expect(query.is).toHaveBeenCalledWith('workflow_run_id', null)
    expect(query.or).toHaveBeenCalledWith('origin_env.is.null,origin_env.eq.development')
    expect(mocks.dispatch).toHaveBeenCalledTimes(2)
  })

  it('rejects an unauthenticated recovery tick', async () => {
    const response = await GET(new NextRequest('http://localhost/api/cron/image-layer-decompositions'))
    expect(response.status).toBe(401)
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
  })
})
