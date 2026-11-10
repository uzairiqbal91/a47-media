import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import { readFormatIntent, resolveLogoEverySlide, textAsksForLogoOnEverySlide } from '@/lib/content/format-intent'
import { withLogoOnEverySlide, withOperatorLogoStamped, type CarouselReferenceManifest } from '@/lib/content/carousel-reference-manifest'
import { DEFAULT_CAROUSEL_LOGO_BOX } from '@/lib/content/carousel-safe-areas'
import { brandLogoOverlay, logoBackingPlate } from '@/lib/content/carousel-satori-compositor'

describe('ENG-979 follow-up — "the logo on every slide" is read from the operator\'s words', () => {
  it.each([
    'put this logo on every slide',
    'Put the logo on all slides please',
    'logo on all the slides',
    'our logo on each slide',
    'add the logo to all 5 slides',
    'Every slide should have our logo',
    'make a carousel about rates, with the logo on every single slide',
    'logo on each of the slides',
    'brand logo in the corner of all slides',
  ])('asks: %s', (text) => {
    expect(textAsksForLogoOnEverySlide(text)).toBe(true)
  })

  it.each([
    'use this logo on the slides',
    'put our logo on the cover',
    'every slide should be short. Use this logo.',
    'a 5-slide deck on all slides of the budget',
    'no logo',
    // Review r1 — negations and neighbouring clauses.
    "Don't put the logo on every slide",
    'no logo on every slide, just the cover',
    'Headline on every slide, logo only on the last',
    'Add a CTA to all slides and our logo on the cover',
    'each slide: one stat, no logo',
  ])('does not ask: %s', (text) => {
    expect(textAsksForLogoOnEverySlide(text)).toBe(false)
  })

  it('the explicit flag, or the words in the description or instructions; nothing otherwise', () => {
    expect(resolveLogoEverySlide({ flag: true })).toBe(true)
    expect(resolveLogoEverySlide({ flag: undefined, description: 'a deck with the logo on every slide' })).toBe(true)
    expect(resolveLogoEverySlide({ flag: undefined, instructions: 'logo on all slides' })).toBe(true)
    // Review r1 — the model's explicit false overrules the words.
    expect(resolveLogoEverySlide({ flag: false, instructions: 'logo on all slides' })).toBeUndefined()
    expect(resolveLogoEverySlide({ flag: 'yes', description: 'a deck with our logo' })).toBeUndefined()
  })

  it('the intent keeps it on a carousel only', () => {
    expect(readFormatIntent({ format_intent: { modality: 'carousel', description: 'deck', logoEverySlide: true } })?.logoEverySlide).toBe(true)
    expect(readFormatIntent({ format_intent: { modality: 'image', description: 'one', logoEverySlide: true } })?.logoEverySlide).toBeUndefined()
    expect(readFormatIntent({ format_intent: { modality: 'carousel', description: 'deck', logoEverySlide: 'true' } })?.logoEverySlide).toBeUndefined()
  })
})

const MARK = { x: 0.06, y: 0.05, width: 0.2, height: 0.06 }
function deck(): CarouselReferenceManifest[] {
  return [
    { version: 1, slidePosition: 1, entries: [{ role: 'style', url: 'https://x.test/cover.png', position: 1 }, { role: 'logo', url: 'https://x.test/logo.png' }], logo: { placement: 'style_mark', box: MARK } },
    { version: 1, slidePosition: 2, entries: [{ role: 'style', url: 'https://x.test/middle.png', position: 2 }], logo: { placement: 'none' } },
    { version: 1, slidePosition: 3, entries: [{ role: 'style', url: 'https://x.test/middle.png', position: 2 }], logo: { placement: 'none' } },
  ]
}
const KIT = { brandMarkUrl: 'https://x.test/logo.png', logoPlacement: null }

describe('ENG-979 follow-up — slides whose style has no logo spot get a stamped corner logo, only when asked', () => {
  it('asked, brand-kit logo: the no-spot slides get a stamped corner; the cover keeps its painted mark', () => {
    const out = withLogoOnEverySlide(deck(), { ...KIT, logoEverySlide: true })
    expect(out[0]).toEqual(deck()[0])
    for (const slide of out.slice(1)) {
      expect(slide).toMatchObject({ logoStamped: true, everySlideCorner: true, logo: { placement: 'corner', box: DEFAULT_CAROUSEL_LOGO_BOX } })
      expect(slide.operatorLogo).toBeUndefined()
      expect(slide.entries.some((entry) => entry.role === 'logo')).toBe(false)
    }
  })

  it('asked, attached logo: every slide is stamped with the operator\'s file', () => {
    const theme = { ...KIT, operatorLogo: true, logoEverySlide: true }
    const out = withLogoOnEverySlide(withOperatorLogoStamped(deck(), theme), theme)
    expect(out.every((slide) => slide.logoStamped && slide.operatorLogo)).toBe(true)
    expect(out.map((slide) => slide.logo?.placement)).toEqual(['style_mark', 'corner', 'corner'])
  })

  it('not asked, no logo at all, or the brand\'s own placement (already every slide): unchanged', () => {
    expect(withLogoOnEverySlide(deck(), KIT)).toEqual(deck())
    expect(withLogoOnEverySlide(deck(), { brandMarkUrl: '', logoPlacement: null, logoEverySlide: true })).toEqual(deck())
    expect(withLogoOnEverySlide(deck(), { ...KIT, logoPlacement: { position: 'top_left', size: 'small' } as never, logoEverySlide: true })).toEqual(deck())
  })
})

