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

/**
 * What the PNG rung of the ladder actually produces for this image.
 *
 * MEMOISED for the busy fixture, which is the only image any caller passes. This is the expensive
 * call — `effort: 10` on incompressible noise, ~2.1s — and four cases derive their budget from it
 * on the identical cached buffer with identical options, so it deterministically returned the same
 * 452564 bytes four times over. Caching the fixture BUILD (21ms) while recomputing the encode was
 * most of this file's runtime.
 */
let busyPngSize: number | null = null
async function pngSizeOf(image: Buffer): Promise<number> {
  if (image === busyCache && busyPngSize !== null) return busyPngSize
  const png = await sharp(image).png({ compressionLevel: 9, effort: 10 }).toBuffer()
  if (image === busyCache) busyPngSize = png.byteLength
  return png.byteLength
}

/** A flat colour field — compresses to almost nothing, like a simple flat-design graphic. */
async function flat(width: number, height: number): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: { r: 184, g: 69, b: 30 } } })
    .png()
    .toBuffer()
}

/**
 * A wider budget for this block, whose five cases each drive real sharp encoding.
 *
 * The repo default is 20s (vitest.config.ts). These tests encode at `effort: 10` on deliberately
 * incompressible noise — the most expensive thing sharp can be asked to do, and the whole point of
 * the fixture. One such encode measures ~2.1s on a warm local machine; the file runs ~19s locally
 * with a slowest single case of ~4.5s.
 *
 * CI runs it about 4x slower, which puts that slowest case within a second or two of the 20s
 * ceiling — so it does not fail consistently, it straddles. `main` run 31082760849 shows this file
 * at `(10 tests | 2 failed) 81271ms`. It went green at 41s and red at 81s and 87s across one day,
 * on branches whose diffs do not touch it — including one whose only change was a comment — and
 * both PRs merged that day needed a manual re-run.
 *
 * (An earlier draft of this comment blamed 4 of main's last 6 unit failures on this file. Only one
 * of them was: the other three were an unrelated agent-effects regression, since fixed. The
 * inflated figure would have outlived the PR and been cited the next time someone raised a
 * timeout.)
 *
 * The fixture is NOT the thing to shrink. It is already 500x900 rather than the real 2160x3840,
 * and the docblock above records why noise and real encoding are load-bearing: the property under
 * test is "does the output actually get smaller", which a stub cannot answer, and noise is the
 * worst case for PNG — the case that actually failed in production. Trading that away to save CI
 * seconds would keep the test green and stop it testing anything.
 *
 * So the budget moves and the property stays. This is a timeout for a genuinely slow test, not a
 * mask over a slow code path: review instrumented sharp and confirmed the ladder is minimal —
 * exactly one PNG encode, immediate return when it fits, at most three JPEG rungs with an early
 * exit. `encodeWithinBudget` is unchanged.
 *
 * 60s is ~3x the worst observed single-case need. Deliberately not larger: nothing here asserts
 * duration, so the budget is the only thing that would ever notice an encode-cost regression, and
 * a genuinely hung call burns this number once per case before CI says anything.
 */
const SHARP_ENCODE_TIMEOUT_MS = 60_000

describe('encodeWithinBudget', { timeout: SHARP_ENCODE_TIMEOUT_MS }, () => {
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

  it('throws a TYPED, terminal error that says by how much, not merely that it is too big', async () => {
    // Two assertions, ONE call. These were two cases issuing the identical
    // `encodeWithinBudget(busy, 1024)` — a budget no encoding of this image can meet, so it walks
    // every rung before throwing — to assert two properties of the same rejection. That is ~2.5s
    // spent twice for one outcome.
    const busy = await busyFixture()
    const rejection = encodeWithinBudget(busy, 1024)

    await expect(rejection).rejects.toBeInstanceOf(InfographicTooLargeError)
    await expect(rejection).rejects.toThrow(/MB larger than/)
  })
})

/**
 * Deliberately OUTSIDE the block above, which carries a 60s budget for sharp work. This case does
 * no encoding — it compares two constants in 0ms — so it has no business inheriting an encode
 * timeout, and leaving it there made "a wider budget for the sharp-backed cases" untrue of one of
 * the cases it covered.
 */
describe('INFOGRAPHIC_MAX_UPLOAD_BYTES', () => {
  it('leaves headroom under the real 10 MB bucket limit', () => {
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
