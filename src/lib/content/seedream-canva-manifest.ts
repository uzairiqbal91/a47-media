import sharp from 'sharp'

import {
  parseEditableCarouselManifest,
  type EditableCarouselElement,
  type EditableCarouselManifest,
} from './editable-carousel-manifest'
import { joinSeedreamLineRuns, type SeedreamTextLayerSpec } from './carousel-seedream-canva-vision'
import {
  chooseSeedreamCanvaFont,
  seedreamCanvaLineHasAscent,
  seedreamCanvaTextWidthPx,
  type SeedreamCanvaFontChoice,
  type SeedreamCanvaFontLine,
} from './seedream-canva-fonts'

export const SEEDREAM_CANVA_MANIFEST_FIXTURE = 'seedream_layers_v1'

/**
 * Manifest images point at the billed layer job's private assets (`image_layer_assets`) instead of
 * public copies. The export resolver checks the job belongs to the workspace, then downloads it.
 */
export const SEEDREAM_LAYER_ASSET_SCHEME = 'a47-layer-asset:'

export type SeedreamLayerAssetRef = {
  decompositionId: string
  zIndex: number
  /** Placed size in canvas pixels; larger layers are scaled down to it on export. */
  fit: { width: number; height: number } | null
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function seedreamLayerAssetSrc(ref: SeedreamLayerAssetRef): string {
  const fit = ref.fit ? `@${ref.fit.width}x${ref.fit.height}` : ''
  return `${SEEDREAM_LAYER_ASSET_SCHEME}${ref.decompositionId}/${ref.zIndex}${fit}`
}

export function parseSeedreamLayerAssetSrc(src: string): SeedreamLayerAssetRef | null {
  if (!src.startsWith(SEEDREAM_LAYER_ASSET_SCHEME) || src.length > 120) return null
  const [decompositionId, rest, extra] = src.slice(SEEDREAM_LAYER_ASSET_SCHEME.length).split('/')
  if (!decompositionId || !UUID.test(decompositionId) || rest === undefined || extra !== undefined) return null
  const [z, size, more] = rest.split('@')
  if (more !== undefined || !/^\d{1,2}$/.test(z)) return null
  if (size === undefined) return { decompositionId, zIndex: Number(z), fit: null }
  const [width, height, tail] = size.split('x')
  if (tail !== undefined || !/^\d{1,5}$/.test(width ?? '') || !/^\d{1,5}$/.test(height ?? '')) return null
  if (Number(width) < 1 || Number(height) < 1) return null
  return { decompositionId, zIndex: Number(z), fit: { width: Number(width), height: Number(height) } }
}

export type SeedreamCanvaLayerInput = {
  zIndex: number
  url: string
  name?: string
  /** [x1, y1, x2, y2] in canvas pixels. */
  box: [number, number, number, number]
}

export type SeedreamTextGeometry = {
  box: { x: number; y: number; width: number; height: number }
  fontSizePx: number
  lineSpacingPx: number
  palette: string[]
  /** Each line's text and ink width, for choosing a font whose widths match (see fitSeedreamCanvaFonts). */
  fontLines?: SeedreamCanvaFontLine[]
  /** Set when a Canva font matches the lettering's widths better than the model's guess. */
  fontFamily?: string
  fontWeight?: number
  /** Letter spacing that brings the chosen font's lines to the width they have in the picture. */
  letterSpacingEm?: number
}

type Band = { top: number; bottom: number }

const DESCENDERS = /[gjpqy,;]/
// `t` is left out on purpose: it stops well short of the ascenders, so counting it as one made
// every all-lowercase line of a headline measure about a fifth small, and the line was then set
// smaller than the rest of the headline it belongs to (ENG-822).
const ASCENDERS = /[A-Z0-9bdfhkl!?'"&@#$%()[\]{}/\\|]/

function round(value: number, digits = 4): number {
  return Number(value.toFixed(digits))
}

function toHex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((value) => Math.round(value).toString(16).padStart(2, '0')).join('')}`
}

function hexToRgb(value: string): [number, number, number] {
  const hex = value.replace('#', '')
  return [0, 2, 4].map((offset) => parseInt(hex.slice(offset, offset + 2), 16)) as [number, number, number]
}

/** Rows that contain ink, merged into visual lines. Tiny bands (i-dots, accents) join a neighbour. */
export function inkBands(alpha: Uint8Array, width: number, height: number, threshold = 60): Band[] {
  const raw: Band[] = []
  let start = -1
  for (let y = 0; y <= height; y += 1) {
    let on = false
    if (y < height) {
      const row = y * width
      for (let x = 0; x < width; x += 1) {
        if (alpha[row + x] > threshold) { on = true; break }
      }
    }
    if (on && start < 0) start = y
    if (!on && start >= 0) {
      raw.push({ top: start, bottom: y })
      start = -1
    }
  }
  if (raw.length <= 1) return raw
  const tallest = Math.max(...raw.map((band) => band.bottom - band.top))
  const merged: Band[] = []
  for (const band of raw) {
    const previous = merged.at(-1)
    const small = band.bottom - band.top < tallest * 0.3
    const gap = previous ? band.top - previous.bottom : Infinity
    if (previous && (gap <= 2 || (small && gap < tallest * 0.35))) {
      previous.bottom = band.bottom
    } else if (previous && previous.bottom - previous.top < tallest * 0.3 && gap < tallest * 0.35) {
      previous.bottom = band.bottom
    } else {
      merged.push({ ...band })
    }
  }
  return merged
}

/** Share of the font size that a line's ink spans, from which letters the line contains. */
function inkHeightEm(line: string): number {
  const descender = DESCENDERS.test(line)
  const ascender = ASCENDERS.test(line)
  if (ascender && descender) return 0.93
  if (ascender) return 0.72
  if (descender) return 0.73
  return 0.52
}

function inkAscentEm(line: string): number {
  return ASCENDERS.test(line) ? 0.72 : 0.52
}

function bandInkWidth(alpha: Uint8Array, width: number, band: Band): number {
  let left = width
  let right = -1
  for (let y = band.top; y < band.bottom; y += 1) {
    const row = y * width
    for (let x = 0; x < width; x += 1) {
      if (alpha[row + x] > 100) {
        left = Math.min(left, x)
        right = Math.max(right, x)
      }
    }
  }
  return right < left ? 0 : right - left + 1
}

/**
 * The row the letters of a line stand on: the last row still carrying a good share of the line's
 * ink. Only descenders (g, p, y, commas) reach below it, and they are sparse.
 */
function bandBaseline(alpha: Uint8Array, width: number, band: Band): number {
  const counts: number[] = []
  for (let y = band.top; y < band.bottom; y += 1) {
    let count = 0
    const row = y * width
    for (let x = 0; x < width; x += 1) if (alpha[row + x] > 100) count += 1
    counts.push(count)
  }
  const peak = Math.max(...counts)
  let last = counts.length - 1
  while (last > 0 && counts[last] < peak * 0.35) last -= 1
  return band.top + last + 1
}

function median(values: number[]): number {
  const sorted = [...values].sort((left, right) => left - right)
  return sorted[Math.floor(sorted.length / 2)] ?? 0
}

/** When glow or shadow splits one line into several ink bands, keep the band that carries most of the letters. */
function dominantBand(bands: Band[], alpha: Uint8Array, width: number): Band {
  return bands.reduce((best, band) => {
    const score = (band.bottom - band.top) * bandInkWidth(alpha, width, band)
    const bestScore = (best.bottom - best.top) * bandInkWidth(alpha, width, best)
    return score >= bestScore ? band : best
  })
}

/** How far outside the model's box a letter may still be read, as a share of the box. */
const MODEL_INK_BOX_SLACK = 0.06
/**
 * A window keeping less of the layer's ink than this is the model pointing at the wrong thing.
 *
 * Low on purpose: a layer where the model's box matters is one carrying a graphic as well as words,
 * and a rule or an arrow can easily be half the ink. What this rejects is a box that lands nowhere
 * near the lettering, which keeps almost none of it.
 */
const MODEL_INK_BOX_MIN_SHARE = 0.45

/**
 * Which pixels of a layer are its lettering, as the model pointed them out.
 *
 * A layer is not always only words: a rule, an arrow or a corner of artwork can ride along in the
 * same cut-out, and it lands in the same band of ink as a line of text, which makes that line
 * measure far too tall or too wide. The model reads the slide as a person does and can say where
 * the letters start and end, so ink outside that window is left out of the reading — but only when
 * the window still holds most of the layer's ink, since a wrong box would throw the words away.
 */
function seedreamLetteringWindow(params: {
  rgba: Uint8Array
  width: number
  height: number
  box: [number, number, number, number]
  inkBox?: [number, number, number, number]
}): (x: number, y: number) => boolean {
  const all = () => true
  if (!params.inkBox) return all
  const [boxX, boxY, boxRight, boxBottom] = params.box
  const scaleX = params.width / Math.max(1, boxRight - boxX)
  const scaleY = params.height / Math.max(1, boxBottom - boxY)
  // The model points, it does not measure: the window is its box with a letter's worth of slack.
  const padX = Math.max(8, (params.inkBox[2] - params.inkBox[0]) * MODEL_INK_BOX_SLACK) * scaleX
  const padY = Math.max(8, (params.inkBox[3] - params.inkBox[1]) * MODEL_INK_BOX_SLACK) * scaleY
  const left = (params.inkBox[0] - boxX) * scaleX - padX
  const top = (params.inkBox[1] - boxY) * scaleY - padY
  const right = (params.inkBox[2] - boxX) * scaleX + padX
  const bottom = (params.inkBox[3] - boxY) * scaleY + padY
  const inside = (x: number, y: number) => x >= left && x <= right && y >= top && y <= bottom
  let ink = 0
  let kept = 0
  for (let y = 0; y < params.height; y += 1) {
    for (let x = 0; x < params.width; x += 1) {
      if (params.rgba[(y * params.width + x) * 4 + 3] <= 100) continue
      ink += 1
      if (inside(x, y)) kept += 1
    }
  }
  return ink > 0 && kept >= ink * MODEL_INK_BOX_MIN_SHARE ? inside : all
}

/**
 * Measure a text layer from its alpha channel so the editable text box lands where the pixels were:
 * font size from line ink height, exact line spacing from the distance between lines, and the
 * dominant ink colours for snapping the model's colour guesses.
 */
export function measureSeedreamTextLayer(params: {
  rgba: Uint8Array
  width: number
  height: number
  /** Layer box on the canvas, [x1, y1, x2, y2]. The RGBA buffer is already scaled to this box. */
  box: [number, number, number, number]
  /** Where the model saw the letters, [x1, y1, x2, y2] on the canvas. Ink outside it is not read. */
  inkBox?: [number, number, number, number]
  canvas: { width: number; height: number }
  lines: string[]
  align: 'left' | 'center' | 'right'
}): SeedreamTextGeometry | null {
  const { rgba, width, height } = params
  const alpha = new Uint8Array(width * height)
  const lettering = seedreamLetteringWindow(params)
  let minX = width
  let maxX = -1
  const buckets = new Map<string, { count: number; r: number; g: number; b: number }>()
  let solid = 0
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x
      const a = lettering(x, y) ? rgba[index * 4 + 3] : 0
      alpha[index] = a
      if (a > 100) {
        minX = Math.min(minX, x)
        maxX = Math.max(maxX, x)
      }
      if (a > 230) {
        const r = rgba[index * 4]
        const g = rgba[index * 4 + 1]
        const b = rgba[index * 4 + 2]
        const key = `${r >> 3}:${g >> 3}:${b >> 3}`
        const bucket = buckets.get(key) ?? { count: 0, r: 0, g: 0, b: 0 }
        bucket.count += 1
        bucket.r += r
        bucket.g += g
        bucket.b += b
        buckets.set(key, bucket)
        solid += 1
      }
    }
  }
  if (maxX < minX) return null
  const bands = inkBands(alpha, width, height)
  if (bands.length === 0) return null
  const lineCount = params.lines.length
  const [boxX, boxY] = params.box

  const sameCount = bands.length === lineCount
  // A line with capitals or tall letters is measured from its top to its baseline; below the
  // baseline only the descenders reach, and how far depends on the font.
  const baselines = sameCount ? bands.map((band) => bandBaseline(alpha, width, band)) : []
  const sizes = sameCount
    ? bands.map((band, index) => (seedreamCanvaLineHasAscent(params.lines[index])
      ? (baselines[index] - band.top) / TYPICAL_CAP_HEIGHT_EM
      : (band.bottom - band.top) / inkHeightEm(params.lines[index])))
    : [(bands.at(-1)!.bottom - bands[0].top) / Math.max(1, lineCount) / 1.15]

  const inkLeft = boxX + minX
  const inkRight = boxX + maxX + 1
  const inkWidth = inkRight - inkLeft

  let fontSizePx: number
  let lineSpacingPx: number
  let top: number
  let boxHeight: number
  let fontLines: SeedreamCanvaFontLine[]

  if (lineCount === 1) {
    const line = params.lines[0]
    const band = sameCount ? bands[0] : dominantBand(bands, alpha, width)
    fontSizePx = Math.max(8, sameCount ? sizes[0] : (band.bottom - band.top) / inkHeightEm(line))
    lineSpacingPx = fontSizePx * 1.2
    top = boxY + band.top - fontSizePx * 0.04
    boxHeight = (band.bottom - band.top) + fontSizePx * (DESCENDERS.test(line) ? 0.22 : 0.06)
    fontLines = [{
      text: line,
      inkWidthPx: bandInkWidth(alpha, width, band),
      sizePx: round(fontSizePx, 1),
      ...(seedreamCanvaLineHasAscent(line) && sameCount ? { ascentPx: baselines[0] - band.top } : {}),
    }]
  } else {
    fontSizePx = Math.max(8, sameCount ? Math.min(...sizes) : median(sizes))
    const baseline = (band: Band, line: string) => {
      const index = bands.indexOf(band)
      return sameCount && seedreamCanvaLineHasAscent(line) ? baselines[index] : band.top + inkAscentEm(line) * fontSizePx
    }
    lineSpacingPx = sameCount
      ? Math.max(fontSizePx * 0.8,
        (baseline(bands.at(-1)!, params.lines.at(-1)!) - baseline(bands[0], params.lines[0])) / (lineCount - 1))
      : Math.max(fontSizePx * 0.8, (bands.at(-1)!.bottom - bands[0].top - fontSizePx * 0.93) / (lineCount - 1))
    const firstBaseline = boxY + baseline(bands[0], params.lines[0])
    top = firstBaseline - lineSpacingPx * 0.8
    boxHeight = lineSpacingPx * lineCount + fontSizePx * 0.3
    fontLines = sameCount
      ? bands.map((band, index) => ({
        text: params.lines[index],
        inkWidthPx: bandInkWidth(alpha, width, band),
        sizePx: round(sizes[index], 1),
        ...(seedreamCanvaLineHasAscent(params.lines[index]) ? { ascentPx: baselines[index] - band.top } : {}),
      }))
      : [{
        text: [...params.lines].sort((left, right) => right.length - left.length)[0] ?? '',
        inkWidthPx: inkWidth,
        sizePx: round(fontSizePx, 1),
      }]
  }

  const boxWidth = inkWidth * 1.1 + fontSizePx * 0.2
  const left = params.align === 'center'
    ? (inkLeft + inkRight) / 2 - boxWidth / 2
    : params.align === 'right'
      ? inkRight - boxWidth + fontSizePx * 0.05
      : inkLeft - fontSizePx * 0.05

  const x = Math.max(0, left)
  const y = Math.max(0, top)
  const w = Math.min(params.canvas.width - x, boxWidth)
  const h = Math.min(params.canvas.height - y, boxHeight)
  if (w <= 0 || h <= 0) return null

  const palette = [...buckets.values()]
    .filter((bucket) => bucket.count >= solid * 0.08)
    .sort((left, right) => right.count - left.count)
    .slice(0, 4)
    .map((bucket) => toHex(bucket.r / bucket.count, bucket.g / bucket.count, bucket.b / bucket.count))

  return {
    box: {
      x: round(x / params.canvas.width),
      y: round(y / params.canvas.height),
      width: round(w / params.canvas.width),
      height: round(h / params.canvas.height),
    },
    fontSizePx: round(fontSizePx, 1),
    lineSpacingPx: round(lineSpacingPx, 1),
    palette,
    fontLines,
  }
}

type SeedreamTextEntry = { spec: SeedreamTextLayerSpec; geometry: SeedreamTextGeometry }

/**
 * Canva draws the line with its own copy of the font and its own rounding, so a box that just fits
 * our measurement can still wrap on import. Every text box carries this much spare width (ENG-802).
 */
const SEEDREAM_CANVA_WRAP_MARGIN = 1.08
/** Spare width inside a text box, either side, as a share of the font size. */
const BOX_SIDE_MARGIN = 0.12

/** After a Canva font is chosen, widen the box when needed so that font at this size still fits the ink width. */
/** The largest size at which `text` and its box's spare width still fit across the slide. */
function seedreamCanvaLineSizeLimitPx(family: string, weight: number, text: string, canvasWidth: number): number {
  const widthEm = seedreamCanvaTextWidthPx(family, weight, text, 1)
  if (!widthEm) return Infinity
  return canvasWidth / (widthEm * SEEDREAM_CANVA_WRAP_MARGIN + BOX_SIDE_MARGIN)
}

/**
 * Keep a box, already measured in shares of the canvas, inside the canvas.
 *
 * The manifest refuses a box that hangs off the slide, and that refusal throws away the whole
 * slide, not the one box (ENG-820). So a box that runs past an edge slides back inside first, and
 * only gives up width or height when the slide is genuinely too small to hold it.
 */
function boxInsideCanvas(box: { x: number; y: number; width: number; height: number }) {
  // Keep the width the line needs. If that runs past the right (or bottom) edge, slide the box
  // back onto the slide first; only then clamp. Clamping width in place left a far-right
  // left-aligned line a sliver wide and a third of the size the picture measured (ENG-820).
  const width = round(Math.min(Math.max(box.width, 0), 1))
  const height = round(Math.min(Math.max(box.height, 0), 1))
  return {
    x: round(Math.max(0, Math.min(box.x, 1 - width))),
    y: round(Math.max(0, Math.min(box.y, 1 - height))),
    width,
    height,
  }
}

function applySeedreamCanvaFontFit(params: {
  geometry: SeedreamTextGeometry
  fontFamily: string
  fontWeight: number
  fontSizePx: number
  letterSpacingEm: number
  lines: string[]
  align: 'left' | 'center' | 'right'
  canvas: { width: number; height: number }
}): SeedreamTextGeometry {
  const { geometry, canvas } = params
  const inkWidthPx = Math.max(0, ...(geometry.fontLines?.map((line) => line.inkWidthPx) ?? [0]))
  const margin = params.fontSizePx * BOX_SIDE_MARGIN
  // Letters pulled together are covered by the plain width; letters spread apart need the room.
  const spread = Math.max(0, params.letterSpacingEm) * params.fontSizePx
  const renderedWidths = params.lines.map((line) => {
    const width = seedreamCanvaTextWidthPx(params.fontFamily, params.fontWeight, line, params.fontSizePx)
    return width === null ? null : width + spread * Math.max(1, [...line].length - 1)
  })
  const contentWidthPx = Math.max(inkWidthPx, ...renderedWidths.filter((width): width is number => width !== null), 1)
    * SEEDREAM_CANVA_WRAP_MARGIN + margin
  const currentLeftPx = geometry.box.x * canvas.width
  const currentWidthPx = geometry.box.width * canvas.width
  const remainingPx = canvas.width - currentLeftPx
  // Wrap padding can make a box a little wider than the leftover sliver even when the letters
  // themselves already fit. Keep the drawn left edge in that case (ENG-822). Only slide left when
  // the measured letters are wider than the sliver (ENG-820).
  const keepLeftEdge = params.align === 'left' && inkWidthPx <= remainingPx
  const boxWidthPx = keepLeftEdge
    ? Math.min(Math.max(currentWidthPx, contentWidthPx), remainingPx)
    : Math.max(currentWidthPx, contentWidthPx)
  const leftPx = params.align === 'center'
    ? currentLeftPx + (currentWidthPx - boxWidthPx) / 2
    : params.align === 'right'
      ? currentLeftPx + currentWidthPx - boxWidthPx
      : currentLeftPx
  // The gap between lines is the distance between the baselines the picture actually draws, so it is
  // already right in pixels whatever size the font is finally set at, and it is kept as measured. It
  // is only ever pushed wider, never narrower, and only far enough that lines cannot print over each
  // other once the font is set larger than the picture drew it (ENG-822).
  //
  // Scaling it by how far the font moved was worse than useless: it trusts the measured size, and
  // when one line of a block mismeasures the whole block's size goes with it. On a real slide a body
  // block measured its baselines 62px apart and its size at a third of the truth, and the leading
  // came out at 144px — every line of the paragraph pitched three sizes apart, with the last lines
  // pushed off the bottom of the slide.
  const lineSpacingPx = Math.max(geometry.lineSpacingPx, params.fontSizePx * MIN_LINE_HEIGHT)
  const lineCount = Math.max(1, params.lines.length)
  // Canva draws the first line a fixed way down its box, so the box top rises with the leading to
  // leave that line where the picture has it; everything the wider gaps add falls below it.
  // Only a gap that has opened moves the top; a layer set smaller leaves its first line where it is.
  const openedPx = Math.max(0, lineSpacingPx - geometry.lineSpacingPx)
  const topPx = geometry.box.y * canvas.height - (lineCount > 1 ? openedPx * 0.8 : 0)
  const neededPx = (lineCount - 1) * lineSpacingPx + params.fontSizePx * LINE_BOX_HEIGHT
  const heightPx = Math.max(geometry.box.height * canvas.height, neededPx)
  return {
    ...geometry,
    fontSizePx: params.fontSizePx,
    fontFamily: params.fontFamily,
    fontWeight: params.fontWeight,
    lineSpacingPx: round(lineSpacingPx, 1),
    ...(params.letterSpacingEm ? { letterSpacingEm: round(params.letterSpacingEm, 3) } : {}),
    box: boxInsideCanvas({
      x: leftPx / canvas.width,
      y: topPx / canvas.height,
      width: boxWidthPx / canvas.width,
      height: heightPx / canvas.height,
    }),
  }
}

/**
 * The tightest a line of text may sit below the one above, as a share of the font size.
 *
 * Capitals and descenders together take about 0.92 of the size, so anything under this prints one
 * line into the next. Slides set their headlines tighter than body copy — measured leading on real
 * slides runs from about 1.05 upwards — so this only catches a reading that went wrong.
 */
const MIN_LINE_HEIGHT = 1

/** Layers this close in lettering height are the same kind of copy, so they share one font. */
const SAME_BLOCK_SIZE_RATIO = 1.35
/** Capitals take about this share of the font size, averaged over the Canva fonts. */
const TYPICAL_CAP_HEIGHT_EM = 0.72
/**
 * How far the model's lettering height may sit from the pixels before it is thrown away.
 *
 * ENG-802, measured on production slides: asked how tall the capitals are, both Gemini Flash and
 * GPT-4o answer around a third short (45px where the pixels read 73px, which is the real height).
 * A vision model reads a picture, it does not measure one, so its number is only ever a stand-in
 * for a reading the pixels could not give, and a wild stand-in is worse than none.
 */
const MODEL_CAP_HEIGHT_SPREAD = 0.6
/** A line of text stands this much taller than its font size, ascender to descender. */
const LINE_BOX_HEIGHT = 1.25
/** Layers whose lettering is this close in height were drawn at one size: the rest is measuring noise. */
const SAME_SIZE_RATIO = 1.12

/**
 * The lettering heights to fit from.
 *
 * A band of ink measures the lettering exactly when the band is one line of this layer's text and
 * the line carries a capital or a tall letter to measure from. Where it does not — a graphic caught
 * in the band, or stored copy that wraps differently from the picture — there is nothing to measure
 * and the model's reading of the slide stands in, as long as it is in the same country as the
 * pixels. A measured line keeps its own reading: the pixels are the ruler, the model is not.
 */
function seedreamCanvaFontLines(entry: SeedreamTextEntry): SeedreamCanvaFontLine[] {
  const lines = entry.geometry.fontLines ?? []
  const capHeightPx = entry.spec.capHeightPx
  if (!capHeightPx) return lines
  const modelSize = capHeightPx / TYPICAL_CAP_HEIGHT_EM
  return lines.map((line) => {
    if (line.ascentPx) return line
    if (Math.abs(modelSize / line.sizePx - 1) > MODEL_CAP_HEIGHT_SPREAD) return line
    return {
      ...line,
      sizePx: round(modelSize, 1),
      ...(seedreamCanvaLineHasAscent(line.text) ? { ascentPx: capHeightPx } : {}),
    }
  })
}

/** The size that stands for a layer when blocks are formed: its tallest line. */
function blockSizePx(entry: SeedreamTextEntry): number {
  return Math.max(0, ...seedreamCanvaFontLines(entry).map((line) => line.sizePx))
}

/** Split layers sorted by size wherever the next one is more than `ratio` taller than the group's smallest. */
function clusterBySize<T>(layers: T[], sizeOf: (layer: T) => number, ratio: number): T[][] {
  const clusters: T[][] = []
  let cluster: T[] = []
  let smallest = 0
  for (const layer of [...layers].sort((left, right) => sizeOf(left) - sizeOf(right))) {
    if (cluster.length > 0 && sizeOf(layer) > smallest * ratio) {
      clusters.push(cluster)
      cluster = []
    }
    if (cluster.length === 0) smallest = sizeOf(layer)
    cluster.push(layer)
  }
  if (cluster.length > 0) clusters.push(cluster)
  return clusters
}

/**
 * Group the layers that make up one block of copy: Seedream draws a headline as a layer per line,
 * and each line alone is too little lettering to tell fonts apart, so the lines end up in different
 * fonts and sizes. Layers join a block on the height of their lettering alone.
 *
 * The model's own reading cannot decide the grouping (ENG-823). Two words of a headline are too
 * little for it to name a font from, so it reads one line of a headline as Urbanist Bold and the
 * next as Inter Regular; grouping on that answer keeps the lines apart, and each then goes on to be
 * set in the font it was misread as. Lettering of the same height on one slide is one block, and
 * which font that block is in is settled below, from the letters of all of its lines together.
 */
function seedreamCanvaTextBlocks<T extends SeedreamTextEntry>(text: Map<number, T>): Array<Array<[number, T]>> {
  return clusterBySize([...text], ([, entry]) => blockSizePx(entry), SAME_BLOCK_SIZE_RATIO)
}

/** Every font and weight the model read anywhere in a block, most lettering first. */
function blockGuesses<T extends SeedreamTextEntry>(
  block: Array<[number, T]>,
): Array<{ family: string; weight: number }> {
  const letters = new Map<string, number>()
  for (const [, entry] of block) {
    const key = `${entry.spec.fontFamily}|${entry.spec.fontWeight}`
    const count = entry.spec.lines.reduce((sum, line) => sum + joinSeedreamLineRuns(line).replace(/\s+/g, '').length, 0)
    letters.set(key, (letters.get(key) ?? 0) + count)
  }
  return [...letters]
    .sort(([, left], [, right]) => right - left)
    .map(([key]) => ({ family: key.split('|')[0], weight: Number(key.split('|')[1]) }))
}

/**
 * The font for a whole block, chosen from every reading the model gave any of its layers.
 *
 * Each reading is tried against the letters of all the block's lines at once, and the one the
 * letters bear out best wins. A headline whose first line was read as bold and whose second was read
 * as regular is then set wholly in whichever of the two its lettering is actually the width of.
 */
function chooseSeedreamCanvaBlockFont(
  guesses: Array<{ family: string; weight: number }>,
  lines: SeedreamCanvaFontLine[],
  preferFamily?: string,
): SeedreamCanvaFontChoice | null {
  if (guesses.length === 0) return null
  const [first, ...rest] = guesses
  return chooseSeedreamCanvaFont({
    family: first.family,
    weight: first.weight,
    lines,
    otherReadings: rest,
    preferFamily,
  })
}

/**
 * How much of the slide's width a layer's text may fill.
 *
 * Right-aligned copy keeps its right edge and grows left. Centred copy keeps the same gap either
 * side of where it is centred. Left-aligned copy keeps the leftover sliver to its right when that
 * sliver already holds the measured letters (ENG-822). Only when those letters are wider than the
 * sliver does it open the whole slide, so the box can slide left and keep its size (ENG-820).
 */
function seedreamCanvaRoomPx<T extends SeedreamTextEntry>(entry: T, canvasWidth: number): number {
  const left = entry.geometry.box.x * canvasWidth
  const right = left + entry.geometry.box.width * canvasWidth
  if (entry.spec.align === 'right') return Math.max(1, right)
  if (entry.spec.align === 'center') {
    const middle = (left + right) / 2
    return Math.max(1, Math.min(middle, canvasWidth - middle) * 2)
  }
  const remaining = Math.max(1, canvasWidth - left)
  const ink = Math.max(0, ...(entry.geometry.fontLines?.map((line) => line.inkWidthPx) ?? [0]))
  return ink > remaining ? canvasWidth : remaining
}

/** The height of a block's lettering: the taller it is, the more exactly its widths were measured. */
function blockLetteringPx<T extends SeedreamTextEntry>(block: Array<[number, T]>): number {
  return Math.max(0, ...block.map(([, entry]) => blockSizePx(entry)))
}

/**
 * Pick the Canva font and size that match the lettering, one block of copy at a time, then widen
 * each box so the line does not wrap on import. Every layer in a block keeps the same font, weight
 * and size, so a headline split over three layers still reads as one headline.
 */
export function fitSeedreamCanvaFonts<T extends SeedreamTextEntry>(
  text: Map<number, T>,
  canvas: { width: number; height: number },
): Map<number, T> {
  const fitted = new Map(text)
  // The block with the tallest lettering settles the slide's family, and the smaller blocks keep to
  // it unless their own letters plainly say otherwise. Big letters carry the most pixels per letter,
  // so their widths are the most exactly measured; deciding from small print instead put one slide's
  // standfirst in Sora and left its headline behind in Poppins (ENG-823).
  const blocks = seedreamCanvaTextBlocks(text)
    .sort((left, right) => blockLetteringPx(right) - blockLetteringPx(left))
  let slideFamily: string | undefined
  for (const block of blocks) {
    const linesOf = ([, entry]: [number, T]) => seedreamCanvaFontLines(entry)
    const choice = chooseSeedreamCanvaBlockFont(blockGuesses(block), block.flatMap(linesOf), slideFamily)
    if (!choice) continue
    slideFamily ??= choice.fontFamily
    // One font for the whole block, but only layers drawn at the same size share a size: lines of one
    // headline differ by measuring noise, while a headline and a standfirst differ on purpose.
    for (const group of clusterBySize(block, (layer) => choice.measuredSize(linesOf(layer)), SAME_SIZE_RATIO)) {
      const texts = group.flatMap(([, entry]) => entry.spec.lines.map((line) => joinSeedreamLineRuns(line)))
      const groupLines = group.flatMap(linesOf)
      // Spacing first, size second: the letters keep the height they have in the picture, and the
      // gaps between them take up whatever width this font gets wrong. Only what spacing cannot
      // cover comes off the size, which is what used to leave text sitting small in its panel.
      const tracking = choice.trackingEm(groupLines, choice.measuredSize(groupLines))
      // A box cannot grow past the slide, so a line that would then be wider has to be set smaller.
      // Left-aligned copy may slide left to keep its measured size (ENG-820). Right and centre still
      // keep the edge they are drawn against.
      const room = Math.min(...group.map(([, entry]) => seedreamCanvaRoomPx(entry, canvas.width)))
      const size = Math.min(choice.fitSize(groupLines, tracking), ...texts.map((text) => (
        seedreamCanvaLineSizeLimitPx(choice.fontFamily, choice.fontWeight, text, room)
      )))
      if (!(size > 0)) continue
      for (const [zIndex, entry] of group) {
        fitted.set(zIndex, {
          ...entry,
          geometry: applySeedreamCanvaFontFit({
            geometry: entry.geometry,
            fontFamily: choice.fontFamily,
            fontWeight: choice.fontWeight,
            fontSizePx: round(Math.max(8, size), 1),
            letterSpacingEm: tracking,
            lines: entry.spec.lines.map((line) => joinSeedreamLineRuns(line)),
            align: entry.spec.align,
            canvas,
          }),
        })
      }
    }
  }
  return trimSeedreamCanvaOverlaps(fitted, canvas)
}

/**
 * Two text boxes that overlap import as text sitting on top of text, because Canva fills a box from
 * its top. Where a box reaches into the top of the box below it, and the two share horizontal space,
 * the upper box is shortened to end where the lower one starts — but never below the height its own
 * lines need, since a box too short for its text hides it.
 */
function trimSeedreamCanvaOverlaps<T extends SeedreamTextEntry>(
  text: Map<number, T>,
  canvas: { height: number },
): Map<number, T> {
  const boxes = [...text].sort(([, left], [, right]) => left.geometry.box.y - right.geometry.box.y)
  const trimmed = new Map(text)
  for (let index = 0; index < boxes.length; index += 1) {
    const [zIndex, entry] = boxes[index]
    const { box, fontSizePx, lineSpacingPx } = entry.geometry
    let bottom = box.y + box.height
    for (const [, below] of boxes.slice(index + 1)) {
      const other = below.geometry.box
      const sharesWidth = other.x < box.x + box.width && box.x < other.x + other.width
      if (sharesWidth && other.y > box.y) bottom = Math.min(bottom, other.y)
    }
    const lineCount = Math.max(1, entry.spec.lines.length)
    const neededPx = (lineCount - 1) * lineSpacingPx + fontSizePx * LINE_BOX_HEIGHT
    bottom = Math.max(bottom, box.y + neededPx / canvas.height)
    if (bottom >= box.y + box.height) continue
    trimmed.set(zIndex, {
      ...entry,
      geometry: { ...entry.geometry, box: { ...box, height: round(bottom - box.y) } },
    })
  }
  return trimmed
}

/** Shrink a measured Seedream size until every line fits its box in the chosen Canva font. */
export function seedreamCanvaExportFontSize(
  element: {
    text: string
    fontFamily: string
    fontWeight: number
    fontSizePx: number
    letterSpacingEm?: number
    box: { width: number }
  },
  canvas: { width: number },
): number {
  const lines = element.text.split('\n').filter((line) => line.length > 0)
  const widthPx = element.box.width * canvas.width
  if (lines.length === 0 || widthPx <= 0) return element.fontSizePx
  for (let size = element.fontSizePx; size >= 8; size -= 0.5) {
    const fits = lines.every((line) => {
      const rendered = seedreamCanvaTextWidthPx(element.fontFamily, element.fontWeight, line, size)
      const spacing = (element.letterSpacingEm ?? 0) * size * Math.max(1, [...line].length - 1)
      return rendered === null || rendered + spacing <= widthPx
    })
    if (fits) return round(size, 1)
  }
  return 8
}

export type SeedreamShapeSplit = {
  /** The plain box behind the letters, in canvas pixels. */
  box: { x: number; y: number; width: number; height: number }
  fill: string
  borderRadiusPx: number
  /** The same layer with only the letters left opaque, for `measureSeedreamTextLayer`. */
  textRgba: Uint8Array
}

/**
 * Split a layer that is lettering on a plain box (a date badge, a pill label) into the box and
 * the letters. Returns null unless most of the layer is one flat colour filling a rectangle, so a
 * gradient, photo or odd-shaped banner stays a picture.
 */
export function splitSeedreamShapeLayer(params: {
  rgba: Uint8Array
  width: number
  height: number
  /** Layer box on the canvas, [x1, y1, x2, y2]. The RGBA buffer is already scaled to this box. */
  box: [number, number, number, number]
}): SeedreamShapeSplit | null {
  const { rgba, width, height } = params
  const pixels = width * height
  let left = width
  let right = -1
  let top = height
  let bottom = -1
  let opaque = 0
  const buckets = new Map<string, { count: number; r: number; g: number; b: number }>()
  for (let index = 0; index < pixels; index += 1) {
    if (rgba[index * 4 + 3] <= 230) continue
    const x = index % width
    const y = Math.floor(index / width)
    left = Math.min(left, x)
    right = Math.max(right, x)
    top = Math.min(top, y)
    bottom = Math.max(bottom, y)
    opaque += 1
    const r = rgba[index * 4]
    const g = rgba[index * 4 + 1]
    const b = rgba[index * 4 + 2]
    const key = `${r >> 3}:${g >> 3}:${b >> 3}`
    const bucket = buckets.get(key) ?? { count: 0, r: 0, g: 0, b: 0 }
    bucket.count += 1
    bucket.r += r
    bucket.g += g
    bucket.b += b
    buckets.set(key, bucket)
  }
  if (right < left || bottom < top) return null
  const boxWidth = right - left + 1
  const boxHeight = bottom - top + 1
  // A pill loses its corners; anything much emptier than that is not a box.
  if (opaque < boxWidth * boxHeight * 0.8) return null

  const dominant = [...buckets.values()].sort((a, b) => b.count - a.count)[0]
  const fill: [number, number, number] = [dominant.r / dominant.count, dominant.g / dominant.count, dominant.b / dominant.count]
  const distance = (index: number) => (
    (rgba[index * 4] - fill[0]) ** 2 + (rgba[index * 4 + 1] - fill[1]) ** 2 + (rgba[index * 4 + 2] - fill[2]) ** 2
  )
  const textRgba = new Uint8Array(rgba.length)
  let flat = 0
  let letters = 0
  for (let index = 0; index < pixels; index += 1) {
    if (rgba[index * 4 + 3] <= 230) continue
    const d = distance(index)
    if (d <= 45 ** 2) flat += 1
    if (d > 80 ** 2) {
      textRgba.set(rgba.subarray(index * 4, index * 4 + 3), index * 4)
      textRgba[index * 4 + 3] = 255
      letters += 1
    }
  }
  // Text rarely covers more than half a badge; a mostly mixed layer is a gradient or a picture.
  if (flat < opaque * 0.45 || letters < opaque * 0.01) return null

  // The left edge starts its first opaque pixel one corner radius below the top.
  let radius = 0
  for (let y = top; y <= bottom; y += 1) {
    if (rgba[(y * width + left) * 4 + 3] > 128) break
    radius += 1
  }
  const [boxX, boxY] = params.box
  return {
    box: { x: boxX + left, y: boxY + top, width: boxWidth, height: boxHeight },
    fill: toHex(...fill),
    borderRadiusPx: Math.min(radius, Math.floor(boxHeight / 2)),
    textRgba,
  }
}

export type SeedreamAccentShape = {
  /** The block of colour on the canvas, in pixels. */
  box: { x: number; y: number; width: number; height: number }
  fill: string
  borderRadiusPx: number
}

export type SeedreamAccentSplit = {
  shapes: SeedreamAccentShape[]
  /** The same layer with the accents erased, so only the lettering is measured. */
  textRgba: Uint8Array
}

/** Ink this small is a speck of a letter, a stray dot or a stroke end, never a drawn block. */
const ACCENT_MIN_AREA_PX = 24
/**
 * How solidly a block of ink must fill its own box before it counts as a drawn shape. Ink is
 * weighed by how opaque each pixel is, and measured against the box less a one-pixel rim: a thin
 * rule shrunk into its slide box is two solid columns between two half-lit ones, and asking such a
 * rule to fill its box whole would throw it away.
 */
const ACCENT_MIN_FILL = 0.75
/** One flat colour: how far a block's pixels may sit from its average colour, per channel. */
const ACCENT_MAX_COLOUR_SPREAD = 40
/** Only pixels this solid have the block's own colour; the rest are its blended edge. */
const ACCENT_CORE_ALPHA = 250
/** A block holding more ink than this share of the layer is the lettering itself, not an accent. */
const ACCENT_MAX_INK_SHARE = 0.35
/**
 * How much bigger than the layer's usual mark a block has to be. A drawn rule outruns the letters
 * around it, whether it is a bar down a paragraph or a short dash under a heading, while a full
 * stop or the dot on an "i" falls well under the usual mark and stays part of the words.
 */
const ACCENT_MIN_SIZE_VS_MARKS = 1.5
/** Give up rather than crawl: a layer this busy is a picture, and pictures are left alone. */
const ACCENT_MAX_PARTS = 4_000

/**
 * Find the drawn blocks inside a text layer: the rule down the side of a paragraph, the underline,
 * the little square before a bullet. Seedream hands these to us baked into the same layer as the
 * words, so turning the layer into editable text used to lose them.
 *
 * Nothing here knows what a slide looks like. A block is kept when it is one flat colour filling
 * its own box, when it is a small part of the layer's ink, when it is longer than the layer's usual
 * mark, and when no other mark stands beside it the way letters stand beside each other — which is
 * what tells a rule apart from the stem of an "l" or a full stop.
 */
/** The middle mark's longest side, which stands in for the size of a letter in the layer. */
function usualMark(marks: Array<{ left: number; top: number; right: number; bottom: number }>): number {
  const sizes = marks.map((mark) => Math.max(mark.right - mark.left + 1, mark.bottom - mark.top + 1)).sort((a, b) => a - b)
  return sizes[Math.floor(sizes.length / 2)]
}

export function findSeedreamAccentShapes(params: {
  rgba: Uint8Array
  width: number
  height: number
  /** Layer box on the canvas, [x1, y1, x2, y2]. The RGBA buffer is already scaled to this box. */
  box: [number, number, number, number]
}): SeedreamAccentSplit | null {
  const { rgba, width, height } = params
  const pixels = width * height
  const labels = new Int32Array(pixels).fill(-1)
  type Part = {
    left: number; top: number; right: number; bottom: number
    area: number
    /** The block's ink, counted by how opaque each pixel is. */
    weight: number
    /** Pixels solid enough to carry the block's own colour, and their colour, summed. */
    core: number; r: number; g: number; b: number
  }
  const parts: Part[] = []
  const stack: number[] = []
  let ink = 0
  for (let start = 0; start < pixels; start += 1) {
    if (rgba[start * 4 + 3] <= 128 || labels[start] >= 0) continue
    if (parts.length >= ACCENT_MAX_PARTS) return null
    const label = parts.length
    const part: Part = { left: width, top: height, right: -1, bottom: -1, area: 0, weight: 0, core: 0, r: 0, g: 0, b: 0 }
    parts.push(part)
    labels[start] = label
    stack.push(start)
    while (stack.length > 0) {
      const index = stack.pop()!
      const x = index % width
      const y = (index - x) / width
      part.left = Math.min(part.left, x)
      part.right = Math.max(part.right, x)
      part.top = Math.min(part.top, y)
      part.bottom = Math.max(part.bottom, y)
      part.area += 1
      part.weight += rgba[index * 4 + 3] / 255
      ink += 1
      if (rgba[index * 4 + 3] >= ACCENT_CORE_ALPHA) {
        part.core += 1
        part.r += rgba[index * 4]
        part.g += rgba[index * 4 + 1]
        part.b += rgba[index * 4 + 2]
      }
      const neighbours = [x > 0 ? index - 1 : -1, x < width - 1 ? index + 1 : -1, y > 0 ? index - width : -1, y < height - 1 ? index + width : -1]
      for (const next of neighbours) {
        if (next < 0 || labels[next] >= 0 || rgba[next * 4 + 3] <= 128) continue
        labels[next] = label
        stack.push(next)
      }
    }
  }
  if (ink === 0) return null

  const textRgba = new Uint8Array(rgba)
  const clear = (label: number) => {
    const part = parts[label]
    for (let y = part.top; y <= part.bottom; y += 1) {
      for (let x = part.left; x <= part.right; x += 1) {
        const index = y * width + x
        if (labels[index] === label) textRgba.fill(0, index * 4, index * 4 + 4)
      }
    }
  }
  const [boxX, boxY] = params.box
  const shapes: SeedreamAccentShape[] = []
  const marks = parts.filter((part) => part.area >= ACCENT_MIN_AREA_PX)
  for (let label = 0; label < parts.length; label += 1) {
    const part = parts[label]
    const partWidth = part.right - part.left + 1
    const partHeight = part.bottom - part.top + 1
    if (part.area < ACCENT_MIN_AREA_PX) continue
    if (part.area > ink * ACCENT_MAX_INK_SHARE) continue
    const solidBox = Math.max(1, partWidth - 1) * Math.max(1, partHeight - 1)
    if (part.weight < solidBox * ACCENT_MIN_FILL) continue
    const others = marks.filter((mark) => mark !== part)
    if (others.length > 0 && Math.max(partWidth, partHeight) < usualMark(others) * ACCENT_MIN_SIZE_VS_MARKS) continue
    // An accent sits clear of the words: beside them, above them or below them, never among them.
    // A dash, a hyphen and a full stop all fail this, because they stand within the writing.
    const words = {
      left: Math.min(...others.map((other) => other.left)),
      right: Math.max(...others.map((other) => other.right)),
      top: Math.min(...others.map((other) => other.top)),
      bottom: Math.max(...others.map((other) => other.bottom)),
    }
    const clearOfWords = others.length === 0
      || part.right < words.left || part.left > words.right
      || part.bottom < words.top || part.top > words.bottom
    if (!clearOfWords) continue
    if (part.core === 0) continue
    const fill: [number, number, number] = [part.r / part.core, part.g / part.core, part.b / part.core]
    // Edge pixels are the block's colour mixed with what is behind it, so only the core is judged.
    let flat = true
    for (let y = part.top; y <= part.bottom && flat; y += 1) {
      for (let x = part.left; x <= part.right; x += 1) {
        const index = y * width + x
        if (labels[index] !== label || rgba[index * 4 + 3] < ACCENT_CORE_ALPHA) continue
        if (Math.abs(rgba[index * 4] - fill[0]) > ACCENT_MAX_COLOUR_SPREAD
          || Math.abs(rgba[index * 4 + 1] - fill[1]) > ACCENT_MAX_COLOUR_SPREAD
          || Math.abs(rgba[index * 4 + 2] - fill[2]) > ACCENT_MAX_COLOUR_SPREAD) {
          flat = false
          break
        }
      }
    }
    if (!flat) continue
    shapes.push({
      box: { x: boxX + part.left, y: boxY + part.top, width: partWidth, height: partHeight },
      fill: toHex(...fill),
      borderRadiusPx: 0,
    })
    clear(label)
  }
  return shapes.length > 0 ? { shapes, textRgba } : null
}

export function snapColor(color: string, palette: string[]): string {
  if (palette.length === 0) return color.toLowerCase()
  const [r, g, b] = hexToRgb(color)
  let best = palette[0]
  let bestDistance = Infinity
  for (const candidate of palette) {
    const [cr, cg, cb] = hexToRgb(candidate)
    const distance = (r - cr) ** 2 + (g - cg) ** 2 + (b - cb) ** 2
    if (distance < bestDistance) {
      best = candidate
      bestDistance = distance
    }
  }
  return best
}

function normalizedBox(box: [number, number, number, number], canvas: { width: number; height: number }) {
  const [x1, y1, x2, y2] = box
  const x = Math.max(0, Math.min(x1, canvas.width - 1))
  const y = Math.max(0, Math.min(y1, canvas.height - 1))
  return {
    x: round(x / canvas.width),
    y: round(y / canvas.height),
    width: round((Math.min(x2, canvas.width) - x) / canvas.width),
    height: round((Math.min(y2, canvas.height) - y) / canvas.height),
  }
}

export function buildSeedreamCanvaManifest(params: {
  position: number
  sourceVariantId: string
  canvas: { width: number; height: number; background: string }
  baseUrl: string
  layers: SeedreamCanvaLayerInput[]
  text: Map<number, {
    spec: SeedreamTextLayerSpec
    geometry: SeedreamTextGeometry
    shape?: SeedreamShapeSplit
    accents?: SeedreamAccentShape[]
  }>
  shade?: SeedreamShade | null
}): EditableCarouselManifest {
  const prefix = `slide-${params.position}-seedream`
  const textByZ = fitSeedreamCanvaFonts(params.text, params.canvas)
  // The shade sits over every picture layer; editable text and boxes are lifted above it.
  const shadeZ = params.shade ? Math.max(0, ...params.layers.map((layer) => layer.zIndex)) + 1 : 0
  const elements: EditableCarouselElement[] = [{
    id: `${prefix}-background`,
    name: 'Background',
    type: 'image',
    src: params.baseUrl,
    box: { x: 0, y: 0, width: 1, height: 1 },
    zIndex: 0,
    locked: false,
    origin: 'detected',
    warnings: [],
    fit: 'fill',
    objectPosition: '50% 50%',
    alt: 'Background',
  }]
  for (const layer of [...params.layers].sort((left, right) => left.zIndex - right.zIndex)) {
    const name = (layer.name ?? `Layer ${layer.zIndex}`).slice(0, 120)
    const text = textByZ.get(layer.zIndex)
    if (text) {
      const { spec, geometry, shape, accents } = text
      // Same z as the text and pushed first, so the export's stable sort keeps these underneath.
      for (const [accentIndex, accent] of (accents ?? []).entries()) {
        elements.push({
          id: `${prefix}-z${layer.zIndex}-accent-${accentIndex + 1}`,
          name: `${name} accent`.slice(0, 120),
          type: 'rectangle',
          box: normalizedBox([accent.box.x, accent.box.y, accent.box.x + accent.box.width, accent.box.y + accent.box.height], params.canvas),
          zIndex: layer.zIndex + shadeZ,
          locked: false,
          origin: 'detected',
          warnings: [],
          fill: accent.fill,
          borderRadiusPx: accent.borderRadiusPx,
        })
      }
      if (shape) {
        elements.push({
          id: `${prefix}-z${layer.zIndex}-shape`,
          name: `${name} box`.slice(0, 120),
          type: 'rectangle',
          box: normalizedBox([shape.box.x, shape.box.y, shape.box.x + shape.box.width, shape.box.y + shape.box.height], params.canvas),
          zIndex: layer.zIndex + shadeZ,
          locked: false,
          origin: 'detected',
          warnings: [],
          fill: shape.fill,
          borderRadiusPx: shape.borderRadiusPx,
        })
      }
      const spans = spec.lines.flatMap((line, lineIndex) => line.map((run, runIndex) => {
        const next = line[runIndex + 1]
        const gap = next && /\S$/.test(run.text) && /^\S/.test(next.text) ? ' ' : ''
        const closeLine = runIndex === line.length - 1 && lineIndex < spec.lines.length - 1
        return {
          text: `${run.text}${gap}${closeLine ? '\n' : ''}`,
          // A colour handed over by another layer is not in this layer's pixels, so snapping it to
          // them would paint it back over in the surrounding colour.
          color: run.exact ? run.color.toLowerCase() : snapColor(run.color, geometry.palette),
        }
      }))
      const lineText = spec.lines.map((line) => joinSeedreamLineRuns(line))
      elements.push({
        id: `${prefix}-z${layer.zIndex}-text`,
        name,
        type: 'text',
        box: geometry.box,
        zIndex: layer.zIndex + shadeZ,
        locked: false,
        origin: 'detected',
        warnings: [],
        text: lineText.join('\n'),
        spans,
        color: spans[0]?.color ?? '#000000',
        fontFamily: geometry.fontFamily ?? spec.fontFamily,
        fontSizePx: geometry.fontSizePx,
        fontWeight: geometry.fontWeight ?? spec.fontWeight,
        ...(spec.italic ? { italic: true } : {}),
        lineHeight: round(geometry.lineSpacingPx / geometry.fontSizePx, 3),
        lineSpacingPx: geometry.lineSpacingPx,
        ...(geometry.letterSpacingEm ? { letterSpacingEm: geometry.letterSpacingEm } : {}),
        align: spec.align,
        paddingPx: 0,
        borderRadiusPx: 0,
        maxLines: lineText.length,
      })
      continue
    }
    elements.push({
      id: `${prefix}-z${layer.zIndex}-image`,
      name,
      type: 'image',
      src: layer.url,
      box: normalizedBox(layer.box, params.canvas),
      zIndex: layer.zIndex,
      locked: false,
      origin: 'detected',
      warnings: [],
      fit: 'fill',
      objectPosition: '50% 50%',
      alt: name,
    })
  }
  if (params.shade) {
    elements.push({
      id: `${prefix}-shade`,
      name: 'Shade',
      type: 'image',
      src: params.shade.src,
      box: normalizedBox(params.shade.box, params.canvas),
      zIndex: shadeZ,
      locked: false,
      origin: 'detected',
      warnings: [],
      fit: 'fill',
      objectPosition: '50% 50%',
      alt: 'Shade',
    })
  }
  return parseEditableCarouselManifest({
    manifestVersion: 1,
    revision: 1,
    canvas: params.canvas,
    provenance: {
      fixture: SEEDREAM_CANVA_MANIFEST_FIXTURE,
      sourceVariantId: params.sourceVariantId,
      sourceMethod: 'ai_reference',
    },
    elements,
  })
}

/**
 * Seedream returns layers up to twice the size of the box they fill. Store them at the placed size
 * (never enlarged) so a multi-slide Canva file stays within the export budget.
 */
export async function fitLayerToBox(bytes: Buffer, box: [number, number, number, number]): Promise<Buffer> {
  const width = Math.max(1, box[2] - box[0])
  const height = Math.max(1, box[3] - box[1])
  const meta = await sharp(bytes).metadata()
  if (!meta.width || !meta.height || (meta.width <= width && meta.height <= height)) return bytes
  const fitted = await sharp(bytes).resize(width, height, { fit: 'fill' }).png({ compressionLevel: 9 }).toBuffer()
  return fitted.length < bytes.length ? fitted : bytes
}

/** Scale a layer PNG into its canvas box and return raw RGBA for measuring. */
export async function rasterizeLayerIntoBox(bytes: Buffer, box: [number, number, number, number]) {
  const width = Math.max(1, box[2] - box[0])
  const height = Math.max(1, box[3] - box[1])
  const { data } = await sharp(bytes)
    .ensureAlpha()
    .resize(width, height, { fit: 'fill' })
    .raw()
    .toBuffer({ resolveWithObject: true })
  return { rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength), width, height }
}

export type SeedreamShade = {
  /** Black PNG whose alpha is the shade, as a data URL. */
  src: string
  /** [x1, y1, x2, y2] in canvas pixels. */
  box: [number, number, number, number]
}

/** The shade is found at this fraction of the canvas size; it is smooth, so detail is not lost. */
const SHADE_SCALE = 0.25
/** Stacked pixels darker than this carry too little light to say how much a shade darkened them. */
const SHADE_MIN_LIGHT = 24
/** Shade weaker than this is layer noise, not a fade. */
const SHADE_MIN_ALPHA = 0.1
/** A real fade darkens at least this much of the slide by a quarter or more. */
const SHADE_MIN_COVERAGE = 0.01

/**
 * Recover a dark overlay (a fade behind a headline, a shadow) that Seedream baked into the
 * background, where the layers above now cover it. Stack the layers again and compare with the
 * original slide: where the original is darker than the stack, a black overlay of alpha
 * 1 - original / stack explains it. Returns null when the stack already matches.
 */
export async function buildSeedreamShadeLayer(params: {
  original: Buffer
  background: Buffer
  /** Every layer above the background; `editable` ones become Canva text or boxes and sit above the shade. */
  layers: Array<{ bytes: Buffer; box: [number, number, number, number]; editable?: boolean }>
  canvas: { width: number; height: number }
}): Promise<SeedreamShade | null> {
  const { canvas } = params
  const overlays = await Promise.all(params.layers.map(async ({ bytes, box, editable }) => ({
    editable,
    input: await sharp(bytes)
      .ensureAlpha()
      .resize(Math.max(1, box[2] - box[0]), Math.max(1, box[3] - box[1]), { fit: 'fill' })
      .png()
      .toBuffer(),
    left: box[0],
    top: box[1],
  })))
  const stack = await sharp(params.background)
    .resize(canvas.width, canvas.height, { fit: 'fill' })
    .composite(overlays.filter(({ left, top }) => left < canvas.width && top < canvas.height).map(({ input, left, top }) => ({ input, left, top })))
    .png()
    .toBuffer()
  const editable = overlays.filter((overlay) => overlay.editable && overlay.left < canvas.width && overlay.top < canvas.height)

  const width = Math.max(1, Math.round(canvas.width * SHADE_SCALE))
  const height = Math.max(1, Math.round(canvas.height * SHADE_SCALE))
  const light = async (image: Buffer) => (await sharp(image)
    .flatten({ background: '#000000' })
    .resize(width, height, { fit: 'fill' })
    .greyscale()
    .raw()
    .toBuffer())
  const [stacked, original] = await Promise.all([light(stack), light(params.original)])
  // Canva redraws text in its own font, so under the letters the shade is filled in from around them.
  const covered = editable.length > 0
    ? await sharp({ create: { width: canvas.width, height: canvas.height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite(editable.map(({ input, left, top }) => ({ input, left, top })))
      .png()
      .toBuffer()
      .then((image) => sharp(image).resize(width, height, { fit: 'fill' }).extractChannel(3).raw().toBuffer())
    : null

  const raw = Buffer.alloc(width * height)
  const known = Buffer.alloc(width * height)
  for (let index = 0; index < raw.length; index += 1) {
    if (stacked[index] < SHADE_MIN_LIGHT || (covered && covered[index] > 16)) continue
    raw[index] = Math.round(Math.max(0, Math.min(1, 1 - original[index] / stacked[index])) * 255)
    known[index] = 255
  }
  // Blur only the measured pixels (blur of shade / blur of coverage): single-pixel differences
  // between the layers and the original fade away, and pixels too dark to measure take their
  // neighbours' shade instead of pulling the edge of a fade down to nothing.
  const blur = (buffer: Buffer) => sharp(buffer, { raw: { width, height, channels: 1 } })
    .blur(2)
    .extractChannel(0)
    .raw()
    .toBuffer()
  const [shadeSum, knownSum] = await Promise.all([blur(raw), blur(known)])
  const alpha = Buffer.alloc(width * height)
  for (let index = 0; index < alpha.length; index += 1) {
    if (knownSum[index] >= 32) alpha[index] = Math.round((shadeSum[index] / knownSum[index]) * 255)
  }

  let strong = 0
  let x1 = width
  let y1 = height
  let x2 = -1
  let y2 = -1
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x
      if (alpha[index] < SHADE_MIN_ALPHA * 255) {
        alpha[index] = 0
        continue
      }
      if (alpha[index] >= 64) strong += 1
      x1 = Math.min(x1, x)
      y1 = Math.min(y1, y)
      x2 = Math.max(x2, x)
      y2 = Math.max(y2, y)
    }
  }
  if (x2 < x1 || strong < width * height * SHADE_MIN_COVERAGE) return null

  const cropWidth = x2 - x1 + 1
  const cropHeight = y2 - y1 + 1
  const rgba = Buffer.alloc(cropWidth * cropHeight * 4)
  for (let y = 0; y < cropHeight; y += 1) {
    for (let x = 0; x < cropWidth; x += 1) {
      rgba[(y * cropWidth + x) * 4 + 3] = alpha[(y + y1) * width + x + x1]
    }
  }
  const png = await sharp(rgba, { raw: { width: cropWidth, height: cropHeight, channels: 4 } })
    .png({ compressionLevel: 9 })
    .toBuffer()
  const toCanvas = (value: number, size: number) => Math.min(size, Math.round(value / SHADE_SCALE))
  return {
    src: `data:image/png;base64,${png.toString('base64')}`,
    box: [toCanvas(x1, canvas.width), toCanvas(y1, canvas.height), toCanvas(x2 + 1, canvas.width), toCanvas(y2 + 1, canvas.height)],
  }
}
