import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  user: { id: 'user-1' } as { id: string } | null,
  service: {},
  output: {
    id: 'output-1',
    clientWorkspaceId: 'workspace-1',
    publisherId: 'publisher-1',
    title: 'Launch story',
    carouselCopy: null,
    generatedImageUrls: [],
    heroImage: null,
  },
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
  resolveWorkspaceActor: vi.fn(),
  workspaceActorErrorResponse: vi.fn(),
  loadOutputImageDownloadRow: vi.fn(),
  resolveOutputImageReferences: vi.fn(),
  downloadVerifiedImage: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: mocks.createClient,
  createServiceClient: mocks.createServiceClient,
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: mocks.resolveWorkspaceActor,
  workspaceActorErrorResponse: mocks.workspaceActorErrorResponse,
}))
vi.mock('@/lib/content/output-image-download', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/content/output-image-download')>()
  return {
    ...original,
    loadOutputImageDownloadRow: mocks.loadOutputImageDownloadRow,
    resolveOutputImageReferences: mocks.resolveOutputImageReferences,
    downloadVerifiedImage: mocks.downloadVerifiedImage,
  }
})

import { GET } from './route'

const context = { params: Promise.resolve({ id: 'output-1' }) }

describe('Mission Control image download route', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.user = { id: 'user-1' }
    mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn(async () => ({ data: { user: mocks.user } })) } })
    mocks.createServiceClient.mockResolvedValue(mocks.service)
    mocks.loadOutputImageDownloadRow.mockResolvedValue(mocks.output)
    mocks.resolveWorkspaceActor.mockResolvedValue({ ok: true })
    mocks.workspaceActorErrorResponse.mockReturnValue(Response.json({ error: 'denied' }, { status: 403 }))
    mocks.resolveOutputImageReferences.mockResolvedValue([{ bucket: 'A47', path: 'Graphic/run/slide-2.png', position: 2 }])
    mocks.downloadVerifiedImage.mockResolvedValue({
      bucket: 'A47',
      path: 'Graphic/run/slide-2.png',
      position: 2,
      bytes: Buffer.from('original-image'),
      ext: 'png',
      mime: 'image/png',
      sizeBytes: 14,
    })
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.co'
  })

  it('rejects anonymous requests before loading content', async () => {
    mocks.user = null
    const response = await GET(new NextRequest('http://localhost/api/content-feed/output-1/images/download?kind=hero'), context)
    expect(response.status).toBe(401)
    expect(mocks.loadOutputImageDownloadRow).not.toHaveBeenCalled()
  })

  it('authorizes the persisted workspace and returns exact image bytes with attachment headers', async () => {
    const response = await GET(new NextRequest(
      'http://localhost/api/content-feed/output-1/images/download?kind=carousel&position=2&variantId=variant-2',
    ), context)

    expect(response.status).toBe(200)
    expect(mocks.resolveWorkspaceActor).toHaveBeenCalledWith('workspace-1', 'user-1', undefined, { allowViewer: true })
    expect(mocks.resolveOutputImageReferences).toHaveBeenCalledWith(expect.objectContaining({
      output: mocks.output,
      kind: 'carousel',
      position: 2,
      variantId: 'variant-2',
    }))
    expect(response.headers.get('content-type')).toBe('image/png')
    expect(response.headers.get('content-disposition')).toContain('launch-story-slide-02.png')
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(Buffer.from(await response.arrayBuffer()).toString()).toBe('original-image')
  })

  it('does not accept a client-supplied URL or storage path', async () => {
    const response = await GET(new NextRequest(
      'http://localhost/api/content-feed/output-1/images/download?kind=hero&url=https://attacker.example/a.png',
    ), context)
    expect(response.status).toBe(400)
    expect(mocks.resolveOutputImageReferences).not.toHaveBeenCalled()
  })

  it('returns the collapsed workspace denial response', async () => {
    mocks.resolveWorkspaceActor.mockResolvedValue({ ok: false, reason: 'not_authorized' })
    const response = await GET(new NextRequest('http://localhost/api/content-feed/output-1/images/download?kind=hero'), context)
    expect(response.status).toBe(403)
    expect(mocks.downloadVerifiedImage).not.toHaveBeenCalled()
  })

  it('keeps the pre-workspace publisher fallback used by the detail route', async () => {
    mocks.loadOutputImageDownloadRow.mockResolvedValue({
      ...mocks.output,
      clientWorkspaceId: null,
      publisherId: 'user-1',
    })
    const response = await GET(new NextRequest('http://localhost/api/content-feed/output-1/images/download?kind=hero'), context)
    expect(response.status).toBe(200)
    expect(mocks.resolveWorkspaceActor).not.toHaveBeenCalled()
  })
})
