import sharp from 'sharp'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * ENG-891 — the STYLE references a photo window is keyed on are prepared with the image and its
 * description timed apart: a late description costs only the palette, never the image (review, 1 Oct).
 */

const mocks = vi.hoisted(() => ({
  download: vi.fn(),
  describe: vi.fn(),
  mask: vi.fn(),
}))

vi.mock('@/lib/net/safe-fetch', async (original) => ({
  ...(await original<typeof import('@/lib/net/safe-fetch')>()),
  downloadImageAsBase64: (...args: unknown[]) => mocks.download(...args),
}))
vi.mock('@/lib/ai/describe-style-reference', async (original) => ({
  ...(await original<typeof import('@/lib/ai/describe-style-reference')>()),
  describeStyleReference: (...args: unknown[]) => mocks.describe(...args),
}))
vi.mock('@/lib/ai/mask-reference-faces', () => ({
  maskReferenceFaces: (...args: unknown[]) => mocks.mask(...args),
}))

import { describePhotoSpotReferences } from '@/lib/content/carousel-photo-window-render'

let reference: Buffer
beforeEach(async () => {
  vi.clearAllMocks()
  reference = await sharp({ create: { width: 540, height: 675, channels: 3, background: '#224466' } }).png().toBuffer()
  mocks.download.mockResolvedValue({ base64: reference.toString('base64'), mime: 'image/png' })
  mocks.mask.mockResolvedValue({ bytes: reference, mimeType: 'image/png', facesMasked: 0, facesDetected: 0 })
})

describe('ENG-891 — preparing the photo-spot STYLE references', () => {
  it('keeps the masked image when the description is late: the key is then chosen from the pixels', async () => {
    mocks.describe.mockImplementation(() => new Promise(() => {}))
    const started = Date.now()
    const described = await describePhotoSpotReferences({ urls: ['https://set.example/1.png'], timeoutMs: 300 })
    expect(Date.now() - started).toBeLessThan(3_000)
    const one = described.get('https://set.example/1.png')!
    expect(one.image?.base64).toBe(reference.toString('base64'))
    expect(one).toMatchObject({ palette: [], descriptionLate: true })
    expect(one.treatment).toBeUndefined()
  })

  it('uses the description when it comes back in time', async () => {
    mocks.describe.mockResolvedValue({ summary: 'STYLE, DESCRIBED', palette: ['#224466'], treatment: 'photographic' })
    const described = await describePhotoSpotReferences({ urls: ['https://set.example/1.png'], timeoutMs: 2_000 })
    expect(described.get('https://set.example/1.png')).toMatchObject({ palette: ['#224466'], treatment: 'photographic', summary: 'STYLE, DESCRIBED' })
  })

  it('a face scan that failed returns the unmasked bytes: no image is kept, and the failure is on the record (review, 1 Oct)', async () => {
    mocks.describe.mockResolvedValue({ summary: 'STYLE', palette: ['#224466'], treatment: 'photographic' })
    mocks.mask.mockResolvedValue({ bytes: reference, mimeType: 'image/png', facesMasked: 0, facesDetected: 0, detectionFailed: true })
    const described = await describePhotoSpotReferences({ urls: ['https://set.example/1.png'], timeoutMs: 1_000 })
    const one = described.get('https://set.example/1.png')!
    expect(one.image).toBeUndefined()
    expect(one.faceScanFailed).toBe(true)
  })

  it('never hands on an unmasked reference: no mask, no image', async () => {
    mocks.describe.mockResolvedValue({ summary: '', palette: [], treatment: '' })
    mocks.mask.mockRejectedValue(new Error('face scan down'))
    const described = await describePhotoSpotReferences({ urls: ['https://set.example/1.png'], timeoutMs: 1_000 })
    expect(described.get('https://set.example/1.png')).toEqual({ url: 'https://set.example/1.png', palette: [] })
  })
})
