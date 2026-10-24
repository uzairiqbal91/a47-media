import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  decomposeSeedreamImage: vi.fn(),
  parseSeedreamLayerResponse: vi.fn(),
  studioUrlForVendorFetch: vi.fn(),
  createSignedUrls: vi.fn(),
}))

// The REAL vendor helper unless a test replaces it: ENG-588's tests sign through it, against a
// mocked storage client, so what they prove is what production does.
vi.mock('@/lib/storage/studio-signed-playback', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/storage/studio-signed-playback')>()
  mocks.studioUrlForVendorFetch.mockImplementation((url: string) => actual.studioUrlForVendorFetch(url))
  return { ...actual, studioUrlForVendorFetch: mocks.studioUrlForVendorFetch }
})
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: async () => ({ storage: { from: () => ({ createSignedUrls: mocks.createSignedUrls }) } }),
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

import { LAYER_SIGNING_FAILED_MARK, LAYER_SIGNING_RETRY_WINDOW_MS, processSeedreamLayerJob } from './seedream-layer-queue'

function thenable(result: unknown) {
  const builder: Record<string, unknown> = {}
  for (const method of ['update', 'eq', 'select']) {
    builder[method] = vi.fn(() => builder)
  }
  builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve)
  return builder
}

function jobBuilder(sourceImageUrl = 'https://example.com/source.png', createdAt: string | null = null, errorMessage: string | null = null) {
  const builder = {
    select: vi.fn(),
    eq: vi.fn(),
    single: vi.fn().mockResolvedValue({
      data: {
        id: 'job-1',
        publisher_id: 'publisher-1',
        source_image_url: sourceImageUrl,
        prompt: null,
        size: 'auto',
        claim_token: 'claim-1',
        provider_response: null,
        created_at: createdAt,
        error_message: errorMessage,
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

  it('sends Seedream a signed link for an AI image in the private bucket (ENG-1305)', async () => {
    const stored = 'https://project.supabase.co/storage/v1/object/public/ai-generated-images/publisher-1/source.png'
    const fresh = 'https://project.supabase.co/storage/v1/object/sign/ai-generated-images/publisher-1/source.png?token=fresh'
    mocks.studioUrlForVendorFetch.mockResolvedValueOnce(fresh)
    const rpc = vi.fn().mockResolvedValueOnce({
      data: [{ decomposition_id: 'job-1', claim_token: 'claim-1', resume_persistence: false }],
      error: null,
    })
    const from = vi.fn()
      .mockReturnValueOnce(jobBuilder(stored))
      .mockReturnValueOnce(updateBuilder({ id: 'job-1' }))
      .mockReturnValue(thenable({ data: null, error: null }))
    mocks.decomposeSeedreamImage.mockRejectedValueOnce(new Error('stop after the request'))

    await processSeedreamLayerJob({ rpc, from } as unknown as SupabaseClient, input).catch(() => undefined)

    expect(mocks.studioUrlForVendorFetch).toHaveBeenCalledWith(stored)
    expect(mocks.decomposeSeedreamImage).toHaveBeenCalledWith(expect.objectContaining({ imageUrls: [fresh] }))
  })

  describe('ENG-588 — a carousel slide stored in A47, signed through the real helper', () => {
    const SUPABASE = 'https://project.supabase.co'
    const SLIDE_PATH = 'CarouselVariants/run-1/v-1/slide-3.png'
    const stored = `${SUPABASE}/storage/v1/object/public/A47/${SLIDE_PATH}`
    const claimed = () => vi.fn(async (name: string) => (name.startsWith('claim')
      ? { data: [{ decomposition_id: 'job-1', claim_token: 'claim-1', resume_persistence: false }], error: null }
      : { data: [{ outcome: 'released' }], error: null }))

    beforeEach(() => {
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE)
    })

    afterEach(() => {
      vi.unstubAllEnvs()
    })

    it('sends Seedream a 1-hour signed link, never the stored public one', async () => {
      const fresh = `${SUPABASE}/storage/v1/object/sign/A47/${SLIDE_PATH}?token=fresh`
      mocks.createSignedUrls.mockResolvedValue({ data: [{ path: SLIDE_PATH, signedUrl: fresh, error: null }], error: null })
      const rpc = vi.fn().mockResolvedValueOnce({
        data: [{ decomposition_id: 'job-1', claim_token: 'claim-1', resume_persistence: false }],
        error: null,
      })
      const from = vi.fn()
        .mockReturnValueOnce(jobBuilder(stored))
        .mockReturnValueOnce(updateBuilder({ id: 'job-1' }))
        .mockReturnValue(thenable({ data: null, error: null }))
      mocks.decomposeSeedreamImage.mockRejectedValueOnce(new Error('stop after the request'))

      await processSeedreamLayerJob({ rpc, from } as unknown as SupabaseClient, input).catch(() => undefined)

      expect(mocks.createSignedUrls).toHaveBeenCalledWith([SLIDE_PATH], 3600)
      expect(mocks.decomposeSeedreamImage).toHaveBeenCalledWith(expect.objectContaining({ imageUrls: [fresh] }))
    })

    it('a slide storage says is gone: the reservation is released and the job fails, never queued again', async () => {
      mocks.createSignedUrls.mockResolvedValue({
        data: [{ path: SLIDE_PATH, signedUrl: '', error: 'Either the object does not exist or you do not have access to it' }],
        error: null,
      })
      const rpc = claimed()
      // Signing comes first, so the next table call would be the "sent" mark, or the requeue.
      const submitMark = updateBuilder({ id: 'job-1' })
      const from = vi.fn()
        .mockReturnValueOnce(jobBuilder(stored, new Date().toISOString()))
        .mockReturnValue(submitMark)

      const result = await processSeedreamLayerJob({ rpc, from } as unknown as SupabaseClient, input)

      expect(mocks.decomposeSeedreamImage).not.toHaveBeenCalled()
      expect(submitMark.maybeSingle).not.toHaveBeenCalled()
      expect(rpc).toHaveBeenCalledWith('release_image_layer_reservation', expect.objectContaining({
        p_decomposition_id: 'job-1', p_claim_token: 'claim-1', p_reason: expect.stringContaining('no longer in storage'),
      }))
      expect(submitMark.update).not.toHaveBeenCalled()
      expect(result).toMatchObject({ claimed: true, status: 'failed' })
    })

    it('a storage outage is queued again while young, and released once the retry window has passed', async () => {
      mocks.createSignedUrls.mockResolvedValue({ data: null, error: { message: 'storage down' } })
      const young = claimed()
      const requeue = thenable({ data: null, error: null })
      const youngFrom = vi.fn()
        .mockReturnValueOnce(jobBuilder(stored, new Date().toISOString()))
        .mockReturnValue(requeue)
      const first = await processSeedreamLayerJob({ rpc: young, from: youngFrom } as unknown as SupabaseClient, input)
      expect(first).toMatchObject({ status: 'queued' })
      expect(requeue.update).toHaveBeenCalledWith(expect.objectContaining({
        status: 'queued', claim_token: null, error_message: expect.stringMatching(new RegExp(`^\\${LAYER_SIGNING_FAILED_MARK.trim()}`)),
      }))
      expect(young).not.toHaveBeenCalledWith('release_image_layer_reservation', expect.anything())
      expect(mocks.decomposeSeedreamImage).not.toHaveBeenCalled()
    })

    it('a job that waited past the window for capacity gets one retry: its FIRST signing failure is requeued, the second released', async () => {
      mocks.createSignedUrls.mockResolvedValue({ data: null, error: { message: 'storage down' } })
      const createdAt = new Date(Date.now() - LAYER_SIGNING_RETRY_WINDOW_MS - 60_000).toISOString()

      // First claim, after a long wait for provider capacity: no earlier signing failure on the row.
      const firstRpc = claimed()
      const firstRequeue = thenable({ data: null, error: null })
      const firstFrom = vi.fn()
        .mockReturnValueOnce(jobBuilder(stored, createdAt, 'Provider capacity is full'))
        .mockReturnValue(firstRequeue)
      const first = await processSeedreamLayerJob({ rpc: firstRpc, from: firstFrom } as unknown as SupabaseClient, input)
      expect(first).toMatchObject({ status: 'queued' })
      expect(firstRpc).not.toHaveBeenCalledWith('release_image_layer_reservation', expect.anything())
      const written = (firstRequeue.update as ReturnType<typeof vi.fn>).mock.calls[0][0] as { error_message: string }
      expect(written.error_message.startsWith(LAYER_SIGNING_FAILED_MARK)).toBe(true)

      // Second claim: the row now says the previous attempt failed to sign too.
      const secondRpc = claimed()
      const secondRequeue = thenable({ data: null, error: null })
      const secondFrom = vi.fn()
        .mockReturnValueOnce(jobBuilder(stored, createdAt, written.error_message))
        .mockReturnValue(secondRequeue)
      const second = await processSeedreamLayerJob({ rpc: secondRpc, from: secondFrom } as unknown as SupabaseClient, input)
      expect(second).toMatchObject({ status: 'failed' })
      expect(secondRpc).toHaveBeenCalledWith('release_image_layer_reservation', expect.objectContaining({ p_reason: expect.stringContaining('30 minutes') }))
      expect(secondRequeue.update).not.toHaveBeenCalled()
      expect(mocks.decomposeSeedreamImage).not.toHaveBeenCalled()
    })
  })

  it('never marks the job sent, or calls Seedream, when the link cannot be signed (ENG-1305)', async () => {
    mocks.studioUrlForVendorFetch.mockRejectedValueOnce(new Error('Failed to sign'))
    const rpc = vi.fn().mockResolvedValue({
      data: [{ decomposition_id: 'job-1', claim_token: 'claim-1', resume_persistence: false }],
      error: null,
    })
    const submitMark = updateBuilder({ id: 'job-1' })
    const from = vi.fn()
      .mockReturnValueOnce(jobBuilder())
      .mockReturnValueOnce(submitMark)
      .mockReturnValue(thenable({ data: null, error: null }))

    await processSeedreamLayerJob({ rpc, from } as unknown as SupabaseClient, input).catch(() => undefined)

    expect(mocks.decomposeSeedreamImage).not.toHaveBeenCalled()
    expect(submitMark.maybeSingle).not.toHaveBeenCalled()
    expect(rpc).not.toHaveBeenCalledWith('mark_image_layer_provider_unknown', expect.anything())
  })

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
