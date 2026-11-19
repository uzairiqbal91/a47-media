/**
 * ENG-1543 — the painted slide is scaled to the carousel canvas without cropping, then the real
 * logo file is laid on top. The painter is not asked to draw the logo, and the canvas is not
 * trimmed to fit it.
 */
import sharp from 'sharp'

import { brandLogoOverlay } from '@/lib/content/carousel-satori-compositor'
import { pictureBlurSigma } from '@/lib/content/carousel-style-reference-clean'
import { resolveInstagramCarouselSafeZone } from '@/lib/content/carousel-safe-areas'
import type { CarouselNormalizedBox } from '@/lib/content/carousel-style-profile'
import { safeLogoPlacement } from '@/lib/brand/logo-placement'
import { carouselPaintSize } from '@/lib/brand/style-generation-plan'

/** Seedream's larger 4:5 paint (and any other size) becomes the product canvas. `contain` does not crop. */
export async function fitPaintedToCarousel(bytes: Buffer): Promise<Buffer> {
  const { width, height } = carouselPaintSize()
  const meta = await sharp(bytes).metadata()
  if (meta.width === width && meta.height === height) return bytes
  return sharp(bytes)
    .resize(width, height, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 1 } })
    .png()
    .toBuffer()
}

/**
 * The example's page colour, from its edge pixels, and whether the page is a flat colour (low spread)
 * or a picture. The middle is skipped: that is where the words and pictures sit.
 */
export async function measureExamplePage(bytes: Buffer): Promise<{ background: string; solid: boolean }> {
  const size = 48
  const { data } = await sharp(bytes).removeAlpha().resize(size, size, { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true })
  const edge: Array<[number, number, number]> = []
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (x > 2 && x < size - 3 && y > 2 && y < size - 3) continue
      const at = (y * size + x) * 3
      edge.push([data[at]!, data[at + 1]!, data[at + 2]!])
    }
  }
  const median = (channel: 0 | 1 | 2) => [...edge].map((pixel) => pixel[channel]).sort((a, b) => a - b)[Math.floor(edge.length / 2)]!
  const centre: [number, number, number] = [median(0), median(1), median(2)]
  const near = edge.filter((pixel) => pixel.every((value, channel) => Math.abs(value - centre[channel]!) < 24)).length
  const hex = `#${centre.map((value) => value.toString(16).padStart(2, '0')).join('')}`
  return { background: hex, solid: near / edge.length > 0.7 }
}

/** Parts that carry words or a name: each becomes a bar. Panels, gradients and dividers stay as they are. */
const WORD_ROLES = new Set([
  'headline', 'body', 'logo', 'pill', 'footer', 'date_badge', 'brand_mark', 'source_footer', 'cta', 'generic',
  'person_name', 'job_title', 'organization_name', 'product_name', 'event_name',
])
/** Parts that are pictures: blurred, so their shape stays and their content does not. */
const PICTURE_ROLES = new Set(['media', 'figure', 'screenshot', 'document', 'person_portrait', 'photo_overlay'])

/** A shade of the page colour, a step toward white on a dark page and toward black on a light one. */
export function placeholderShade(background: string): string {
  const n = parseInt(background.replace('#', ''), 16)
  const rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  const light = (0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]!) / 255
  const [target, amount] = light < 0.5 ? [255, 0.3] : [0, 0.18]
  return `#${rgb.map((value) => Math.round(value + (target - value) * amount).toString(16).padStart(2, '0')).join('')}`
}

/**
 * The example as the painter sees it: each word block becomes a plain bar a shade off the page
 * colour, pictures are blurred. The layout survives and nothing can be copied (ENG-1569: a set
 * copied "rest of world").
 */
export async function blankExamplePng(
  bytes: Buffer,
  parts: Array<{ role: string; box: CarouselNormalizedBox }>,
  background: string,
): Promise<Buffer> {
  const meta = await sharp(bytes).metadata()
  const width = meta.width ?? 0
  const height = meta.height ?? 0
  if (!width || !height) return sharp(bytes).png().toBuffer()
  const blurs: sharp.OverlayOptions[] = []
  const bars: sharp.OverlayOptions[] = []
  const bar = placeholderShade(background)
  for (const part of parts) {
    const blur = PICTURE_ROLES.has(part.role)
    if (!blur && !WORD_ROLES.has(part.role)) continue
    const left = Math.max(0, Math.floor(part.box.x * width) - 4)
    const top = Math.max(0, Math.floor(part.box.y * height) - 4)
    const w = Math.min(width - left, Math.ceil(part.box.width * width) + 8)
    const h = Math.min(height - top, Math.ceil(part.box.height * height) + 8)
    if (w < 2 || h < 2) continue
    if (blur) {
      const blurred = await sharp(bytes).extract({ left, top, width: w, height: h }).blur(pictureBlurSigma(w, h)).toBuffer()
      blurs.push({ input: blurred, left, top })
    } else {
      bars.push({ input: { create: { width: w, height: h, channels: 3, background: bar } }, left, top })
    }
  }
  // Pictures first, then bars: a headline over a photo stays a bar, not a blur of its words.
  return sharp(bytes).composite([...blurs, ...bars]).png().toBuffer()
}

