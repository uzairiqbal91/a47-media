import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  describeSeedreamLayerJobStatus,
  listSeedreamLayerJobs,
  queueCarouselSlideLayerJob,
  queueSeedreamLayerJob,
} from './seedream-layer-jobs'
// ENG-1152 — the queue reads who pays for the workspace; this double has no client_workspaces.
vi.mock('@/lib/usage/workspace-payer', async (importOriginal) =>
  (await import('@/lib/usage/__tests__/payer-test-double')).clientPaysDouble(await importOriginal()))

beforeEach(() => {
  vi.stubEnv('VERCEL_ENV', 'development')
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://tizwxetsanhgrwuzldim.supabase.co')
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('describeSeedreamLayerJobStatus', () => {
  it('does not invite an automatic retry when the provider outcome is unknown', () => {
    expect(describeSeedreamLayerJobStatus('provider_unknown')).toContain('do not retry automatically')
    expect(describeSeedreamLayerJobStatus('ready')).toContain('ready')
    expect(describeSeedreamLayerJobStatus('failed')).toContain('deliberately start another split')
  })
})

describe('queueSeedreamLayerJob', () => {
  it('passes a stable request key to the atomic reservation RPC', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [{ id: 'job-1', status: 'queued', size: 'auto', created_at: '2026-09-07T00:00:00Z' }],
      error: null,
    })
    const client = { rpc } as unknown as SupabaseClient

    const result = await queueSeedreamLayerJob(client, {
      publisherId: 'publisher-1',
      sourceKind: 'ai_image',
      sourceImageGenerationId: 'image-1',
      sourceImageUrl: 'https://example.com/source.png',
      prompt: '  foreground and background  ',
      size: 'auto',
      requestKey: 'request-key-1',
    })

    expect(result.id).toBe('job-1')
    expect(rpc).toHaveBeenCalledWith('queue_image_layer_decomposition', {
      p_publisher_id: 'publisher-1',
      p_source_kind: 'ai_image',
      p_source_image_generation_id: 'image-1',
      p_source_variant_id: null,
      p_source_slide_number: null,
      p_workspace_id: null,
      p_source_image_url: 'https://example.com/source.png',
      p_prompt: 'foreground and background',
      p_size: 'auto',
      p_request_key: 'request-key-1',
    })
  })
})

describe('queueCarouselSlideLayerJob', () => {
  function clientFor(imageUrls: unknown) {
    const query = {
      select: vi.fn(), eq: vi.fn(), in: vi.fn(), maybeSingle: vi.fn(),
    }
    query.select.mockReturnValue(query)
    query.eq.mockReturnValue(query)
    query.in.mockReturnValue(query)
    query.maybeSingle.mockResolvedValue({
      data: {
        id: 'variant-1', content_output_id: 'content-1', client_workspace_id: 'workspace-1',
        image_urls: imageUrls, status: 'pass',
      },
      error: null,
    })
    const rpc = vi.fn().mockResolvedValue({
      data: [{ id: 'job-2', status: 'queued', size: '2K', created_at: '2026-09-07T00:00:00Z' }],
      error: null,
    })
    return {
      client: { from: vi.fn(() => query), rpc } as unknown as SupabaseClient,
      rpc,
    }
  }

  it('uses the persisted selected slide URL rather than a caller-provided URL', async () => {
    const { client, rpc } = clientFor(['https://example.com/one.png', 'https://example.com/two.png'])

    await queueCarouselSlideLayerJob({
      client, publisherId: 'publisher-1', workspaceId: 'workspace-1',
      contentOutputId: 'content-1', sourceVariantId: 'variant-1', slideNumber: 2,
      size: '2K', requestKey: 'effect-id-1',
    })

    expect(rpc).toHaveBeenCalledWith('queue_image_layer_decomposition', expect.objectContaining({
      p_source_kind: 'carousel_slide',
      p_source_image_url: 'https://example.com/two.png',
      p_source_slide_number: 2,
      p_request_key: 'effect-id-1',
    }))
  })

  it('rejects a slide that is absent from the persisted render', async () => {
    const { client, rpc } = clientFor(['https://example.com/one.png'])

    await expect(queueCarouselSlideLayerJob({
      client, publisherId: 'publisher-1', workspaceId: 'workspace-1',
      contentOutputId: 'content-1', sourceVariantId: 'variant-1', slideNumber: 2,
      size: 'auto', requestKey: 'effect-id-2',
    })).rejects.toThrow('Slide 2 has no image to decompose')
    expect(rpc).not.toHaveBeenCalled()
  })
})

describe('listSeedreamLayerJobs', () => {
  it('returns at most 20 newest source-scoped jobs with user-credit summaries', async () => {
    const jobsQuery = {
      select: vi.fn(), eq: vi.fn(), order: vi.fn(), limit: vi.fn(),
    }
    jobsQuery.select.mockReturnValue(jobsQuery)
    jobsQuery.eq.mockReturnValue(jobsQuery)
    jobsQuery.order.mockReturnValue(jobsQuery)
    jobsQuery.limit.mockResolvedValue({
      data: [{
        id: 'job-1', status: 'ready', prompt: 'Presenter', size: 'auto',
        expected_asset_count: 3, error_message: null,
        created_at: '2026-09-08T02:00:00Z', completed_at: '2026-09-08T02:01:00Z',
      }],
      error: null,
    })
    const billingQuery = { select: vi.fn(), in: vi.fn() }
    billingQuery.select.mockReturnValue(billingQuery)
    billingQuery.in.mockResolvedValue({
      data: [{ decomposition_id: 'job-1', status: 'charged', credits_charged: 1 }],
      error: null,
    })
    const from = vi.fn()
      .mockReturnValueOnce(jobsQuery)
      .mockReturnValueOnce(billingQuery)
    const client = { from } as unknown as SupabaseClient

    const result = await listSeedreamLayerJobs(client, {
      sourceKind: 'carousel_slide',
      sourceVariantId: 'variant-1',
      sourceSlideNumber: 2,
      limit: 200,
    })

    expect(jobsQuery.eq).toHaveBeenCalledWith('source_kind', 'carousel_slide')
    expect(jobsQuery.eq).toHaveBeenCalledWith('source_variant_id', 'variant-1')
    expect(jobsQuery.eq).toHaveBeenCalledWith('source_slide_number', 2)
    expect(jobsQuery.order).toHaveBeenCalledWith('created_at', { ascending: false })
    expect(jobsQuery.limit).toHaveBeenCalledWith(20)
    expect(billingQuery.in).toHaveBeenCalledWith('decomposition_id', ['job-1'])
    expect(result[0]?.billing).toEqual({ status: 'charged', credits_charged: 1 })
  })

  it('can safely scope a status read to one decomposition identity', async () => {
    const jobsQuery = {
      select: vi.fn(), eq: vi.fn(), order: vi.fn(), limit: vi.fn(),
    }
    jobsQuery.select.mockReturnValue(jobsQuery)
    jobsQuery.eq.mockReturnValue(jobsQuery)
    jobsQuery.order.mockReturnValue(jobsQuery)
    jobsQuery.limit.mockResolvedValue({ data: [], error: null })
    const client = { from: vi.fn(() => jobsQuery) } as unknown as SupabaseClient

    const result = await listSeedreamLayerJobs(client, {
      sourceKind: 'ai_image',
      sourceImageGenerationId: 'image-1',
      decompositionId: 'job-2',
    })

    expect(jobsQuery.eq).toHaveBeenCalledWith('source_image_generation_id', 'image-1')
    expect(jobsQuery.eq).toHaveBeenCalledWith('id', 'job-2')
    expect(result).toEqual([])
  })
})
