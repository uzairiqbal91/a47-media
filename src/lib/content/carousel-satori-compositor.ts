/**
 * Browser-free slide compositor for the layered carousel path (plan 2026-08-17-001, U1).
 *
 * Replaces the Puppeteer screenshot step: a slide is composed as LAYERS — background (text-free
 * AI field or solid brand color) → legibility scrim → satori-drawn typography → logo — using the
 * serverless-proven text renderer in `overlay-text-layer` (embedded font buffers; identical output
 * locally and on Vercel). The same layers feed the Canva export, so what gets posted and what gets
 * edited are the same truth.
 *
 * Deliberately PURE with respect to I/O: callers hand in buffers (background, logo) and slot
 * contracts; this module never fetches, uploads, or reads the DB.
 */
import sharp from 'sharp'
import { renderAbsoluteTextLayer, type AbsoluteTextItem } from '@/lib/content/overlay-text-layer'
import { carouselFamilyFor, registerUploadedHeadingFont } from '@/lib/content/carousel-satori-fonts'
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

/** Same approximation family the PPTX exporter uses — avg glyph width as a fraction of font size. */
function charFactor(family: string | undefined, weight: number): number {
  const base = family === 'condensed_sans' ? 0.46 : family === 'serif' ? 0.53 : 0.56
  return base + (weight >= 700 ? 0.02 : 0)
}

function wrapToWidth(text: string, widthPx: number, sizePx: number, factor: number): string[] {
  const clean = text.trim().replace(/\s+/g, ' ')
  if (!clean) return []
  const charsPerLine = Math.max(4, Math.floor(widthPx / (sizePx * factor)))
  const lines: string[] = []
  let current = ''
  for (const word of clean.split(' ')) {
    const candidate = current ? `${current} ${word}` : word
    if (candidate.length > charsPerLine && current) {
      lines.push(current)
      current = word
    } else {
      current = candidate
    }
  }
  if (current) lines.push(current)
  return lines
}

interface SlotLayout {
  lines: string[]
  sizePx: number
  fitScale: number
  truncated: boolean
}

/** Fit copy into a slot: wrap at the contract size, shrink in 8% steps (floor 0.7×) until the
 *  line count obeys maxLines, then truncate with an ellipsis as the last resort. */
