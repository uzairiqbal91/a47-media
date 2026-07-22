// @vitest-environment node
/**
 * Layout + overlay tests for the native infographic renderer (on-brand-visual plan, U1/U2/U5).
 *
 * The `characterization` block pins the layout engine's CURRENT geometry (it was written before
 * the U1 fit-guard change and snapshot the pre-change output): any geometry drift shows up as a
 * snapshot diff to review, not a silent spacing regression. The `fit guards` block asserts the
 * U1 invariants — no rendered line may exceed its content rectangle, and unplaceable sections
 * surface in `droppedSections` instead of painting off-canvas.
 *
 * Overlay composite tests render real PNGs (sharp + next/og satori), which is why this file runs
 * in the node environment — jsdom breaks sharp's native input handling.
 */
import { describe, it, expect } from 'vitest'
import sharp from 'sharp'
import { computeInfographicLayout, deriveZoneColor, overlayInfographicText } from './infographic-image'
import {
  advanceUnits,
  ellipsizeToWidth,
  measureLineWidth,
  wrapAndClampLines,
  wrapTextToWidth,
} from './text-metrics'
import type { GraphicStructure } from '@/types/database'

/* ───────────────────────── fixtures ───────────────────────── */

function section(n: number, headline: string, body: string, visual = 'abstract shapes'): GraphicStructure['slides_or_sections'][number] {
  return {
    slide_number: n,
    section_name: `Section ${n}`,
    headline,
    visual_description: visual,
    body_text: body,
  }
}

const TYPICAL: GraphicStructure = {
  visual_hierarchy: {
    entry_point: 'top headline',
    primary_focal_point: 'centre motif',
    flow_direction: 'top to bottom',
  },
  slides_or_sections: [
    section(1, 'Malaysia Budget 2027: What Changes For You', 'The finance ministry tabled a RM420b budget focused on subsidies, wages and digital infrastructure.'),
    section(2, 'Subsidy retargeting', 'Fuel subsidies move to a two-tier system from January, saving an estimated RM4b a year.'),
    section(3, 'Minimum wage review', 'The monthly minimum wage rises to RM1,800 for firms with more than five staff.'),
    section(4, 'Digital push', 'A new RM2.1b fund backs AI adoption for mid-sized manufacturers over three years.'),
    section(5, 'What analysts say', 'Economists expect the measures to add 0.3 points to GDP growth in 2027.'),
  ],
  design_specs: { color_palette: ['#1a1a2e', '#e94560', '#ffffff'], typography: 'Montserrat', icon_style: 'flat' },
}

const DENSE: GraphicStructure = {
  ...TYPICAL,
  slides_or_sections: [
    ...TYPICAL.slides_or_sections,
    section(6, 'Healthcare allocation', 'Rural clinics get RM850m for equipment upgrades and mobile screening units across three states.'),
    section(7, 'Education funding', 'School maintenance budgets rise 12% with a focus on flood-resilient buildings in the east coast.'),
    section(8, 'Green incentives', 'Tax breaks for rooftop solar extend to 2030; a new EV charging grant targets small towns.'),
  ],
}

const LONG_HEADLINE: GraphicStructure = {
  ...TYPICAL,
  slides_or_sections: [
    section(
      1,
      'LIM GUAN ENG ANNOUNCES A COMPREHENSIVE NATIONWIDE INFRASTRUCTURE OVERHAUL SPANNING EVERY PENINSULAR STATE',
      'The works minister said the programme would be funded through a realignment of existing federal allocations rather than new borrowing.',
    ),
    section(2, 'Supercalifragilisticexpialidociousantidisestablishmentarianism', 'A single word far wider than any card, to prove the hard clamp ellipsizes rather than overflows.'),
    section(3, 'Short one', 'Brief body.'),
  ],
}

const RATIOS = [
  { label: '9:16', width: 2160, height: 3840 },
  { label: '1:1', width: 2160, height: 2160 },
  { label: '16:9', width: 3840, height: 2160 },
] as const

/* ─────────────────── characterization (pre-U1 geometry) ─────────────────── */

