import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
  listSeedreamLayerJobs: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: mocks.createClient,
  createServiceClient: mocks.createServiceClient,
}))
vi.mock('@/lib/ai/seedream-layer-jobs', async (original) => {
  const actual = await original<typeof import('@/lib/ai/seedream-layer-jobs')>()
  return { ...actual, listSeedreamLayerJobs: mocks.listSeedreamLayerJobs }
})

import { GET } from './route'

function sourceQuery(source: unknown, error: unknown = null) {
  const query: Record<string, unknown> = {}
  for (const method of ['select', 'eq', 'is']) query[method] = vi.fn(() => query)
  query.maybeSingle = vi.fn(async () => ({ data: source, error }))
  return query
}

function request() {
  return new NextRequest('http://localhost/api/ai-images/image-1/decompositions')
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.createClient.mockResolvedValue({
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'user-1' } }, error: null })) },
  })
})

describe('GET /api/ai-images/[id]/decompositions', () => {
  it('requires an authenticated owner', async () => {
    mocks.createClient.mockResolvedValue({
      auth: { getUser: vi.fn(async () => ({ data: { user: null }, error: null })) },
    })

    const response = await GET(request(), { params: Promise.resolve({ id: 'image-1' }) })

    expect(response.status).toBe(401)
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
  })

  it('does not reveal decomposition history for an image the user does not own', async () => {
    mocks.createServiceClient.mockResolvedValue({ from: vi.fn(() => sourceQuery(null)) })

    const response = await GET(request(), { params: Promise.resolve({ id: 'image-1' }) })

    expect(response.status).toBe(404)
    expect(mocks.listSeedreamLayerJobs).not.toHaveBeenCalled()
  })

  it('returns a bounded history and keeps the latest compatibility field', async () => {
    const service = { from: vi.fn(() => sourceQuery({ id: 'image-1' })) }
    const history = [{
      id: 'job-2', status: 'failed', prompt: null, size: 'auto',
      expected_asset_count: null, error_message: 'Rejected',
      created_at: '2026-09-08T02:00:00Z', completed_at: '2026-09-08T02:01:00Z',
      billing: { status: 'released', credits_charged: 0 },
    }, {
      id: 'job-1', status: 'ready', prompt: null, size: 'auto',
      expected_asset_count: 3, error_message: null,
      created_at: '2026-09-08T01:00:00Z', completed_at: '2026-09-08T01:01:00Z',
      billing: { status: 'charged', credits_charged: 1 },
    }]
    mocks.createServiceClient.mockResolvedValue(service)
    mocks.listSeedreamLayerJobs.mockResolvedValue(history)

    const response = await GET(request(), { params: Promise.resolve({ id: 'image-1' }) })
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(mocks.listSeedreamLayerJobs).toHaveBeenCalledWith(service, {
      sourceKind: 'ai_image', sourceImageGenerationId: 'image-1',
    })
    expect(body.decomposition).toEqual(history[0])
    expect(body.decompositions).toEqual(history)
  })
})
