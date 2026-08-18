/**
 * Browser-free slide compositor for the layered carousel path (plan 2026-08-17-001, U1).
 *
 * Replaces the Puppeteer screenshot step: a slide is composed as LAYERS — background (text-free
 * AI field or solid brand color) → legibility scrim → satori-drawn typography → logo — using the
 * serverless-proven text renderer in `overlay-text-layer` (embedded font buffers; identical output
 * locally and on Vercel). Logo placement uses the same normalized box as the Canva export.
 *
 * Deliberately PURE with respect to I/O: callers hand in buffers (background, logo) and slot
 * contracts; this module never fetches, uploads, or reads the DB.
 */
import sharp from 'sharp'
import {
  overlayWeight,
  renderAbsoluteTextLayer,
  type AbsoluteTextItem,
} from '@/lib/content/overlay-text-layer'
import { carouselFamilyFor, registerUploadedHeadingFont } from '@/lib/content/carousel-satori-fonts'
import { measureLineWidth, wrapAndClampLines, wrapTextToWidth } from '@/lib/content/text-metrics'
import type { CarouselRenderSlide, CarouselRenderTheme } from '@/lib/content/carousel-render-contract'
import type {
  CarouselSlideArchetype,
  CarouselTextSlotContract,
} from '@/lib/content/carousel-style-profile'

export interface SlotRenderMetrics {
  lines: number
  fontSizePx: number
  /** 1 = copy fit at the contract size; <1 records the shrink applied to stay inside maxLines. */
  fitScale: number
  truncated: boolean
}

export interface SatoriSlideMetrics {
  headline: SlotRenderMetrics | null
  body: SlotRenderMetrics | null
  highlightRun: 'rendered' | 'fallback_whole_headline' | 'absent'
  /** The faces that actually typeset — the export's font report reads this, never guesses. */
  fontsUsed: { headline: string | null; body: string | null }
  uploadedFont: 'used' | 'unusable' | 'absent'
}

export interface ComposeSatoriSlideResult {
  /** The posted slide: background + scrim + text + logo, flattened. */
  composite: Buffer
  /** The clean background alone (persisted for the Canva export's media layer). */
  background: Buffer
  metrics: SatoriSlideMetrics
}

/** Same default the Canva export uses when no measured logo slot exists. */
export const DEFAULT_LAYERED_LOGO_BOX = { x: 0.82, y: 0.04, width: 0.14, height: 0.12 } as const

interface SlotLayout {
  lines: string[]
  sizePx: number
  fitScale: number
  truncated: boolean
}

/** Fit copy into a slot using real font advances: wrap, shrink in 8% steps (floor 0.7×) until
 *  the line count obeys maxLines, then ellipsize as the last resort. */
function layoutSlot(
  text: string,
  slot: CarouselTextSlotContract,
  widthPx: number,
  baseSizePx: number,
  weight: number,
): SlotLayout {
  const maxLines = Math.max(1, slot.maxLines || 1)
  const overlayWt = overlayWeight(weight)
  let sizePx = baseSizePx
  let lines = wrapTextToWidth(text, widthPx, sizePx, overlayWt)
  while (lines.length > maxLines && sizePx > baseSizePx * 0.7) {
    sizePx = Math.round(sizePx * 0.92)
    lines = wrapTextToWidth(text, widthPx, sizePx, overlayWt)
  }
  let truncated = lines.some((line) => line.endsWith('…'))
  if (lines.length > maxLines) {
    lines = wrapAndClampLines(text, widthPx, sizePx, overlayWt, maxLines)
    truncated = true
  }
  return { lines, sizePx, fitScale: sizePx / baseSizePx, truncated }
}

function slotBoxPx(slot: CarouselTextSlotContract, width: number, height: number) {
  return {
    x: Math.round(slot.box.x * width),
    y: Math.round(slot.box.y * height),
    w: Math.max(1, Math.round(slot.box.width * width)),
    h: Math.max(1, Math.round(slot.box.height * height)),
  }
}

/** Baseline of the first line for a stack of `total` lines inside a box, honoring verticalAlign. */
function firstBaseline(boxY: number, boxH: number, sizePx: number, lineHeight: number, total: number, verticalAlign: string): number {
  const stackH = total * sizePx * lineHeight
  const top = verticalAlign === 'bottom'
    ? boxY + Math.max(0, boxH - stackH)
    : verticalAlign === 'center'
      ? boxY + Math.max(0, (boxH - stackH) / 2)
      : boxY
  return Math.round(top + sizePx * 0.86)
}

function anchorX(slot: CarouselTextSlotContract, box: { x: number; w: number }): { x: number; align: 'left' | 'center' | 'right'; boxWidth?: number } {
  if (slot.align === 'center') return { x: box.x + box.w / 2, align: 'center', boxWidth: box.w }
  if (slot.align === 'right') return { x: box.x + box.w, align: 'right', boxWidth: box.w }
  return { x: box.x, align: 'left' }
}

