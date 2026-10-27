// @vitest-environment node
/**
 * ENG-1550 — the trend library: formats that stay clear of the safe zone and the logo, suggestions
 * from the brand's own topics, five formats per round, and the wireframes the painter is shown.
 */
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import { buildVariationPlan, carouselPaintSize } from '@/lib/brand/style-generation-plan'
import { STYLE_SET_TOPIC_TAGS } from '@/lib/brand/style-set-tags'
import {
  imageTrendFormats,
  roundTrendFormats,
  STYLE_TREND_FORMATS,
  suggestTrendFormats,
  trendFormatById,
  trendReadingLayout,
  trendWireframeIndex,
  trendWireframeSvg,
} from '@/lib/brand/style-trend-library'
import { DEFAULT_CAROUSEL_LOGO_BOX } from '@/lib/content/carousel-safe-areas'

const WORDS = new Set(['headline', 'body', 'banner', 'number', 'stat', 'quote'])
const overlaps = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

describe('ENG-1550 trend library', () => {
  it('has the nine image formats and two reel formats from the plan, each tagged from the fixed list', () => {
    expect(imageTrendFormats().map((format) => format.id)).toHaveLength(9)
    expect(STYLE_TREND_FORMATS.filter((format) => format.kind === 'reel').map((format) => format.id)).toEqual(['framed-reel', 'talking-head-reel'])
    for (const format of STYLE_TREND_FORMATS) {
      expect(format.suggestedTags.length).toBeGreaterThan(0)
      for (const tag of format.suggestedTags) expect(STYLE_SET_TOPIC_TAGS).toContain(tag)
    }
  })

  it('keeps every word inside the safe zone and out of the logo corner', () => {
    for (const format of imageTrendFormats()) {
      expect(format.slides.map((slide) => slide.role)).toEqual(['cover', 'middle', 'end'])
      for (const slide of format.slides) {
        for (const part of slide.parts) {
          expect(part.box.x).toBeGreaterThanOrEqual(0)
          expect(part.box.x + part.box.width).toBeLessThanOrEqual(1.0001)
          expect(part.box.y + part.box.height).toBeLessThanOrEqual(1.0001)
          if (!WORDS.has(part.role)) continue
          expect(part.box.x, `${format.id} ${slide.label} ${part.role}`).toBeGreaterThanOrEqual(0.059)
          expect(part.box.x + part.box.width, `${format.id} ${slide.label} ${part.role}`).toBeLessThanOrEqual(0.941)
          expect(part.box.y, `${format.id} ${slide.label} ${part.role}`).toBeGreaterThanOrEqual(0.059)
          expect(part.box.y + part.box.height, `${format.id} ${slide.label} ${part.role}`).toBeLessThanOrEqual(0.953)
          expect(overlaps(part.box, DEFAULT_CAROUSEL_LOGO_BOX), `${format.id} ${slide.label} ${part.role}`).toBe(false)
        }
      }
    }
  })

  it('suggests from the brand\'s topics, and falls back to the all-rounders', () => {
    const plain = suggestTrendFormats({ tagCounts: {} })
    expect(plain.formatIds).toEqual(['seventy-thirty', 'headline-on-photo', 'numbered-explainer', 'stat-card', 'quote-card'])
    expect(plain.why['seventy-thirty']).toBe('A strong all-rounder')
    const breaking = suggestTrendFormats({ tagCounts: { Breaking: 4, 'Data & numbers': 2 } })
    expect(breaking.formatIds.slice(0, 2)).toEqual(['seventy-thirty', 'breaking-banner'])
    expect(breaking.why['breaking-banner']).toBe('Your Breaking stories and sets')
    expect(breaking.formatIds).toContain('stat-card')
    expect(breaking.formatIds).toHaveLength(5)
  })

  it('a round paints five formats: the picks (no reels, unknowns or repeats), then suggestions', () => {
    const round = roundTrendFormats(['stat-card', 'framed-reel', 'nope', 'stat-card', 'quote-card'], ['seventy-thirty', 'quote-card', 'headline-on-photo'])
    expect(round.formatIds).toEqual(['stat-card', 'quote-card', 'seventy-thirty', 'headline-on-photo', 'numbered-explainer'])
    expect(round.filled).toEqual(['seventy-thirty', 'headline-on-photo', 'numbered-explainer'])
    expect(roundTrendFormats([], []).formatIds).toHaveLength(5)
  })

  it('reads a format as the planner reads an example, and shows each painted slide its wireframe', () => {
    const format = trendFormatById('seventy-thirty')!
    const layout = trendReadingLayout(format)
    expect(layout.map((slide) => slide.slideClass)).toEqual(['cover', 'content', 'closing'])
    expect(layout[0]!.parts.map((part) => part.role)).toEqual(['media', 'headline'])
    expect([0, 1, 2, 3].map((index) => trendWireframeIndex(format, index, 4))).toEqual([0, 1, 1, 2])
  })

  it('plans a trends set as the format, in the brand\'s whole look', () => {
    const format = trendFormatById('stat-card')!
    const plan = buildVariationPlan({
      letter: 'A',
      approvedLines: ['Kenya sells a stake', 'The deal closes in May', 'Buyers pay $2bn', 'What it means'],
      referenceMood: format.description,
      brand: {
        colours: ['#111111'], headingFont: 'Newsreader', bodyFont: 'Inter',
        headingCatalogId: '11111111-1111-4111-8111-111111111111', bodyCatalogId: '11111111-1111-4111-8111-111111111111',
        lookInWords: 'quiet navy', palette: { background: '#111111', foreground: '#ffffff', accent: '#00b889' },
        logoPath: null, logoPlacement: null,
      },
      layout: trendReadingLayout(format),
      trend: { name: format.name, description: format.description },
    })
    expect(plan).toMatchObject({ letter: 'A', name: 'Stat card', greyReference: true })
    expect(plan.description).toContain("In the brand's own look.")
  })

  it('draws a wireframe the painter can be shown', async () => {
    const svg = trendWireframeSvg(trendFormatById('photo-dump')!.slides[0]!, carouselPaintSize())
    const png = await sharp(Buffer.from(svg)).png().toBuffer()
    const meta = await sharp(png).metadata()
    expect([meta.width, meta.height]).toEqual([carouselPaintSize().width, carouselPaintSize().height])
    expect(svg).not.toMatch(/<text/)
  })
})
