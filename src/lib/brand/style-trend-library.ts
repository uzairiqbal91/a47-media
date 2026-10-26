/**
 * ENG-1550 — the trend library: layout formats a brand can start a style round from instead of an
 * example post. A format is only a layout (boxes on a 3:4 slide), never someone else's artwork; the
 * round dresses each one fully in the brand's look. Contract: ENG-1550 (Linear), screens ENG-1565.
 *
 * Boxes are 0–1 of the slide. Words stay inside the Instagram safe zone and below the top band where
 * the brand logo sits; photos may bleed to the edge. There is no logo part: Brand Setup places it.
 */
import { STYLE_LETTERS, type StyleLetter } from '@/lib/brand/style-generation-contract'
import type { ReadingSlide } from '@/lib/brand/style-generation-plan'
import type { StyleSetTopicTag } from '@/lib/brand/style-set-tags'

export const TREND_PART_ROLES = ['photo', 'video', 'headline', 'body', 'banner', 'number', 'stat', 'quote'] as const
export type TrendPartRole = (typeof TREND_PART_ROLES)[number]

export interface TrendBox { x: number; y: number; width: number; height: number }
export interface TrendPart { role: TrendPartRole; box: TrendBox }
export interface TrendSlide { role: 'cover' | 'middle' | 'end'; label: string; parts: TrendPart[] }

export interface TrendFormat {
  id: string
  name: string
  description: string
  kind: 'image_carousel' | 'reel'
  suggestedTags: StyleSetTopicTag[]
  /** One line the painter is told, on top of the wireframe. */
  paintNote: string
  slides: TrendSlide[]
}

const box = (x: number, y: number, width: number, height: number): TrendBox => ({ x, y, width, height })
const part = (role: TrendPartRole, b: TrendBox): TrendPart => ({ role, box: b })
const endSlide = (note: TrendBox = box(0.08, 0.4, 0.84, 0.2)): TrendSlide => ({ role: 'end', label: 'End', parts: [part('headline', note)] })

