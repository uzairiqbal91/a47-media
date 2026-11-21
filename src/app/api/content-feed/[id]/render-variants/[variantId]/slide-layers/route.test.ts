import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

/** ENG-2237 — the on-slide editor's route: who may read, split and save a painted slide's layers. */

const mocks = vi.hoisted(() => {
  class SlideLayerEditorError extends Error {
    constructor(readonly status: number, message: string) {
      super(message)
    }
  }
  return {
    createClient: vi.fn(),
    createServiceClient: vi.fn(),
    resolveWorkspaceActor: vi.fn(),
    workspaceActorErrorResponse: vi.fn(),
    assertCanGenerate: vi.fn(),
    loadSlideLayerEditor: vi.fn(),
    startSlideLayerSplit: vi.fn(),
    saveSlideLayerEdits: vi.fn(),
    undoSlideLayerEdit: vi.fn(),
    SlideLayerEditorError,
  }
})

vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient, createServiceClient: mocks.createServiceClient }))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: mocks.resolveWorkspaceActor,
  workspaceActorErrorResponse: mocks.workspaceActorErrorResponse,
}))
vi.mock('@/lib/workspace/mc-capability-gates', () => ({ assertCanGenerate: mocks.assertCanGenerate }))
vi.mock('@/lib/content/slide-layer-editor', () => ({
  loadSlideLayerEditor: mocks.loadSlideLayerEditor,
  startSlideLayerSplit: mocks.startSlideLayerSplit,
  saveSlideLayerEdits: mocks.saveSlideLayerEdits,
  undoSlideLayerEdit: mocks.undoSlideLayerEdit,
  SlideLayerEditorError: mocks.SlideLayerEditorError,
}))

import { GET, POST } from './route'

const SAVE_ID = '91000000-0000-4000-8000-000000000011'
const LAYER_ID = '91000000-0000-4000-8000-000000000012'
const params = { params: Promise.resolve({ id: 'content-1', variantId: 'variant-1' }) }
let variantRow: unknown = { id: 'variant-1' }

function query(result: unknown) {
  const builder: Record<string, unknown> = {}
  for (const method of ['select', 'eq']) builder[method] = vi.fn(() => builder)
  builder.maybeSingle = vi.fn(async () => ({ data: result, error: null }))
  return builder
}

const service = {
  from: vi.fn((table: string) => query(table === 'content_outputs' ? { id: 'content-1', client_workspace_id: 'workspace-1' } : variantRow)),
}

function request(method: 'GET' | 'POST', body?: unknown) {
  return new NextRequest('http://localhost/api/content-feed/content-1/render-variants/variant-1/slide-layers?slide=2', {
    method,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
}

const saveBody = {
  action: 'save',
  slide: 2,
  saveId: SAVE_ID,
  edits: [{ layerId: LAYER_ID, box: { x: 0.1, y: 0.2, width: 0.5, height: 0.1 }, shadow: true }],
}

beforeEach(() => {
  vi.clearAllMocks()
  variantRow = { id: 'variant-1' }
  mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'user-1' } } })) } })
  mocks.createServiceClient.mockResolvedValue(service)
  mocks.resolveWorkspaceActor.mockResolvedValue({ ok: true, client: service, actorUserId: 'user-1', workspaceId: 'workspace-1', via: 'owner' })
  mocks.assertCanGenerate.mockResolvedValue(null)
})

