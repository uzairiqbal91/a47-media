import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  enqueueWorkflowRun: vi.fn(),
}))

vi.mock('@/lib/workflow/enqueue', () => ({
  enqueueWorkflowRun: mocks.enqueueWorkflowRun,
}))
vi.mock('@/workflows/seedream-layer-decomposition', () => ({
  seedreamLayerDecompositionWorkflow: vi.fn(),
}))

import { dispatchSeedreamLayerJob, dispatchSeedreamLayerJobSafely } from './seedream-layer-dispatch'

describe('Seedream layer workflow dispatch', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('VERCEL_ENV', 'development')
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://tizwxetsanhgrwuzldim.supabase.co')
  })

  it('prepares, starts, and binds one durable workflow run', async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: true, error: null })
      .mockResolvedValueOnce({ data: true, error: null })
    mocks.enqueueWorkflowRun.mockResolvedValue({ started: true, runId: 'run-1' })

    await expect(dispatchSeedreamLayerJob({ rpc } as unknown as SupabaseClient, 'job-1'))
      .resolves.toEqual({ started: true, bound: true, runId: 'run-1' })

    expect(rpc).toHaveBeenNthCalledWith(1, 'prepare_image_layer_workflow_dispatch', {
      p_decomposition_id: 'job-1', p_origin_env: 'development',
    })
    expect(rpc).toHaveBeenNthCalledWith(2, 'bind_image_layer_workflow_run', {
      p_decomposition_id: 'job-1', p_workflow_run_id: 'run-1', p_origin_env: 'development',
    })
  })

  it('does not start a duplicate run when dispatch preparation loses the race', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: false, error: null })
    await expect(dispatchSeedreamLayerJob({ rpc } as unknown as SupabaseClient, 'job-1'))
      .resolves.toEqual({ started: false, bound: null })
    expect(mocks.enqueueWorkflowRun).not.toHaveBeenCalled()
  })

  it('leaves a durable queued job for cron recovery when dispatch infrastructure fails', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { message: 'database unavailable' } })
    await expect(dispatchSeedreamLayerJobSafely({ rpc } as unknown as SupabaseClient, 'job-1'))
      .resolves.toEqual({ started: false, bound: null })
  })
})
