import { describe, expect, it } from 'vitest'
import {
  chooseSeedreamCanvaFont,
  seedreamCanvaFontHeights,
  seedreamCanvaTextWidthPx,
  type SeedreamCanvaFontLine,
} from './seedream-canva-fonts'

/** How a line set in `family` at `sizePx` measures in the picture. */
function lettering(family: string, weight: number, text: string, sizePx: number): SeedreamCanvaFontLine {
  const heights = seedreamCanvaFontHeights(family, weight)!
  return {
    text,
    inkWidthPx: seedreamCanvaTextWidthPx(family, weight, text, sizePx)!,
    sizePx,
    ascentPx: heights.capHeightEm * sizePx,
  }
}

describe('chooseSeedreamCanvaFont', () => {
  const headline = ['ZAHID HAMIDI', 'BERI DUA PILIHAN', 'KEPADA RAKAN KOALISI']

  it('keeps the model font when the lettering widths match it', () => {
    const lines = headline.map((text) => lettering('Inter', 700, text, 90))
    const choice = chooseSeedreamCanvaFont({ family: 'Inter', weight: 700, lines })!
    expect([choice.fontFamily, choice.fontWeight]).toEqual(['Inter', 700])
    expect(choice.fitSize(lines)).toBeCloseTo(90, 0)
  })

  it('swaps a guess that runs wider than the lettering for a font that matches it', () => {
    const lines = headline.map((text) => lettering('Manrope', 800, text, 90))
    const choice = chooseSeedreamCanvaFont({ family: 'Montserrat', weight: 900, lines })!
    expect(choice.fontFamily).not.toBe('Montserrat')
    for (const line of lines) {
      const size = choice.fitSize([line])
      expect(seedreamCanvaTextWidthPx(choice.fontFamily, choice.fontWeight, line.text, size)!).toBeLessThanOrEqual(line.inkWidthPx + 0.5)
    }
  })

  it('keeps the model font for lines without a measured ascent and only shrinks it to fit', () => {
    const line = { text: 'ocean waves over', inkWidthPx: 200, sizePx: 40 }
    const choice = chooseSeedreamCanvaFont({ family: 'Poppins', weight: 500, lines: [line] })!
    expect([choice.fontFamily, choice.fontWeight]).toEqual(['Poppins', 500])
    const size = choice.fitSize([line])
    expect(size).toBeLessThan(40)
    expect(seedreamCanvaTextWidthPx('Poppins', 500, line.text, size)!).toBeCloseTo(200, 0)
  })

  it('returns null when there is nothing to measure', () => {
    expect(chooseSeedreamCanvaFont({ family: 'Inter', weight: 400, lines: [] })).toBeNull()
  })
})
