/**
 * ENG-708 — the Graphic painter's prompt: brief-led, exact words, wordless when asked, and the
 * named-person ban spelled identically to the carousel painter's (pinned to its source).
 */
import { describe, expect, it } from 'vitest'
import { buildGraphicPaintPrompt } from '@/lib/ai/graphic-paint-prompt'
import { NAMED_PERSON_FIGURE_BAN } from '@/lib/content/carousel-ai-reference-prompt'
import type { CarouselReferenceManifest } from '@/lib/content/carousel-reference-manifest'

const manifest: CarouselReferenceManifest = {
  version: 1,
  slidePosition: 1,
  entries: [
    { role: 'style', url: 'https://cdn.example/style.png' },
    { role: 'logo', url: 'https://cdn.example/logo.png' },
  ] as CarouselReferenceManifest['entries'],
}

const base = {
  manifest,
  brandName: 'Myco Sports',
  canvas: { width: 1080, height: 1350 },
  safeMarginsPx: { top: 68, right: 54, bottom: 68, left: 54 },
  trim: null,
  namedPerson: false,
}

describe('buildGraphicPaintPrompt', () => {
  it('paints the brief verbatim — title first, then the elements, and nothing else', () => {
    const prompt = buildGraphicPaintPrompt({
      ...base,
      brief: {
        headline: 'How rates hit the transfer budget',
        elements: [{ text: 'Rates up' }, { text: 'Borrowing costs up' }, { text: 'Budget down' }],
        visual_direction: 'A three-step flow diagram, left to right',
        wordless: false,
      },
    })
    expect(prompt).toContain('TITLE: How rates hit the transfer budget')
    expect(prompt).toContain('ELEMENT 1: Rates up')
    expect(prompt).toContain('ELEMENT 3: Budget down')
    expect(prompt).toContain('A three-step flow diagram, left to right')
    expect(prompt).toMatch(/Do not add any other words/)
    expect(prompt).toContain('at least 68px from the top, 54px from the right')
    expect(prompt).toContain('Reference 1: STYLE\nReference 2: LOGO')
    expect(prompt).not.toContain(NAMED_PERSON_FIGURE_BAN)
  })

  it('a wordless brief forbids every word except the brand mark', () => {
    const prompt = buildGraphicPaintPrompt({
      ...base,
      brief: { headline: null, elements: [], visual_direction: 'An empty courtroom chair under a spotlight', wordless: true },
    })
    expect(prompt).toContain('NO WORDS — HARD CONSTRAINT')
    expect(prompt).toContain('The brand mark from the LOGO reference is the only mark allowed')
    expect(prompt).not.toContain('TITLE:')
    expect(prompt).toContain('wordless illustration')
  })

  it('a redraw names the misspelled words and asks for them exactly', () => {
    const prompt = buildGraphicPaintPrompt({
      ...base,
      brief: { headline: 'The 67°F rule', elements: [], visual_direction: 'A thermometer', wordless: false },
      misspelled: ['The 67°F rlue'],
    })
    expect(prompt).toContain('A previous attempt misspelled or garbled: "The 67°F rlue"')
  })

  it('carries the carousel painter\'s named-person ban, word for word, and the GPT trim line', () => {
    const prompt = buildGraphicPaintPrompt({
      ...base,
      brief: { headline: 'A minister resigns', elements: [], visual_direction: 'An empty podium', wordless: false },
      namedPerson: true,
      trim: { canvasPx: { width: 1080, height: 1440 }, cropPx: 45, ratio: '3:4' },
    })
    expect(prompt).toContain(NAMED_PERSON_FIGURE_BAN)
    expect(prompt).toContain('The top 45px and the bottom 45px will be TRIMMED')
    expect(prompt).toContain('only the central 1080 x 1350 is kept')
  })

  it('with no CONTENT reference it forbids identifiable people and products outright', () => {
    const prompt = buildGraphicPaintPrompt({
      ...base,
      brief: { headline: 'x', elements: [], visual_direction: 'y', wordless: false },
    })
    expect(prompt).toContain('NO CONTENT REFERENCE IS AVAILABLE')
  })
})

describe('ENG-803 — a stamped logo on a Graphic', () => {
  const brief = { headline: 'A title', elements: [], visual_direction: 'A calm poster', wordless: false } as never
  it('tells the painter to leave the chosen corner clear when the logo is stamped', () => {
    const prompt = buildGraphicPaintPrompt({
      ...base,
      brief,
      manifest: { ...manifest, logoStamped: true, entries: manifest.entries.filter((entry) => entry.role !== 'logo') },
      logoPlacement: { position: 'top-center', size: 'medium' },
    })
    expect(prompt).toContain('LOGO AREA — HARD CONSTRAINT')
    expect(prompt).toContain('top centre')
  })
  it('says nothing about it otherwise', () => {
    expect(buildGraphicPaintPrompt({ ...base, brief })).not.toContain('LOGO AREA')
  })
})

describe('ENG-2231 PR C — a Graphic whose brief asks for a real, named person', () => {
  const brief = { headline: 'The RTA chief', elements: [], visual_direction: 'A portrait of Mattar Al Tayer', wordless: false } as never
  it('shows THEIR likeness, photo-real: no figure ban, no "no identifiable person" line', () => {
    const prompt = buildGraphicPaintPrompt({ ...base, brief, namedPerson: true, likeness: { names: ['Mattar Al Tayer'], depiction: 'photo_real' } })
    expect(prompt).toContain('this picture shows Mattar Al Tayer, photo-real')
    expect(prompt).not.toContain(NAMED_PERSON_FIGURE_BAN)
    expect(prompt).not.toContain('do not generate any identifiable person')
    expect(prompt).toContain('no person other than the one named below')
  })
  it('in a drawn look, drawn in STYLE\'s illustration style', () => {
    const prompt = buildGraphicPaintPrompt({ ...base, brief, likeness: { names: ['Mattar Al Tayer'], depiction: 'drawn' } })
    expect(prompt).toContain("drawn in STYLE's illustration style, recognisably Mattar Al Tayer, never photoreal")
  })
  it('without a likeness the ban stands, word for word', () => {
    expect(buildGraphicPaintPrompt({ ...base, brief, namedPerson: true })).toContain(NAMED_PERSON_FIGURE_BAN)
  })
})
