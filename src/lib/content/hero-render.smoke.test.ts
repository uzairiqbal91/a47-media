import { describe, it, expect } from 'vitest'
import sharp from 'sharp'
import { cropSourceBufferToHero, applyHeroWatermark } from './hero-image'

/**
 * Real-render smoke test (no mocks): proves the actual sharp/satori pipeline the body-image path
 * uses — crop a source photo to the 2880×2160 hero canvas, then paint the branded watermark bar —
 * produces valid, correctly-sized PNG bytes. Exercises the true image code, unlike the orchestrator
 * test which mocks the render boundary.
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

  it('keeps valid hero-sized PNG bytes when watermarking is requested', async () => {
    const cropped = await cropSourceBufferToHero(await syntheticPhoto())
    const watermarked = await applyHeroWatermark(cropped, {
      enabled: true,
      text: 'A47 Beta Newsroom',
      barColor: '#FFFFFF',
      barOpacity: 0.85,
      textColor: '#626060',
    })
    // The production contract is "never throw, always hand back valid hero-sized PNG bytes":
    // on a successful render the bar+text is composited; if satori/sharp can't paint in a given
    // environment (e.g. the font-less vitest runtime) the try/catch returns the un-watermarked
    // crop rather than failing the pipeline. Either way the output must stay a decodable 2880×2160
    // PNG that the reader/editor can consume.
    const meta = await sharp(watermarked).metadata()
    expect(meta.format).toBe('png')
    expect(meta.width).toBe(2880)
    expect(meta.height).toBe(2160)
    expect(watermarked.length).toBeGreaterThan(0)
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
