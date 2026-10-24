import sharp from 'sharp'

import { CAROUSEL_RENDER_WIDTH } from '@/lib/content/carousel-render-contract'
import { aspectRatioLabel } from '@/lib/media/aspect-ratio-label'

export interface CarouselSlideCanvas {
  width: number
  height: number
  /** The shape for an image model and a prompt, e.g. "3:4". */
  aspectRatio: string
}

/**
 * ENG-1591 — the canvas a finished slide was made on, read from the slide itself: 1080x1440 since the
 * 3:4 switch, 1080x1350 before it. The rebuild and export steps work on that canvas, so an old 4:5
 * slide is never squashed into 3:4 (or a new one into 4:5).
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
    aspectRatio: aspectRatioLabel(CAROUSEL_RENDER_WIDTH, canvasHeight) ?? '3:4',
  }
}
