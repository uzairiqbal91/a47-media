import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
  resolveWorkspaceActor: vi.fn(),
  workspaceActorErrorResponse: vi.fn(),
  listCarouselSeedreamImageEdits: vi.fn(),
  queueCarouselSeedreamImageEdit: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: mocks.createClient,
  createServiceClient: mocks.createServiceClient,
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: mocks.resolveWorkspaceActor,
  workspaceActorErrorResponse: mocks.workspaceActorErrorResponse,
}))
vi.mock('@/lib/ai/seedream-image-edit-jobs', () => ({
  listCarouselSeedreamImageEdits: mocks.listCarouselSeedreamImageEdits,
  queueCarouselSeedreamImageEdit: mocks.queueCarouselSeedreamImageEdit,
}))

import { GET, POST } from './route'

function outputQuery(output: unknown) {
  const query: Record<string, unknown> = {}
  for (const method of ['select', 'eq']) query[method] = vi.fn(() => query)
  query.single = vi.fn(async () => ({ data: output, error: null }))
  return query
}

function variantQuery(variant: unknown, error: unknown = null) {
  const query: Record<string, unknown> = {}
  for (const method of ['select', 'eq']) query[method] = vi.fn(() => query)
  query.maybeSingle = vi.fn(async () => ({ data: variant, error }))
  return query
}

const service = { from: vi.fn(() => outputQuery({ id: 'content-1', client_workspace_id: 'workspace-1' })) }
const actorClient = { from: vi.fn(() => variantQuery({ id: 'variant-1' })) }
const params = { params: Promise.resolve({ id: 'content-1', variantId: 'variant-1' }) }
const validBody = {
  slideIndex: 1,
  instruction: 'Replace the selected object with a red notebook.',
  selection: { type: 'point', x: 450, y: 500 },
  protectedAreas: [],
  requestKey: '91000000-0000-4000-8000-000000000011',
}

function request(method: 'GET' | 'POST', body?: unknown) {
  return new NextRequest('http://localhost/api/content-feed/content-1/render-variants/variant-1/edit?slide=2', {
    method,
    ...(body === undefined ? {} : {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  service.from.mockImplementation(() => outputQuery({ id: 'content-1', client_workspace_id: 'workspace-1' }))
  actorClient.from.mockImplementation(() => variantQuery({ id: 'variant-1' }))
  mocks.createClient.mockResolvedValue({
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'user-1' } } })) },
  })
  mocks.createServiceClient.mockResolvedValue(service)
  mocks.resolveWorkspaceActor.mockResolvedValue({
    ok: true,
    client: actorClient,
    actorUserId: 'user-1',
    workspaceId: 'workspace-1',
    via: 'owner',
  })
})

describe('/api/content-feed/[id]/render-variants/[variantId]/edit', () => {
  it('rejects an invalid history slide before reading workspace data', async () => {
    const response = await GET(
      new NextRequest('http://localhost/api/content-feed/content-1/render-variants/variant-1/edit?slide=0'),
      params,
    )

    expect(response.status).toBe(400)
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
  })

  it('returns saved edits only after workspace authorization', async () => {
    const edits = [{ id: 'edit-1', status: 'ready' }]
    mocks.listCarouselSeedreamImageEdits.mockResolvedValue(edits)

    const response = await GET(request('GET'), params)

    expect(response.status).toBe(200)
    expect(mocks.resolveWorkspaceActor).toHaveBeenCalledWith('workspace-1', 'user-1', service, { requireOnboarded: true })
    expect(actorClient.from).toHaveBeenCalledWith('content_render_variants')
    expect(mocks.listCarouselSeedreamImageEdits).toHaveBeenCalledWith(actorClient, 'variant-1', 2)
    await expect(response.json()).resolves.toEqual({ edit: edits[0], edits })
  })

  it('does not list edits for a render outside the authorized content and workspace', async () => {
    actorClient.from.mockImplementation(() => variantQuery(null))

    const response = await GET(request('GET'), params)

    expect(response.status).toBe(404)
    expect(mocks.listCarouselSeedreamImageEdits).not.toHaveBeenCalled()
  })

  it('rejects malformed edit coordinates without reserving credits', async () => {
    const response = await POST(request('POST', {
      ...validBody,
      selection: { type: 'point', x: 1000, y: 500 },
    }), params)

    expect(response.status).toBe(400)
    expect(mocks.queueCarouselSeedreamImageEdit).not.toHaveBeenCalled()
  })

  it('queues a one-credit durable edit for the authorized slide', async () => {
    const edit = { id: 'edit-1', status: 'queued' }
    mocks.queueCarouselSeedreamImageEdit.mockResolvedValue(edit)

    const response = await POST(request('POST', validBody), params)

    expect(response.status).toBe(202)
    expect(mocks.queueCarouselSeedreamImageEdit).toHaveBeenCalledWith(expect.objectContaining({
      client: service,
      publisherId: 'user-1',
      workspaceId: 'workspace-1',
      contentOutputId: 'content-1',
      sourceVariantId: 'variant-1',
      slideNumber: 2,
      requestKey: validBody.requestKey,
    }))
    await expect(response.json()).resolves.toEqual({ edit, reservedCredits: 22 })
  })

  it('maps an insufficient-credit reservation failure to payment required', async () => {
    mocks.queueCarouselSeedreamImageEdit.mockRejectedValue(new Error('Insufficient credits'))

    const response = await POST(request('POST', validBody), params)

    expect(response.status).toBe(402)
  })

  it('reports a concurrent edit as a conflict without reserving another credit', async () => {
    mocks.queueCarouselSeedreamImageEdit.mockRejectedValue(new Error('An edit is already active for this source'))

    const response = await POST(request('POST', validBody), params)

    expect(response.status).toBe(409)
  })
})