/** A transparent two-colour wordmark: red left half, navy right half (the A47 Media file's colours). */
async function wordmark(width = 200, height = 40): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">`
    + `<rect x="0" y="5" width="${width * 0.3}" height="${height - 10}" fill="#FF3B5C"/>`
    + `<rect x="${width * 0.4}" y="5" width="${width * 0.6}" height="${height - 10}" fill="#12122E"/></svg>`
  return sharp(Buffer.from(svg)).png().toBuffer()
}
async function flat(color: string, width = 1080, height = 1350): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: color } }).png().toBuffer()
}

describe('ENG-979 follow-up / ENG-2011 — a logo that would not read where it lands gets a soft halo (never a box)', () => {
  const fitted = { left: 100, top: 100, width: 200, height: 40 }
  const canvas = { width: 1080, height: 1350 }

  it('navy-and-red wordmark on a black band: a white plate, padded, inside the canvas', async () => {
    const plate = await logoBackingPlate(await wordmark(), await flat('#000000'), fitted, canvas)
    expect(plate?.plate.color).toBe('#FFFFFF')
    expect(plate?.plate.low_ink_share).toBeGreaterThan(0.2)
    expect(plate).toMatchObject({ left: 92, top: 92 })
    const meta = await sharp(plate!.input).metadata()
    expect(meta).toMatchObject({ width: 216, height: 56 })
    expect(plate?.plate.style).toBe('shadow')
  })

  it('ENG-2011 — the halo follows the logo: its corners stay clear, no box', async () => {
    const plate = await logoBackingPlate(await wordmark(), await flat('#000000'), fitted, canvas)
    const { data, info } = await sharp(plate!.input).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const alphaAt = (x: number, y: number) => data[(y * info.width + x) * info.channels + 3]
    // A box filled the padding to its corners; the halo fades out before them.
    expect(alphaAt(0, 0)).toBeLessThan(40)
    expect(alphaAt(info.width - 1, info.height - 1)).toBeLessThan(40)
    // Right beside the logo's ink (1 px above the red bar, which starts 5 px into the 8 px-padded logo)
    // it is strong enough to lift it off the slide, and it fades out within a few pixels.
    expect(alphaAt(8 + 30, 8 + 5 - 1)).toBeGreaterThan(180)
    expect(alphaAt(8 + 30, 8 + 5 - 6)).toBeLessThan(20)
  })

  it('review r1 — a word just beside the logo: the halo stays tight (3 px) instead of clouding the word', async () => {
    const word = { x: 300 / 1080, y: 100 / 1350, width: 0.2, height: 0.03 }
    const plate = await logoBackingPlate(await wordmark(), await flat('#000000'), fitted, canvas, [word])
    expect(plate).toMatchObject({ left: 97, top: 97 })
  })

  it('the same wordmark on white reads: no plate', async () => {
    await expect(logoBackingPlate(await wordmark(), await flat('#FFFFFF'), fitted, canvas)).resolves.toBeNull()
  })

  it('a white logo on a light background: a dark halo', async () => {
    const white = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="40"><rect x="0" y="5" width="200" height="30" fill="#FFFFFF"/></svg>')).png().toBuffer()
    const plate = await logoBackingPlate(white, await flat('#F2F2F2'), fitted, canvas)
    expect(plate?.plate.color).toBe('#111111')
  })

  it('an opaque logo (its own background fills the box) never gets a halo', async () => {
    const opaque = await flat('#12122E', 200, 40)
    await expect(logoBackingPlate(opaque, await flat('#000000'), fitted, canvas)).resolves.toBeNull()
  })

  it('brandLogoOverlay plates only when handed the slide, and says so', async () => {
    const logo = await wordmark(700, 148)
    const base = { logo, width: 1080, height: 1350, detectedBox: { x: 0.06, y: 0.05, width: 0.3, height: 0.06 } }
    const without = await brandLogoOverlay(base)
    expect(without?.backingPlate).toBeUndefined()
    const onBlack = await brandLogoOverlay({ ...base, background: await flat('#000000') })
    expect(onBlack?.backingPlate?.color).toBe('#FFFFFF')
    expect((onBlack?.left as number) < (without?.left as number)).toBe(true)
    const onWhite = await brandLogoOverlay({ ...base, background: await flat('#FFFFFF') })
    expect(onWhite?.backingPlate).toBeUndefined()
  })
})