/** Split one line into ≤3 colored runs around the highlight phrase (left-aligned slots only). */
function highlightRuns(
  line: string,
  phrase: string,
  xStart: number,
  sizePx: number,
  weight: number,
  baseColor: string,
  accent: string,
) {
  const at = line.toLowerCase().indexOf(phrase.toLowerCase())
  if (at < 0) return null
  const overlayWt = overlayWeight(weight)
  const before = line.slice(0, at)
  const match = line.slice(at, at + phrase.length)
  const after = line.slice(at + phrase.length)
  const runs: Array<{ text: string; x: number; color: string }> = []
  let x = xStart
  if (before) {
    runs.push({ text: before, x, color: baseColor })
    x += measureLineWidth(before, sizePx, overlayWt)
  }
  runs.push({ text: match, x, color: accent })
  x += measureLineWidth(match, sizePx, overlayWt)
  if (after) runs.push({ text: after, x, color: baseColor })
  return runs
}

function scrimSvg(width: number, height: number, opacity: number): Buffer {
  const clamped = Math.max(0, Math.min(1, opacity))
  return Buffer.from(
    `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">` +
    `<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="45%" stop-color="#000000" stop-opacity="0"/>` +
    `<stop offset="100%" stop-color="#000000" stop-opacity="${clamped}"/>` +
    `</linearGradient></defs>` +
    `<rect width="${width}" height="${height}" fill="url(#s)"/></svg>`,
  )
}

export interface ComposeSatoriSlideParams {
  slide: Pick<CarouselRenderSlide, 'headline' | 'body' | 'highlightPhrase' | 'eyebrow'>
  archetype: CarouselSlideArchetype
  headlineSlot: CarouselTextSlotContract
  bodySlot: CarouselTextSlotContract
  theme: Pick<CarouselRenderTheme, 'background' | 'foreground' | 'accent'>
    & Partial<Pick<CarouselRenderTheme, 'headingFontDataUrl' | 'headingFontResolvedName' | 'headingFontVariable' | 'fontProvenance'>>
  width: number
  height: number
  /** Text-free AI field; absent → solid theme background. */
  background?: Buffer
  /** Workspace brand mark; fitted inside `logoBox` at measured aspect. */
  logo?: Buffer
  /** Normalized 0–1 box. Defaults to the same inferred slot the Canva export uses. */
  logoBox?: { x: number; y: number; width: number; height: number }
}

export interface LayoutSatoriSlideTextResult {
  items: AbsoluteTextItem[]
  metrics: SatoriSlideMetrics
}

