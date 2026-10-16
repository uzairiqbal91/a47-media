import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_REFERENCE_IMAGE_SIZE } from '@/lib/ai/ai-image-models'
import { prepareAutoImageReferenceThumbnails } from '@/lib/ai/ai-image-auto-references'

// ENG-1305: the image bucket is private, so each reference is signed before it is downloaded.
const signedUrl = (url: string) => `${url}?token=signed`
vi.mock('@/lib/storage/studio-signed-playback', () => ({
  studioUrlForVendorFetch: vi.fn(async (url: string) => signedUrl(url)),
}))

const SUPA = 'https://proj.supabase.co'
const USER_ID = 'user-123'
const ownedUrl = (name: string) => `${SUPA}/storage/v1/object/public/ai-generated-images/${USER_ID}/${name}`

async function solidPng(width: number, height: number, background: string): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background } }).png().toBuffer()
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPA
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('prepareAutoImageReferenceThumbnails', () => {
  it('preserves reference order and produces bounded JPEG thumbnails', async () => {
    const red = await solidPng(1200, 800, '#ff0000')
    const blue = await solidPng(300, 900, '#0000ff')
    const fetchMock = vi.fn(async (url: string | URL | Request, _init?: RequestInit) => {
      const bytes = String(url).includes('red.png') ? red : blue
      return new Response(new Uint8Array(bytes), { headers: { 'content-type': 'image/png' } })
    })
    vi.stubGlobal('fetch', fetchMock)

    const result = await prepareAutoImageReferenceThumbnails(
      [ownedUrl('red.png'), ownedUrl('blue.png')],
      USER_ID,
    )

    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected thumbnails')
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      signedUrl(ownedUrl('red.png')),
      signedUrl(ownedUrl('blue.png')),
    ])
    expect(fetchMock.mock.calls.every(([, init]) => init?.signal instanceof AbortSignal)).toBe(true)
    expect(fetchMock.mock.calls.every(([, init]) => init?.redirect === 'error')).toBe(true)
    expect(result.thumbnails).toHaveLength(2)

    const decoded = result.thumbnails.map(dataUrl => {
      expect(dataUrl).toMatch(/^data:image\/jpeg;base64,/)
      return Buffer.from(dataUrl.split(',')[1], 'base64')
    })
    const [first, second] = await Promise.all(decoded.map(bytes => sharp(bytes).metadata()))
    expect(first).toMatchObject({ format: 'jpeg', width: 512, height: 341 })
    expect(second).toMatchObject({ format: 'jpeg', width: 171, height: 512 })
  })

  it('validates the complete list before fetching any reference', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const result = await prepareAutoImageReferenceThumbnails([
      ownedUrl('safe.png'),
      'https://evil.example/reference.png',
    ], USER_ID)

    expect(result).toEqual({ ok: false, reason: 'unsafe_reference' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('returns a typed failure when a download exceeds the byte ceiling', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      new Uint8Array(MAX_REFERENCE_IMAGE_SIZE + 1),
      { headers: { 'content-type': 'image/png' } },
    )))

    const result = await prepareAutoImageReferenceThumbnails([ownedUrl('huge.png')], USER_ID)

    expect(result).toEqual({ ok: false, reason: 'download_failed' })
  })

  it('returns a typed failure when downloaded bytes are not a processable image', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('not an image')))

    const result = await prepareAutoImageReferenceThumbnails([ownedUrl('broken.png')], USER_ID)

    expect(result).toEqual({ ok: false, reason: 'image_processing_failed' })
  })
})