/** The starter library (Andre's plan, 22 Oct): nine image formats, two reel formats for ENG-1548. */
export const STYLE_TREND_FORMATS: readonly TrendFormat[] = [
  {
    id: 'seventy-thirty',
    name: '70/30 split',
    description: 'Photo on the top 70%, headline on a solid band below.',
    kind: 'image_carousel',
    suggestedTags: ['Breaking', 'Serious news'],
    paintNote: 'The photo fills the top 70% edge to edge; the headline sits on a solid brand-colour band across the bottom 30%.',
    slides: [
      { role: 'cover', label: 'Cover', parts: [part('photo', box(0, 0, 1, 0.7)), part('headline', box(0.08, 0.74, 0.84, 0.17))] },
      { role: 'middle', label: 'Middle', parts: [part('photo', box(0, 0, 1, 0.5)), part('body', box(0.08, 0.56, 0.84, 0.32))] },
      endSlide(),
    ],
  },
  {
    id: 'headline-on-photo',
    name: 'Headline on photo',
    description: 'A full-bleed photo with the headline set over its lower third.',
    kind: 'image_carousel',
    suggestedTags: ['Serious news', 'Sports'],
    paintNote: 'The photo fills the whole slide; the headline sits over its darkened lower third.',
    slides: [
      { role: 'cover', label: 'Cover', parts: [part('photo', box(0, 0, 1, 1)), part('headline', box(0.08, 0.64, 0.84, 0.22))] },
      { role: 'middle', label: 'Middle', parts: [part('photo', box(0, 0, 1, 0.55)), part('body', box(0.08, 0.6, 0.84, 0.28))] },
      { role: 'end', label: 'End', parts: [part('photo', box(0, 0, 1, 1)), part('headline', box(0.08, 0.66, 0.84, 0.18))] },
    ],
  },
  {
    id: 'breaking-banner',
    name: 'Breaking banner',
    description: 'A bold banner strip over the photo, then the headline.',
    kind: 'image_carousel',
    suggestedTags: ['Breaking'],
    paintNote: 'A bold solid banner strip in the accent colour runs across the slide; the headline sits low over the photo.',
    slides: [
      { role: 'cover', label: 'Cover', parts: [part('photo', box(0, 0, 1, 1)), part('banner', box(0.06, 0.17, 0.56, 0.08)), part('headline', box(0.08, 0.66, 0.84, 0.2))] },
      { role: 'middle', label: 'Middle', parts: [part('banner', box(0.06, 0.17, 0.46, 0.07)), part('body', box(0.08, 0.3, 0.84, 0.4))] },
      endSlide(),
    ],
  },
  {
    id: 'numbered-explainer',
    name: 'Numbered explainer',
    description: 'A big number on each slide, one point at a time.',
    kind: 'image_carousel',
    suggestedTags: ['Explainer'],
    paintNote: 'Each middle slide carries one big number in the accent colour, a short point, and a line of body text.',
    slides: [
      { role: 'cover', label: 'Cover', parts: [part('headline', box(0.08, 0.2, 0.84, 0.3)), part('photo', box(0.08, 0.56, 0.84, 0.32))] },
      { role: 'middle', label: 'Middle', parts: [part('number', box(0.08, 0.16, 0.2, 0.12)), part('headline', box(0.08, 0.32, 0.84, 0.12)), part('body', box(0.08, 0.46, 0.84, 0.3))] },
      endSlide(),
    ],
  },
  {
    id: 'quote-card',
    name: 'Quote card',
    description: 'One strong quote, large, with who said it.',
    kind: 'image_carousel',
    suggestedTags: ['Opinion'],
    paintNote: 'A large quote mark in the accent colour, the quote set large, and who said it underneath.',
    slides: [
      { role: 'cover', label: 'Cover', parts: [part('quote', box(0.08, 0.16, 0.16, 0.1)), part('headline', box(0.08, 0.3, 0.84, 0.34)), part('body', box(0.08, 0.7, 0.6, 0.08))] },
      { role: 'middle', label: 'Middle', parts: [part('photo', box(0.08, 0.16, 0.84, 0.4)), part('headline', box(0.08, 0.62, 0.84, 0.22))] },
      endSlide(),
    ],
  },
  {
    id: 'stat-card',
    name: 'Stat card',
    description: 'One big figure, then what it means.',
    kind: 'image_carousel',
    suggestedTags: ['Data & numbers', 'Business & markets'],
    paintNote: 'One very large figure in the accent colour dominates the slide; a short line below says what it means.',
    slides: [
      { role: 'cover', label: 'Cover', parts: [part('stat', box(0.08, 0.22, 0.84, 0.26)), part('headline', box(0.08, 0.52, 0.84, 0.18))] },
      { role: 'middle', label: 'Middle', parts: [part('stat', box(0.08, 0.18, 0.5, 0.18)), part('body', box(0.08, 0.42, 0.84, 0.3))] },
      endSlide(),
    ],
  },
  {
    id: 'text-note',
    name: 'Text-only note',
    description: 'Words only, like a note: no photo.',
    kind: 'image_carousel',
    suggestedTags: ['Opinion', 'Explainer'],
    paintNote: 'No photo at all: plain background in a brand colour, generous margins, words only.',
    slides: [
      { role: 'cover', label: 'Cover', parts: [part('headline', box(0.1, 0.2, 0.8, 0.18)), part('body', box(0.1, 0.42, 0.8, 0.4))] },
      { role: 'middle', label: 'Middle', parts: [part('body', box(0.1, 0.18, 0.8, 0.62))] },
      { role: 'end', label: 'End', parts: [part('body', box(0.1, 0.36, 0.8, 0.24))] },
    ],
  },
  {
    id: 'photo-dump',
    name: 'Photo-dump collage',
    description: 'Several photos at once, collage style.',
    kind: 'image_carousel',
    suggestedTags: ['Lifestyle', 'Entertainment'],
    paintNote: 'Several photos arranged as a loose collage with small gaps; a short headline on top.',
    slides: [
      { role: 'cover', label: 'Cover', parts: [part('headline', box(0.08, 0.17, 0.84, 0.09)), part('photo', box(0.04, 0.29, 0.44, 0.29)), part('photo', box(0.52, 0.29, 0.44, 0.29)), part('photo', box(0.04, 0.62, 0.92, 0.3))] },
      { role: 'middle', label: 'Middle', parts: [part('photo', box(0.04, 0.14, 0.44, 0.44)), part('photo', box(0.52, 0.14, 0.44, 0.44)), part('body', box(0.08, 0.64, 0.84, 0.24))] },
      endSlide(),
    ],
  },
  {
    id: 'before-after',
    name: 'Before/after split',
    description: 'Two halves side by side: then and now, this and that.',
    kind: 'image_carousel',
    suggestedTags: ['Explainer', 'Data & numbers'],
    paintNote: 'The slide is split into two halves with a clear dividing line; the headline runs across the bottom.',
    slides: [
      { role: 'cover', label: 'Cover', parts: [part('photo', box(0, 0, 0.5, 0.7)), part('photo', box(0.5, 0, 0.5, 0.7)), part('headline', box(0.08, 0.74, 0.84, 0.16))] },
      { role: 'middle', label: 'Middle', parts: [part('photo', box(0, 0, 1, 0.42)), part('body', box(0.08, 0.45, 0.84, 0.1)), part('photo', box(0, 0.58, 1, 0.42))] },
      endSlide(),
    ],
  },
  {
    id: 'framed-reel',
    name: 'Framed reel',
    description: 'The clip in a frame, headline above it.',
    kind: 'reel',
    suggestedTags: ['Serious news', 'Breaking'],
    paintNote: 'The clip sits in a framed box in the middle; the headline above it.',
    slides: [{ role: 'cover', label: 'Reel', parts: [part('headline', box(0.08, 0.1, 0.84, 0.12)), part('video', box(0.06, 0.25, 0.88, 0.5))] }],
  },
  {
    id: 'talking-head-reel',
    name: 'Talking-head reel',
    description: 'A full-screen speaker with the headline burned in.',
    kind: 'reel',
    suggestedTags: ['Opinion', 'Explainer'],
    paintNote: 'The speaker fills the screen; the headline is burned in near the top and captions near the bottom.',
    slides: [{ role: 'cover', label: 'Reel', parts: [part('video', box(0, 0, 1, 1)), part('headline', box(0.08, 0.12, 0.84, 0.12)), part('body', box(0.08, 0.72, 0.84, 0.1))] }],
  },
]

