import sharp from 'sharp'
import { generateGraphicImage } from '@/lib/ai/generate-graphic-image'
import type { ReferenceSlideAnalysis } from './eval/carousel-reference-analysis'

const WIDTH = 1080
const HEIGHT = 1350
const FLAT_REGION_THRESHOLD = 0.94
const FLAT_REGION_MAX_CHANNEL_RANGE = 28
const NATIVE_DECORATION_MIN_CONFIDENCE = 0.65

export type CarouselCleanPlateBox = { x: number; y: number; width: number; height: number }
type AnalysisComponent = ReferenceSlideAnalysis['components'][number]

/**
 * Divider rules and date pills that reconstruction will restore as native shapes.
 * Clean-plate removal and native emission must use this same predicate, or the
 * decoration is left in the pixels and drawn again on top.
 */
export function isNativeCarouselDecoration(component: AnalysisComponent): boolean {
  if (component.evidence.confidence < NATIVE_DECORATION_MIN_CONFIDENCE) return false
  if (component.role === 'divider') return true
  return component.role === 'pill' && component.textPresent !== false
}

export interface CarouselCleanPlateResult {
  bytes: Buffer
  method: 'deterministic_patch' | 'gpt-image-2'
  reasonCodes: string[]
}

function removalBoxes(analysis: ReferenceSlideAnalysis): CarouselCleanPlateBox[] {
  return analysis.components
    .filter((component) =>
      isNativeCarouselDecoration(component)
      || (
        (
          component.role === 'logo'
          || component.role === 'headline'
          || component.role === 'body'
          || component.role === 'footer'
          || (component.role === 'progress' && Boolean(component.text?.trim()))
          || (component.role === 'pill' && component.textPresent !== false)
        )
        && component.evidence.confidence >= 0.55
      ),
    )
    .map((component) => component.box)
}

function expandBox(box: CarouselCleanPlateBox, marginX = 0.009, marginY = 0.006): CarouselCleanPlateBox {
  const x = Math.max(0, box.x - marginX)
  const y = Math.max(0, box.y - marginY)
  const right = Math.min(1, box.x + box.width + marginX)
  const bottom = Math.min(1, box.y + box.height + marginY)
  return { x, y, width: right - x, height: bottom - y }
}

function median(values: number[]): number {
  const sorted = [...values].sort((left, right) => left - right)
  return sorted[Math.floor(sorted.length / 2)] ?? 0
}

function hex(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0')
}

function sampleBorder(params: {
  data: Buffer
  channels: number
  width: number
  height: number
  box: CarouselCleanPlateBox
}): { color: string; uniformity: number; channelRange: number } {
  const x0 = Math.max(0, Math.floor(params.box.x * params.width))
  const y0 = Math.max(0, Math.floor(params.box.y * params.height))
  const x1 = Math.min(params.width - 1, Math.ceil((params.box.x + params.box.width) * params.width))
  const y1 = Math.min(params.height - 1, Math.ceil((params.box.y + params.box.height) * params.height))
  const border = Math.max(4, Math.round(Math.min(params.width, params.height) * 0.006))
  const pixels: Array<[number, number, number]> = []
  const push = (x: number, y: number) => {
    const offset = (y * params.width + x) * params.channels
    pixels.push([params.data[offset], params.data[offset + 1], params.data[offset + 2]])
  }
  for (let x = x0; x <= x1; x += 2) {
    for (let delta = 1; delta <= border; delta += 2) {
      if (y0 - delta >= 0) push(x, y0 - delta)
      if (y1 + delta < params.height) push(x, y1 + delta)
    }
  }
  for (let y = y0; y <= y1; y += 2) {
    for (let delta = 1; delta <= border; delta += 2) {
      if (x0 - delta >= 0) push(x0 - delta, y)
      if (x1 + delta < params.width) push(x1 + delta, y)
    }
  }
  if (pixels.length === 0) return { color: '#000000', uniformity: 0, channelRange: 255 }
  const rgb: [number, number, number] = [
    median(pixels.map((pixel) => pixel[0])),
    median(pixels.map((pixel) => pixel[1])),
    median(pixels.map((pixel) => pixel[2])),
  ]
  const close = pixels.filter((pixel) =>
    Math.abs(pixel[0] - rgb[0]) + Math.abs(pixel[1] - rgb[1]) + Math.abs(pixel[2] - rgb[2]) <= 54,
  ).length / pixels.length
  const channelRange = Math.max(...[0, 1, 2].map((channel) => {
    const values = pixels.map((pixel) => pixel[channel])
    return Math.max(...values) - Math.min(...values)
  }))
  return { color: `#${hex(rgb[0])}${hex(rgb[1])}${hex(rgb[2])}`, uniformity: close, channelRange }
}