describe('/api/content-feed/[id]/render-variants/[variantId]/slide-layers', () => {
  it('refuses a signed-out person', async () => {
    mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn(async () => ({ data: { user: null } })) } })
    expect((await GET(request('GET'), params)).status).toBe(401)
  })

  it('reads the slide for the workspace the piece belongs to', async () => {
    mocks.loadSlideLayerEditor.mockResolvedValue({ split: { state: 'none' } })
    const response = await GET(request('GET'), params)
    expect(response.status).toBe(200)
    expect(mocks.loadSlideLayerEditor).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 'workspace-1', contentOutputId: 'content-1', variantId: 'variant-1', position: 2 }))
  })

  it('answers 404 for a render that is not a painted version of this piece', async () => {
    variantRow = null
    expect((await GET(request('GET'), params)).status).toBe(404)
    expect(mocks.loadSlideLayerEditor).not.toHaveBeenCalled()
  })

  it('refuses a deck-layout version before any paid split (its button is hidden too)', async () => {
    variantRow = { id: 'variant-1', render_metadata: { layout: 'deck' } }
    expect((await POST(request('POST', { action: 'split', slide: 2 }), params)).status).toBe(409)
    expect((await POST(request('POST', saveBody), params)).status).toBe(409)
    expect((await GET(request('GET'), params)).status).toBe(409)
    expect(mocks.startSlideLayerSplit).not.toHaveBeenCalled()
    expect(mocks.saveSlideLayerEdits).not.toHaveBeenCalled()
  })

  it('keeps review-only people out of splitting and saving', async () => {
    mocks.assertCanGenerate.mockResolvedValue(NextResponse.json({ error: 'review only' }, { status: 403 }))
    expect((await POST(request('POST', saveBody), params)).status).toBe(403)
    expect((await POST(request('POST', { action: 'split', slide: 2 }), params)).status).toBe(403)
    expect(mocks.saveSlideLayerEdits).not.toHaveBeenCalled()
    expect(mocks.startSlideLayerSplit).not.toHaveBeenCalled()
  })

  it('saves with the save id, the workspace from the piece, and the checked edits', async () => {
    mocks.saveSlideLayerEdits.mockResolvedValue({ outcome: { status: 'applied', variant_id: 'v2', at: 'n' }, variantId: 'v2', imageUrl: 'u', previousVariantId: 'variant-1' })
    const response = await POST(request('POST', saveBody), params)
    expect(response.status).toBe(200)
    expect(mocks.saveSlideLayerEdits).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'user-1', workspaceId: 'workspace-1', variantId: 'variant-1', position: 2, saveId: SAVE_ID,
      edits: [expect.objectContaining({ layerId: LAYER_ID, shadow: true, tone: 'original', backing: 'none', hidden: false })],
    }))
  })

  it('undoes to the version named, for people who may edit only', async () => {
    const undo = { action: 'undo', slide: 2, toVariantId: SAVE_ID, fromVariantId: LAYER_ID }
    expect((await POST(request('POST', undo), params)).status).toBe(200)
    expect(mocks.undoSlideLayerEdit).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 'workspace-1', contentOutputId: 'content-1', toVariantId: SAVE_ID, fromVariantId: LAYER_ID, userId: 'user-1' }))
    mocks.assertCanGenerate.mockResolvedValue(NextResponse.json({ error: 'review only' }, { status: 403 }))
    expect((await POST(request('POST', undo), params)).status).toBe(403)
    expect(mocks.undoSlideLayerEdit).toHaveBeenCalledTimes(1)
  })

  it('refuses a malformed save before anything runs', async () => {
    expect((await POST(request('POST', { ...saveBody, saveId: 'x' }), params)).status).toBe(400)
    expect((await POST(request('POST', { ...saveBody, edits: [{ layerId: LAYER_ID, box: { x: 0.8, y: 0, width: 0.5, height: 0.1 } }] }), params)).status).toBe(400)
    expect(mocks.saveSlideLayerEdits).not.toHaveBeenCalled()
  })

  it('passes on the editor\'s own refusals, and says when usage is short for a split', async () => {
    mocks.saveSlideLayerEdits.mockRejectedValue(new mocks.SlideLayerEditorError(409, 'This piece is published, so its slides cannot be changed.'))
    const published = await POST(request('POST', saveBody), params)
    expect(published.status).toBe(409)
    expect((await published.json()).error).toMatch(/published/)
    mocks.startSlideLayerSplit.mockRejectedValue(new Error('Insufficient credits'))
    expect((await POST(request('POST', { action: 'split', slide: 2 }), params)).status).toBe(402)
  })
})
