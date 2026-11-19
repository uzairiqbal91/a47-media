import sharp from 'sharp'
import { CAROUSEL_ASPECT_RATIO, CAROUSEL_RENDER_WIDTH, snapCarouselFrameHeight } from '@/lib/content/carousel-render-contract'
import { aspectRatioLabel } from '@/lib/media/aspect-ratio-label'
import { PICTURE_INPUT_PIXEL_LIMIT } from '@/lib/storage/compact-picture'
import { downloadStoredImageAsBase64 } from '@/lib/storage/stored-picture-fetch'

export interface CarouselSlideCanvas {
  width: number
  height: number
  /** The shape for an image model and a prompt, e.g. "4:5". */
  aspectRatio: string
}

/**
 * The canvas a finished slide was made on, read from the slide itself. A new render is 1080x1350.
 * A deck painted 3:4 is still 1080x1440. Rebuild and export use that canvas, so a stored 3:4 slide
 * is never squashed into 4:5.
 */
export async function carouselSlideCanvas(source: Buffer): Promise<CarouselSlideCanvas> {
  const meta = await sharp(source).metadata()
  const width = (meta.autoOrient?.width ?? meta.width) || 0
  const height = (meta.autoOrient?.height ?? meta.height) || 0
  if (!width || !height) throw new Error('Could not read the slide picture size')
  const canvasHeight = Math.round((CAROUSEL_RENDER_WIDTH * height) / width)
  return {
    width: CAROUSEL_RENDER_WIDTH,
    height: canvasHeight,
    aspectRatio: aspectRatioLabel(CAROUSEL_RENDER_WIDTH, canvasHeight) ?? CAROUSEL_ASPECT_RATIO,
  }
}

/**
 * The frame a finished slide's pixels belong to: 1350 or 1440, from the picture itself.
 * Null when the picture cannot be read.
 */
export async function snappedCarouselSlideHeight(source: Buffer): Promise<number | null> {
  const meta = await sharp(source, { limitInputPixels: PICTURE_INPUT_PIXEL_LIMIT }).metadata().catch(() => null)
  const width = meta?.autoOrient?.width ?? meta?.width
  const height = meta?.autoOrient?.height ?? meta?.height
  if (!width || !height) return null
  return snapCarouselFrameHeight((CAROUSEL_RENDER_WIDTH * height) / width)
}

/** The first stored slide's frame, when the render row saved no width and height. Null when it cannot be read. */
export async function probedCarouselFrameHeight(url: string): Promise<number | null> {
  const downloaded = await downloadStoredImageAsBase64(url).catch(() => null)
  if (!downloaded?.base64) return null
  return snappedCarouselSlideHeight(Buffer.from(downloaded.base64, 'base64'))
}
