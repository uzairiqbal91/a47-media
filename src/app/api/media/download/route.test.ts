import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  safeFetch: vi.fn(),
  run: vi.fn(),
  runEq: vi.fn(),
  createSignedUrl: vi.fn(),
  storageFrom: vi.fn(),
  resolveWorkspaceActor: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: mocks.getUser },
  })),
  createServiceClient: vi.fn(async () => ({
    from: vi.fn((table: string) => {
      if (table !== 'runs') throw new Error(`unexpected table ${table}`)
      return {
        select: vi.fn(() => ({
          eq: (...args: unknown[]) => {
            mocks.runEq(...args)
            return { maybeSingle: async () => mocks.run() }
          },
        })),
      }
    }),
    storage: { from: mocks.storageFrom },
  })),
}))

vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({ resolveWorkspaceActor: mocks.resolveWorkspaceActor }))

vi.mock('@/lib/net/safe-fetch', () => ({
  safeFetch: mocks.safeFetch,
  downloadImageAsBase64: vi.fn(),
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

  describe('ENG-588 (2): stored A47 / hero-images pictures', () => {
    const RUN = '22222222-2222-4222-8222-222222222222'
    const WORKSPACE = '33333333-3333-4333-8333-333333333333'
    const SLIDE_PATH = `CarouselVariants/${RUN}/v-1/slide-1.png`
    const SLIDE = `${PROJECT}/storage/v1/object/public/A47/${SLIDE_PATH}`
    const HERO = `${PROJECT}/storage/v1/object/public/hero-images/${RUN}/hero.png`
    const TOKEN = 'eyJhbGciOiJIUzI1NiJ9.eyJ1cmwiOiJBNDcvYSJ9.sig'
    let signedBucket = ''
    const request = (url: string) =>
      new NextRequest(`http://localhost/api/media/download?url=${encodeURIComponent(url)}&filename=slide-1.png`)

    beforeEach(() => {
      mocks.run.mockResolvedValue({ data: { publisher_id: 'owner-1', client_workspace_id: WORKSPACE }, error: null })
      mocks.resolveWorkspaceActor.mockResolvedValue({ ok: true, via: 'owner' })
      mocks.createSignedUrl.mockImplementation(async (path: string) => ({
        data: { signedUrl: `${PROJECT}/storage/v1/object/sign/${signedBucket}/${path}?token=${TOKEN}&download=slide-1.png` },
        error: null,
      }))
      mocks.storageFrom.mockImplementation((bucket: string) => {
        signedBucket = bucket
        return { createSignedUrl: mocks.createSignedUrl }
      })
      // Once the bucket is private, the stored public link answers 400 to a plain fetch.
      mocks.safeFetch.mockResolvedValue(new Response('Bucket not found', { status: 400 }))
    })
    afterEach(() => vi.unstubAllEnvs())

    it('redirects a caller who may see the run to a 2-minute signed link of the object, and logs no token', async () => {
      const logs = [vi.spyOn(console, 'log'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'error')]
      const res = await GET(request(SLIDE))
      expect(res.status).toBe(302)
      expect(res.headers.get('location')).toBe(
        `${PROJECT}/storage/v1/object/sign/A47/${SLIDE_PATH}?token=${TOKEN}&download=slide-1.png`,
      )
      expect(res.headers.get('cache-control')).toBe('private, no-store')
      expect(mocks.runEq).toHaveBeenCalledWith('id', RUN)
      expect(mocks.resolveWorkspaceActor).toHaveBeenCalledWith(WORKSPACE, 'user-1', expect.anything())
      expect(mocks.storageFrom).toHaveBeenCalledWith('A47')
      expect(mocks.createSignedUrl).toHaveBeenCalledWith(SLIDE_PATH, 120, { download: 'slide-1.png' })
      expect(mocks.safeFetch).not.toHaveBeenCalled()
      for (const spy of logs) expect(JSON.stringify(spy.mock.calls)).not.toContain('token=')
    })

    it('never redirects to a signed link of another host or another object', async () => {
      mocks.createSignedUrl.mockResolvedValue({ data: { signedUrl: `https://evil.example/storage/v1/object/sign/A47/${SLIDE_PATH}?token=${TOKEN}` }, error: null })
      expect((await GET(request(SLIDE))).status).toBe(400)
      mocks.createSignedUrl.mockResolvedValue({ data: { signedUrl: `${PROJECT}/storage/v1/object/sign/A47/CarouselVariants/${RUN}/v-1/slide-9.png?token=${TOKEN}` }, error: null })
      expect((await GET(request(SLIDE))).status).toBe(400)
    })

    it('lets an external reviewer allowlisted for the workspace download, as the piece detail does', async () => {
      mocks.resolveWorkspaceActor.mockResolvedValue({ ok: true, via: 'allowlist' })
      const res = await GET(request(SLIDE))
      expect(res.status).toBe(302)
      expect(mocks.createSignedUrl).toHaveBeenCalled()
    })

    it("never signs another workspace's picture: the request falls back to the plain fetch, which a private bucket refuses", async () => {
      mocks.resolveWorkspaceActor.mockResolvedValue({ ok: false, reason: 'not_authorized' })
      const res = await GET(request(SLIDE))
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'Failed to fetch media file' })
      expect(mocks.createSignedUrl).not.toHaveBeenCalled()
      expect(mocks.safeFetch).toHaveBeenCalledWith(SLIDE, expect.anything(), expect.anything())
    })

    it('needs the publisher for a self-serve run (no workspace)', async () => {
      mocks.run.mockResolvedValue({ data: { publisher_id: 'user-1', client_workspace_id: null }, error: null })
      expect((await GET(request(HERO))).status).toBe(302)
      expect(mocks.storageFrom).toHaveBeenCalledWith('hero-images')

      mocks.createSignedUrl.mockClear()
      mocks.run.mockResolvedValue({ data: { publisher_id: 'someone-else', client_workspace_id: null }, error: null })
      expect((await GET(request(HERO))).status).toBe(400)
      expect(mocks.createSignedUrl).not.toHaveBeenCalled()
    })

    it('never signs a path outside the run folders, or anything when ENG-588 is switched off', async () => {
      const portrait = `${PROJECT}/storage/v1/object/public/A47/presenters/maya/portrait.png`
      await GET(request(portrait))
      expect(mocks.runEq).not.toHaveBeenCalled()

      vi.stubEnv('MC_IMAGE_SIGNED_LINKS', '0')
      await GET(request(SLIDE))
      expect(mocks.runEq).not.toHaveBeenCalled()
      expect(mocks.createSignedUrl).not.toHaveBeenCalled()
    })

    it('falls back to the plain fetch when signing fails', async () => {
      mocks.createSignedUrl.mockResolvedValue({ data: null, error: { message: 'Object not found' } })
      mocks.safeFetch.mockResolvedValue(new Response('public bytes', { status: 200, headers: { 'content-type': 'image/png' } }))
      const res = await GET(request(SLIDE))
      expect(res.status).toBe(200)
      expect(await res.text()).toBe('public bytes')
    })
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
