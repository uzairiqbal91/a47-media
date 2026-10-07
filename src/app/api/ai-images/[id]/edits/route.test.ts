import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
  listAiImageSeedreamEdits: vi.fn(),
  queueAiImageSeedreamEdit: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: mocks.createClient,
  createServiceClient: mocks.createServiceClient,
}))
vi.mock('@/lib/ai/seedream-image-edit-jobs', () => ({
  listAiImageSeedreamEdits: mocks.listAiImageSeedreamEdits,
  queueAiImageSeedreamEdit: mocks.queueAiImageSeedreamEdit,
}))

import { GET, POST } from './route'

function sourceQuery(source: unknown, error: unknown = null) {
  const query: Record<string, unknown> = {}
  for (const method of ['select', 'eq', 'is']) query[method] = vi.fn(() => query)
  query.maybeSingle = vi.fn(async () => ({ data: source, error }))
  return query
}

const params = { params: Promise.resolve({ id: 'image-1' }) }
const validBody = {
  instruction: 'Replace the selected object with a red notebook.',
  selection: { type: 'bbox', x1: 100, y1: 200, x2: 600, y2: 750 },
  protectedAreas: [{ type: 'bbox', x1: 700, y1: 20, x2: 980, y2: 160 }],
  requestKey: '91000000-0000-4000-8000-000000000011',
}

function post(body: unknown = validBody) {
  return new NextRequest('http://localhost/api/ai-images/image-1/edits', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.createClient.mockResolvedValue({
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'user-1' } }, error: null })) },
  })
  mocks.createServiceClient.mockResolvedValue({
    from: vi.fn(() => sourceQuery({ id: 'image-1', status: 'completed', image_url: 'https://media.example/image.png' })),
  })
})

describe('/api/ai-images/[id]/edits', () => {
  it('requires the authenticated image owner', async () => {
    mocks.createClient.mockResolvedValue({
      auth: { getUser: vi.fn(async () => ({ data: { user: null }, error: null })) },
    })

    const response = await GET(new NextRequest('http://localhost/api/ai-images/image-1/edits'), params)

    expect(response.status).toBe(401)
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
  })

  it('does not reveal edit history for an image the user does not own', async () => {
    mocks.createServiceClient.mockResolvedValue({ from: vi.fn(() => sourceQuery(null)) })

    const response = await GET(new NextRequest('http://localhost/api/ai-images/image-1/edits'), params)

    expect(response.status).toBe(404)
    expect(mocks.listAiImageSeedreamEdits).not.toHaveBeenCalled()
  })

  it('returns the saved history with the latest edit first', async () => {
    const edits = [{ id: 'edit-2', status: 'ready' }, { id: 'edit-1', status: 'failed' }]
    mocks.listAiImageSeedreamEdits.mockResolvedValue(edits)

    const response = await GET(new NextRequest('http://localhost/api/ai-images/image-1/edits'), params)

    expect(response.status).toBe(200)
    expect(mocks.listAiImageSeedreamEdits).toHaveBeenCalledWith(expect.anything(), 'image-1', 'user-1')
    await expect(response.json()).resolves.toEqual({ edit: edits[0], edits })
  })

  it('rejects malformed coordinates before reserving credits', async () => {
    const response = await POST(post({
      ...validBody,
      selection: { type: 'bbox', x1: 600, y1: 200, x2: 100, y2: 750 },
    }), params)

    expect(response.status).toBe(400)
    expect(mocks.queueAiImageSeedreamEdit).not.toHaveBeenCalled()
  })

  it('queues one durable edit for a completed owned image', async () => {
    const edit = { id: 'edit-1', status: 'queued' }
    mocks.queueAiImageSeedreamEdit.mockResolvedValue(edit)

    const response = await POST(post(), params)

    expect(response.status).toBe(202)
    expect(mocks.queueAiImageSeedreamEdit).toHaveBeenCalledWith(expect.objectContaining({
      publisherId: 'user-1',
      sourceImageGenerationId: 'image-1',
      requestKey: validBody.requestKey,
      protectedAreas: validBody.protectedAreas,
    }))
    await expect(response.json()).resolves.toEqual({ edit, reservedCredits: 22 })
  })

  it('maps an insufficient-credit reservation failure to payment required', async () => {
    mocks.queueAiImageSeedreamEdit.mockRejectedValue(new Error('Insufficient credits'))

    const response = await POST(post(), params)

    expect(response.status).toBe(402)
  })

  it('reports a concurrent edit as a conflict without reserving another credit', async () => {
    mocks.queueAiImageSeedreamEdit.mockRejectedValue(new Error('An edit is already active for this source'))

    const response = await POST(post(), params)

    expect(response.status).toBe(409)
  })
})
