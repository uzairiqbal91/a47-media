/** ENG-2322 — a dark logo on a dark ad end card sits on a white plate; every other logo is as before. */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { captionLookFromBrand } from '@/lib/ads/ad-caption-look'
import { LOGO_INK_SHARE, LOGO_MIN_CONTRAST, logoInkForPlate, measureLogoForPlate } from '@/lib/ads/ad-logo-plate'
import { buildCaptionAss, planEndCard, renderCaptionedClip } from '@/lib/ads/burn-ad-captions'
import { ffmpegBinaryPath } from '@/lib/clip-reel/compose-seventy-thirty'
import { LOGO_PLATE_LOW_INK_SHARE, LOGO_PLATE_MIN_CONTRAST } from '@/lib/content/carousel-satori-compositor'

type Rgb = [number, number, number]
const NAVY: Rgb = [18, 18, 44]
const RED: Rgb = [255, 63, 85]
const WHITE: Rgb = [255, 255, 255]
const ORANGE: Rgb = [247, 166, 0]
const SILVER: Rgb = [176, 176, 176]
const GOOGLE_BLUE: Rgb = [66, 133, 244]

/** 100×40, transparent, with a 50×20 block of ink at (25, 10): column by column in the shares given. */
function logo(parts: [Rgb, number][], { opaque }: { opaque?: Rgb } = {}): Uint8Array {
  const rgba = new Uint8Array(100 * 40 * 4)
  if (opaque) for (let i = 0; i < rgba.length; i += 4) rgba.set([...opaque, 255], i)
  const columns = parts.flatMap(([colour, count]) => Array.from({ length: count }, () => colour))
  expect(columns).toHaveLength(50)
  for (let y = 10; y < 30; y += 1) columns.forEach((colour, x) => rgba.set([...colour, 255], (y * 100 + 25 + x) * 4))
  return rgba
}
const plate = (rgba: Uint8Array, ground = '#000000') => logoInkForPlate(rgba, 100, 40, ground)

describe('logoInkForPlate', () => {
  it('asks for the plate around the ink of a dark logo, and of a two-tone logo with a dark half', () => {
    const ink = { logoWidth: 100, logoHeight: 40, x: 25, y: 10, width: 50, height: 20 }
    expect(plate(logo([[NAVY, 50]]))).toEqual(ink)
    expect(plate(logo([[RED, 20], [NAVY, 30]]))).toEqual(ink)
    expect(plate(logo([[ORANGE, 20], [NAVY, 30]]))).toEqual(ink)
    expect(plate(logo([[RED, 20], [NAVY, 30]]), '#254b48')).toEqual(ink)
  })

  it('leaves light and bright logos, and a small dark detail, as they are', () => {
    expect(plate(logo([[WHITE, 50]]))).toBeNull()
    expect(plate(logo([[RED, 50]]))).toBeNull()
    expect(plate(logo([[ORANGE, 40], [NAVY, 10]]))).toBeNull()
    // Google's blue is under 3:1 on a dark green card, and it is not a dark colour.
    expect(plate(logo([[GOOGLE_BLUE, 50]]), '#254b48')).toBeNull()
  })

  it('leaves opaque artwork, a light card and a logo the white plate would hide', () => {
    expect(plate(logo([[NAVY, 50]], { opaque: WHITE }))).toBeNull()
    expect(plate(logo([[NAVY, 50]], { opaque: NAVY }))).toBeNull()
    expect(plate(logo([[NAVY, 50]]), '#f5f0e6')).toBeNull()
    expect(plate(logo([[WHITE, 25], [NAVY, 25]]))).toBeNull()
    expect(plate(new Uint8Array(100 * 40 * 4))).toBeNull()
    expect(plate(logo([[NAVY, 50]]), 'not a colour')).toBeNull()
  })

  it('leaves a logo more of which reads on the card than would on the plate', () => {
    expect(plate(logo([[SILVER, 37], [NAVY, 13]]))).toBeNull()
    expect(plate(logo([[ORANGE, 35], [NAVY, 15]]))).toBeNull()
  })

  it('leaves a round badge that carries its own light lettering, and plates a solid dark mark', () => {
    const size = 100
    const disc = (inside: (x: number, y: number) => Rgb | null) => {
      const rgba = new Uint8Array(size * size * 4)
      for (let y = 0; y < size; y += 1) {
        for (let x = 0; x < size; x += 1) {
          const colour = Math.hypot(x - 49.5, y - 49.5) <= 49 ? inside(x, y) : null
          if (colour) rgba.set([...colour, 255], (y * size + x) * 4)
        }
      }
      return logoInkForPlate(rgba, size, size, '#000000')
    }
    const lettering = (x: number, y: number) => x >= 30 && x < 70 && y >= 40 && y < 60
    expect(disc((x, y) => (lettering(x, y) ? WHITE : NAVY))).toBeNull()
    expect(disc(() => NAVY)).not.toBeNull()
    // Lettering cut out of the disc has nothing behind it, so the plate shows through it.
    expect(disc((x, y) => (lettering(x, y) ? null : NAVY))).not.toBeNull()
    // Half red, half navy, with no lettering: the navy half still needs the plate.
    expect(disc((x) => (x < 50 ? RED : NAVY))).not.toBeNull()
  })

  it('uses the carousel shares', () => {
    expect([LOGO_MIN_CONTRAST, LOGO_INK_SHARE]).toEqual([LOGO_PLATE_MIN_CONTRAST, LOGO_PLATE_LOW_INK_SHARE])
  })
})

