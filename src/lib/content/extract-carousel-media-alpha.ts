import sharp from 'sharp'

import { carouselSlideCanvas, type CarouselSlideCanvas } from '@/lib/content/carousel-slide-canvas'
import type { CarouselCleanPlateBox } from './create-carousel-clean-plate'

const LOW_DIFFERENCE = 10
const HIGH_DIFFERENCE = 48
const ACTIVE_ALPHA = 32
const MIN_COVERAGE = 0.04
const MAX_CUTOUT_COVERAGE = 0.92
const MAX_ROUNDED_COVERAGE = 0.985
const MIN_LARGEST_REGION_RATIO = 0.7
const MIN_CLEAR_CORNER_RATIO = 0.35
const MAX_RECOMPOSITION_ERROR = 18

export interface CarouselMediaAlphaDiagnostics {
  coverage: number
  largestRegionRatio: number
  edgeContactRatio: number
  /** Share of each crop edge covered by the cutout; a solid run along an edge means the box may cut the artwork. */
  edgeContactBySide?: { top: number; right: number; bottom: number; left: number }
  clearCornerRatio: number
  recompositionMeanError: number
}

export type CarouselMediaAlphaResult =
  | {
      status: 'masked'
      mediaBytes: Buffer
      maskBytes: Buffer
      heatmapBytes: Buffer
      diagnostics: CarouselMediaAlphaDiagnostics
    }
  | {
      status: 'fallback'
      reasonCode: string
      diagnostics: CarouselMediaAlphaDiagnostics
    }

interface RawCrop {
  data: Buffer
  width: number
  height: number
  channels: number
}

