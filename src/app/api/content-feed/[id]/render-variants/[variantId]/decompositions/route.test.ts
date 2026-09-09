import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
  resolveWorkspaceActor: vi.fn(),
  listSeedreamLayerJobs: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: mocks.createClient,
  createServiceClient: mocks.createServiceClient,
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (original) => {
  const actual = await original<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: mocks.resolveWorkspaceActor }
})
vi.mock('@/lib/ai/seedream-layer-jobs', async (original) => {
  const actual = await original<typeof import('@/lib/ai/seedream-layer-jobs')>()
  return { ...actual, listSeedreamLayerJobs: mocks.listSeedreamLayerJobs }
})

import { GET } from './route'

function maybeSingleQuery(data: unknown, error: unknown = null) {
  const query: Record<string, unknown> = {}
  for (const method of ['select', 'eq']) query[method] = vi.fn(() => query)
  query.maybeSingle = vi.fn(async () => ({ data, error }))
  return query
}

function request(slide = '2') {
  return new NextRequest(`http://localhost/api/content-feed/content-1/render-variants/variant-1/decompositions?slide=${slide}`)
}

const params = {
  params: Promise.resolve({ id: 'content-1', variantId: 'variant-1' }),
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.createClient.mockResolvedValue({
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'user-1' } } })) },
  })
  mocks.createServiceClient.mockResolvedValue({
    from: vi.fn(() => maybeSingleQuery({ id: 'content-1', client_workspace_id: 'workspace-1' })),
  })
})

describe('GET carousel layer decomposition history', () => {
  it('rejects an invalid slide before querying workspace data', async () => {
    const response = await GET(request('0'), params)

    expect(response.status).toBe(400)
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
  })

  it('verifies that the render belongs to the authorized content and workspace', async () => {
    const actorClient = { from: vi.fn(() => maybeSingleQuery(null)) }
    mocks.resolveWorkspaceActor.mockResolvedValue({
      ok: true, client: actorClient, actorUserId: 'user-1', workspaceId: 'workspace-1', via: 'owner',
    })

    const response = await GET(request(), params)

    expect(response.status).toBe(404)
    expect(mocks.listSeedreamLayerJobs).not.toHaveBeenCalled()
  })

  it('returns newest-first history for the authorized slide', async () => {
    const actorClient = { from: vi.fn(() => maybeSingleQuery({ id: 'variant-1' })) }
    mocks.resolveWorkspaceActor.mockResolvedValue({
      ok: true, client: actorClient, actorUserId: 'user-1', workspaceId: 'workspace-1', via: 'owner',
    })
    const history = [{
      id: 'job-1', status: 'ready', prompt: null, size: 'auto', expected_asset_count: 3,
      error_message: null, created_at: '2026-09-08T00:00:00Z', completed_at: '2026-09-08T00:01:00Z',
      billing: { status: 'charged', credits_charged: 1 },
    }]
    mocks.listSeedreamLayerJobs.mockResolvedValue(history)

    const response = await GET(request(), params)
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(mocks.listSeedreamLayerJobs).toHaveBeenCalledWith(actorClient, {
      sourceKind: 'carousel_slide', sourceVariantId: 'variant-1', sourceSlideNumber: 2,
    })
    expect(body).toEqual({ decomposition: history[0], decompositions: history })
  })
})
