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

  it('swaps a guess whose letters are a different shape from the lettering', () => {
    // The words are set in a condensed face and the model offers a normal-width one: a miss of a
    // fifth or more, which no amount of closing the letter gaps can cover. Only then is the whole
    // font catalogue searched; a guess that misses by a few percent is kept (see the test below).
    const lines = headline.map((text) => lettering('Oswald', 600, text, 90))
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

  it('keeps a guess a few percent wider than the lettering, and still fills the panel', () => {
    // ENG-822: letter widths cannot name a font — measured against a real slide, a handwriting face
    // matched a bold sans headline's lines to within one percent, because a narrow font at a larger
    // size draws the same width as a normal font at the right size. So a few percent is not evidence
    // of a different font, and the name the model read off the picture stands. The letter gaps pay
    // for the difference instead, which is what keeps the text filling its panel (ENG-802).
    const panel = ['Your pay dropped.', 'Your contract still', 'says otherwise.']
    const lines = panel.map((text) => lettering('Outfit', 700, text, 105))
    const choice = chooseSeedreamCanvaFont({ family: 'Inter', weight: 700, lines })!
    expect(choice.fontFamily).toBe('Inter')
    expect(choice.fitSize(lines, choice.trackingEm(lines, choice.measuredSize(lines)))).toBeGreaterThan(100)

    const kept = chooseSeedreamCanvaFont({ family: 'Inter', weight: 700, lines: panel.map((text) => lettering('Inter', 700, text, 105)) })!
    expect(kept.fontFamily).toBe('Inter')
  })

  it('keeps the measured letter height and takes the width out of the letter gaps', () => {
    // ENG-802: no Canva font sets the same words to the same width as the picture, and paying for
    // that in size is what left text sitting small in its panel. The gaps pay for it instead.
    const wide = ['GB Bond\'s Public', 'Portion Drew', '8.22x Demand']
      .map((text) => lettering('Outfit', 800, text, 100))
      .map((line) => ({ ...line, inkWidthPx: line.inkWidthPx * 0.96 }))
    const choice = chooseSeedreamCanvaFont({ family: 'Outfit', weight: 800, lines: wide })!
    const size = choice.measuredSize(wide)
    const tracking = choice.trackingEm(wide, size)
    expect(choice.fitSize(wide, tracking)).toBeCloseTo(size, 0)
    expect(choice.fitSize(wide, tracking)).toBeGreaterThanOrEqual(choice.fitSize(wide))
    // With that spacing the line still covers the same width as in the picture, so it cannot wrap.
    const line = wide[1]
    const gaps = [...line.text].length - 1
    const drawn = seedreamCanvaTextWidthPx(choice.fontFamily, choice.fontWeight, line.text, size)!
    expect((drawn + tracking * size * gaps) / line.inkWidthPx).toBeCloseTo(1, 1)
  })

  it('still sets the text smaller when spacing alone cannot match very tight lettering', () => {
    const tight = ['ZAHID HAMIDI', 'BERI DUA PILIHAN']
      .map((text) => lettering('Inter', 700, text, 100))
      .map((line) => ({ ...line, inkWidthPx: line.inkWidthPx * 0.5 }))
    const choice = chooseSeedreamCanvaFont({ family: 'Inter', weight: 700, lines: tight })!
    const size = choice.measuredSize(tight)
    const tracking = choice.trackingEm(tight, size)
    expect(tracking).toBeGreaterThanOrEqual(-0.05)
    const fitted = choice.fitSize(tight, tracking)
    expect(fitted).toBeLessThan(size)
    // Whatever the spacing could not take, the size did: each line still covers about the width it
    // has in the picture, rather than running far past it and wrapping in Canva.
    for (const line of tight) {
      const gaps = [...line.text].length - 1
      const drawn = seedreamCanvaTextWidthPx(choice.fontFamily, choice.fontWeight, line.text, fitted)!
      expect((drawn + tracking * fitted * gaps) / line.inkWidthPx).toBeLessThan(1.02)
    }
  })

  it('returns null when there is nothing to measure', () => {
    expect(chooseSeedreamCanvaFont({ family: 'Inter', weight: 400, lines: [] })).toBeNull()
  })

  it('keeps the style the model read: marker lettering stays handwritten, a serif stays a serif', () => {
    const marker = ['WHAT A', 'SALARY CUT'].map((text) => lettering('Permanent Marker', 400, text, 90))
    const hand = chooseSeedreamCanvaFont({ family: 'Permanent Marker', weight: 400, lines: marker })!
    expect(['Permanent Marker', 'Caveat', 'Patrick Hand', 'Shadows Into Light', 'Architects Daughter', 'Kalam'])
      .toContain(hand.fontFamily)
    expect(hand.fitSize(marker)).toBeGreaterThan(50)

    const serifLines = ['What', 'actually is', 'LEAP Market'].map((text) => lettering('Lora', 600, text, 110))
    const serif = chooseSeedreamCanvaFont({ family: 'Playfair Display', weight: 600, lines: serifLines })!
    expect(['Playfair Display', 'Lora', 'Merriweather', 'DM Serif Display']).toContain(serif.fontFamily)
  })
})
