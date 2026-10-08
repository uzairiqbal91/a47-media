import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  safeFetch: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: mocks.getUser },
  })),
}))

vi.mock('@/lib/net/safe-fetch', () => ({
  safeFetch: mocks.safeFetch,
}))

import { GET } from './route'

const PROJECT = 'https://proj.supabase.co'
const STORED = `${PROJECT}/storage/v1/object/sign/ai-generated-images/user/a.png?token=signed`

describe('GET /api/media/download', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', PROJECT)
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
  })

  it('returns 401 when unauthenticated', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } })
    const req = new NextRequest(`http://localhost/api/media/download?url=${encodeURIComponent(STORED)}`)
    const res = await GET(req)
    expect(res.status).toBe(401)
    expect(mocks.safeFetch).not.toHaveBeenCalled()
  })

  it('returns 400 when url parameter is missing', async () => {
    const req = new NextRequest('http://localhost/api/media/download')
    const res = await GET(req)
    expect(res.status).toBe(400)
  })

  it('rejects an arbitrary host before fetching it', async () => {
    const req = new NextRequest('http://localhost/api/media/download?url=https://cdn.example.com/test.png&filename=custom.png')
    const res = await GET(req)
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'URL is not allowed' })
    expect(mocks.safeFetch).not.toHaveBeenCalled()
  })

  it('does not reject the configured TOS video host', async () => {
    vi.stubEnv('TOS_BUCKET', '')
    vi.stubEnv('TOS_ENDPOINT', '')
    const tosUrl = 'https://a47-ai-videos.tos-ap-southeast-1.bytepluses.com/publisher/row.mp4'
    mocks.safeFetch.mockResolvedValue(new Response('missing', { status: 404 }))
    const req = new NextRequest(`http://localhost/api/media/download?url=${encodeURIComponent(tosUrl)}`)
    const res = await GET(req)
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'Failed to fetch media file' })
    expect(mocks.safeFetch).toHaveBeenCalledWith(tosUrl, expect.anything(), expect.objectContaining({ connectTimeIpCheck: true }))
  })

  it('rejects plain http and the metadata address', async () => {
    const metadata = new NextRequest('http://localhost/api/media/download?url=http://169.254.169.254/')
    const res = await GET(metadata)
    expect(res.status).toBe(400)
    expect(mocks.safeFetch).not.toHaveBeenCalled()

    const example = new NextRequest('http://localhost/api/media/download?url=https://example.com/x.png')
    const exampleRes = await GET(example)
    expect(exampleRes.status).toBe(400)
  })

  it('streams an allowed file with Content-Disposition attachment and rechecks redirects', async () => {
    const mockBody = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]))
        controller.close()
      },
    })
    mocks.safeFetch.mockResolvedValue(new Response(mockBody, {
      status: 200,
      headers: {
        'content-type': 'image/png',
        'content-length': '3',
      },
    }))

    const req = new NextRequest(`http://localhost/api/media/download?url=${encodeURIComponent(STORED)}&filename=custom.png`)
    const res = await GET(req)

    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(res.headers.get('content-disposition')).toContain('attachment; filename="custom.png"')
    expect(mocks.safeFetch).toHaveBeenCalledWith(STORED, {
      headers: { Accept: '*/*' },
    }, expect.objectContaining({ connectTimeIpCheck: true }))
    const options = mocks.safeFetch.mock.calls[0][2] as { assertHopUrl: (url: string) => void }
    expect(() => options.assertHopUrl('https://example.com/x.png')).toThrow(/not allowed/i)
    expect(() => options.assertHopUrl(STORED)).not.toThrow()
  })

  it('returns the upstream status when an allowed fetch fails', async () => {
    mocks.safeFetch.mockResolvedValue(new Response('Not found', { status: 404 }))
    const req = new NextRequest(`http://localhost/api/media/download?url=${encodeURIComponent(STORED)}`)
    const res = await GET(req)
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'Failed to fetch media file' })
  })

  it('returns a generic error when the fetch throws', async () => {
    mocks.safeFetch.mockRejectedValue(new Error('connect ECONNREFUSED 169.254.169.254:80 secret-detail'))
    const req = new NextRequest(`http://localhost/api/media/download?url=${encodeURIComponent(STORED)}`)
    const res = await GET(req)
    expect(res.status).toBe(502)
    const body = await res.json()
    expect(body).toEqual({ error: 'Download failed' })
    expect(JSON.stringify(body)).not.toContain('secret-detail')
    expect(JSON.stringify(body)).not.toContain('169.254.169.254')
  })
})