function intersectionArea(left: CarouselCleanPlateBox, right: CarouselCleanPlateBox): number {
  const width = Math.max(0, Math.min(left.x + left.width, right.x + right.width) - Math.max(left.x, right.x))
  const height = Math.max(0, Math.min(left.y + left.height, right.y + right.height) - Math.max(left.y, right.y))
  return width * height
}

export async function createDeterministicCarouselPatch(
  source: Buffer,
  boxes: CarouselCleanPlateBox[],
  protectedBoxes: CarouselCleanPlateBox[] = [],
): Promise<Buffer | null> {
  const normalized = await sharp(source).resize(WIDTH, HEIGHT, { fit: 'fill' }).removeAlpha().raw()
    .toBuffer({ resolveWithObject: true })
  const patches = boxes.map((box) => {
    const expanded = expandBox(box)
    return { box: expanded, ...sampleBorder({
      data: normalized.data,
      channels: normalized.info.channels,
      width: normalized.info.width,
      height: normalized.info.height,
      box: expanded,
    }) }
  })
  if (patches.some((patch) =>
    patch.uniformity < FLAT_REGION_THRESHOLD
    || patch.channelRange > FLAT_REGION_MAX_CHANNEL_RANGE
    || protectedBoxes.some((protectedBox) => intersectionArea(patch.box, protectedBox) > 0),
  )) return null
  const rectangles = patches.map((patch) => {
    const x = Math.round(patch.box.x * WIDTH)
    const y = Math.round(patch.box.y * HEIGHT)
    const width = Math.max(1, Math.round(patch.box.width * WIDTH))
    const height = Math.max(1, Math.round(patch.box.height * HEIGHT))
    return `<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${patch.color}"/>`
  }).join('')
  const overlay = Buffer.from(`<svg width="${WIDTH}" height="${HEIGHT}" xmlns="http://www.w3.org/2000/svg">${rectangles}</svg>`)
  return sharp(source)
    .resize(WIDTH, HEIGHT, { fit: 'fill' })
    .composite([{ input: overlay, left: 0, top: 0 }])
    .png()
    .toBuffer()
}

async function generatedCleanPlate(params: {
  sourceImageUrl: string
  headline: string
}): Promise<Buffer> {
  const generated = await generateGraphicImage({
    model: 'gpt-image-2',
    prompt: `Create a clean editable background from this finished carousel slide.

Remove every readable word, letter, number, slide counter, logo, watermark, badge label, and text-shaped mark. Also remove divider rules and date-pill outlines or fills that sit with the copy; those will be restored as separate editable shapes. Preserve the same composition, photographic subjects, crops, lighting, palette, texture, graphic panels, and empty-space structure. Reconstruct the pixels hidden underneath the removed content naturally. Do not add replacement copy, symbols, logos, new objects, or replacement divider/pill decorations. The result must be the same 4:5 slide as a text-free and logo-free clean plate.

The original headline begins "${params.headline.slice(0, 120)}"; it is removal context only and must not appear in the result.`,
    aspectRatio: '4:5',
    resolution: '1K',
    quality: 'medium',
    referenceImageUrls: [params.sourceImageUrl],
    referenceLabels: ['finished_slide_to_clean'],
    budgetMs: 150_000,
  })
  return sharp(generated.bytes).resize(WIDTH, HEIGHT, { fit: 'cover' }).png().toBuffer()
}

export async function createCarouselCleanPlate(params: {
  source: Buffer
  sourceImageUrl: string
  headline: string
  analysis: ReferenceSlideAnalysis
}): Promise<CarouselCleanPlateResult> {
  const boxes = removalBoxes(params.analysis)
  if (boxes.length === 0) {
    throw new Error('No removable text or logo regions were detected')
  }
  const protectedBoxes = params.analysis.components
    .filter((component) => ['media', 'figure', 'screenshot', 'document'].includes(component.role))
    .filter((component) => component.evidence.confidence >= 0.6)
    .map((component) => component.box)
  const deterministic = await createDeterministicCarouselPatch(params.source, boxes, protectedBoxes)
  if (deterministic) {
    return { bytes: deterministic, method: 'deterministic_patch', reasonCodes: [] }
  }
  const generated = await generatedCleanPlate({
    sourceImageUrl: params.sourceImageUrl,
    headline: params.headline,
  })
  return {
    bytes: generated,
    method: 'gpt-image-2',
    reasonCodes: [],
  }
}