/** When a brand gives no other signal: the strongest all-rounders first. */
const DEFAULT_ORDER = ['seventy-thirty', 'headline-on-photo', 'numbered-explainer', 'stat-card', 'quote-card', 'breaking-banner', 'text-note', 'photo-dump', 'before-after']

export function trendFormatById(id: string): TrendFormat | null {
  return STYLE_TREND_FORMATS.find((format) => format.id === id) ?? null
}

export function imageTrendFormats(): TrendFormat[] {
  return STYLE_TREND_FORMATS.filter((format) => format.kind === 'image_carousel')
}

/**
 * Five image formats for a brand, from the topic tags its style sets and recent stories carry. A
 * tag the brand uses often lifts the formats suggested for it; the rest is the default order.
 */
export function suggestTrendFormats(input: { tagCounts: Record<string, number> }): { formatIds: string[]; why: Record<string, string> } {
  const scored = imageTrendFormats().map((format) => {
    const hits = format.suggestedTags
      .map((tag) => ({ tag, count: input.tagCounts[tag] ?? 0 }))
      .filter((hit) => hit.count > 0)
      .sort((a, b) => b.count - a.count)
    return { format, score: hits.reduce((sum, hit) => sum + hit.count, 0), top: hits[0]?.tag ?? null }
  })
  const order = (id: string) => DEFAULT_ORDER.indexOf(id)
  const picked = scored
    .sort((a, b) => b.score - a.score || order(a.format.id) - order(b.format.id))
    .slice(0, STYLE_LETTERS.length)
  const why: Record<string, string> = {}
  for (const entry of picked) {
    why[entry.format.id] = entry.top ? `Your ${entry.top} stories and sets` : 'A strong all-rounder'
  }
  return { formatIds: picked.map((entry) => entry.format.id), why }
}

/**
 * The five formats a round paints, one per letter: the ones picked (unknown, reel and repeated ids
 * dropped), then suggestions until there are five.
 */
