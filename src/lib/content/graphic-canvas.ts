/**
 * ENG-708 (PR C) — the canvas a Graphic is painted on, per shape.
 *
 * A carousel slide is always 1080x1350 (`render-ai-reference-carousel.ts` WIDTH/HEIGHT). A Graphic
 * takes its shape from the ask (`format_intent.aspectRatio`, default 4:5) and everything that
 * assumed 1080x1350 for a Graphic reads the canvas from here instead: the paint request, the
 * prompt's safe area, the OCR crop window, the stored `render_metadata.width/height`, and the
 * Seedream targeted edit's `size` (which must match the picture it edits, or the result is a
 * centre-cropped 4:5 of a square).
 *
 * GPT Image has no 4:5, so that shape is painted 3:4 and trimmed (ENG-711/712). 1:1 and 9:16 are
 * in its own vocabulary, so those paint on the target aspect and nothing is trimmed.
 */
import type { CarouselAiProviderCanvas } from '@/lib/content/carousel-ai-reference-prompt'
import { GPT_IMAGE_PROVIDER_ASPECT, projectSafeMarginsOntoProviderCanvas } from '@/lib/content/carousel-safe-areas'
import { DEFAULT_GRAPHIC_ASPECT_RATIO, isGraphicAspectRatio, type GraphicAspectRatio } from '@/lib/content/format-intent'
import { isGptImageModelId } from '@/lib/ai/ai-image-models'

export interface GraphicCanvas {
  width: number
  height: number
}

export const GRAPHIC_CANVASES: Readonly<Record<GraphicAspectRatio, GraphicCanvas>> = {
  '4:5': { width: 1080, height: 1350 },
  '1:1': { width: 1080, height: 1080 },
  '9:16': { width: 1080, height: 1920 },
}

export function graphicCanvasFor(aspectRatio: GraphicAspectRatio): GraphicCanvas {
  return { ...GRAPHIC_CANVASES[aspectRatio] }
}

/** The shape stamped on a run's `format_intent`, or the default when the ask named none. */
export function graphicAspectRatioFrom(value: unknown): GraphicAspectRatio {
  return isGraphicAspectRatio(value) ? value : DEFAULT_GRAPHIC_ASPECT_RATIO
}

/**
 * The canvas a provider really paints for this shape, when it differs from the target. Only GPT
 * Image at 4:5 (painted 3:4, 90 rows trimmed top and bottom); every other pair is painted as asked.
 */
export function graphicProviderCanvasFor(model: string, aspectRatio: GraphicAspectRatio): CarouselAiProviderCanvas | undefined {
  return isGptImageModelId(model) && aspectRatio === '4:5' ? { aspect: GPT_IMAGE_PROVIDER_ASPECT } : undefined
}

/** Rows a symmetric crop takes off each end for this model + shape (0 when nothing is trimmed). */
export function graphicCropPxFor(model: string, aspectRatio: GraphicAspectRatio): number {
  const providerCanvas = graphicProviderCanvasFor(model, aspectRatio)
  if (!providerCanvas) return 0
  return projectSafeMarginsOntoProviderCanvas({
    margins: { top: 0, right: 0, bottom: 0, left: 0 },
    canvas: graphicCanvasFor(aspectRatio),
    providerAspect: providerCanvas.aspect,
  }).cropPx
}

/** The Seedream size string for a canvas — Seedream takes exact pixels, not a ratio. */
export function seedreamSizeFor(canvas: GraphicCanvas): string {
  return `${canvas.width}x${canvas.height}`
}

/**
 * The canvas a finished variant was painted on, read back from its `render_metadata`
 * (`width`/`height`, written by every renderer since ENG-711). Rows older than that, and any
 * carousel, are 1080x1350.
 */
export function readVariantCanvas(renderMetadata: Record<string, unknown> | null | undefined): GraphicCanvas {
  const width = renderMetadata?.width
  const height = renderMetadata?.height
  if (
    typeof width === 'number' && Number.isInteger(width) && width > 0
    && typeof height === 'number' && Number.isInteger(height) && height > 0
  ) {
    return { width, height }
  }
  return graphicCanvasFor(DEFAULT_GRAPHIC_ASPECT_RATIO)
}

/** A CSS `aspect-ratio` value for a variant's canvas ("1080 / 1350"). */
export function variantCanvasAspect(renderMetadata: Record<string, unknown> | null | undefined): string {
  const canvas = readVariantCanvas(renderMetadata)
  return `${canvas.width} / ${canvas.height}`
}
