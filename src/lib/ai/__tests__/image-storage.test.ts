import { createHash } from 'node:crypto'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { createImageThumbnail, uploadImageToStorage } from '../image-storage'
import { STORAGE_BUCKET } from '../ai-image-models'
import { imageThumbnailPath } from '@/lib/storage/image-thumbnail-path'

let original: Buffer
beforeAll(async () => {
  const pixels = Buffer.alloc(1200 * 800 * 3)
  let seed = 42
  for (let index = 0; index < pixels.length; index++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    pixels[index] = seed >>> 24
  }
  original = await sharp(pixels, { raw: { width: 1200, height: 800, channels: 3 } }).png().toBuffer()
})

describe('stored image thumbnails', () => {
  it('does not enlarge small images or remove their transparency, and refuses oversized input', async () => {
    const source = await sharp({ create: { width: 100, height: 80, channels: 4, background: { r: 40, g: 90, b: 30, alpha: 0.5 } } }).png().toBuffer()
    const preview = await createImageThumbnail(source)
    expect(preview).not.toBeNull()
    expect(await sharp(preview!).metadata()).toMatchObject({ width: 100, height: 80, hasAlpha: true })
    expect(await createImageThumbnail(Buffer.alloc(31 * 1024 * 1024))).toBeNull()
    for (const path of ['owner/../other/image.png', 'owner//image.png', '/owner/image.png', 'owner/image.png?token=secret']) expect(imageThumbnailPath(path)).toBeNull()
  })

  it('creates a bounded WebP without modifying the original bytes', async () => {
    const hash = createHash('sha256').update(original).digest('hex')
    const thumbnail = await createImageThumbnail(original)
    expect(thumbnail).not.toBeNull()
    const metadata = await sharp(thumbnail!).metadata()
    expect(metadata.format).toBe('webp')
    expect(metadata.width).toBe(640)
    expect(metadata.height).toBe(427)
    expect(thumbnail!.length).toBeLessThan(original.length)
    expect(thumbnail!.length).toBeLessThanOrEqual(256 * 1024)
    expect(createHash('sha256').update(original).digest('hex')).toBe(hash)
  })

  it('uploads the original unchanged and a separate sibling preview', async () => {
    const upload = vi.fn().mockResolvedValue({ error: null })
    const client = { storage: { from: () => ({ upload, getPublicUrl: () => ({ data: { publicUrl: 'https://storage.example/original.png' } }) }) } }
    await expect(uploadImageToStorage(original, 'image/png', 'publisher/image.png', client as never, STORAGE_BUCKET)).resolves.toBe('https://storage.example/original.png')
    expect(upload.mock.calls[0][0]).toBe('publisher/image.png')
    expect(upload.mock.calls[0][1]).toBe(original)
    expect(upload.mock.calls[0][2]).toEqual({ contentType: 'image/png', upsert: false })
    expect(upload).toHaveBeenNthCalledWith(2, 'publisher/image.png.thumb.webp', expect.any(Buffer), { contentType: 'image/webp', upsert: true, cacheControl: '600' })
  })

  it('keeps successful originals usable when preview upload fails or throws', async () => {
    for (const failure of ['error', 'throw']) {
      const upload = vi.fn().mockResolvedValueOnce({ error: null })
      if (failure === 'error') upload.mockResolvedValueOnce({ error: { message: 'unavailable' } })
      else upload.mockRejectedValueOnce(new Error('unavailable'))
      const client = { storage: { from: () => ({ upload, getPublicUrl: () => ({ data: { publicUrl: 'https://storage.example/original.png' } }) }) } }
      await expect(uploadImageToStorage(original, 'image/png', 'publisher/image.png', client as never, STORAGE_BUCKET)).resolves.toBe('https://storage.example/original.png')
      expect(upload).toHaveBeenCalledTimes(2)
    }
  })

  it('does not generate derivatives for unrelated buckets or unreadable images', async () => {
    const upload = vi.fn().mockResolvedValue({ error: null })
    const client = { storage: { from: () => ({ upload, getPublicUrl: () => ({ data: { publicUrl: 'original' } }) }) } }
    await uploadImageToStorage(original, 'image/png', 'publisher/image.png', client as never, 'unrelated')
    await uploadImageToStorage(Buffer.from('not an image'), 'image/png', 'publisher/image.png', client as never, STORAGE_BUCKET)
    expect(upload).toHaveBeenCalledTimes(2)
  })
})