describe('characterization: current layout geometry is pinned', () => {
  for (const { label, width, height } of RATIOS) {
    it(`typical storyboard at ${label}`, () => {
      const layout = computeInfographicLayout({ graphicStructure: TYPICAL, width, height, credit: 'Berita KS' })
      expect({
        scale: layout.scale,
        titleLineCount: layout.titleTexts.length,
        cardCount: layout.cards.length,
        cards: layout.cards.map((c) => ({ x: c.x, y: c.y, w: c.w, h: c.h, lines: c.texts.length })),
        droppedSections: layout.droppedSections,
        scrimBottom: layout.scrimBottom,
      }).toMatchSnapshot()
    })
  }

  it('dense storyboard uses the scale-down ladder before dropping', () => {
    const layout = computeInfographicLayout({ graphicStructure: DENSE, width: 2160, height: 2160, credit: 'Berita KS' })
    expect({
      scale: layout.scale,
      cardCount: layout.cards.length,
      droppedSections: layout.droppedSections,
    }).toMatchSnapshot()
  })

  it('long-headline storyboard geometry', () => {
    const layout = computeInfographicLayout({ graphicStructure: LONG_HEADLINE, width: 2160, height: 3840, credit: 'Berita KS' })
    expect({
      titleLines: layout.titleTexts.map((t) => t.text),
      cardCount: layout.cards.length,
      droppedSections: layout.droppedSections,
    }).toMatchSnapshot()
  })
})

/* ─────────────────── U1 fit guards ─────────────────── */

describe('U1 fit guards: text never escapes its content rectangle', () => {
  // The overlay's horizontal budgets, mirrored from layoutAtScale. If the layout constants move,
  // these invariants must be recomputed — they exist to prove the rendered text CANNOT cross them.
  function budgets(width: number, height: number, scaleFactor: number) {
    const S = (Math.min(width, height) / 1080) * scaleFactor
    const PAD = 64 * S
    const CARD_PAD = 28 * S
    return { S, PAD, innerW: width - PAD * 2, cardInnerW: width - PAD * 2 - CARD_PAD * 2 }
  }

  const CASES = [
    { name: 'typical', structure: TYPICAL },
    { name: 'dense', structure: DENSE },
    { name: 'long headline + overlong word', structure: LONG_HEADLINE },
  ]

  for (const { name, structure } of CASES) {
    for (const { label, width, height } of RATIOS) {
      it(`${name} @ ${label}: every line measures inside its budget`, () => {
        const layout = computeInfographicLayout({ graphicStructure: structure, width, height, credit: 'Berita KS' })
        const { innerW, cardInnerW } = budgets(width, height, layout.scale / (Math.min(width, height) / 1080))

        for (const t of layout.titleTexts) {
          const weight = t.kind === 'title' ? 700 : 400
          expect(measureLineWidth(t.text, t.size, weight), `title line "${t.text.slice(0, 40)}…"`).toBeLessThanOrEqual(innerW + 1)
          expect(t.x + measureLineWidth(t.text, t.size, weight)).toBeLessThanOrEqual(width)
        }
        for (const card of layout.cards) {
          for (const t of card.texts) {
            const weight = t.kind === 'head' ? 700 : 400
            expect(measureLineWidth(t.text, t.size, weight), `card line "${t.text.slice(0, 40)}…"`).toBeLessThanOrEqual(cardInnerW + 1)
            // Right edge of the glyphs stays inside the card rect (not just inside the canvas).
            expect(t.x + measureLineWidth(t.text, t.size, weight)).toBeLessThanOrEqual(card.x + card.w)
          }
          // The card itself never paints past the canvas bottom.
          expect(card.y + card.h).toBeLessThanOrEqual(height)
        }
        if (layout.creditText) {
          expect(measureLineWidth(layout.creditText.text, layout.creditText.size, 700, 1.5)).toBeLessThanOrEqual(innerW + 1)
        }
      })
    }
  }

  it('more sections than fit drop into droppedSections rather than render off-canvas', () => {
    // 8 dense sections on a square canvas at base scale cannot all fit — the ladder shrinks first,
    // then the remainder drops. Either way: nothing overflows and the drop is REPORTED.
    const layout = computeInfographicLayout({ graphicStructure: DENSE, width: 1080, height: 1080, credit: 'X' })
    const placed = layout.cards.length
    expect(placed + layout.droppedSections.length).toBe(DENSE.slides_or_sections.length - 1)
    for (const card of layout.cards) {
      expect(card.y + card.h).toBeLessThanOrEqual(1080)
    }
  })

  it('a single word longer than the card width ellipsizes instead of overflowing', () => {
    const layout = computeInfographicLayout({ graphicStructure: LONG_HEADLINE, width: 2160, height: 3840 })
    const overlong = layout.cards.flatMap((c) => c.texts).find((t) => t.text.includes('…'))
    expect(overlong, 'the super-long word should be visibly ellipsized').toBeDefined()
    const { cardInnerW } = budgets(2160, 3840, layout.scale / 2)
    expect(measureLineWidth(overlong!.text, overlong!.size, 700)).toBeLessThanOrEqual(cardInnerW + 1)
  })

  it('a short-text storyboard is unchanged in structure (no spurious drops/ellipses)', () => {
    const layout = computeInfographicLayout({ graphicStructure: TYPICAL, width: 2160, height: 3840, credit: 'Berita KS' })
    expect(layout.droppedSections).toEqual([])
    expect(layout.cards.length).toBe(TYPICAL.slides_or_sections.length - 1)
    const allText = [...layout.titleTexts, ...layout.cards.flatMap((c) => c.texts)]
    expect(allText.some((t) => t.text.includes('…'))).toBe(false)
  })
})

