import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// ENG-588 step 1b — our own server reads a stored A47 / hero-images picture with the service client,
// never by its public link (which answers 400 once the buckets go private). Anything else is fetched
// exactly as before.

const mocks = vi.hoisted(() => ({
  downloadImageAsBase64: vi.fn(),
  download: vi.fn(),
  from: vi.fn(),
  createServiceClient: vi.fn(),
}))

vi.mock('@/lib/net/safe-fetch', () => ({ downloadImageAsBase64: mocks.downloadImageAsBase64 }))
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.createServiceClient }))

import { randomBytes } from 'node:crypto'
import sharp from 'sharp'
import { mcImageObjectOf } from '@/lib/storage/mc-image-object'
import {
  STORED_PICTURE_MAX_BYTES,
  STORED_PICTURE_READ_MAX_BYTES,
  downloadMcImage,
  downloadMcImageWithin,
  downloadStoredImageAsBase64,
  fetchStoredPicture,
} from '@/lib/storage/stored-picture-fetch'

const SUPABASE = 'https://proj.supabase.co'
const SLIDE = `${SUPABASE}/storage/v1/object/public/A47/CarouselVariants/run-1/v-1/slide-1.png`
const HERO = `${SUPABASE}/storage/v1/object/public/hero-images/run-1/hero.jpg`
const WEB_PHOTO = 'https://news.example/photo.jpg'

function blob(bytes: string, type = 'image/png') {
  return new Blob([Buffer.from(bytes)], { type })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE)
  mocks.from.mockImplementation(() => ({ download: mocks.download }))
  mocks.createServiceClient.mockResolvedValue({ storage: { from: mocks.from } })
  mocks.download.mockResolvedValue({ data: blob('slide bytes'), error: null })
  mocks.downloadImageAsBase64.mockResolvedValue({ base64: Buffer.from('web').toString('base64'), mime: 'image/jpeg' })
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('mcImageObjectOf', () => {
  it('finds the bucket and path of a stored public link, a signed link and a link missing /storage/v1', () => {
    expect(mcImageObjectOf(SLIDE)).toEqual({ bucket: 'A47', path: 'CarouselVariants/run-1/v-1/slide-1.png' })
    expect(mcImageObjectOf(`${SUPABASE}/storage/v1/object/sign/hero-images/run-1/hero.jpg?token=a.b.c`))
      .toEqual({ bucket: 'hero-images', path: 'run-1/hero.jpg' })
    expect(mcImageObjectOf(`${SUPABASE}/object/public/A47/Graphic/run-2/g.png?v=3`))
      .toEqual({ bucket: 'A47', path: 'Graphic/run-2/g.png' })
  })

  it('ignores other hosts, other buckets, unsafe or legacy paths, non-links, and a missing project URL', () => {
    expect(mcImageObjectOf('https://other.supabase.co/storage/v1/object/public/A47/x/y.png')).toBeNull()
    expect(mcImageObjectOf(`${SUPABASE}/storage/v1/object/public/ai_videos/user-1/a.png`)).toBeNull()
    expect(mcImageObjectOf(`${SUPABASE}/storage/v1/object/public/A47/old%20upload.png`)).toBeNull()
    expect(mcImageObjectOf(`${SUPABASE}/storage/v1/object/public/A47/a/../../b.png`)).toBeNull()
    expect(mcImageObjectOf(WEB_PHOTO)).toBeNull()
    expect(mcImageObjectOf('data:image/png;base64,AAAA')).toBeNull()
    expect(mcImageObjectOf(null)).toBeNull()
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '')
    expect(mcImageObjectOf(SLIDE)).toBeNull()
  })
})