function cropBounds(box: CarouselCleanPlateBox, canvas: CarouselSlideCanvas) {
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

async function rawCrop(source: Buffer, box: CarouselCleanPlateBox): Promise<RawCrop> {
  const canvas = await carouselSlideCanvas(source)
  const bounds = cropBounds(box, canvas)
  const result = await sharp(source)
    .resize(canvas.width, canvas.height, { fit: 'fill' })
    .extract(bounds)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  return {
    data: result.data,
    width: result.info.width,
    height: result.info.height,
    channels: result.info.channels,
  }
}

function largestConnectedRegion(alpha: Uint8Array, width: number, height: number) {
  const labels = new Int32Array(alpha.length)
  const queue = new Int32Array(alpha.length)
  const sizes = [0]
  let label = 0
  let total = 0

  for (let start = 0; start < alpha.length; start += 1) {
    if (alpha[start] < ACTIVE_ALPHA || labels[start] !== 0) continue
    label += 1
    let head = 0
    let tail = 0
    let size = 0
    queue[tail++] = start
    labels[start] = label
    while (head < tail) {
      const current = queue[head++]
      size += 1
      const x = current % width
      const y = Math.floor(current / width)
      const neighbours = [
        x > 0 ? current - 1 : -1,
        x + 1 < width ? current + 1 : -1,
        y > 0 ? current - width : -1,
        y + 1 < height ? current + width : -1,
      ]
      for (const neighbour of neighbours) {
        if (neighbour < 0 || alpha[neighbour] < ACTIVE_ALPHA || labels[neighbour] !== 0) continue
        labels[neighbour] = label
        queue[tail++] = neighbour
      }
    }
    sizes[label] = size
    total += size
  }

  let largestLabel = 0
  for (let index = 1; index < sizes.length; index += 1) {
    if (sizes[index] > (sizes[largestLabel] ?? 0)) largestLabel = index
  }
  return {
    labels,
    largestLabel,
    largestSize: sizes[largestLabel] ?? 0,
    total,
  }
}

function edgeContactRatio(alpha: Uint8Array, width: number, height: number): number {
  if (width === 1 || height === 1) return alpha.some((value) => value >= ACTIVE_ALPHA) ? 1 : 0
  let active = 0
  const perimeter = width * 2 + (height - 2) * 2
  for (let x = 0; x < width; x += 1) {
    if (alpha[x] >= ACTIVE_ALPHA) active += 1
    if (alpha[(height - 1) * width + x] >= ACTIVE_ALPHA) active += 1
  }
  for (let y = 1; y < height - 1; y += 1) {
    if (alpha[y * width] >= ACTIVE_ALPHA) active += 1
    if (alpha[y * width + width - 1] >= ACTIVE_ALPHA) active += 1
  }
  return active / Math.max(1, perimeter)
}

function edgeContactBySide(alpha: Uint8Array, width: number, height: number) {
  let top = 0
  let bottom = 0
  let left = 0
  let right = 0
  for (let x = 0; x < width; x += 1) {
    if (alpha[x] >= ACTIVE_ALPHA) top += 1
    if (alpha[(height - 1) * width + x] >= ACTIVE_ALPHA) bottom += 1
  }
  for (let y = 0; y < height; y += 1) {
    if (alpha[y * width] >= ACTIVE_ALPHA) left += 1
    if (alpha[y * width + width - 1] >= ACTIVE_ALPHA) right += 1
  }
  return {
    top: top / Math.max(1, width),
    right: right / Math.max(1, height),
    bottom: bottom / Math.max(1, width),
    left: left / Math.max(1, height),
  }
}

function clearCornerRatio(alpha: Uint8Array, width: number, height: number): number {
  const cornerWidth = Math.max(2, Math.round(width * 0.12))
  const cornerHeight = Math.max(2, Math.round(height * 0.12))
  let clear = 0
  let sampled = 0
  for (let y = 0; y < cornerHeight; y += 1) {
    for (let x = 0; x < cornerWidth; x += 1) {
      const positions = [
        y * width + x,
        y * width + (width - 1 - x),
        (height - 1 - y) * width + x,
        (height - 1 - y) * width + (width - 1 - x),
      ]
      for (const position of positions) {
        sampled += 1
        if (alpha[position] < ACTIVE_ALPHA) clear += 1
      }
    }
  }
  return clear / Math.max(1, sampled)
}

function diagnosticsFor(params: {
  alpha: Uint8Array
  width: number
  height: number
  largestSize: number
  activeBeforeFilter: number
  activeAfterFilter: number
  recompositionMeanError: number
}): CarouselMediaAlphaDiagnostics {
  return {
    coverage: params.activeAfterFilter / Math.max(1, params.alpha.length),
    largestRegionRatio: params.largestSize / Math.max(1, params.activeBeforeFilter),
    edgeContactRatio: edgeContactRatio(params.alpha, params.width, params.height),
    edgeContactBySide: edgeContactBySide(params.alpha, params.width, params.height),
    clearCornerRatio: clearCornerRatio(params.alpha, params.width, params.height),
    recompositionMeanError: params.recompositionMeanError,
  }
}

export async function extractCarouselMediaAlpha(params: {
  mediaPresent: Buffer
  mediaAbsent: Buffer
  box: CarouselCleanPlateBox
}): Promise<CarouselMediaAlphaResult> {
  const [present, absent] = await Promise.all([
    rawCrop(params.mediaPresent, params.box),
    rawCrop(params.mediaAbsent, params.box),
  ])
  if (present.width !== absent.width || present.height !== absent.height) {
    throw new Error('Carousel media alpha inputs do not share crop geometry')
  }

  const pixelCount = present.width * present.height
  const alpha = new Uint8Array(pixelCount)
  const heatmap = Buffer.alloc(pixelCount * 4)
  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    const presentAt = pixel * present.channels
    const absentAt = pixel * absent.channels
    const red = Math.abs(present.data[presentAt] - absent.data[absentAt])
    const green = Math.abs(present.data[presentAt + 1] - absent.data[absentAt + 1])
    const blue = Math.abs(present.data[presentAt + 2] - absent.data[absentAt + 2])
    const difference = Math.max(red, green, blue)
    alpha[pixel] = Math.max(0, Math.min(255,
      Math.round(((difference - LOW_DIFFERENCE) / (HIGH_DIFFERENCE - LOW_DIFFERENCE)) * 255),
    ))
    heatmap[pixel * 4] = 255
    heatmap[pixel * 4 + 1] = Math.max(0, 255 - difference * 3)
    heatmap[pixel * 4 + 2] = 0
    heatmap[pixel * 4 + 3] = Math.min(255, difference * 4)
  }

  const regions = largestConnectedRegion(alpha, present.width, present.height)
  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    if (regions.labels[pixel] !== regions.largestLabel) alpha[pixel] = 0
  }

  let activeAfterFilter = 0
  let error = 0
  const rgba = Buffer.alloc(pixelCount * 4)
  const mask = Buffer.alloc(pixelCount * 4)
  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    const presentAt = pixel * present.channels
    const absentAt = pixel * absent.channels
    const outputAt = pixel * 4
    const opacity = alpha[pixel] / 255
    if (alpha[pixel] >= ACTIVE_ALPHA) activeAfterFilter += 1
    for (let channel = 0; channel < 3; channel += 1) {
      rgba[outputAt + channel] = present.data[presentAt + channel]
      const recomposited = present.data[presentAt + channel] * opacity
        + absent.data[absentAt + channel] * (1 - opacity)
      error += Math.abs(recomposited - present.data[presentAt + channel])
      mask[outputAt + channel] = alpha[pixel]
    }
    rgba[outputAt + 3] = alpha[pixel]
    mask[outputAt + 3] = 255
  }

  const diagnostics = diagnosticsFor({
    alpha,
    width: present.width,
    height: present.height,
    largestSize: Math.min(regions.largestSize, activeAfterFilter),
    activeBeforeFilter: regions.total,
    activeAfterFilter,
    recompositionMeanError: error / Math.max(1, pixelCount * 3),
  })
  const roundedOrIrregular = diagnostics.coverage <= MAX_CUTOUT_COVERAGE
    || diagnostics.clearCornerRatio >= MIN_CLEAR_CORNER_RATIO
  const reasonCode = diagnostics.coverage < MIN_COVERAGE
    ? 'alpha_mask_coverage_low'
    : diagnostics.coverage > MAX_ROUNDED_COVERAGE || !roundedOrIrregular
      ? 'alpha_mask_rectangular'
      : diagnostics.largestRegionRatio < MIN_LARGEST_REGION_RATIO
        ? 'alpha_mask_fragmented'
        : diagnostics.recompositionMeanError > MAX_RECOMPOSITION_ERROR
          ? 'alpha_mask_recomposition_error'
          : null
  if (reasonCode) return { status: 'fallback', reasonCode, diagnostics }

  const [mediaBytes, maskBytes, heatmapBytes] = await Promise.all([
    sharp(rgba, { raw: { width: present.width, height: present.height, channels: 4 } }).png().toBuffer(),
    sharp(mask, { raw: { width: present.width, height: present.height, channels: 4 } }).png().toBuffer(),
    sharp(heatmap, { raw: { width: present.width, height: present.height, channels: 4 } }).png().toBuffer(),
  ])
  return { status: 'masked', mediaBytes, maskBytes, heatmapBytes, diagnostics }
}
