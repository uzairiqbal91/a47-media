import sharp from 'sharp'

import {
  parseEditableCarouselManifest,
  type EditableCarouselElement,
  type EditableCarouselManifest,
} from './editable-carousel-manifest'
import type { SeedreamTextLayerSpec } from './carousel-seedream-canva-vision'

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
}

type Band = { top: number; bottom: number }

const DESCENDERS = /[gjpqy,;]/
const ASCENDERS = /[A-Z0-9bdfhklt!?'"&@#$%()[\]{}/\\|]/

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

function median(values: number[]): number {
  const sorted = [...values].sort((left, right) => left - right)
  return sorted[Math.floor(sorted.length / 2)] ?? 0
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
  canvas: { width: number; height: number }
  lines: string[]
  align: 'left' | 'center' | 'right'
}): SeedreamTextGeometry | null {
  const { rgba, width, height } = params
  const alpha = new Uint8Array(width * height)
  let minX = width
  let maxX = -1
  const buckets = new Map<string, { count: number; r: number; g: number; b: number }>()
  let solid = 0
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x
      const a = rgba[index * 4 + 3]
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
  const sizes = sameCount
    ? bands.map((band, index) => (band.bottom - band.top) / inkHeightEm(params.lines[index]))
    : [(bands.at(-1)!.bottom - bands[0].top) / Math.max(1, lineCount) / 1.15]
  const fontSizePx = Math.max(8, median(sizes))
  // Baseline = ink top + the line's ascent (cap height, or x-height for lowercase-only lines).
  const baseline = (band: Band, line: string) => band.top + inkAscentEm(line) * fontSizePx
  const lineSpacingPx = lineCount > 1
    ? sameCount
      ? Math.max(fontSizePx * 0.8,
        (baseline(bands.at(-1)!, params.lines.at(-1)!) - baseline(bands[0], params.lines[0])) / (lineCount - 1))
      : Math.max(fontSizePx * 0.8, (bands.at(-1)!.bottom - bands[0].top - fontSizePx * 0.93) / (lineCount - 1))
    : fontSizePx * 1.2

  const firstBaseline = boxY + baseline(bands[0], params.lines[0])
  // PowerPoint and Canva place the first baseline about 0.8 of the exact line spacing below the top.
  const top = firstBaseline - lineSpacingPx * 0.8
  const inkLeft = boxX + minX
  const inkRight = boxX + maxX + 1
  const inkWidth = inkRight - inkLeft
  const boxWidth = inkWidth * 1.1 + fontSizePx * 0.2
  const left = params.align === 'center'
    ? (inkLeft + inkRight) / 2 - boxWidth / 2
    : params.align === 'right'
      ? inkRight - boxWidth + fontSizePx * 0.05
      : inkLeft - fontSizePx * 0.05
  const boxHeight = lineSpacingPx * lineCount + fontSizePx * 0.3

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
  }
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
  text: Map<number, { spec: SeedreamTextLayerSpec; geometry: SeedreamTextGeometry; shape?: SeedreamShapeSplit }>
}): EditableCarouselManifest {
  const prefix = `slide-${params.position}-seedream`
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
    const text = params.text.get(layer.zIndex)
    if (text) {
      const { spec, geometry, shape } = text
      if (shape) {
        // Same z as the text and pushed first, so the export's stable sort keeps the box underneath.
        elements.push({
          id: `${prefix}-z${layer.zIndex}-shape`,
          name: `${name} box`.slice(0, 120),
          type: 'rectangle',
          box: normalizedBox([shape.box.x, shape.box.y, shape.box.x + shape.box.width, shape.box.y + shape.box.height], params.canvas),
          zIndex: layer.zIndex,
          locked: false,
          origin: 'detected',
          warnings: [],
          fill: shape.fill,
          borderRadiusPx: shape.borderRadiusPx,
        })
      }
      const spans = spec.lines.flatMap((line, lineIndex) => line.map((run, runIndex) => ({
        text: runIndex === line.length - 1 && lineIndex < spec.lines.length - 1 ? `${run.text}\n` : run.text,
        color: snapColor(run.color, geometry.palette),
      })))
      const lineText = spec.lines.map((line) => line.map((run) => run.text).join(''))
      elements.push({
        id: `${prefix}-z${layer.zIndex}-text`,
        name,
        type: 'text',
        box: geometry.box,
        zIndex: layer.zIndex,
        locked: false,
        origin: 'detected',
        warnings: [],
        text: lineText.join('\n'),
        spans,
        color: spans[0]?.color ?? '#000000',
        fontFamily: spec.fontFamily,
        fontSizePx: geometry.fontSizePx,
        fontWeight: spec.fontWeight,
        lineHeight: round(geometry.lineSpacingPx / geometry.fontSizePx, 3),
        lineSpacingPx: geometry.lineSpacingPx,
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
