import { describe, it, expect, vi, beforeEach } from 'vitest'
import sharp from 'sharp'

// Mock only the SSRF-safe downloader; sharp runs for real so the density/dimension gate is exercised.
vi.mock('@/lib/net/safe-fetch', () => ({ downloadImageAsBase64: vi.fn() }))

import { downloadImageAsBase64 } from '@/lib/net/safe-fetch'
import { fetchUsableSourcePhoto, isUsableSourcePhoto } from './source-photo-validation'

const mockedDownload = vi.mocked(downloadImageAsBase64)

/** A flat solid-colour PNG — compresses tiny → low bytes/px (models a logo / placeholder graphic). */
async function flatPng(width: number, height: number): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: { r: 200, g: 30, b: 30 } } })
    .png()
    .toBuffer()
}

/** A high-entropy (noisy) PNG — compresses poorly → high bytes/px (models a real photo). */
async function noisyPng(width: number, height: number): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 3)
  let s = 123456789
  for (let i = 0; i < raw.length; i++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff
    raw[i] = s & 0xff
  }
  return sharp(raw, { raw: { width, height, channels: 3 } }).png().toBuffer()
}

function asDownload(buf: Buffer, mime = 'image/png') {
  return { base64: buf.toString('base64'), mime }
}

beforeEach(() => {
  mockedDownload.mockReset()
})

describe('fetchUsableSourcePhoto', () => {
  it('returns null when the download itself fails', async () => {
    mockedDownload.mockResolvedValueOnce(null)
    expect(await fetchUsableSourcePhoto('https://x/y.jpg')).toBeNull()
  })

  it('rejects SVG (vector art is almost always a logo)', async () => {
    const png = await noisyPng(800, 400)
    mockedDownload.mockResolvedValueOnce(asDownload(png, 'image/svg+xml'))
    expect(await fetchUsableSourcePhoto('https://x/logo.svg')).toBeNull()
  })

  it('rejects an image below the minimum dimensions (a share icon / thumbnail)', async () => {
    const png = await noisyPng(150, 150) // well below 600x300 even though it is high-entropy
    mockedDownload.mockResolvedValueOnce(asDownload(png))
    expect(await fetchUsableSourcePhoto('https://x/icon.png')).toBeNull()
  })

  it('rejects a dimensionally-large but FLAT graphic (below the photo byte-density floor)', async () => {
    const png = await flatPng(800, 400) // big enough, but compresses tiny -> low bytes/px
    mockedDownload.mockResolvedValueOnce(asDownload(png))
    expect(await fetchUsableSourcePhoto('https://x/masthead.png')).toBeNull()
  })

  it('accepts a real, photo-grade image (large enough + photo byte density)', async () => {
    const png = await noisyPng(800, 400)
    mockedDownload.mockResolvedValueOnce(asDownload(png))
    const out = await fetchUsableSourcePhoto('https://x/real.jpg')
    expect(out).not.toBeNull()
    expect(Buffer.isBuffer(out)).toBe(true)
  })

  it('never throws (decode error → null)', async () => {
    mockedDownload.mockResolvedValueOnce(asDownload(Buffer.from('not an image'), 'image/png'))
    expect(await fetchUsableSourcePhoto('https://x/broken.png')).toBeNull()
  })
})

describe('isUsableSourcePhoto', () => {
  it('is true for a real photo and false for a flat graphic', async () => {
    mockedDownload.mockResolvedValueOnce(asDownload(await noisyPng(800, 400)))
    expect(await isUsableSourcePhoto('https://x/real.jpg')).toBe(true)

    mockedDownload.mockResolvedValueOnce(asDownload(await flatPng(800, 400)))
    expect(await isUsableSourcePhoto('https://x/flat.png')).toBe(false)
  })
})
