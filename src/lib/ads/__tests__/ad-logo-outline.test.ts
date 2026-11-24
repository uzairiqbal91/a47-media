/** ENG-2322 — a dark logo on a dark ad end card gets a white outline; every other logo is as before. */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { captionLookFromBrand } from '@/lib/ads/ad-caption-look'
import { cleanEdgeScale, LOGO_DARK_INK_SHARE, LOGO_MIN_CONTRAST, OUTLINE_MARGIN, logoOutline, writeLogoOutline } from '@/lib/ads/ad-logo-outline'
import { renderCaptionedClip } from '@/lib/ads/burn-ad-captions'
import { colorContrastRatio } from '@/lib/brand/brand-color-overrides'
import { ffmpegBinaryPath } from '@/lib/clip-reel/compose-seventy-thirty'
import { LOGO_PLATE_LOW_INK_SHARE, LOGO_PLATE_MIN_CONTRAST } from '@/lib/content/carousel-satori-compositor'

type Rgb = [number, number, number]
const NAVY: Rgb = [18, 18, 44]
const RED: Rgb = [255, 60, 81]
const WHITE: Rgb = [255, 255, 255]
const ORANGE: Rgb = [247, 166, 0]
const SILVER: Rgb = [176, 176, 176]
const GOOGLE_BLUE: Rgb = [66, 133, 244]

const WIDTH = 100
const HEIGHT = 60
type Paint = (x: number, y: number) => Rgb | null

/** The outline of a 100×60 logo, read in the logo's own coordinates: 0 (none) to 255 (solid white). */
function outline(paint: Paint, ground = '#000000') {
  const rgba = new Uint8Array(WIDTH * HEIGHT * 4)
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) {
      const colour = paint(x, y)
      if (colour) rgba.set([...colour, 255], (y * WIDTH + x) * 4)
    }
  }
  const drawn = logoOutline(rgba, WIDTH, HEIGHT, ground)
  if (!drawn) return null
  expect([drawn.width, drawn.height]).toEqual([WIDTH + OUTLINE_MARGIN * 2, HEIGHT + OUTLINE_MARGIN * 2])
  return (x: number, y: number) => {
    const i = ((y + OUTLINE_MARGIN) * drawn.width + x + OUTLINE_MARGIN) * 4
    expect([...drawn.rgba.subarray(i, i + 3)]).toEqual(WHITE)
    return drawn.rgba[i + 3]!
  }
}
const inBox = (x: number, y: number, x0: number, y0: number, x1: number, y1: number) => x >= x0 && x < x1 && y >= y0 && y < y1
/** A 60×20 bar from (20, 20): `left` for its first `count` columns, then `right`. */
const bar = (left: Rgb, count = 60, right: Rgb = left): Paint => (x, y) => (inBox(x, y, 20, 20, 80, 40) ? (x < 20 + count ? left : right) : null)

describe('when a logo gets the outline', () => {
  it('a dark logo does, and a two-tone logo with a dark part', () => {
    expect(outline(bar(NAVY))).not.toBeNull()
    expect(outline(bar(RED, 23, NAVY))).not.toBeNull()
    expect(outline(bar(RED, 23, NAVY), '#254b48')).not.toBeNull()
    expect(outline(bar(WHITE, 30, NAVY))).not.toBeNull()
  })

  it('light and bright logos, a small dark detail, a light card and opaque artwork do not', () => {
    expect(outline(bar(WHITE))).toBeNull()
    expect(outline(bar(RED))).toBeNull()
    expect(outline(bar(ORANGE, 50, NAVY))).toBeNull()
    // Google's blue is under 3:1 on a dark green card, and it is not a dark colour.
    expect(outline(bar(GOOGLE_BLUE), '#254b48')).toBeNull()
    expect(outline(bar(NAVY), '#f5f0e6')).toBeNull()
    expect(outline((x, y) => bar(NAVY)(x, y) ?? WHITE)).toBeNull()
    expect(outline(() => NAVY)).toBeNull()
    expect(outline(() => null)).toBeNull()
    expect(outline(bar(NAVY), 'not a colour')).toBeNull()
  })

  it('uses the carousel shares, and white reads on every card that gets an outline', () => {
    expect([LOGO_MIN_CONTRAST, LOGO_DARK_INK_SHARE]).toEqual([LOGO_PLATE_MIN_CONTRAST, LOGO_PLATE_LOW_INK_SHARE])
    for (let v = 0; v < 256; v += 1) {
      const ground = `#${v.toString(16).padStart(2, '0').repeat(3)}`
      if (outline(bar(NAVY), ground)) expect(colorContrastRatio('#FFFFFF', ground)).toBeGreaterThan(LOGO_MIN_CONTRAST)
    }
  })
})

