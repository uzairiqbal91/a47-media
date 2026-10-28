/**
 * ENG-1754 — a flagged line is measured in pixels before it is called hard to read. Production,
 * 28 Oct: light blue on navy (about 4.6:1) was flagged; the real failure the night before was 1.4:1.
 */
import sharp from 'sharp'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { callOpenRouterVisionWithFinishReason } = vi.hoisted(() => ({ callOpenRouterVisionWithFinishReason: vi.fn() }))
vi.mock('@/lib/ai/openrouter', async (orig) => ({ ...(await orig<typeof import('@/lib/ai/openrouter')>()), callOpenRouterVisionWithFinishReason }))

import { contrastRatio, LARGE_LETTER_SIZE, letterSize, linesStillHardToRead, measureTextContrast } from '../text-contrast'

const NAVY = '#05255a'
const LIGHT_BLUE = '#5b94ca' // the production v4 line, about 4.6:1 on navy
const DARK_NAVY = '#010e24' // the production v2 line, about 1.4:1 on navy

/** A 400 × 300 slide: two lines of "letters" (bars, soft-edged like painted type) on a flat ground. */
async function slide(ground: string, top: string, bottom: string): Promise<Buffer> {
  const bars = (y: number, fill: string) => Array.from({ length: 8 }, (_, n) => `<rect x="${20 + n * 45}" y="${y}" width="30" height="40" fill="${fill}"/>`).join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="${ground}"/>${bars(60, top)}${bars(180, bottom)}</svg>`
  return sharp(Buffer.from(svg)).blur(1).png().toBuffer()
}
const TOP_LINE = { x: 0.02, y: 0.17, width: 0.94, height: 0.2 }
const BOTTOM_LINE = { x: 0.02, y: 0.57, width: 0.94, height: 0.2 }

describe('measureTextContrast', () => {
  it('measures the words against their ground, not the soft edges between them', async () => {
    const png = await slide(NAVY, '#ffffff', LIGHT_BLUE)
    expect(await measureTextContrast(png, BOTTOM_LINE)).toBeCloseTo(contrastRatio([91, 148, 202], [5, 37, 90]), 0)
    expect(await measureTextContrast(png, BOTTOM_LINE)).toBeGreaterThanOrEqual(4.5)
    expect(await measureTextContrast(await slide(NAVY, '#ffffff', DARK_NAVY), BOTTOM_LINE)).toBeLessThan(2)
  })

  it('judges a box that catches two lines by the weaker one', async () => {
    const png = await slide(NAVY, '#ffffff', DARK_NAVY)
    expect(await measureTextContrast(png, TOP_LINE)).toBeGreaterThan(10)
    expect(await measureTextContrast(png, { x: 0.02, y: 0.17, width: 0.94, height: 0.6 })).toBeLessThan(2)
  })

  it('does not take a dim line for the soft edge of a bigger one in the same box', async () => {
    // A black headline and a pale grey caption (about 1.5:1) on white, both caught by one loose box.
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#ffffff"/>${Array.from({ length: 8 }, (_, n) => `<rect x="${20 + n * 45}" y="40" width="30" height="50" fill="#000000"/><rect x="${20 + n * 45}" y="110" width="30" height="25" fill="#d0d0d0"/>`).join('')}</svg>`
    const png = await sharp(Buffer.from(svg)).blur(1).png().toBuffer()
    expect(await measureTextContrast(png, { x: 0.02, y: 0.1, width: 0.94, height: 0.37 })).toBeLessThan(2)
  })

  it('gives no figure for words on a photo or a box with nothing in it', async () => {
    const noise = await sharp(Buffer.from(Array.from({ length: 200 * 150 * 3 }, (_, n) => (n * 7919) % 256)), { raw: { width: 200, height: 150, channels: 3 } }).png().toBuffer()
    expect(await measureTextContrast(noise, { x: 0, y: 0, width: 1, height: 1 })).toBeNull()
    expect(await measureTextContrast(await slide(NAVY, NAVY, NAVY), TOP_LINE)).toBeNull()
    expect(await measureTextContrast(await slide(NAVY, '#ffffff', '#ffffff'), { x: 0, y: 0, width: 0.01, height: 0.01 })).toBeNull()
  })
})

