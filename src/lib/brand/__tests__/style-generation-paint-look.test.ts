// @vitest-environment node
/**
 * ENG-1569 — the painter is told what the example looks like, in the brand's colours and fonts,
 * and never sees the example's words.
 */
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import { blankExamplePng, measureExamplePage, placeholderShade } from '@/lib/brand/style-generation-logo'
import { brandColourFor, describeExample, paintColours, slidePaintPrompt, toneOf } from '@/lib/brand/style-generation-plan'
import { DEFAULT_CAROUSEL_LOGO_BOX } from '@/lib/content/carousel-safe-areas'

const brand = {
  colours: ['#ffffff', '#0b1f3a', '#2f6bff', '#000000'],
  palette: { background: '#ffffff', foreground: '#0b1f3a', accent: '#2f6bff' },
}
// Rest of World: a magenta cover, black inside pages, a magenta end.
const example = ['#c4168d', '#000000', '#000000', '#c4168d']

describe('the example\'s colours, worn by the brand', () => {
  it('maps each example colour to the brand colour that plays its part', () => {
    expect(toneOf('#c4168d')).toBe('strong')
    expect(toneOf('#b90582')).toBe('strong')
    expect(toneOf('#0b1f3a')).toBe('dark')
    expect(toneOf('#000000')).toBe('dark')
    expect(toneOf('#fafafa')).toBe('light')
    expect(brandColourFor('#c4168d', brand)).toBe('#2f6bff')
    expect(brandColourFor('#000000', brand)).toBe('#000000')
    expect(brandColourFor('#fafafa', brand)).toBe('#ffffff')
  })

  it('A wears the example\'s pattern, C only on its cover, E the brand palette', () => {
    expect(paintColours({ letter: 'A', role: 'cover', exampleBackgrounds: example, brand })).toMatchObject({ background: '#2f6bff', text: '#ffffff' })
    expect(paintColours({ letter: 'A', role: 'middle', exampleBackgrounds: example, brand })).toMatchObject({ background: '#000000', text: '#ffffff' })
    expect(paintColours({ letter: 'C', role: 'cover', exampleBackgrounds: example, brand }).background).toBe('#2f6bff')
    expect(paintColours({ letter: 'C', role: 'middle', exampleBackgrounds: example, brand }).background).toBe('#ffffff')
    expect(paintColours({ letter: 'E', role: 'cover', exampleBackgrounds: example, brand })).toEqual({ background: '#ffffff', text: '#0b1f3a', accent: '#2f6bff' })
    expect(paintColours({ letter: 'A', role: 'cover', exampleBackgrounds: [], brand }).background).toBe('#ffffff')
    const dark = { colours: ['#000000', '#101828', '#1d2b4f'], palette: { background: '#000000', foreground: '#101828', accent: '#1d2b4f' } }
    expect(paintColours({ letter: 'A', role: 'middle', exampleBackgrounds: example, brand: dark }).text).toBe('#ffffff')
  })

  it('describes the example from what was measured', () => {
    expect(describeExample({ backgrounds: example, solid: [true, true, true, true] }))
      .toBe('flat, solid-colour pages with type set straight on the colour, a strong-colour cover, dark inside pages')
    expect(describeExample({ backgrounds: [], solid: [] })).toBe('the example')
  })

  it('puts the slide\'s colours and the brand\'s fonts in the prompt', () => {
    const prompt = slidePaintPrompt({
      letter: 'A',
      plannedLine: 'Five steps to an emergency fund',
      layoutNotes: [],
      referenceMood: 'flat, solid-colour pages',
      brandLook: 'clean',
      palette: brand.palette,
      colours: { background: '#2f6bff', text: '#ffffff', accent: '#0b1f3a' },
      fonts: { heading: 'Bebas Neue', body: 'Montserrat' },
      logoBox: DEFAULT_CAROUSEL_LOGO_BOX,
      sameSeries: false,
      greyReference: false,
    })
    expect(prompt).toContain('background #2f6bff, text #ffffff')
    expect(prompt).toContain('Bebas Neue')
    expect(prompt).toContain('plain bars')
    expect(prompt).toContain('Never blur a photo')
    expect(prompt).toContain('no box, no frame')
  })
})

describe('the example as the painter sees it', () => {
  it('measures a flat page colour and covers the words in it', async () => {
    const page = await sharp({ create: { width: 300, height: 400, channels: 3, background: '#c4168d' } })
      .composite([{ input: { create: { width: 120, height: 40, channels: 3, background: '#ffffff' } }, left: 30, top: 30 }])
      .png().toBuffer()
    const measured = await measureExamplePage(page)
    expect(measured.solid).toBe(true)
    expect(measured.background).toBe('#c4168d')
    const blank = await blankExamplePng(page, [{ role: 'headline', box: { x: 0.1, y: 0.075, width: 0.4, height: 0.1 } }], measured.background)
    const { data } = await sharp(blank).extract({ left: 60, top: 40, width: 1, height: 1 }).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    // The white word block is now a bar a shade off the page colour; a panel is left alone.
    expect(`#${[...data].map((v) => v.toString(16).padStart(2, '0')).join('')}`).toBe(placeholderShade('#c4168d'))
  })
})