/** Pure text layout for the copy-fit loop — no sharp, no ImageResponse. */
export function layoutSatoriSlideText(params: ComposeSatoriSlideParams): LayoutSatoriSlideTextResult {
  const { width, height, archetype, theme } = params
  const items: AbsoluteTextItem[] = []
  const uploaded = registerUploadedHeadingFont(theme.headingFontDataUrl, theme.headingFontResolvedName, {
    variable: theme.headingFontVariable,
    source: theme.fontProvenance?.heading?.source,
  })
  const uploadedFace = uploaded.status === 'used' ? uploaded.name : null
  const metrics: SatoriSlideMetrics = {
    headline: null, body: null, highlightRun: 'absent',
    fontsUsed: { headline: null, body: null },
    uploadedFont: uploaded.status,
  }

  const headlineText = (params.slide.headline ?? '').trim()
  if (headlineText && params.headlineSlot.presence !== 'forbidden') {
    const slot = params.headlineSlot
    const box = slotBoxPx(slot, width, height)
    const family = slot.typography?.family ?? archetype.headingFamily
    const weight = slot.typography?.weight ?? archetype.headingWeight
    const sizeBase = slot.typography?.sizePx ?? archetype.headingSizePx
    const lineHeight = slot.typography?.lineHeight ?? archetype.headingLineHeight
    const color = slot.typography?.color ?? theme.foreground
    const fontFamily = uploadedFace ?? carouselFamilyFor(family)
    const text = archetype.headingUppercase ? headlineText.toUpperCase() : headlineText
    const layout = layoutSlot(text, slot, box.w, sizeBase, weight)
    const anchor = anchorX(slot, box)
    metrics.fontsUsed.headline = fontFamily
    const phrase = (params.slide.highlightPhrase ?? '').trim()
    const wantHighlight = phrase.length > 0
    const canRunHighlight = wantHighlight && anchor.align === 'left'
    let highlightRendered = false
    layout.lines.forEach((line, index) => {
      const baseline = firstBaseline(box.y, box.h, layout.sizePx, lineHeight, layout.lines.length, slot.verticalAlign)
        + index * Math.round(layout.sizePx * lineHeight)
      const matchTarget = archetype.headingUppercase ? phrase.toUpperCase() : phrase
      const runs = canRunHighlight && !highlightRendered
        ? highlightRuns(line, matchTarget, box.x, layout.sizePx, weight, color, theme.accent)
        : null
      if (runs) {
        highlightRendered = true
        for (const run of runs) items.push({ text: run.text, x: run.x, baseline, fontSize: layout.sizePx, fontWeight: weight, color: run.color, fontFamily })
      } else {
        items.push({ text: line, baseline, fontSize: layout.sizePx, fontWeight: weight, color, fontFamily, ...anchor })
      }
    })
    metrics.headline = { lines: layout.lines.length, fontSizePx: layout.sizePx, fitScale: layout.fitScale, truncated: layout.truncated }
    metrics.highlightRun = wantHighlight ? (highlightRendered ? 'rendered' : 'fallback_whole_headline') : 'absent'

    const eyebrow = (params.slide.eyebrow ?? '').trim()
    if (eyebrow) {
      const eyebrowSize = 23
      items.push({
        text: eyebrow,
        x: box.x,
        baseline: Math.max(eyebrowSize, box.y - Math.round(eyebrowSize * 1.2)),
        fontSize: eyebrowSize,
        fontWeight: 700,
        color: theme.accent,
        fontFamily: carouselFamilyFor(slot.typography?.family ?? 'sans'),
        align: slot.align === 'right' ? 'right' : slot.align === 'center' ? 'center' : 'left',
        boxWidth: box.w,
      })
    }
  }

  const bodyText = (params.slide.body ?? '').trim()
  if (bodyText && params.bodySlot.presence !== 'forbidden') {
    const slot = params.bodySlot
    const box = slotBoxPx(slot, width, height)
    const weight = slot.typography?.weight ?? archetype.bodyWeight
    const sizeBase = slot.typography?.sizePx ?? 34
    const lineHeight = slot.typography?.lineHeight ?? 1.35
    const color = slot.typography?.color ?? theme.foreground
    const bodyFamily = carouselFamilyFor(slot.typography?.family ?? 'sans')
    const layout = layoutSlot(bodyText, slot, box.w, sizeBase, weight)
    const anchor = anchorX(slot, box)
    metrics.fontsUsed.body = bodyFamily
    layout.lines.forEach((line, index) => {
      const baseline = firstBaseline(box.y, box.h, layout.sizePx, lineHeight, layout.lines.length, slot.verticalAlign)
        + index * Math.round(layout.sizePx * lineHeight)
      items.push({ text: line, baseline, fontSize: layout.sizePx, fontWeight: weight, color, fontFamily: bodyFamily, ...anchor })
    })
    metrics.body = { lines: layout.lines.length, fontSizePx: layout.sizePx, fitScale: layout.fitScale, truncated: layout.truncated }
  }

  return { items, metrics }
}

export async function composeSatoriCarouselSlide(params: ComposeSatoriSlideParams): Promise<ComposeSatoriSlideResult> {
  const { width, height, theme } = params
  const { items, metrics } = layoutSatoriSlideText(params)

  const background = params.background
    ? await sharp(params.background).resize(width, height, { fit: 'cover', position: 'centre' }).png().toBuffer()
    : await sharp({ create: { width, height, channels: 4, background: theme.background } }).png().toBuffer()

  const layers: sharp.OverlayOptions[] = []
  const gradientOpacity = typeof params.archetype.gradientOpacity === 'number' ? params.archetype.gradientOpacity : 0.5
  if (gradientOpacity > 0) layers.push({ input: scrimSvg(width, height, gradientOpacity) })

  const textLayer = await renderAbsoluteTextLayer(width, height, items)
  if (textLayer) layers.push({ input: textLayer })

  if (params.logo) {
    const meta = await sharp(params.logo).metadata()
    if (meta.width && meta.height) {
      const box = params.logoBox ?? DEFAULT_LAYERED_LOGO_BOX
      const boxW = Math.max(1, Math.round(box.width * width))
      const boxH = Math.max(1, Math.round(box.height * height))
      const scale = Math.min(boxW / meta.width, boxH / meta.height)
      const logoW = Math.max(1, Math.round(meta.width * scale))
      const logoH = Math.max(1, Math.round(meta.height * scale))
      const resized = await sharp(params.logo).resize(logoW, logoH).png().toBuffer()
      layers.push({
        input: resized,
        left: Math.round(box.x * width),
        top: Math.round(box.y * height),
      })
    }
  }

  const composite = await sharp(background).composite(layers).png().toBuffer()
  return { composite, background, metrics }
}
