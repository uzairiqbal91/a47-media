// @vitest-environment node
/**
 * ENG-1569 — the painter is told what the example looks like, in the brand's colours and fonts,
 * and never sees the example's words.
 */
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import { blankExamplePng, measureExamplePage, placeholderShade } from '@/lib/brand/style-generation-logo'
import { brandColourFor, describeExample, NO_PHOTO_NOTE, paintColours, slidePaintPrompt, toneOf } from '@/lib/brand/style-generation-plan'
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

  it('A wears the example\'s own colours, B its page with the brand\'s words, C its pattern on the cover, D and E the brand (ENG-1760)', () => {
    const measured = { text: '#ffffff', accent: '#ffd400' }
    expect(paintColours({ letter: 'A', role: 'cover', exampleBackgrounds: example, exampleColours: measured, brand })).toEqual({ background: '#c4168d', text: '#ffffff', accent: '#ffd400', from: 'example' })
    expect(paintColours({ letter: 'A', role: 'middle', exampleBackgrounds: example, exampleColours: measured, brand })).toEqual({ background: '#000000', text: '#ffffff', accent: '#ffd400', from: 'example' })
    expect(paintColours({ letter: 'B', role: 'cover', exampleBackgrounds: example, exampleColours: measured, brand })).toMatchObject({ background: '#c4168d', accent: '#2f6bff', from: 'example_page' })
    expect(paintColours({ letter: 'C', role: 'cover', exampleBackgrounds: example, exampleColours: measured, brand })).toMatchObject({ background: '#2f6bff', text: '#ffffff' })
    expect(paintColours({ letter: 'C', role: 'middle', exampleBackgrounds: example, brand }).background).toBe('#ffffff')
    expect(paintColours({ letter: 'D', role: 'cover', exampleBackgrounds: example, exampleColours: measured, brand })).toEqual({ background: '#ffffff', text: '#0b1f3a', accent: '#2f6bff' })
    expect(paintColours({ letter: 'E', role: 'cover', exampleBackgrounds: example, brand })).toEqual({ background: '#ffffff', text: '#0b1f3a', accent: '#2f6bff' })
    expect(paintColours({ letter: 'A', role: 'cover', exampleBackgrounds: [], brand }).background).toBe('#ffffff')
  })

  it('a cover in greys stays in one colour at A, and gets the brand\'s highlight at B', () => {
    const greys = { text: '#151515', accent: null }
    expect(paintColours({ letter: 'A', role: 'cover', exampleBackgrounds: ['#e8e8e8'], exampleColours: greys, brand })).toEqual({ background: '#e8e8e8', text: '#151515', accent: '#151515', from: 'example' })
    expect(paintColours({ letter: 'B', role: 'cover', exampleBackgrounds: ['#e8e8e8'], exampleColours: greys, brand })).toEqual({ background: '#e8e8e8', text: '#0b1f3a', accent: '#2f6bff', from: 'example_page' })
  })

  it('a photo page, or a round planned before the spread, keeps A and B on the pattern in brand colours', () => {
    const measured = { text: '#ffffff', accent: '#ffd400' }
    expect(paintColours({ letter: 'A', role: 'cover', exampleBackgrounds: example, exampleSolid: [false, true], exampleColours: measured, brand })).toMatchObject({ background: '#2f6bff', text: '#ffffff' })
    expect(paintColours({ letter: 'A', role: 'cover', exampleBackgrounds: example, exampleSolid: [false, true], exampleColours: measured, brand }).from).toBeUndefined()
    expect(paintColours({ letter: 'A', role: 'middle', exampleBackgrounds: example, brand })).toMatchObject({ background: '#000000', text: '#ffffff' })
    const dark = { colours: ['#000000', '#101828', '#1d2b4f'], palette: { background: '#000000', foreground: '#101828', accent: '#1d2b4f' } }
    expect(paintColours({ letter: 'A', role: 'middle', exampleBackgrounds: example, brand: dark }).text).toBe('#ffffff')
  })

  it('never paints the example\'s words in a colour that does not read on the page', () => {
    expect(paintColours({ letter: 'A', role: 'cover', exampleBackgrounds: ['#f2f2f2', '#111111'], exampleColours: { text: '#151515' }, brand }).text).toBe('#151515')
    expect(paintColours({ letter: 'A', role: 'middle', exampleBackgrounds: ['#f2f2f2', '#111111'], exampleColours: { text: '#151515' }, brand }).text).toBe('#ffffff')
  })

  it('tells the painter whose colours it is given', () => {
    const base = { plannedLine: 'Gold hits a record', layoutNotes: [], referenceMood: 'x', brandLook: 'y', palette: brand.palette, logoBox: DEFAULT_CAROUSEL_LOGO_BOX, sameSeries: false, greyReference: false }
    expect(slidePaintPrompt({ ...base, letter: 'A', colours: { background: '#e8e8e8', text: '#151515', accent: '#151515', from: 'example' } })).toContain("These are the example's own colours")
    expect(slidePaintPrompt({ ...base, letter: 'B', colours: { background: '#e8e8e8', text: '#0b1f3a', accent: '#2f6bff', from: 'example_page' } })).toContain("the words and highlight are the brand's")
    const mapped = slidePaintPrompt({ ...base, letter: 'A', colours: { background: '#2f6bff', text: '#ffffff', accent: '#000000' } })
    expect(mapped).toContain("These are the brand's colours")
    expect(mapped).toContain('Do not copy its colours')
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

  it('ENG-1777: a story with no photo tells the painter to use a colour block, never a made-up photo', () => {
    const base = { letter: 'A' as const, plannedLine: 'Gold hits a record', layoutNotes: [], referenceMood: 'x', brandLook: 'y', palette: brand.palette, logoBox: DEFAULT_CAROUSEL_LOGO_BOX, greyReference: false }
    for (const sameSeries of [false, true]) {
      const prompt = slidePaintPrompt({ ...base, sameSeries, hasPhoto: false })
      expect(prompt).toContain(NO_PHOTO_NOTE)
      expect(prompt).not.toContain("story's photo")
    }
    expect(slidePaintPrompt({ ...base, sameSeries: false, greyReference: true, hasPhoto: false })).toContain(NO_PHOTO_NOTE)
    const withPhoto = slidePaintPrompt({ ...base, sameSeries: true, hasPhoto: true })
    expect(withPhoto).not.toContain(NO_PHOTO_NOTE)
    expect(withPhoto).toContain("Keep the story's photo sharp")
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
