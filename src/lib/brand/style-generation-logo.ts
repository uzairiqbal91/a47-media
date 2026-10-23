/**
 * ENG-1543 — the painted slide is scaled to the carousel canvas without cropping, then the real
 * logo file is laid on top. The painter is not asked to draw the logo, and the canvas is not
 * trimmed to fit it.
 */
import sharp from 'sharp'

import { brandLogoOverlay } from '@/lib/content/carousel-satori-compositor'
import { resolveInstagramCarouselSafeZone } from '@/lib/content/carousel-safe-areas'
import type { CarouselNormalizedBox } from '@/lib/content/carousel-style-profile'
import { safeLogoPlacement } from '@/lib/brand/logo-placement'
import { carouselPaintSize } from '@/lib/brand/style-generation-plan'

/** Seedream's larger 3:4 paint (and any other size) becomes the product canvas. `contain` does not crop. */
export async function fitPaintedToCarousel(bytes: Buffer): Promise<Buffer> {
  const { width, height } = carouselPaintSize()
  const meta = await sharp(bytes).metadata()
  if (meta.width === width && meta.height === height) return bytes
  return sharp(bytes)
    .resize(width, height, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 1 } })
    .png()
    .toBuffer()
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
