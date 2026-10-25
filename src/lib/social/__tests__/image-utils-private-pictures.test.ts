import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// ENG-588 step 3 — LinkedIn direct posting uploads the picture's BYTES. For our own Mission Control
// pictures (`A47`, `hero-images`) those bytes come from the service client, never from the public
// link, which answers 400 once those buckets go private.

const mocks = vi.hoisted(() => ({
  download: vi.fn(),
  from: vi.fn(),
  createServiceClient: vi.fn(),
}))

vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.createServiceClient }))
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: mocks.createServiceClient }))

import { downloadImageBuffer } from '@/lib/social/image-utils'

const SUPABASE = 'https://proj.supabase.co'
const HERO = `${SUPABASE}/storage/v1/object/public/hero-images/run-1/hero.png`
const SLIDE = `${SUPABASE}/storage/v1/object/public/A47/CarouselVariants/run-1/v-1/slide-1.png`
const OTHER_BUCKET = `${SUPABASE}/storage/v1/object/public/ai-generated-images/u/pic.png`

const fetchSpy = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE)
  vi.stubEnv('MC_IMAGE_SIGNED_LINKS', '')
  vi.stubGlobal('fetch', fetchSpy)
  mocks.from.mockImplementation(() => ({ download: mocks.download }))
  mocks.createServiceClient.mockResolvedValue({ storage: { from: mocks.from } })
  mocks.download.mockResolvedValue({ data: new Blob([Buffer.from('picture bytes')], { type: 'image/png' }), error: null })
  fetchSpy.mockResolvedValue(new Response(Buffer.from('web bytes'), { status: 200 }))
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('downloadImageBuffer (LinkedIn image upload)', () => {
  it('reads a hero picture and an A47 slide with the service client, never fetching the link', async () => {
    await expect(downloadImageBuffer(HERO)).resolves.toEqual(Buffer.from('picture bytes'))
    await expect(downloadImageBuffer(SLIDE)).resolves.toEqual(Buffer.from('picture bytes'))

    expect(mocks.from).toHaveBeenNthCalledWith(1, 'hero-images')
    expect(mocks.from).toHaveBeenNthCalledWith(2, 'A47')
    expect(mocks.download).toHaveBeenCalledWith('run-1/hero.png', undefined, expect.objectContaining({ signal: expect.any(AbortSignal) }))
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('throws (so the post is marked failed) when the stored picture cannot be read — no public-link fallback', async () => {
    mocks.download.mockResolvedValue({ data: null, error: { message: 'Object not found' } })
    await expect(downloadImageBuffer(HERO)).rejects.toThrow('Could not read the picture from storage')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('keeps the 20 MB ceiling for a stored picture', async () => {
    mocks.download.mockResolvedValue({ data: new Blob([new Uint8Array(20 * 1024 * 1024 + 1)], { type: 'image/png' }), error: null })
    await expect(downloadImageBuffer(HERO)).rejects.toThrow('Image exceeds maximum allowed size')
  })

  it('fetches any other storage link exactly as before', async () => {
    await expect(downloadImageBuffer(OTHER_BUCKET)).resolves.toEqual(Buffer.from('web bytes'))
    expect(fetchSpy).toHaveBeenCalledWith(OTHER_BUCKET)
    expect(mocks.download).not.toHaveBeenCalled()
  })

  it('still refuses a host outside the allowlist', async () => {
    await expect(downloadImageBuffer('https://evil.example/x.png')).rejects.toThrow('Image URL is not from an allowed host')
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(mocks.download).not.toHaveBeenCalled()
  })

  it('uses the plain fetch for a stored picture when ENG-588 is switched off', async () => {
    vi.stubEnv('MC_IMAGE_SIGNED_LINKS', '0')
    await downloadImageBuffer(HERO)
    expect(fetchSpy).toHaveBeenCalledWith(HERO)
    expect(mocks.download).not.toHaveBeenCalled()
  })
})
