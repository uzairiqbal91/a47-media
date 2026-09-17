const MAX_STYLE_REFERENCE_ASSETS = 20

/**
 * The slides of a scraped carousel that may be selected as a style, in order.
 *
 * ENG-705 — a slide switched off for AI (`usable === false`, by a person or by the text-density
 * scorer) cannot be a style, and the server refuses a selection that names one. Leaving it out
 * here means "Use this style" keeps working on a carousel with one flagged slide: the selection
 * becomes partial (the caller compares this list's length with the slide count), which the
 * screen already explains. A slide with no `usable` at all counts as on.
 */
export function carouselStyleReferenceIds(
  slides: Array<{ id: string; usable?: boolean }>,
): string[] {
  return slides
    .filter((slide) => slide.usable !== false)
    .slice(0, MAX_STYLE_REFERENCE_ASSETS)
    .map((slide) => slide.id)
}
