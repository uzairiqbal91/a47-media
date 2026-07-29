// @vitest-environment node
import { describe, it, expect } from 'vitest'
import sharp from 'sharp'
import { cropSourceBufferToHero, applyHeroWatermark } from './hero-image'

/**
 * Real-render smoke test (no mocks): proves the actual sharp/satori pipeline the body-image path
 * uses — crop a source photo to the 2880×2160 hero canvas, then paint the branded watermark bar —
 * produces valid, correctly-sized PNG bytes. Exercises the true image code, unlike the orchestrator
 * test which mocks the render boundary.
 *
 * Runs in the NODE environment (see the docblock above), not the repo-default jsdom. jsdom is a
 * separate realm, so the typed array `@vercel/og` hands to sharp fails sharp's input check and
 * `applyHeroWatermark` silently returns the un-watermarked crop — an environment artifact that made
 * the watermark assertion below untestable, and which production (plain Node) never hits.
 */

/** A synthetic photo-like buffer (gradient + shapes) that passes the source-photo density guards. */
async function syntheticPhoto(): Promise<Buffer> {
  return sharp({
    create: { width: 1600, height: 900, channels: 3, background: { r: 40, g: 90, b: 160 } },
  })
    .composite([
      {
        input: Buffer.from(
          `<svg width="1600" height="900"><rect width="800" height="900" fill="#b8451e"/>` +
            `<circle cx="1200" cy="450" r="300" fill="#f9fafb"/></svg>`,
        ),
        top: 0,
        left: 0,
      },
    ])
    .jpeg({ quality: 80 })
    .toBuffer()
}

describe('body/hero real render pipeline (smoke)', () => {
  it('crops a source photo to the 2880×2160 hero canvas', async () => {
    const cropped = await cropSourceBufferToHero(await syntheticPhoto())
    const meta = await sharp(cropped).metadata()
    expect(meta.format).toBe('png')
    expect(meta.width).toBe(2880)
    expect(meta.height).toBe(2160)
  })

  it('actually paints the watermark bar onto the hero', async () => {
    const cropped = await cropSourceBufferToHero(await syntheticPhoto())
    const watermarked = await applyHeroWatermark(cropped, {
      enabled: true,
      text: 'A47 Beta Newsroom',
      barColor: '#FFFFFF',
      barOpacity: 0.85,
      textColor: '#626060',
    })

    // Still a decodable hero-sized PNG…
    const meta = await sharp(watermarked).metadata()
    expect(meta.format).toBe('png')
    expect(meta.width).toBe(2880)
    expect(meta.height).toBe(2160)

    // …and the bar is REALLY there. `applyHeroWatermark` catches its own errors and returns the
    // un-watermarked crop, so asserting only "valid PNG of the right size" passes just as happily
    // when satori threw and nothing was painted — it cannot distinguish success from silent failure.
    // Compare the bottom strip (where the bar goes) against the un-watermarked original instead.
    const strip = (buf: Uint8Array | Buffer) =>
      sharp(Buffer.from(buf))
        .extract({ left: 0, top: 2160 - 120, width: 2880, height: 120 })
        .raw()
        .toBuffer()
    expect(Buffer.from(await strip(watermarked)).equals(Buffer.from(await strip(cropped)))).toBe(false)
  }, 20_000)

  it('returns the bytes unchanged when the watermark is disabled', async () => {
    const cropped = await cropSourceBufferToHero(await syntheticPhoto())
    const out = await applyHeroWatermark(cropped, {
      enabled: false,
      text: '',
      barColor: '#FFFFFF',
      barOpacity: 0.85,
      textColor: '#626060',
    })
    expect(Buffer.from(out).equals(Buffer.from(cropped))).toBe(true)
  })
})