function layoutSlot(text: string, slot: CarouselTextSlotContract, widthPx: number, baseSizePx: number, factor: number): SlotLayout {
  const maxLines = Math.max(1, slot.maxLines || 1)
  let sizePx = baseSizePx
  let lines = wrapToWidth(text, widthPx, sizePx, factor)
  while (lines.length > maxLines && sizePx > baseSizePx * 0.7) {
    sizePx = Math.round(sizePx * 0.92)
    lines = wrapToWidth(text, widthPx, sizePx, factor)
  }
  let truncated = false
  if (lines.length > maxLines) {
    lines = lines.slice(0, maxLines)
    lines[maxLines - 1] = `${lines[maxLines - 1].replace(/[.,;: ]+$/, '')}…`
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

/** Split one line into ≤3 colored runs around the highlight phrase (left-aligned slots only —
 *  centered runs would need exact per-glyph advances; the caller records the fallback instead). */
function highlightRuns(line: string, phrase: string, xStart: number, sizePx: number, factor: number, baseColor: string, accent: string) {
  const at = line.toLowerCase().indexOf(phrase.toLowerCase())
  if (at < 0) return null
  const px = (s: string) => s.length * sizePx * factor
  const before = line.slice(0, at)
  const match = line.slice(at, at + phrase.length)
  const after = line.slice(at + phrase.length)
  const runs: Array<{ text: string; x: number; color: string }> = []
  if (before) runs.push({ text: before, x: xStart, color: baseColor })
  runs.push({ text: match, x: xStart + px(before), color: accent })
  if (after) runs.push({ text: after, x: xStart + px(before) + px(match), color: baseColor })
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
  slide: Pick<CarouselRenderSlide, 'headline' | 'body' | 'highlightPhrase'>
  archetype: CarouselSlideArchetype
  headlineSlot: CarouselTextSlotContract
  bodySlot: CarouselTextSlotContract
  theme: Pick<CarouselRenderTheme, 'background' | 'foreground' | 'accent'>
    & Partial<Pick<CarouselRenderTheme, 'headingFontDataUrl' | 'headingFontResolvedName'>>
  width: number
  height: number
  /** Text-free AI field; absent → solid theme background. */
  background?: Buffer
  /** Workspace brand mark; composited top-left at measured aspect (the Canva-squeeze lesson). */
  logo?: Buffer
}

export async function composeSatoriCarouselSlide(params: ComposeSatoriSlideParams): Promise<ComposeSatoriSlideResult> {
  const { width, height, archetype, theme } = params

  const background = params.background
    ? await sharp(params.background).resize(width, height, { fit: 'cover', position: 'centre' }).png().toBuffer()
    : await sharp({ create: { width, height, channels: 4, background: theme.background } }).png().toBuffer()

  const layers: sharp.OverlayOptions[] = []
  const gradientOpacity = typeof archetype.gradientOpacity === 'number' ? archetype.gradientOpacity : 0.5
  if (gradientOpacity > 0) layers.push({ input: scrimSvg(width, height, gradientOpacity) })

  const items: AbsoluteTextItem[] = []
  // U2: uploaded heading face wins when its TTF/OTF payload registers; else the archetype
  // category's embedded face; every fallback is RECORDED, never silent.
  const uploadedFace = registerUploadedHeadingFont(theme.headingFontDataUrl, theme.headingFontResolvedName)
  const metrics: SatoriSlideMetrics = {
    headline: null, body: null, highlightRun: 'absent',
    fontsUsed: { headline: null, body: null },
    uploadedFont: theme.headingFontDataUrl ? (uploadedFace ? 'used' : 'unusable') : 'absent',
  }

  // ── headline ──
  const headlineText = (params.slide.headline ?? '').trim()
  if (headlineText && params.headlineSlot.presence !== 'forbidden') {
    const slot = params.headlineSlot
    const box = slotBoxPx(slot, width, height)
    const family = slot.typography?.family ?? archetype.headingFamily
    const weight = slot.typography?.weight ?? archetype.headingWeight
    const sizeBase = slot.typography?.sizePx ?? archetype.headingSizePx
    const lineHeight = slot.typography?.lineHeight ?? archetype.headingLineHeight
    const color = slot.typography?.color ?? theme.foreground
    const factor = charFactor(family, weight)
    const fontFamily = uploadedFace ?? carouselFamilyFor(family)
    const text = archetype.headingUppercase ? headlineText.toUpperCase() : headlineText
    const layout = layoutSlot(text, slot, box.w, sizeBase, factor)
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
        ? highlightRuns(line, matchTarget, box.x, layout.sizePx, factor, color, theme.accent)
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
  }

  // ── body ──
  const bodyText = (params.slide.body ?? '').trim()
  if (bodyText && params.bodySlot.presence !== 'forbidden') {
    const slot = params.bodySlot
    const box = slotBoxPx(slot, width, height)
    const weight = slot.typography?.weight ?? archetype.bodyWeight
    const sizeBase = slot.typography?.sizePx ?? 34
    const lineHeight = slot.typography?.lineHeight ?? 1.35
    const color = slot.typography?.color ?? theme.foreground
    const factor = charFactor(slot.typography?.family ?? 'sans', weight)
    const bodyFamily = carouselFamilyFor(slot.typography?.family ?? 'sans')
    const layout = layoutSlot(bodyText, slot, box.w, sizeBase, factor)
    const anchor = anchorX(slot, box)
    metrics.fontsUsed.body = bodyFamily
    layout.lines.forEach((line, index) => {
      const baseline = firstBaseline(box.y, box.h, layout.sizePx, lineHeight, layout.lines.length, slot.verticalAlign)
        + index * Math.round(layout.sizePx * lineHeight)
      items.push({ text: line, baseline, fontSize: layout.sizePx, fontWeight: weight, color, fontFamily: bodyFamily, ...anchor })
    })
    metrics.body = { lines: layout.lines.length, fontSizePx: layout.sizePx, fitScale: layout.fitScale, truncated: layout.truncated }
  }

  const textLayer = await renderAbsoluteTextLayer(width, height, items)
  if (textLayer) layers.push({ input: textLayer })

  // ── logo, at MEASURED aspect ──
  if (params.logo) {
    const meta = await sharp(params.logo).metadata()
    if (meta.width && meta.height) {
      const logoW = Math.round(width * 0.16)
      const logoH = Math.max(1, Math.round(logoW * (meta.height / meta.width)))
      const resized = await sharp(params.logo).resize(logoW, logoH).png().toBuffer()
      layers.push({ input: resized, top: 48, left: 56 })
    }
  }

  const composite = await sharp(background).composite(layers).png().toBuffer()
  return { composite, background, metrics }
}
