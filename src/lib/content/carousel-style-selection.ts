const MAX_STYLE_REFERENCE_ASSETS = 20

export function carouselStyleReferenceIds(
  slides: Array<{ id: string }>,
): string[] {
  return slides.slice(0, MAX_STYLE_REFERENCE_ASSETS).map((slide) => slide.id)
}
