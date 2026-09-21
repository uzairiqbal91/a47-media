import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  decomposeSeedreamImage: vi.fn(),
  parseSeedreamLayerResponse: vi.fn(),
}))

vi.mock('./seedream-layer-decomposition', () => ({
  decomposeSeedreamImage: mocks.decomposeSeedreamImage,
  parseSeedreamLayerResponse: mocks.parseSeedreamLayerResponse,
  SeedreamLayerRequestError: class SeedreamLayerRequestError extends Error {
    constructor(message: string, readonly outcome: 'rejected' | 'unknown') {
      super(message)
    }
  },
}))

import { processSeedreamLayerJob } from './seedream-layer-queue'

function thenable(result: unknown) {
  const builder: Record<string, unknown> = {}
  for (const method of ['update', 'eq', 'select']) {
    builder[method] = vi.fn(() => builder)
  }
  builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve)
  return builder
}

function jobBuilder() {
  const builder = {
    select: vi.fn(),
    eq: vi.fn(),
    single: vi.fn().mockResolvedValue({
      data: {
        id: 'job-1',
        publisher_id: 'publisher-1',
        source_image_url: 'https://example.com/source.png',
        prompt: null,
        size: 'auto',
        claim_token: 'claim-1',
        provider_response: null,
      },
      error: null,
    }),
  }
  builder.select.mockReturnValue(builder)
  builder.eq.mockReturnValue(builder)
  return builder
}

function updateBuilder(data: unknown) {
  const builder = thenable({ data, error: null }) as Record<string, ReturnType<typeof vi.fn>> & {
    maybeSingle: ReturnType<typeof vi.fn>
  }
  builder.maybeSingle = vi.fn().mockResolvedValue({ data, error: null })
  return builder
}

const input = {
  decompositionId: 'job-1',
  workflowRunId: 'run-1',
  originEnv: 'development' as const,
  providerConcurrency: 1,
}

describe('Seedream layer paid-provider claim safety', () => {
  beforeEach(() => vi.clearAllMocks())

  it('does not call BytePlus when the provider-submission compare-and-set loses its claim', async () => {
    const rpc = vi.fn().mockResolvedValueOnce({
      data: [{ decomposition_id: 'job-1', claim_token: 'claim-1', resume_persistence: false }],
      error: null,
    })
    const from = vi.fn()
      .mockReturnValueOnce(jobBuilder())
      .mockReturnValueOnce(updateBuilder(null))
      .mockReturnValueOnce(thenable({ data: null, error: null }))

    await expect(processSeedreamLayerJob({ rpc, from } as unknown as SupabaseClient, input))
      .resolves.toMatchObject({ claimed: true, status: 'queued' })
    expect(mocks.decomposeSeedreamImage).not.toHaveBeenCalled()
  })

  it('marks the paid outcome unknown instead of retrying when response checkpointing loses its claim', async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({
        data: [{ decomposition_id: 'job-1', claim_token: 'claim-1', resume_persistence: false }],
        error: null,
      })
      .mockResolvedValueOnce({ data: null, error: null })
    const from = vi.fn()
      .mockReturnValueOnce(jobBuilder())
      .mockReturnValueOnce(updateBuilder({ id: 'job-1' }))
      .mockReturnValueOnce(updateBuilder(null))
    mocks.decomposeSeedreamImage.mockResolvedValue({
      base: { url: 'https://example.com/base.png', size: '1024x1024', outputFormat: 'png', zIndex: 0 },
      layers: [{
        url: 'https://example.com/layer.png', size: '1024x1024', outputFormat: 'png', zIndex: 1,
        boundingBox: { absolute: [0, 0, 100, 100], normalized: [0, 0, 100, 100] },
      }],
    })

    await expect(processSeedreamLayerJob({ rpc, from } as unknown as SupabaseClient, input))
      .resolves.toMatchObject({ claimed: true, status: 'provider_unknown' })
    expect(mocks.decomposeSeedreamImage).toHaveBeenCalledTimes(1)
    expect(rpc).toHaveBeenLastCalledWith('mark_image_layer_provider_unknown', {
      p_decomposition_id: 'job-1', p_claim_token: 'claim-1',
    })
  })

  it.each([
    ['this run still owns the waiting job', 'run-1', false],
    ['recovery rebound the job to another run', 'run-2', true],
    ['recovery released the job to no run', null, true],
  ])('reports ownership of an unclaimed job when %s', async (_label, workflowRunId, ownedElsewhere) => {
    const rpc = vi.fn().mockResolvedValueOnce({ data: [], error: null })
    const from = vi.fn().mockReturnValueOnce(updateBuilder({ status: 'queued', workflow_run_id: workflowRunId }))

    await expect(processSeedreamLayerJob({ rpc, from } as unknown as SupabaseClient, input))
      .resolves.toEqual({ claimed: false, id: 'job-1', status: 'queued', ownedElsewhere })
  })
})