/** The reference sets C–E are shown. Same pixels, no colour. */
export async function greyReferencePng(bytes: Buffer): Promise<Buffer> {
  return sharp(bytes).grayscale().png().toBuffer()
}

/**
 * Composite the workspace logo onto a finished slide. The slide's width and height do not change.
 * The logo is fitted inside its box (`brandLogoOverlay` does not crop the file).
 */
export async function layLogoOnPaintedSlide(params: {
  painted: Buffer
  logo: Buffer
  placement?: unknown
}): Promise<{ png: Buffer; box: CarouselNormalizedBox }> {
  const { width, height } = carouselPaintSize()
  const canvas = await fitPaintedToCarousel(params.painted)
  const layer = await brandLogoOverlay({
    logo: params.logo,
    width,
    height,
    logoPlacement: safeLogoPlacement(params.placement),
    instagram: resolveInstagramCarouselSafeZone({ enforcement: 'hard' }),
    background: canvas,
  })
  if (!layer) return { png: canvas, box: { x: 0, y: 0, width: 0, height: 0 } }
  const png = await sharp(canvas).composite([{ input: layer.input, left: layer.left, top: layer.top }]).png().toBuffer()
  return { png, box: layer.stamped.box }
}

function channelDist(a: readonly [number, number, number], b: readonly [number, number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

/**
 * The logo file is stamped after painting. A drawn frame or a headline letter in that rectangle
 * sits under or beside the real mark. Flag those marks so Customise can warn.
 */
export async function checkLogoArea(png: Buffer, box: CarouselNormalizedBox): Promise<'pass' | 'flagged'> {
  const { width, height } = carouselPaintSize()
  const left = Math.max(0, Math.floor(box.x * width))
  const top = Math.max(0, Math.floor(box.y * height))
  const w = Math.min(width - left, Math.max(0, Math.ceil(box.width * width)))
  const h = Math.min(height - top, Math.max(0, Math.ceil(box.height * height)))
  if (w < 8 || h < 8) return 'pass'
  const { data, info } = await sharp(png)
    .extract({ left, top, width: w, height: h })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const channels = info.channels
  const at = (x: number, y: number): [number, number, number] => {
    const i = (y * w + x) * channels
    return [data[i]!, data[i + 1]!, data[i + 2]!]
  }
  const inset = 2
  let interiorSum: [number, number, number] = [0, 0, 0]
  let interiorN = 0
  for (let y = inset; y < h - inset; y += 1) {
    for (let x = inset; x < w - inset; x += 1) {
      const pixel = at(x, y)
      interiorSum[0] += pixel[0]
      interiorSum[1] += pixel[1]
      interiorSum[2] += pixel[2]
      interiorN += 1
    }
  }
  if (interiorN === 0) return 'pass'
  const mean: [number, number, number] = [interiorSum[0] / interiorN, interiorSum[1] / interiorN, interiorSum[2] / interiorN]
  let edgeDiff = 0
  let edgeN = 0
  let interiorDiff = 0
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const onEdge = x < inset || y < inset || x >= w - inset || y >= h - inset
      const diff = channelDist(at(x, y), mean)
      if (onEdge) {
        edgeDiff += diff
        edgeN += 1
      } else {
        interiorDiff += diff
      }
    }
  }
  const edgeSpread = edgeN > 0 ? edgeDiff / edgeN : 0
  const interiorSpread = interiorDiff / interiorN
  // A thin frame: the ring is a different colour from a calm interior.
  if (edgeSpread > 36 && edgeSpread > interiorSpread * 1.8) return 'flagged'
  // A letter or mark: a small patch whose colour is not the field, even if most of the box is calm.
  const tile = 12
  for (let y = inset; y + tile <= h - inset; y += tile) {
    for (let x = inset; x + tile <= w - inset; x += tile) {
      let sum: [number, number, number] = [0, 0, 0]
      let n = 0
      for (let ty = 0; ty < tile; ty += 1) {
        for (let tx = 0; tx < tile; tx += 1) {
          const pixel = at(x + tx, y + ty)
          sum[0] += pixel[0]
          sum[1] += pixel[1]
          sum[2] += pixel[2]
          n += 1
        }
      }
      if (n > 0 && channelDist([sum[0] / n, sum[1] / n, sum[2] / n], mean) > 48) return 'flagged'
    }
  }
  return 'pass'
}