export function roundTrendFormats(picked: readonly string[], suggested: readonly string[]): { formatIds: string[]; filled: string[] } {
  const chosen: string[] = []
  for (const id of picked) {
    const format = trendFormatById(id)
    if (format?.kind === 'image_carousel' && !chosen.includes(id)) chosen.push(id)
  }
  const filled: string[] = []
  for (const id of [...suggested, ...DEFAULT_ORDER]) {
    if (chosen.length >= STYLE_LETTERS.length) break
    if (!chosen.includes(id) && trendFormatById(id)?.kind === 'image_carousel') {
      chosen.push(id)
      filled.push(id)
    }
  }
  return { formatIds: chosen.slice(0, STYLE_LETTERS.length), filled }
}

export function trendFormatForLetter(formatIds: readonly string[] | undefined, letter: StyleLetter): TrendFormat | null {
  const id = formatIds?.[STYLE_LETTERS.indexOf(letter)]
  return id ? trendFormatById(id) : null
}

// Only headline and body are word zones for the planner (`zonesFromLayout` takes a slide's first
// word part): a banner strip, a big number or a quote mark is decoration, not the headline's box.
const READING_ROLE: Record<TrendPartRole, string> = {
  photo: 'media',
  video: 'media',
  headline: 'headline',
  body: 'body',
  banner: 'decoration',
  number: 'decoration',
  stat: 'headline',
  quote: 'decoration',
}

/** The format as the planner reads a reference's layout. */
export function trendReadingLayout(format: TrendFormat): ReadingSlide[] {
  return format.slides.map((slide, index) => ({
    position: index + 1,
    slideClass: slide.role === 'cover' ? 'cover' : slide.role === 'end' ? 'closing' : 'content',
    parts: slide.parts.map((item) => ({ role: READING_ROLE[item.role], box: item.box })),
  }))
}

/** Which of the format's wireframes a painted slide (cover, two middles, end) is shown. */
export function trendWireframeIndex(format: TrendFormat, slideIndex: number, slideCount: number): number {
  if (slideIndex === 0) return 0
  const end = format.slides.findIndex((slide) => slide.role === 'end')
  if (slideIndex === slideCount - 1 && end >= 0) return end
  const middle = format.slides.findIndex((slide) => slide.role === 'middle')
  return middle >= 0 ? middle : 0
}

/** A plain grey wireframe of one slide, as SVG: crossed boxes for pictures, bars for words. */
export function trendWireframeSvg(slide: TrendSlide, size: { width: number; height: number }): string {
  const { width, height } = size
  const px = (b: TrendBox) => ({ x: Math.round(b.x * width), y: Math.round(b.y * height), w: Math.round(b.width * width), h: Math.round(b.height * height) })
  const shapes = slide.parts.map((item) => {
    const r = px(item.box)
    if (item.role === 'photo' || item.role === 'video') {
      return `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="#c8c8c8"/><line x1="${r.x}" y1="${r.y}" x2="${r.x + r.w}" y2="${r.y + r.h}" stroke="#a6a6a6" stroke-width="6"/><line x1="${r.x + r.w}" y1="${r.y}" x2="${r.x}" y2="${r.y + r.h}" stroke="#a6a6a6" stroke-width="6"/>`
    }
    if (item.role === 'banner') return `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="#5c5c5c"/>`
    if (item.role === 'number' || item.role === 'quote') {
      const d = Math.min(r.w, r.h)
      return `<circle cx="${r.x + d / 2}" cy="${r.y + d / 2}" r="${d / 2}" fill="#6e6e6e"/>`
    }
    const lines = item.role === 'body' ? Math.max(2, Math.min(6, Math.round(r.h / 60))) : item.role === 'stat' ? 1 : Math.max(1, Math.min(3, Math.round(r.h / 90)))
    const gap = Math.round(r.h / lines)
    const bar = Math.round(gap * (item.role === 'body' ? 0.45 : 0.7))
    return Array.from({ length: lines }, (_, i) => {
      const w = i === lines - 1 && lines > 1 ? Math.round(r.w * 0.6) : r.w
      return `<rect x="${r.x}" y="${r.y + i * gap}" width="${w}" height="${bar}" fill="${item.role === 'body' ? '#9a9a9a' : '#6e6e6e'}"/>`
    }).join('')
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="${width}" height="${height}" fill="#efefef"/>${shapes.join('')}</svg>`
}
