/**
 * The encode-to-fit ladder, and the size census that motivated it.
 *
 * ── The measured failure ──
 * Production, 2026-07-26, minutes after ENG-179 shipped: a MrBeast-style thumbnail rendered fine
 * three times and was REJECTED on upload all three — `The object exceeded the maximum allowed size`.
 * The `infographics` bucket caps objects at 10 MB. The census of all 34 stored graphics showed the
 * ceiling had never been comfortable: the largest was 9.6 MB, clearing the limit by 175 KB.
 *
 * These tests use REAL sharp encoding on real pixel data rather than a stubbed encoder, because the
 * property under test is "does the output actually get smaller" — and a fake that returns whatever
 * size the test asks for cannot answer that. Noise images are used deliberately: they are the
 * worst case for PNG, which is precisely the case that failed.
 */
import { describe, it, expect } from 'vitest'
import sharp from 'sharp'
import {
  encodeWithinBudget,
  isStorageSizeRejection,
  InfographicTooLargeError,
  INFOGRAPHIC_MAX_UPLOAD_BYTES,
} from '@/lib/content/infographic-image'

/** Random RGB noise — incompressible by PNG, so a small canvas stands in for a big busy graphic. */
async function noise(width: number, height: number): Promise<Buffer> {
  const px = Buffer.alloc(width * height * 3)
  // Deterministic pseudo-random fill — xorshift32, in honest 32-bit integer ops.
  //
  // The obvious `seed = (seed * 1103515245 + 12345) & 0x7fffffff` does NOT work in JS: the product
  // blows past 2^53, floating point drops the low bits, and the sequence degenerates into something
  // PNG compresses to 27 KB. The fixture then looked like a worst case and was nothing of the kind.
  let s = 42
  for (let i = 0; i < px.length; i++) {
    s ^= s << 13
    s >>>= 0
    s ^= s >>> 17
    s ^= s << 5
    s >>>= 0
    px[i] = s & 0xff
  }
  return sharp(px, { raw: { width, height, channels: 3 } }).png().toBuffer()
}

/**
 * The busy-image fixture, encoded once and reused.
 *
 * Small on purpose (500x900, not the real 2160x3840): the property under test is the LADDER's
 * behaviour, which is scale-free, and every budget below is derived from this image's own measured
 * size rather than assumed. Real noise encoding is expensive, and a fixture regenerated per test
 * turned this file into a minute of CPU for no extra coverage.
 */
let busyCache: Buffer | null = null
async function busyFixture(): Promise<Buffer> {
  if (!busyCache) busyCache = await noise(500, 900)
  return busyCache
}

/** What the PNG rung of the ladder actually produces for this image. */
async function pngSizeOf(image: Buffer): Promise<number> {
  const png = await sharp(image).png({ compressionLevel: 9, effort: 10 }).toBuffer()
  return png.byteLength
}

/** A flat colour field — compresses to almost nothing, like a simple flat-design graphic. */
async function flat(width: number, height: number): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: { r: 184, g: 69, b: 30 } } })
    .png()
    .toBuffer()
}

describe('encodeWithinBudget', () => {
  it('keeps PNG when the image fits — the common path is unchanged apart from being smaller', async () => {
    const result = await encodeWithinBudget(await flat(400, 700))
    expect(result.mimeType).toBe('image/png')
    expect(result.extension).toBe('png')
    expect(result.buffer.byteLength).toBeLessThanOrEqual(INFOGRAPHIC_MAX_UPLOAD_BYTES)
  })

  it('falls back to JPEG when PNG will not fit, and the result is genuinely under budget', async () => {
    const busy = await busyFixture()
    // DERIVED, not guessed: one byte under what the PNG rung actually produces, so the fallback is
    // forced by the fixture's real size rather than by a number that happened to be right today.
    const budget = (await pngSizeOf(busy)) - 1

    const result = await encodeWithinBudget(busy, budget)

    expect(result.mimeType).toBe('image/jpeg')
    expect(result.extension).toBe('jpg')
    expect(result.buffer.byteLength).toBeLessThanOrEqual(budget)
  })

  it('actually shrinks the bytes — the JPEG is smaller than the PNG it replaced', async () => {
    const busy = await busyFixture()
    const asPng = await pngSizeOf(busy)

    const result = await encodeWithinBudget(busy, asPng - 1)

    // The regression this guards: a "fallback" that returns something no smaller fixes nothing.
    expect(result.buffer.byteLength).toBeLessThan(asPng)
  })

  it('still decodes to the same dimensions — compression must not silently resize the piece', async () => {
    const busy = await busyFixture()
    // Budget derived so the JPEG rung is taken; the point is that the LOSSY path preserves geometry.
    const result = await encodeWithinBudget(busy, (await pngSizeOf(busy)) - 1)
    const meta = await sharp(result.buffer).metadata()
    expect(result.mimeType).toBe('image/jpeg')
    expect(meta.width).toBe(500)
    expect(meta.height).toBe(900)
  })

  it('throws a TYPED, terminal error when even the lowest quality overshoots', async () => {
    const busy = await busyFixture()
    // A budget no encoding of this image can meet.
    await expect(encodeWithinBudget(busy, 1024)).rejects.toBeInstanceOf(InfographicTooLargeError)
  })

  it('the too-large error says by how much, not merely that it is too big', async () => {
    const busy = await busyFixture()
    await expect(encodeWithinBudget(busy, 1024)).rejects.toThrow(/MB larger than/)
  })

  it('the default budget leaves headroom under the real 10 MB bucket limit', () => {
    // The number that matters is the one the STORE enforces; we fall back before it refuses us
    // rather than discovering the ceiling by hitting it.
    expect(INFOGRAPHIC_MAX_UPLOAD_BYTES).toBeLessThan(10 * 1024 * 1024)
  })
})

describe('isStorageSizeRejection', () => {
  it("recognises the exact message production returned", () => {
    expect(isStorageSizeRejection('The object exceeded the maximum allowed size')).toBe(true)
  })

  it('recognises the other shapes a size refusal arrives in', () => {
    expect(isStorageSizeRejection('Payload too large')).toBe(true)
    expect(isStorageSizeRejection('request entity too large')).toBe(true)
  })

  it('does not classify unrelated storage failures as size problems', () => {
    // Misclassifying here would make a transient outage terminal — a graphic abandoned on one blip.
    expect(isStorageSizeRejection('bucket not found')).toBe(false)
    expect(isStorageSizeRejection('network error')).toBe(false)
    expect(isStorageSizeRejection('permission denied')).toBe(false)
  })
})
