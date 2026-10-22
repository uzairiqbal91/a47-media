import sharp from 'sharp'

import { carouselSlideCanvas, type CarouselSlideCanvas } from '@/lib/content/carousel-slide-canvas'
import type { EditableCarouselBox } from './editable-carousel-manifest'

const LOW_DIFFERENCE = 14
const HIGH_DIFFERENCE = 72
const ACTIVE_ALPHA = 40
const MIN_COVERAGE = 0.015
const MAX_COVERAGE = 0.62
const MIN_COMPONENT_PIXELS = 10
const MAX_RECOMPOSITION_ERROR = 15

export interface StylizedTextDiagnostics {
  coverage: number
  retainedComponents: number
  recompositionMeanError: number
}

export type StylizedTextLayerResult =
  | { status: 'extracted'; bytes: Buffer; box: EditableCarouselBox; diagnostics: StylizedTextDiagnostics }
  | { status: 'fallback'; reasonCode: string; diagnostics: StylizedTextDiagnostics }

function cropBounds(box: EditableCarouselBox, canvas: CarouselSlideCanvas) {
  const { width: CANVAS_WIDTH, height: CANVAS_HEIGHT } = canvas
  const left = Math.max(0, Math.floor(box.x * CANVAS_WIDTH))
  const top = Math.max(0, Math.floor(box.y * CANVAS_HEIGHT))
  return {
    left,
    top,
    width: Math.min(CANVAS_WIDTH - left, Math.max(1, Math.ceil(box.width * CANVAS_WIDTH))),
    height: Math.min(CANVAS_HEIGHT - top, Math.max(1, Math.ceil(box.height * CANVAS_HEIGHT))),
  }
}

async function rawCrop(source: Buffer, box: EditableCarouselBox) {
  const canvas = await carouselSlideCanvas(source)
  const result = await sharp(source)
    .resize(canvas.width, canvas.height, { fit: 'fill' })
    .extract(cropBounds(box, canvas))
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  return { data: result.data, width: result.info.width, height: result.info.height, channels: result.info.channels }
}

function retainTextComponents(alpha: Uint8Array, width: number, height: number): number {
  const visited = new Uint8Array(alpha.length)
  const queue = new Int32Array(alpha.length)
  let retained = 0
  for (let start = 0; start < alpha.length; start += 1) {
    if (alpha[start] < ACTIVE_ALPHA || visited[start]) continue
    let head = 0
    let tail = 0
    queue[tail++] = start
    visited[start] = 1
    while (head < tail) {
      const current = queue[head++]
      const x = current % width
      const y = Math.floor(current / width)
      const neighbours = [
        x > 0 ? current - 1 : -1,
        x + 1 < width ? current + 1 : -1,
        y > 0 ? current - width : -1,
        y + 1 < height ? current + width : -1,
      ]
      for (const neighbour of neighbours) {
        if (neighbour < 0 || alpha[neighbour] < ACTIVE_ALPHA || visited[neighbour]) continue
        visited[neighbour] = 1
        queue[tail++] = neighbour
      }
    }
    if (tail >= MIN_COMPONENT_PIXELS) {
      retained += 1
    } else {
      for (let index = 0; index < tail; index += 1) alpha[queue[index]] = 0
    }
  }
  return retained
}

/** Recover the original rendered lettering while keeping its disconnected glyphs and distress. */
export async function extractCarouselStylizedTextLayer(params: {
  source: Buffer
  cleanBackground: Buffer
  box: EditableCarouselBox
}): Promise<StylizedTextLayerResult> {
  const [source, clean] = await Promise.all([
    rawCrop(params.source, params.box),
    rawCrop(params.cleanBackground, params.box),
  ])
  if (source.width !== clean.width || source.height !== clean.height) {
    throw new Error('Stylized text inputs do not share crop geometry')
  }

  const pixelCount = source.width * source.height
  const alpha = new Uint8Array(pixelCount)
  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    const sourceAt = pixel * source.channels
    const cleanAt = pixel * clean.channels
    const difference = Math.max(
      Math.abs(source.data[sourceAt] - clean.data[cleanAt]),
      Math.abs(source.data[sourceAt + 1] - clean.data[cleanAt + 1]),
      Math.abs(source.data[sourceAt + 2] - clean.data[cleanAt + 2]),
    )
    alpha[pixel] = Math.max(0, Math.min(255,
      Math.round(((difference - LOW_DIFFERENCE) / (HIGH_DIFFERENCE - LOW_DIFFERENCE)) * 255),
    ))
  }

  const retainedComponents = retainTextComponents(alpha, source.width, source.height)
  let active = 0
  let error = 0
  const rgba = Buffer.alloc(pixelCount * 4)
  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    const sourceAt = pixel * source.channels
    const cleanAt = pixel * clean.channels
    const outputAt = pixel * 4
    const opacity = alpha[pixel] / 255
    if (alpha[pixel] >= ACTIVE_ALPHA) active += 1
    for (let channel = 0; channel < 3; channel += 1) {
      rgba[outputAt + channel] = source.data[sourceAt + channel]
      const recomposited = source.data[sourceAt + channel] * opacity
        + clean.data[cleanAt + channel] * (1 - opacity)
      error += Math.abs(recomposited - source.data[sourceAt + channel])
    }
    rgba[outputAt + 3] = alpha[pixel]
  }

  const diagnostics = {
    coverage: active / Math.max(1, pixelCount),
    retainedComponents,
    recompositionMeanError: error / Math.max(1, pixelCount * 3),
  }
  const reasonCode = diagnostics.coverage < MIN_COVERAGE
    ? 'stylized_text_coverage_low'
    : diagnostics.coverage > MAX_COVERAGE
      ? 'stylized_text_coverage_high'
      : diagnostics.retainedComponents < 2
        ? 'stylized_text_fragment_count_low'
        : diagnostics.recompositionMeanError > MAX_RECOMPOSITION_ERROR
          ? 'stylized_text_recomposition_error'
          : null
  if (reasonCode) return { status: 'fallback', reasonCode, diagnostics }

  const bytes = await sharp(rgba, {
    raw: { width: source.width, height: source.height, channels: 4 },
  }).png().toBuffer()
  return { status: 'extracted', bytes, box: params.box, diagnostics }
}