describe('linesStillHardToRead', () => {
  const boxesSay = (boxes: unknown) => callOpenRouterVisionWithFinishReason.mockResolvedValue({ content: JSON.stringify({ boxes }), finishReason: 'stop' })
  // Gemini's box_2d: [ymin, xmin, ymax, xmax] on 0-1000.
  const TOP = [170, 20, 370, 960]
  const BOTTOM = [570, 20, 770, 960]

  beforeEach(() => {
    callOpenRouterVisionWithFinishReason.mockReset()
  })

  it('drops a flagged line that measures readable and keeps one that does not', async () => {
    const png = await slide(NAVY, LIGHT_BLUE, DARK_NAVY)
    boxesSay([{ text: 'DEMO AHEAD OF PLANNED', box_2d: TOP }, { text: '2028 PRODUCTION.', box_2d: BOTTOM }])
    const answered = vi.fn()
    expect(await linesStillHardToRead(png, ['DEMO AHEAD OF PLANNED', '2028 PRODUCTION.'], { onAnswered: answered })).toEqual(['2028 PRODUCTION.'])
    expect(answered).toHaveBeenCalledOnce()
    expect(callOpenRouterVisionWithFinishReason.mock.calls[0]![2]).toBe('Texts:\n1. DEMO AHEAD OF PLANNED\n2. 2028 PRODUCTION.')
  })

  it('matches each line to its own box by its words, never by position', async () => {
    const png = await slide(NAVY, LIGHT_BLUE, DARK_NAVY)
    boxesSay([{ text: '2028  production', box_2d: BOTTOM }, { text: 'Demo ahead of planned', box_2d: TOP }])
    expect(await linesStillHardToRead(png, ['DEMO AHEAD OF PLANNED', '2028 PRODUCTION.'])).toEqual(['2028 PRODUCTION.'])
    // Out of order with words the look rewrote: the readable top box is not used for the dim line.
    boxesSay([{ text: 'Demo ahead', box_2d: TOP }, { text: 'Production in 2028', box_2d: BOTTOM }])
    expect(await linesStillHardToRead(png, ['2028 PRODUCTION.', 'DEMO AHEAD'])).toEqual(['2028 PRODUCTION.'])
    // "HO" is a word of its own, not the start of "hovers".
    boxesSay([{ text: 'HOVERS BESIDE', box_2d: TOP }])
    expect(await linesStillHardToRead(png, ['HO'])).toEqual(['HO'])
  })

  it('keeps a line it cannot find or measure, and every line when the look fails', async () => {
    const png = await slide(NAVY, LIGHT_BLUE, LIGHT_BLUE)
    boxesSay([{ text: 'DEMO AHEAD OF PLANNED', box_2d: null }, { text: '2028 PRODUCTION.', box_2d: [1, 2] }])
    expect(await linesStillHardToRead(png, ['DEMO AHEAD OF PLANNED', '2028 PRODUCTION.'])).toEqual(['DEMO AHEAD OF PLANNED', '2028 PRODUCTION.'])
    callOpenRouterVisionWithFinishReason.mockRejectedValue(new Error('vision down'))
    const answered = vi.fn()
    expect(await linesStillHardToRead(png, ['2028 PRODUCTION.'], { onAnswered: answered })).toEqual(['2028 PRODUCTION.'])
    expect(answered).not.toHaveBeenCalled()
  })

  it('asks nothing when no line was flagged', async () => {
    expect(await linesStillHardToRead(await slide(NAVY, LIGHT_BLUE, LIGHT_BLUE), [])).toEqual([])
    expect(callOpenRouterVisionWithFinishReason).not.toHaveBeenCalled()
  })
})

