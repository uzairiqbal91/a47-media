import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import sharp from 'sharp'

import { compactPng, fitPictureUnder, storableContentReference } from '@/lib/storage/compact-picture'

// ENG-1660 — stored covers and content references were 7–59 MB, past every 5 MB reader.

/** Random pixels: nothing compresses them. */
async function noisyPng(width: number, height: number, alpha = false): Promise<Buffer> {
  const channels = alpha ? 4 : 3
  const raw = randomBytes(width * height * channels)
  if (alpha) for (let i = 3; i < raw.length; i += 4) raw[i] = 128
  return sharp(raw, { raw: { width, height, channels } }).png().toBuffer()
}

/** Softened noise: large as a PNG, small as a JPEG — as a photo is. */
async function photoLikePng(width: number, height: number): Promise<Buffer> {
  return sharp(randomBytes(width * height * 3), { raw: { width, height, channels: 3 } }).blur(1.5).png().toBuffer()
}

describe('compactPng', () => {
  it('drops an alpha channel that hides nothing and keeps the size and the pixels', async () => {
    const solid = await sharp({ create: { width: 300, height: 200, channels: 4, background: { r: 10, g: 20, b: 30, alpha: 1 } } }).png().toBuffer()
    const out = await compactPng(new Uint8Array(solid))
    const meta = await sharp(out).metadata()
    expect([meta.format, meta.width, meta.height, meta.hasAlpha]).toEqual(['png', 300, 200, false])
    const before = await sharp(solid).removeAlpha().raw().toBuffer()
    const after = await sharp(out).raw().toBuffer()
    expect(after.equals(before)).toBe(true)
  })

  it('keeps see-through parts', async () => {
    const out = await compactPng(new Uint8Array(await noisyPng(40, 30, true)))
    expect((await sharp(out).metadata()).hasAlpha).toBe(true)
  })

  it('returns bytes it cannot read, and a non-PNG, unchanged', async () => {
    const junk = new Uint8Array([1, 2, 3])
    await expect(compactPng(junk)).resolves.toBe(junk)
    const jpeg = new Uint8Array(await sharp({ create: { width: 8, height: 8, channels: 3, background: '#fff' } }).jpeg().toBuffer())
    await expect(compactPng(jpeg)).resolves.toBe(jpeg)
  })
})

describe('storableContentReference', () => {
  it('stores an opaque photo as a JPEG at most 2880 on its long side, turned upright', async () => {
    const portrait = await sharp({ create: { width: 3000, height: 4000, channels: 3, background: '#808080' } }).png().toBuffer()
    const stored = await storableContentReference(portrait)
    expect([stored.mime, stored.extension]).toEqual(['image/jpeg', 'jpg'])
    const meta = await sharp(stored.bytes).metadata()
    expect([meta.format, meta.width, meta.height]).toEqual(['jpeg', 2160, 2880])
  })

  it('never enlarges a small picture, and keeps a cutout a PNG with its see-through parts', async () => {
    const stored = await storableContentReference(await noisyPng(64, 48, true))
    expect([stored.mime, stored.extension]).toEqual(['image/png', 'png'])
    const meta = await sharp(stored.bytes).metadata()
    expect([meta.width, meta.height, meta.hasAlpha]).toEqual([64, 48, true])
  })
})

describe('fitPictureUnder', () => {
  it('returns a picture already within the cap exactly as it is', async () => {
    const bytes = Buffer.from('small')
    await expect(fitPictureUnder(bytes, 'image/png', 10)).resolves.toEqual({ bytes, mime: 'image/png' })
  })

  it('re-encodes an opaque picture over the cap at the SAME size first', async () => {
    const png = await photoLikePng(600, 400)
    const fitted = await fitPictureUnder(png, 'image/png', Math.floor(png.byteLength / 2))
    expect(fitted?.mime).toBe('image/jpeg')
    expect(fitted!.bytes.byteLength).toBeLessThanOrEqual(Math.floor(png.byteLength / 2))
    const meta = await sharp(fitted!.bytes).metadata()
    expect([meta.width, meta.height]).toEqual([600, 400])
  })

  it('scales down, keeping the shape, only when re-encoding is not enough', async () => {
    const png = await noisyPng(800, 600)
    // Random pixels stay large even as a JPEG at full size, so only scaling down gets under.
    const fitted = await fitPictureUnder(png, 'image/png', 60_000)
    expect(fitted).not.toBeNull()
    expect(fitted!.bytes.byteLength).toBeLessThanOrEqual(60_000)
    const meta = await sharp(fitted!.bytes).metadata()
    expect(meta.width).toBeLessThan(800)
    expect(meta.width! / meta.height!).toBeCloseTo(800 / 600, 1)
  })

  it('a picture with see-through parts stays a PNG', async () => {
    const png = await noisyPng(300, 200, true)
    const fitted = await fitPictureUnder(png, 'image/png', png.byteLength - 1)
    if (fitted) {
      expect(fitted.mime).toBe('image/png')
      expect((await sharp(fitted.bytes).metadata()).hasAlpha).toBe(true)
    }
  })

  it('#2048 review: a 12 MP photo over the cap is fitted at the same size, quickly (the fast encoder)', async () => {
    const png = await photoLikePng(4000, 3000)
    expect(png.byteLength).toBeGreaterThan(5 * 1024 * 1024)
    const started = Date.now()
    const fitted = await fitPictureUnder(png, 'image/png', 5 * 1024 * 1024)
    const elapsed = Date.now() - started
    expect(fitted?.mime).toBe('image/jpeg')
    expect(fitted!.bytes.byteLength).toBeLessThanOrEqual(5 * 1024 * 1024)
    const meta = await sharp(fitted!.bytes).metadata()
    expect([meta.width, meta.height]).toEqual([4000, 3000])
    // mozjpeg took about 7x longer; libjpeg-turbo does this in about a second (generous bound for CI).
    expect(elapsed).toBeLessThan(6_000)
  }, 20_000)

  it('#2048 review: a fit that runs past its time is null, never a hang', async () => {
    const png = await photoLikePng(2000, 1500)
    await expect(fitPictureUnder(png, 'image/png', 1_000, { timeoutMs: 1 })).resolves.toBeNull()
  })

  it('null for bytes that are not a picture, or that cannot be made small enough', async () => {
    await expect(fitPictureUnder(Buffer.alloc(100, 1), 'image/png', 10)).resolves.toBeNull()
    await expect(fitPictureUnder(await noisyPng(200, 200), 'image/png', 10)).resolves.toBeNull()
  })
})
