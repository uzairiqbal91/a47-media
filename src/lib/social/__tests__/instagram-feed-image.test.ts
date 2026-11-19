import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import {
  INSTAGRAM_FEED_HEIGHT,
  INSTAGRAM_FEED_WIDTH,
  INSTAGRAM_IMAGE_BYTE_CAP,
  INSTAGRAM_VIDEO_BYTE_CAP,
  fitInstagramFeedImage,
  prepareVendorMediaBytes,
  vendorReadCap,
} from '@/lib/social/instagram-feed-image'
import { readCapped } from '@/lib/social/postforme-media'

const MEDIA_PATH = 'Cannot prepare media: storage path is missing'

async function painted(width: number, height: number, bars: 'tall' | 'square' | 'none'): Promise<Buffer> {
  const base = sharp({
    create: {
      width,
      height,
      channels: 3,
      background: bars === 'none' ? { r: 10, g: 180, b: 20 } : { r: 0, g: 0, b: 255 },
    },
  })
  if (bars === 'tall') {
    const band = await sharp({
      create: { width, height: 45, channels: 3, background: { r: 255, g: 0, b: 0 } },
    }).png().toBuffer()
    return base.composite([
      { input: band, top: 0, left: 0 },
      { input: band, top: height - 45, left: 0 },
    ]).png().toBuffer()
  }
  if (bars === 'square') {
    const band = await sharp({
      create: { width: 108, height, channels: 3, background: { r: 255, g: 0, b: 0 } },
    }).png().toBuffer()
    return base.composite([
      { input: band, top: 0, left: 0 },
      { input: band, top: 0, left: width - 108 },
    ]).png().toBuffer()
  }
  return base.png().toBuffer()
}

async function corner(bytes: Buffer): Promise<{ r: number; g: number; b: number }> {
  const { data } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true })
  return { r: data[0] ?? 0, g: data[1] ?? 0, b: data[2] ?? 0 }
}

describe('instagram feed pictures', () => {
  it('center-crops a 3:4 slide to 1080x1350 jpeg', async () => {
    const source = await painted(1080, 1440, 'tall')
    const fitted = await fitInstagramFeedImage(source)
    const meta = await sharp(fitted).metadata()
    expect(meta.format).toBe('jpeg')
    expect(meta.width).toBe(INSTAGRAM_FEED_WIDTH)
    expect(meta.height).toBe(INSTAGRAM_FEED_HEIGHT)
    const pixel = await corner(fitted)
    expect(pixel.b).toBeGreaterThan(pixel.r)
  })

  it('keeps a 4:5 slide full frame at 1080x1350 jpeg', async () => {
    const mark = await sharp({
      create: { width: 48, height: 48, channels: 3, background: { r: 255, g: 0, b: 0 } },
    }).png().toBuffer()
    const source = await sharp(await painted(1080, 1350, 'none')).composite([
      { input: mark, left: 0, top: 0 },
      { input: mark, left: 1080 - 48, top: 0 },
      { input: mark, left: 0, top: 1350 - 48 },
      { input: mark, left: 1080 - 48, top: 1350 - 48 },
    ]).png().toBuffer()
    const fitted = await fitInstagramFeedImage(source)
    const meta = await sharp(fitted).metadata()
    expect(meta.format).toBe('jpeg')
    expect(meta.width).toBe(1080)
    expect(meta.height).toBe(1350)
    const sample = async (left: number, top: number) => {
      const { data } = await sharp(fitted).extract({ left, top, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true })
      return { r: data[0] ?? 0, g: data[1] ?? 0, b: data[2] ?? 0 }
    }
    for (const point of [
      [8, 8],
      [1080 - 16, 8],
      [8, 1350 - 16],
      [1080 - 16, 1350 - 16],
    ] as const) {
      const pixel = await sample(point[0], point[1])
      expect(pixel.r).toBeGreaterThan(200)
      expect(pixel.g).toBeLessThan(40)
    }
    const centre = await sample(540, 675)
    expect(centre.g).toBeGreaterThan(150)
    expect(centre.r).toBeLessThan(40)
  })

  it('center-crops a square so the side strips are gone', async () => {
    const source = await painted(1080, 1080, 'square')
    const fitted = await fitInstagramFeedImage(source)
    const meta = await sharp(fitted).metadata()
    expect(meta.width).toBe(1080)
    expect(meta.height).toBe(1350)
    const pixel = await corner(fitted)
    expect(pixel.b).toBeGreaterThan(pixel.r)
  })

  it('refuses an image over 8 MB and a text/html body', async () => {
    const oversize = new Uint8Array(INSTAGRAM_IMAGE_BYTE_CAP + 1)
    oversize[0] = 0x89
    oversize[1] = 0x50
    oversize[2] = 0x4e
    oversize[3] = 0x47
    await expect(prepareVendorMediaBytes(oversize, 'image/png', 'https://proj.supabase.co/a.png')).rejects.toThrow(MEDIA_PATH)
    await expect(prepareVendorMediaBytes(
      new TextEncoder().encode('<html><body>no</body></html>'),
      'text/html',
      'https://proj.supabase.co/a.png',
    )).rejects.toThrow(MEDIA_PATH)
  })

  it('picks the 8 MB image cap before the read, and only treats a path plus ftyp as video', async () => {
    const png = 'https://proj.supabase.co/storage/v1/object/sign/A47/slide.png?file=clip.mp4'
    expect(vendorReadCap('video/mp4', png)).toBe(INSTAGRAM_IMAGE_BYTE_CAP)
    expect(vendorReadCap('image/png', 'https://cdn.example/clip.mp4?name=slide.png')).toBe(INSTAGRAM_VIDEO_BYTE_CAP)
    expect(vendorReadCap(null, 'https://cdn.example/file')).toBe(INSTAGRAM_IMAGE_BYTE_CAP)
    expect(vendorReadCap('video/mp4', 'https://cdn.example/file.txt')).toBe(INSTAGRAM_IMAGE_BYTE_CAP)
    expect(vendorReadCap('video/mp4', 'https://cdn.example/noext?token=abc.mp4')).toBe(INSTAGRAM_IMAGE_BYTE_CAP)
    expect(vendorReadCap('video/webm', 'https://cdn.example/clip.webm')).toBe(INSTAGRAM_IMAGE_BYTE_CAP)

    const ftyp = new Uint8Array(16)
    ftyp.set([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70], 0)
    const video = await prepareVendorMediaBytes(ftyp, 'video/mp4', 'https://cdn.example/clip.mp4?file=clip.mov')
    expect(video.contentType).toBe('video/mp4')
    ftyp.set(Buffer.from('qt  '), 8)
    const mov = await prepareVendorMediaBytes(ftyp, 'application/octet-stream', 'https://cdn.example/clip.mov?x=.mp4')
    expect(mov.contentType).toBe('video/quicktime')
    await expect(prepareVendorMediaBytes(ftyp, 'video/mp4', png)).rejects.toThrow(MEDIA_PATH)
  })

  it('stops reading once the byte cap is passed, whatever Content-Length said', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(6))
        controller.enqueue(new Uint8Array(6))
        controller.close()
      },
    })
    await expect(readCapped(stream, 8)).rejects.toThrow(MEDIA_PATH)
  })
})
