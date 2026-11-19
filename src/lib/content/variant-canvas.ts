/**
 * ENG-708 (PR C) — the canvas a finished variant was painted on, read back from `render_metadata`.
 *
 * A leaf on purpose: `ContentDetailPanel.tsx` (a client component) needs it for its empty frames,
 * and `graphic-canvas.ts` sits behind `carousel-safe-areas` → `text-metrics` → sharp, which the
 * browser bundle cannot place (the Turbopack "non-ecmascript placeable asset" build failure).
 */
import { CAROUSEL_RENDER_WIDTH, LEGACY_CAROUSEL_RENDER_HEIGHT } from '@/lib/content/carousel-render-contract'

export interface VariantCanvas {
  width: number
  height: number
}

/** True when the row saved a positive integer width and height. Absent means the size was never written. */
export function variantCanvasIsStored(renderMetadata: Record<string, unknown> | null | undefined): boolean {
  const width = renderMetadata?.width
  const height = renderMetadata?.height
  return typeof width === 'number' && Number.isInteger(width) && width > 0
    && typeof height === 'number' && Number.isInteger(height) && height > 0
}

/**
 * `render_metadata.width/height` (written by every AI renderer since ENG-711). Rows without them
 * were painted before a size was stored, on the 1080x1350 canvas.
 */
export function readVariantCanvas(renderMetadata: Record<string, unknown> | null | undefined): VariantCanvas {
  if (variantCanvasIsStored(renderMetadata)) {
    return { width: renderMetadata!.width as number, height: renderMetadata!.height as number }
  }
  return { width: CAROUSEL_RENDER_WIDTH, height: LEGACY_CAROUSEL_RENDER_HEIGHT }
}

/** A CSS `aspect-ratio` value for a variant's canvas ("1080 / 1350"). */
export function variantCanvasAspect(renderMetadata: Record<string, unknown> | null | undefined): string {
  const canvas = readVariantCanvas(renderMetadata)
  return `${canvas.width} / ${canvas.height}`
}