/* ─────────────────── text-metrics unit surface ─────────────────── */

describe('text-metrics', () => {
  it('measures against real Montserrat advances (not a flat charFactor)', () => {
    // 'W' at 64px Bold is ~1.163em wide — the old 0.56 factor under-measured by half.
    expect(measureLineWidth('W', 64, 700)).toBeGreaterThan(64 * 0.9)
    expect(measureLineWidth('i', 64, 700)).toBeLessThan(64 * 0.5)
    // letterSpacing grows every advance.
    expect(measureLineWidth('ABC', 10, 700, 2)).toBeCloseTo(measureLineWidth('ABC', 10, 700) + 6, 5)
  })

  it('advanceUnits falls back conservatively for uncovered codepoints', () => {
    expect(advanceUnits(0x4e2d, 400)).toBe(1000) // 中 — CJK is exactly full-em in Noto
    expect(advanceUnits(0x0301, 400)).toBe(0) // combining accent
    expect(advanceUnits(0x2603, 400)).toBe(800) // ☃ unknown → wide default
  })

  it('wrapTextToWidth never emits a line wider than the budget', () => {
    const budget = 400
    const lines = wrapTextToWidth(
      'The quick brown fox jumps over the lazy dog again and again and again',
      budget, 40, 700,
    )
    expect(lines.length).toBeGreaterThan(1)
    for (const line of lines) expect(measureLineWidth(line, 40, 700)).toBeLessThanOrEqual(budget)
  })

  it('hard-clamps a word wider than the whole budget', () => {
    const lines = wrapTextToWidth('antidisestablishmentarianism', 200, 40, 700)
    expect(lines).toHaveLength(1)
    expect(lines[0].endsWith('…')).toBe(true)
    expect(measureLineWidth(lines[0], 40, 700)).toBeLessThanOrEqual(200)
  })

  it('wrapAndClampLines keeps the cap and marks truncation', () => {
    const text = Array.from({ length: 40 }, (_, i) => `word${i}`).join(' ')
    const lines = wrapAndClampLines(text, 300, 40, 400, 2)
    expect(lines).toHaveLength(2)
    expect(lines[1].endsWith('…')).toBe(true)
    for (const line of lines) expect(measureLineWidth(line, 40, 400)).toBeLessThanOrEqual(300)
  })

  it('wrapAndClampLines leaves short text untouched', () => {
    expect(wrapAndClampLines('hello world', 300, 40, 400, 2)).toEqual(['hello world'])
  })

  it('ellipsizeToWidth degrades to a bare ellipsis under absurd budgets', () => {
    expect(ellipsizeToWidth('anything', 1, 40, 400)).toBe('…')
  })

  it('ellipsizeToWidth leaves fitting text untouched (no spurious ellipsis)', () => {
    expect(ellipsizeToWidth('BERITA KS', 952, 22, 700, 1.5)).toBe('BERITA KS')
  })
})

/* ─────────────────── U2/U5 overlay composite ─────────────────── */