const beats = [{ role: 'cta', startSec: 0, endSec: 1, text: 'Shop now.' }]

it('the end card script draws the plate under the logo only when it is asked for', () => {
  const look = captionLookFromBrand({ roles: null, font: null, logo: Buffer.from([0x89, 0x50, 0x4e, 0x47]), handle: null })
  const card = planEndCard({ beats }, look, 6)!
  expect(buildCaptionAss(beats, look, card)).not.toContain('EndPlate')
  const script = buildCaptionAss(beats, look, { ...card, logoPlate: { logoWidth: 440, logoHeight: 100, x: 20, y: 10, width: 400, height: 80 } })
  expect(script).toContain('Style: EndPlate,Inter,10,&H00FFFFFF,')
  // The ink is at 340..740 by 480..560; the plate is 40 px wider and 32 px taller on every side.
  expect(script).toMatch(/Dialogue: 1,0:00:06\.00,[^,]+,EndPlate,.*\\p1\}m 324 448 l 756 448 b .* 780 472 l 780 568 b .* 756 592 l 324 592 b .* 300 568 l 300 472 b/)
})

const binary = ffmpegBinaryPath()
describe.runIf(binary)('with the real ffmpeg', () => {
  let dir: string
  beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), 'ad-logo-plate-')) })
  afterAll(async () => { await rm(dir, { recursive: true, force: true }) })
  const FIT = 'scale=w=440:h=200:force_original_aspect_ratio=decrease'

  it('measures the A47 logo as two-tone, its white copy as light, and never throws on a bad file', async () => {
    const a47 = join(process.cwd(), 'public/a47-logo.png')
    expect(await measureLogoForPlate(binary!, a47, FIT, '#000000')).toMatchObject({ logoWidth: 440, logoHeight: 93 })

    const white = join(dir, 'white.png')
    await writeFile(white, await sharp(a47).ensureAlpha().linear([0, 0, 0, 1], [255, 255, 255, 0]).png().toBuffer())
    expect(await measureLogoForPlate(binary!, white, FIT, '#000000')).toBeNull()
    const flat = join(dir, 'flat.png')
    await writeFile(flat, await sharp(a47).flatten({ background: '#ffffff' }).png().toBuffer())
    expect(await measureLogoForPlate(binary!, flat, FIT, '#000000')).toBeNull()

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const broken = join(dir, 'broken.png')
    await writeFile(broken, 'not a picture')
    expect(await measureLogoForPlate(binary!, broken, FIT, '#000000')).toBeNull()
    expect(await measureLogoForPlate('/no/such/ffmpeg', a47, FIT, '#000000')).toBeNull()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('burns the plate behind the A47 logo, on the end card only', async () => {
    const { execFileSync } = await import('node:child_process')
    const source = join(dir, 'in.mp4')
    const out = join(dir, 'out.mp4')
    execFileSync(binary!, ['-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=180x320:d=1:r=10', '-pix_fmt', 'yuv420p', source])
    const logoBytes = await readFile(join(process.cwd(), 'public/a47-logo.png'))
    const look = captionLookFromBrand({ roles: null, font: null, logo: logoBytes, handle: null })
    await renderCaptionedClip(binary!, dir, source, out, { status: 'burning', beats }, async () => look)
    const frame = (at: string) => execFileSync(binary!, ['-v', 'error', '-ss', at, '-i', out, '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1'])
    // Inside the plate, left of the "A".
    const spot = async (png: Buffer) => [...await sharp(png).extract({ left: 315, top: 515, width: 1, height: 1 }).removeAlpha().raw().toBuffer()]
    expect(Math.min(...await spot(frame('2')))).toBeGreaterThan(245)
    expect(Math.max(...await spot(frame('0.5')))).toBeLessThan(20)
  }, 60_000)
})