describe('the outline', () => {
  it('is an even 6 px around the ink, smooth at the edge, and nothing further out', () => {
    const at = outline(bar(NAVY))!
    for (const distance of [1, 3, 6]) {
      expect([at(20 - distance, 30), at(79 + distance, 30), at(50, 20 - distance), at(50, 39 + distance)]).toEqual([255, 255, 255, 255])
    }
    expect([at(12, 30), at(87, 30), at(50, 12), at(50, 47)]).toEqual([0, 0, 0, 0])
    // Rounded corner: outside the circle, where a box would be filled.
    expect(at(14, 14)).toBe(0)
    const corner = [at(15, 16), at(16, 15)]
    expect(corner[0]).toBe(corner[1])
    expect(corner[0]).toBeGreaterThan(0)
    expect(corner[0]).toBeLessThan(255)
  })

  it('fills a small hole whole, so no dark speck is left in it, and leaves a large hole open', () => {
    const ring = (inner: number): Paint => (x, y) => (inBox(x, y, 10, 5, 90, 55) && !inBox(x, y, 50 - inner, 30 - Math.min(inner, 20), 50 + inner, 30 + Math.min(inner, 20)) ? NAVY : null)
    for (const radius of [6.6, 8, 10, 12.5]) {
      const small = outline((x, y) => (inBox(x, y, 10, 5, 90, 55) && Math.hypot(x - 50, y - 30) > radius ? NAVY : null))!
      for (let y = 15; y < 45; y += 1) for (let x = 35; x < 65; x += 1) expect(small(x, y)).toBe(255)
    }
    expect(outline(ring(32))!(50, 30)).toBe(0)
  })

  it('leaves near-white ink bare, and never fills a hole behind it', () => {
    const half = outline(bar(WHITE, 30, NAVY))!
    expect([half(17, 30), half(30, 17)]).toEqual([0, 0])
    expect([half(82, 30), half(70, 17)]).toEqual([255, 255])
    // A white dot inside a navy ring.
    const target = outline((x, y) => (inBox(x, y, 48, 28, 52, 32) ? WHITE : inBox(x, y, 30, 10, 70, 50) && !inBox(x, y, 38, 18, 62, 42) ? NAVY : null))!
    expect(target(46, 30)).toBe(0)
  })

  it('goes round every colour, unless most of the logo already reads on the card and not on white', () => {
    const mostlyDark = outline(bar(ORANGE, 23, NAVY))!
    expect(mostlyDark(17, 30)).toBe(255)
    const mostlySilver = outline(bar(SILVER, 40, NAVY))!
    expect([mostlySilver(17, 30), mostlySilver(82, 30)]).toEqual([0, 255])
  })
})

it('does not start ffmpeg for a JPEG or a light card, and shrinks a large logo before premultiplying it', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  expect(await writeLogoOutline('/no/such/ffmpeg', '/tmp/logo.jpg', 'scale', '#000000', '/tmp/outline.pam')).toBe(false)
  expect(await writeLogoOutline('/no/such/ffmpeg', '/tmp/logo.png', 'scale', '#f5f0e6', '/tmp/outline.pam')).toBe(false)
  expect(warn).not.toHaveBeenCalled()
  warn.mockRestore()
  expect(cleanEdgeScale('FIT')).toMatch(/^scale=w='min\(iw,\d+\)':h='min\(ih,\d+\)':force_original_aspect_ratio=decrease,format=gbrap,premultiply=inplace=1,FIT,/)
})