describe('U2 opaque zone masking + U5 palette cards', () => {
  const WIDTH = 1080
  const HEIGHT = 1920

  /** Solid-colour PNG with a loud motif band where the first card lands. */
  async function loudBackground(): Promise<Buffer> {
    return sharp({
      create: { width: WIDTH, height: HEIGHT, channels: 3, background: { r: 255, g: 0, b: 0 } },
    }).png().toBuffer()
  }

  async function pixel(buf: Buffer, x: number, y: number): Promise<{ r: number; g: number; b: number }> {
    const { data, info } = await sharp(buf).raw().toBuffer({ resolveWithObject: true })
    const idx = (y * info.width + x) * info.channels
    return { r: data[idx], g: data[idx + 1], b: data[idx + 2] }
  }

  it('cards fully mask a loud background under text; gutters still show it', async () => {
    const bg = await loudBackground()
    const out = await overlayInfographicText(bg, {
      graphicStructure: TYPICAL,
      width: WIDTH,
      height: HEIGHT,
      palette: ['#1a1a2e', '#e94560', '#ffffff'],
      credit: 'Test Desk',
    })
    const layout = computeInfographicLayout({ graphicStructure: TYPICAL, width: WIDTH, height: HEIGHT, credit: 'Test Desk' })
    expect(layout.cards.length).toBeGreaterThan(0)

    // Inside the first card's top-padding strip (no text rows, no rounded corners): the
    // bright red motif must be GONE.
    const card = layout.cards[0]
    const inside = await pixel(out, card.x + Math.floor(card.w / 2), card.y + 8)
    expect(inside.r).toBeLessThan(120)

    // The gutter between the first two cards still shows the background through.
    if (layout.cards.length > 1) {
      const gutterY = Math.floor((layout.cards[0].y + layout.cards[0].h + layout.cards[1].y) / 2)
      const gutter = await pixel(out, Math.floor(WIDTH / 2), gutterY)
      expect(gutter.r).toBeGreaterThan(150)
      expect(gutter.g).toBeLessThan(90)
    }
  })

  it('card colour derives from the client palette (U5)', async () => {
    const bg = await loudBackground()
    const navy = '#0b2447'
    const out = await overlayInfographicText(bg, {
      graphicStructure: TYPICAL,
      width: WIDTH,
      height: HEIGHT,
      palette: [navy, '#a5d7ff', '#ffffff'],
    })
    const layout = computeInfographicLayout({ graphicStructure: TYPICAL, width: WIDTH, height: HEIGHT })
    const card = layout.cards[0]
    const px = await pixel(out, card.x + Math.floor(card.w / 2), card.y + 8)
    // The card fill is the palette navy (±sharp PNG rounding).
    expect(Math.abs(px.r - 0x0b)).toBeLessThan(12)
    expect(Math.abs(px.b - 0x47)).toBeLessThan(12)
  })

  it('the title zone is masked too — no motif shows through behind the headline', async () => {
    const bg = await loudBackground()
    const out = await overlayInfographicText(bg, {
      graphicStructure: TYPICAL,
      width: WIDTH,
      height: HEIGHT,
      palette: ['#1a1a2e', '#e94560', '#ffffff'],
    })
    // Between the last title text and the scrim bottom: inside the band, off all glyphs.
    const layout = computeInfographicLayout({ graphicStructure: TYPICAL, width: WIDTH, height: HEIGHT })
    const px = await pixel(out, Math.floor(WIDTH * 0.75), layout.scrimBottom - 10)
    expect(px.r).toBeLessThan(120)
  })
})

describe('deriveZoneColor (U5)', () => {
  it('uses the first valid palette colour when it already passes contrast', () => {
    expect(deriveZoneColor(['#0b2447', '#a5d7ff'])).toBe('#0b2447')
  })

  it('darkens a too-light brand colour until white text is readable', () => {
    const derived = deriveZoneColor(['#a5d7ff'])
    expect(derived).not.toBe('#a5d7ff')
    // Re-derive luminance: the result must clear the 4.5:1 white-text guard.
    const r = parseInt(derived.slice(1, 3), 16)
    const g = parseInt(derived.slice(3, 5), 16)
    const b = parseInt(derived.slice(5, 7), 16)
    const lum = (c: number) => {
      const s = c / 255
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
    }
    const L = 0.2126 * lum(r) + 0.7152 * lum(g) + 0.0722 * lum(b)
    expect(1.05 / (L + 0.05)).toBeGreaterThanOrEqual(4.5)
  })

  it('falls back to a legible near-black with no usable palette', () => {
    expect(deriveZoneColor([])).toBe('#101014')
    expect(deriveZoneColor(undefined)).toBe('#101014')
    expect(deriveZoneColor(['not-a-colour'])).toBe('#101014')
  })
})