describe('downloadStoredImageAsBase64', () => {
  it('reads an A47 slide with the service client, never by its link', async () => {
    await expect(downloadStoredImageAsBase64(SLIDE)).resolves.toEqual({
      base64: Buffer.from('slide bytes').toString('base64'),
      mime: 'image/png',
    })
    expect(mocks.from).toHaveBeenCalledWith('A47')
    expect(mocks.download).toHaveBeenCalledWith('CarouselVariants/run-1/v-1/slide-1.png', undefined, { signal: expect.any(AbortSignal) })
    expect(mocks.downloadImageAsBase64).not.toHaveBeenCalled()
  })

  it('reads a hero picture from hero-images, and names its type from the extension when storage sends none', async () => {
    mocks.download.mockResolvedValue({ data: blob('hero', ''), error: null })
    await expect(downloadStoredImageAsBase64(HERO)).resolves.toEqual({ base64: Buffer.from('hero').toString('base64'), mime: 'image/jpeg' })
    expect(mocks.from).toHaveBeenCalledWith('hero-images')
  })

  it('a stored picture that cannot be read is null: no fallback to the public link', async () => {
    mocks.download.mockResolvedValue({ data: null, error: { message: 'Object not found' } })
    await expect(downloadStoredImageAsBase64(SLIDE)).resolves.toBeNull()
    mocks.download.mockRejectedValue(new Error('socket hang up'))
    await expect(downloadStoredImageAsBase64(SLIDE)).resolves.toBeNull()
    expect(mocks.downloadImageAsBase64).not.toHaveBeenCalled()
  })

  it('keeps the 5 MB cap the link download had: over it, bytes that are not a picture are null', async () => {
    mocks.download.mockResolvedValue({ data: new Blob([new Uint8Array(STORED_PICTURE_MAX_BYTES + 1)]), error: null })
    await expect(downloadStoredImageAsBase64(SLIDE)).resolves.toBeNull()
  })

  it('ENG-1660: a stored picture over 5 MB comes back re-encoded to fit, at the same size, not null', async () => {
    // Softened noise at 2880×2160 is a PNG well over 5 MB and a small JPEG, as a stored cover is.
    const width = 2880
    const height = 2160
    const big = await sharp(randomBytes(width * height * 3), { raw: { width, height, channels: 3 } }).blur(1.5).png().toBuffer()
    expect(big.byteLength).toBeGreaterThan(STORED_PICTURE_MAX_BYTES)
    mocks.download.mockResolvedValue({ data: new Blob([new Uint8Array(big)], { type: 'image/png' }), error: null })

    const got = await downloadStoredImageAsBase64(HERO)
    expect(got?.mime).toBe('image/jpeg')
    const bytes = Buffer.from(got!.base64, 'base64')
    expect(bytes.byteLength).toBeLessThanOrEqual(STORED_PICTURE_MAX_BYTES)
    const meta = await sharp(bytes).metadata()
    expect([meta.width, meta.height]).toEqual([width, height])
    expect(mocks.downloadImageAsBase64).not.toHaveBeenCalled()
  })

  it('anything else goes through the SSRF-safe link download as before', async () => {
    await downloadStoredImageAsBase64(WEB_PHOTO)
    expect(mocks.downloadImageAsBase64).toHaveBeenCalledWith(WEB_PHOTO)
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
  })

  it('MC_IMAGE_SIGNED_LINKS=0 turns the service read off', async () => {
    vi.stubEnv('MC_IMAGE_SIGNED_LINKS', '0')
    await downloadStoredImageAsBase64(SLIDE)
    expect(mocks.downloadImageAsBase64).toHaveBeenCalledWith(SLIDE)
    expect(mocks.download).not.toHaveBeenCalled()
  })
})