const binary = ffmpegBinaryPath()
describe.runIf(binary)('with the real ffmpeg', () => {
  let dir: string
  beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), 'ad-logo-outline-')) })
  afterAll(async () => { await rm(dir, { recursive: true, force: true }) })
  const FIT = 'scale=w=440:h=200:force_original_aspect_ratio=decrease'
  const A47 = join(process.cwd(), 'public/a47-logo.png')

  it('draws one for the A47 logo, none for its white and flat copies, and never throws on a bad file', async () => {
    const made = (logo: string, ffmpeg = binary!) => writeLogoOutline(ffmpeg, logo, FIT, '#000000', join(dir, 'outline.pam'))
    expect(await made(A47)).toBe(true)
    expect((await readFile(join(dir, 'outline.pam'))).subarray(0, 40).toString('latin1')).toMatch(/^P7\nWIDTH 472\nHEIGHT 125\n/)

    const large = join(dir, 'large.png')
    await writeFile(large, await sharp(A47).resize(3500).png().toBuffer())
    expect(await made(large)).toBe(true)
    expect((await readFile(join(dir, 'outline.pam'))).subarray(0, 40).toString('latin1')).toMatch(/^P7\nWIDTH 472\nHEIGHT 125\n/)

    const white = join(dir, 'white.png')
    await writeFile(white, await sharp(A47).ensureAlpha().linear([0, 0, 0, 1], [255, 255, 255, 0]).png().toBuffer())
    expect(await made(white)).toBe(false)
    const flat = join(dir, 'flat.png')
    await writeFile(flat, await sharp(A47).flatten({ background: '#ffffff' }).png().toBuffer())
    expect(await made(flat)).toBe(false)

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const broken = join(dir, 'broken.png')
    await writeFile(broken, 'not a picture')
    expect(await made(broken)).toBe(false)
    expect(await made(A47, '/no/such/ffmpeg')).toBe(false)
    expect(await writeLogoOutline(binary!, A47, FIT, '#000000', join(dir, 'missing', 'outline.pam'))).toBe(false)
    expect(warn).toHaveBeenCalledTimes(3)
    warn.mockRestore()
  })

  it('burns it behind the A47 logo, on the end card only, with no box', async () => {
    const { execFileSync } = await import('node:child_process')
    const source = join(dir, 'in.mp4')
    const out = join(dir, 'out.mp4')
    execFileSync(binary!, ['-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=180x320:d=1:r=10', '-pix_fmt', 'yuv420p', source])
    const look = captionLookFromBrand({ roles: null, font: null, logo: await readFile(A47), handle: null })
    const beats = [{ role: 'cta', startSec: 0, endSec: 1, text: 'Shop now.' }]
    await renderCaptionedClip(binary!, dir, source, out, { status: 'burning', beats }, async () => look)
    const frame = (at: string) => execFileSync(binary!, ['-v', 'error', '-ss', at, '-i', out, '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1'])
    // The stem of the "M" starts at x 502: its outline is left of it, the card left of that.
    const spot = async (png: Buffer, left: number) => [...await sharp(png).extract({ left, top: 530, width: 1, height: 1 }).removeAlpha().raw().toBuffer()]
    const card = frame('2')
    expect(Math.min(...await spot(card, 499))).toBeGreaterThan(230)
    expect(Math.max(...await spot(card, 506))).toBeLessThan(80)
    expect(Math.max(...await spot(card, 489))).toBeLessThan(30)
    expect(Math.max(...await spot(frame('0.5'), 499))).toBeLessThan(20)
  }, 60_000)
})