describe('the large-text bar (ENG-1763)', () => {
  const boxesSay = (boxes: unknown) => callOpenRouterVisionWithFinishReason.mockResolvedValue({ content: JSON.stringify({ boxes }), finishReason: 'stop' })
  beforeEach(() => {
    callOpenRouterVisionWithFinishReason.mockReset()
  })

  it('sizes the letters from the box and the number of characters, however many lines', () => {
    // 22 characters of 36 px text: about 388 x 35 px on a 1080 x 1440 slide.
    expect(letterSize({ x: 0, y: 0, width: 388 / 1080, height: 35 / 1440 }, 'The deal closes in May', 1440 / 1080) * 1080).toBeLessThan(48)
    // The same 51 characters of 64 px type on one line or two give the same size.
    const one = letterSize({ x: 0, y: 0, width: 0.9, height: 0.05 }, 'x'.repeat(51), 1)
    const two = letterSize({ x: 0, y: 0, width: 0.45, height: 0.1 }, 'x'.repeat(51), 1)
    expect(one).toBeCloseTo(two, 6)
    expect(letterSize({ x: 0, y: 0, width: 794 / 1080, height: 136 / 1440 }, 'MALAYSIA TABLED ITS 2026 BUDGET ON 10 OCTOBER 2025,', 1440 / 1080)).toBeGreaterThanOrEqual(LARGE_LETTER_SIZE)
  })

  it('clears big white letters on A47 Coral (4.1:1) and keeps small ones in the same colours', async () => {
    // A 1080 x 1440 slide: a coral page, a big white headline line (60 px tall) and a small line (24 px).
    const bars = (y: number, h: number, w: number, n: number) => Array.from({ length: n }, (_, i) => `<rect x="${60 + i * (w + w / 3)}" y="${y}" width="${w}" height="${h}" fill="#ffffff"/>`).join('')
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440"><rect width="1080" height="1440" fill="#D35152"/>${bars(200, 70, 40, 16)}${bars(600, 24, 14, 40)}</svg>`
    const png = await sharp(Buffer.from(svg)).png().toBuffer()
    const big = [125, 40, 210, 960]
    const small = [410, 40, 430, 960]
    boxesSay([{ text: 'BIG CORAL HEADLINE', box_2d: big }, { text: 'a small line of body copy set on the same coral page here', box_2d: small }])
    expect(await linesStillHardToRead(png, ['BIG CORAL HEADLINE', 'a small line of body copy set on the same coral page here'])).toEqual(['a small line of body copy set on the same coral page here'])
  })

  it('keeps small letters flagged when the flag names only a few of their words, or was cut at 80 characters', async () => {
    // A long line of small white type on Coral (4.1:1), 24 px tall, boxed whole.
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440"><rect width="1080" height="1440" fill="#D35152"/>${Array.from({ length: 40 }, (_, i) => `<rect x="${60 + i * 24}" y="600" width="14" height="24" fill="#ffffff"/>`).join('')}</svg>`
    const png = await sharp(Buffer.from(svg)).png().toBuffer()
    const box = [410, 40, 430, 960]
    // "Source" (6 characters) for a 60-character line: counted alone, its letters would look huge.
    boxesSay([{ text: 'Source', box_2d: box }])
    expect(await linesStillHardToRead(png, ['Source'])).toEqual(['Source'])
    const cut = 'x'.repeat(80)
    boxesSay([{ text: cut, box_2d: box }])
    expect(await linesStillHardToRead(png, [cut])).toEqual([cut])
  })

  it('keeps a big line under 3:1', async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440"><rect width="1080" height="1440" fill="#37505C"/>${Array.from({ length: 16 }, (_, i) => `<rect x="${60 + i * 53}" y="200" width="40" height="70" fill="#5f7d8a"/>`).join('')}</svg>`
    boxesSay([{ text: 'BIG TEAL HEADLINE', box_2d: [125, 40, 210, 960] }])
    expect(await linesStillHardToRead(await sharp(Buffer.from(svg)).png().toBuffer(), ['BIG TEAL HEADLINE'])).toEqual(['BIG TEAL HEADLINE'])
  })
})
