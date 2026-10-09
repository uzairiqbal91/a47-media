/**
 * ENG-1178 — an approved carousel's slides as photos and captions (dependency-free, so the route that
 * starts a slideshow can check a carousel without loading the video maker).
 */
export const SLIDESHOW_MAX_SLIDES = 12

export interface SlideshowSlide {
  /** The slide's photo WITHOUT its text (the real photo, else the clean background). */
  photoUrl: string
  /** The words shown over it. */
  caption: string
}

type Slide = Record<string, unknown> & { content?: Record<string, unknown> }

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * The slides of a carousel as photos and captions, in order. The photo is the slide's REAL photo
 * when one was placed (never the painted slide with its text): the semantic photo assignment, the
 * photo desk's placed photo, the kept photo, else the clean background. A slide with none is left
 * out. PURE.
 */
export function slidesFromCarousel(carouselCopy: unknown): SlideshowSlide[] {
  const copy = carouselCopy && typeof carouselCopy === 'object' ? carouselCopy as { slides?: unknown; render_metadata?: unknown } : {}
  const slides = Array.isArray(copy.slides) ? copy.slides as Slide[] : []
  const meta = copy.render_metadata && typeof copy.render_metadata === 'object' ? copy.render_metadata as Record<string, unknown> : {}
  const assignments = ((meta.semantic_image_assignments as { assignments?: unknown } | undefined)?.assignments ?? []) as Array<Record<string, unknown>>
  const metrics = (Array.isArray(meta.layout_metrics) ? meta.layout_metrics : []) as Array<Record<string, unknown>>
  const out: SlideshowSlide[] = []
  slides.forEach((slide, index) => {
    const position = typeof slide.position === 'number' ? slide.position : index + 1
    const assigned = assignments.find((a) => a.position === position && a.assetType === 'real_photo' && typeof a.imageUrl === 'string')
    const desk = slide.photo_desk && typeof slide.photo_desk === 'object' ? slide.photo_desk as Record<string, unknown> : null
    // By the slide's number only: a list position could be another slide's background.
    const metric = metrics.find((m) => m.position === position || m.slide === position)
    const photoUrl = text(assigned?.imageUrl)
      || (desk?.outcome === 'placed' ? text(desk.image_url) : '')
      || text(slide.kept_photo_url)
      || text(metric?.backgroundUrl)
    const content = slide.content ?? {}
    const caption = text(content.headline) || text(content.body).slice(0, 140)
    if (photoUrl && caption) out.push({ photoUrl, caption })
  })
  return out.slice(0, SLIDESHOW_MAX_SLIDES)
}
