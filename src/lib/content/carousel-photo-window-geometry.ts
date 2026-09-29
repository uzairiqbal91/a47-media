/**
 * ENG-891 — where a normalised slide box lands on the canvas the painter really paints, and back.
 * Pure geometry (no image code), so the prompt builder can place things on the painter's canvas the
 * way the photo window does (`carousel-photo-window.ts` re-exports it).
 */

/** A box in pixels, end-exclusive. */
export interface PixelBox { x0: number; y0: number; x1: number; y1: number }
/** A box normalised to the delivered slide, 0–1. */
export interface NormalizedBox { x: number; y: number; width: number; height: number }

/** A normalised box within this much of a slide edge touches that edge (and bleeds into trimmed rows). */
export const EDGE = 0.015

/**
 * A delivered-slide box on the canvas the painter really paints: `cropPx` rows are trimmed off the
 * top and the bottom afterwards (GPT Image paints 1080x1440 for a 1080x1350 slide). An edge at the
 * slide's edge runs to the canvas edge, so a full-bleed photo is asked for full-bleed.
 */
export function providerWindowBox(box: NormalizedBox, slide: { width: number; height: number }, cropPx: number): PixelBox {
  const W = slide.width, H = slide.height + 2 * cropPx
  const x0 = box.x <= EDGE ? 0 : Math.round(box.x * slide.width)
  const x1 = box.x + box.width >= 1 - EDGE ? W : Math.round((box.x + box.width) * slide.width)
  const y0 = box.y <= EDGE ? 0 : Math.round(cropPx + box.y * slide.height)
  const y1 = box.y + box.height >= 1 - EDGE ? H : Math.round(cropPx + (box.y + box.height) * slide.height)
  return { x0, y0, x1, y1 }
}

/** The same box on the DELIVERED slide, after the rows above `offsetPx` were trimmed. */
export function slideWindowBox(providerBox: PixelBox, slide: { width: number; height: number }, offsetPx: number): PixelBox {
  const clampY = (y: number) => Math.max(0, Math.min(slide.height, y - offsetPx))
  return {
    x0: Math.max(0, Math.min(slide.width, providerBox.x0)),
    x1: Math.max(0, Math.min(slide.width, providerBox.x1)),
    y0: clampY(providerBox.y0),
    y1: clampY(providerBox.y1),
  }
}
