import { beforeEach, describe, expect, it, vi } from 'vitest'
import JSZip from 'jszip'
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
    infographicImage: null,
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

describe('Mission Control carousel ZIP route', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.user = { id: 'user-1' }
    mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn(async () => ({ data: { user: mocks.user } })) } })
    mocks.createServiceClient.mockResolvedValue(mocks.service)
    mocks.loadOutputImageDownloadRow.mockResolvedValue(mocks.output)
    mocks.resolveWorkspaceActor.mockResolvedValue({ ok: true })
    mocks.workspaceActorErrorResponse.mockReturnValue(Response.json({ error: 'denied' }, { status: 403 }))
    mocks.resolveOutputImageReferences.mockResolvedValue([
      { bucket: 'A47', path: 'Graphic/run/slide-1.png', position: 1 },
      { bucket: 'A47', path: 'Graphic/run/slide-2.jpg', position: 2 },
    ])
    mocks.downloadVerifiedImage
      .mockResolvedValueOnce({
        bucket: 'A47', path: 'Graphic/run/slide-1.png', position: 1,
        bytes: Buffer.from('first'), ext: 'png', mime: 'image/png', sizeBytes: 5,
      })
      .mockResolvedValueOnce({
        bucket: 'A47', path: 'Graphic/run/slide-2.jpg', position: 2,
        bytes: Buffer.from('second'), ext: 'jpg', mime: 'image/jpeg', sizeBytes: 6,
      })
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.co'
  })

  it('returns the selected carousel as an ordered all-or-nothing ZIP', async () => {
    const response = await GET(new NextRequest(
      'http://localhost/api/content-feed/output-1/images/download-all?variantId=variant-selected',
    ), context)

    expect(response.status).toBe(200)
    expect(mocks.resolveOutputImageReferences).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'carousel',
      variantId: 'variant-selected',
      selectedOnly: true,
    }))
    expect(response.headers.get('content-type')).toBe('application/zip')
    expect(response.headers.get('content-disposition')).toContain('launch-story-carousel.zip')

    const zip = await JSZip.loadAsync(await response.arrayBuffer())
    expect(Object.keys(zip.files)).toEqual(['slide-01.png', 'slide-02.jpg'])
    await expect(zip.file('slide-01.png')?.async('string')).resolves.toBe('first')
    await expect(zip.file('slide-02.jpg')?.async('string')).resolves.toBe('second')
  })

  it('returns no partial archive when a stored slide is unavailable', async () => {
    mocks.downloadVerifiedImage
      .mockReset()
      .mockResolvedValueOnce({
        bucket: 'A47', path: 'Graphic/run/slide-1.png', position: 1,
        bytes: Buffer.from('first'), ext: 'png', mime: 'image/png', sizeBytes: 5,
      })
      .mockRejectedValueOnce(new Error('storage failed'))

    const response = await GET(new NextRequest(
      'http://localhost/api/content-feed/output-1/images/download-all?variantId=variant-selected',
    ), context)
    expect(response.status).toBe(500)
    expect(response.headers.get('content-type')).toContain('application/json')
  })

  it('rejects an anonymous request before resolving carousel assets', async () => {
    mocks.user = null
    const response = await GET(new NextRequest('http://localhost/api/content-feed/output-1/images/download-all'), context)
    expect(response.status).toBe(401)
    expect(mocks.resolveOutputImageReferences).not.toHaveBeenCalled()
  })
})
