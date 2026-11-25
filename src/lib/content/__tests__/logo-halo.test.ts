// @vitest-environment node
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import { haloedLogoLayer, logoHaloColour, logoWithHalo } from '../logo-halo'

/** A wordmark: `colour` ink in the middle of a transparent canvas, like a trimmed logo PNG. */
async function wordmark(colour: string, width = 200, height = 80): Promise<Buffer> {
  const ink = await sharp({ create: { width: width - 40, height: height - 40, channels: 4, background: colour } }).png().toBuffer()
  return sharp({ create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: ink, left: 20, top: 20 }])
    .png()
    .toBuffer()
}

async function pixel(png: Buffer, x: number, y: number): Promise<number[]> {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const i = (y * info.width + x) * info.channels
  return [data[i], data[i + 1], data[i + 2], data[i + 3]]
}

describe('logoHaloColour (ENG-2035)', () => {
  it('a white wordmark gets a dark outline, a navy one a light outline', async () => {
    expect((await logoHaloColour(await wordmark('#ffffff')))?.hex).toBe('#111111')
    expect((await logoHaloColour(await wordmark('#14213d')))?.hex).toBe('#FFFFFF')
  })

  it('opaque artwork that fills its box carries its own ground: no halo', async () => {
    const square = await sharp({ create: { width: 120, height: 120, channels: 4, background: '#d7141a' } }).png().toBuffer()
    expect(await logoHaloColour(square)).toBeNull()
    expect((await logoWithHalo(square)).offset).toBe(0)
  })
})

describe('haloedLogoLayer (ENG-2035)', () => {
  it('ENG-2327: a white logo is drawn with an even dark outline around its shape, never a filled box or a glow', async () => {
    const logo = await wordmark('#ffffff')
    const layer = await haloedLogoLayer(logo, 100, 100, { width: 1080, height: 1920 })
    const offset = 100 - layer.left
    expect(offset).toBeGreaterThan(0)
    // Just outside the ink: solid dark.
    const [r, , , a] = await pixel(layer.input, offset + 18, offset + 40)
    expect(r).toBeLessThan(40)
    expect(a).toBe(255)
    // A little further out, where the glow used to be: nothing.
    expect((await pixel(layer.input, offset + 12, offset + 40))[3]).toBe(0)
    // The logo canvas's own empty corner, far from the ink: still empty (no tile).
    expect((await pixel(layer.input, 0, 0))[3]).toBe(0)
    // The ink itself is still white.
    expect((await pixel(layer.input, offset + 100, offset + 40)).slice(0, 3)).toEqual([255, 255, 255])
  })

  it('at the canvas edge the halo is cut off and the logo does not move', async () => {
    const logo = await wordmark('#ffffff')
    const layer = await haloedLogoLayer(logo, 0, 0, { width: 1080, height: 1920 })
    expect([layer.left, layer.top]).toEqual([0, 0])
    const meta = await sharp(layer.input).metadata()
    expect(meta.width).toBeLessThan(200 + 2 * 16 + 1)
    expect((await pixel(layer.input, 100, 40)).slice(0, 3)).toEqual([255, 255, 255])
  })
})