describe('fetchStoredPicture', () => {
  it('answers a stored picture from the service client as a 200, and never calls the fetcher', async () => {
    const fetcher = vi.fn()
    const signal = AbortSignal.timeout(5_000)
    const res = await fetchStoredPicture(SLIDE, { signal }, fetcher)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(res.headers.get('content-length')).toBe(String('slide bytes'.length))
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe('slide bytes')
    expect(mocks.download).toHaveBeenCalledWith('CarouselVariants/run-1/v-1/slide-1.png', undefined, { signal })
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('a stored picture that cannot be read is a 502, still without the fetcher', async () => {
    mocks.download.mockResolvedValue({ data: null, error: { message: 'Bucket not found' } })
    const fetcher = vi.fn()
    const res = await fetchStoredPicture(HERO, {}, fetcher)
    expect(res.ok).toBe(false)
    expect(res.status).toBe(502)
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('anything else is the fetcher, with the same init', async () => {
    const answer = new Response('web')
    const fetcher = vi.fn(async () => answer)
    const init = { signal: AbortSignal.timeout(5_000) }
    await expect(fetchStoredPicture(WEB_PHOTO, init, fetcher)).resolves.toBe(answer)
    expect(fetcher).toHaveBeenCalledWith(WEB_PHOTO, init)
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
  })
})

describe('downloadMcImage', () => {
  it('uses the client it is given', async () => {
    const download = vi.fn(async () => ({ data: blob('x'), error: null }))
    const client = { storage: { from: vi.fn(() => ({ download })) } }
    await expect(downloadMcImage({ bucket: 'A47', path: 'Graphic/run-1/g.png' }, { client: client as never })).resolves.toMatchObject({ mime: 'image/png' })
    expect(client.storage.from).toHaveBeenCalledWith('A47')
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
  })

  /** A storage client whose download streams `chunks`, as supabase-js's `download().asStream()` does. */
  function streamingClient(chunks: Uint8Array[]) {
    const pulled: number[] = []
    let cancelled = false
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        const next = chunks[pulled.length]
        if (!next) return controller.close()
        pulled.push(next.byteLength)
        controller.enqueue(next)
      },
      cancel() { cancelled = true },
    })
    const asStream = vi.fn(async () => ({ data: stream, error: null }))
    const download = vi.fn(() => ({ asStream, then: () => { throw new Error('the whole-blob download must not run') } }))
    return { client: { storage: { from: vi.fn(() => ({ download })) } }, asStream, pulled, wasCancelled: () => cancelled }
  }

  it('ENG-1660: with a cap, streams and stops reading as soon as the object passes it', async () => {
    const chunk = new Uint8Array(1024)
    const s = streamingClient([chunk, chunk, chunk, chunk, chunk])
    await expect(downloadMcImage({ bucket: 'A47', path: 'a/b.png' }, { client: s.client as never, maxBytes: 2048 })).resolves.toBeNull()
    expect(s.asStream).toHaveBeenCalledOnce()
    // Past the cap at the third chunk; the stream may have queued one more, never all five.
    expect(s.pulled.length).toBeLessThan(5)
    expect(s.wasCancelled()).toBe(true)
  })

  it('ENG-1660: a streamed object names its type from its own first bytes, else its extension', async () => {
    const jpegHead = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0])
    const s = streamingClient([jpegHead])
    await expect(downloadMcImage({ bucket: 'hero-images', path: 'run/hero-v1.png' }, { client: s.client as never, maxBytes: 100 }))
      .resolves.toMatchObject({ mime: 'image/jpeg' })
    const t = streamingClient([new Uint8Array([1, 2, 3])])
    await expect(downloadMcImage({ bucket: 'A47', path: 'run/x.webp' }, { client: t.client as never, maxBytes: 100 }))
      .resolves.toMatchObject({ mime: 'image/webp' })
    const svg = streamingClient([new Uint8Array(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))])
    await expect(downloadMcImage({ bucket: 'A47', path: 'run/mark.svg' }, { client: svg.client as never, maxBytes: 100 }))
      .resolves.toMatchObject({ mime: 'image/svg+xml' })
  })

  it('#2048 review: a streamed object that is not a picture we can name is never called a JPEG', async () => {
    const s = streamingClient([new Uint8Array(Buffer.from('%PDF-1.7 not a picture'))])
    await expect(downloadMcImage({ bucket: 'A47', path: 'run/file.bin' }, { client: s.client as never, maxBytes: 100 }))
      .resolves.toMatchObject({ mime: 'application/octet-stream' })
  })

  it('#2048 review: an object over the read cap is logged with its bucket and cap, never its path', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const s = streamingClient([new Uint8Array(64), new Uint8Array(64)])
    await expect(downloadMcImage({ bucket: 'hero-images', path: 'secret-run/hero-v1.png' }, { client: s.client as never, maxBytes: 100 })).resolves.toBeNull()
    expect(warn).toHaveBeenCalledWith('[stored-picture-fetch] stored picture is over the read cap', { bucket: 'hero-images', maxBytes: 100 })
    expect(JSON.stringify(warn.mock.calls)).not.toContain('secret-run')
    warn.mockRestore()
  })
})

describe('downloadMcImageWithin', () => {
  it('reads up to the large cap, and returns a picture within the reader cap unchanged', async () => {
    const download = vi.fn(async () => ({ data: blob('small slide'), error: null }))
    const client = { storage: { from: vi.fn(() => ({ download })) } }
    const got = await downloadMcImageWithin({ bucket: 'A47', path: 'a/slide-1.png' }, { client: client as never })
    expect(got?.bytes.toString()).toBe('small slide')
    expect(STORED_PICTURE_READ_MAX_BYTES).toBeGreaterThanOrEqual(59 * 1024 * 1024)
  })

  it('a stored object past even the large cap is null', async () => {
    const download = vi.fn(async () => ({ data: new Blob([new Uint8Array(STORED_PICTURE_READ_MAX_BYTES + 1)]), error: null }))
    const client = { storage: { from: vi.fn(() => ({ download })) } }
    await expect(downloadMcImageWithin({ bucket: 'A47', path: 'a/huge.png' }, { client: client as never })).resolves.toBeNull()
  })
})
