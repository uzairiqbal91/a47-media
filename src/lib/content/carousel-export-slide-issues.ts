import type { CarouselEditableReconstruction } from './carousel-editable-reconstruction'
import type { EditableCarouselDocument } from './editable-carousel-manifest'

/**
 * What is genuinely NOT editable in a Canva export, per slide, so the piece view names the
 * affected slides. A 'partial' classification also fires for harmless notes (no workspace logo,
 * a nudged text box, the closest approved font), so only problems that bake content into a
 * picture are reported here: a slide shipped as flattened artwork, a headline whose original
 * lettering image sits on top of the editable copy, a photo that stayed in the background, or
 * leftover lettering in the clean background. Two fidelity notices keep the slide editable but
 * tell the operator to compare it with the original: artwork that was repainted or may be cut
 * off, and a headline rebuilt in a visibly different font or line layout. Slides with nothing to
 * report are omitted.
 */
export type CarouselExportSlideIssue =
  | 'whole_slide_flattened'
  | 'text_kept_as_image'
  | 'photo_not_separated'
  | 'background_traces'
  | 'artwork_changed'
  | 'text_style_changed'

/** Issues that leave part of the slide uneditable, as opposed to notices to double-check it. */
export const CAROUSEL_EXPORT_BLOCKING_ISSUES: ReadonlySet<CarouselExportSlideIssue> = new Set([
  'whole_slide_flattened',
  'text_kept_as_image',
  'photo_not_separated',
])

const ARTWORK_CHANGED_CODES = ['clean_plate_repainted_artwork', 'media_edge_clipped']
const TEXT_STYLE_CHANGED_CODES = ['headline_font_match_low_confidence', 'headline_font_match_medium_confidence']
// Below this the rebuilt headline wraps or spaces visibly differently from the original lettering.
const MIN_FAITHFUL_LAYOUT_SIMILARITY = 0.9

export interface CarouselExportSlideIssues {
  slide: number
  issues: CarouselExportSlideIssue[]
}

const FLATTENED_SLIDE_ELEMENT = /-(selected-artwork|faithful-fallback)$/

export function describeCarouselExportSlideIssues(
  document: Pick<EditableCarouselDocument, 'slides'>,
  reconstruction: Pick<CarouselEditableReconstruction, 'slides'> | null,
): CarouselExportSlideIssues[] {
  return document.slides.flatMap((slide, index) => {
    const position = index + 1
    const elements = slide.elements ?? []
    const stored = reconstruction?.slides.find((candidate) => candidate.position === position)
    const wholeSlideFlattened = stored?.status === 'failed'
      || elements.some((element) => element.type === 'image' && FLATTENED_SLIDE_ELEMENT.test(element.id))
    if (wholeSlideFlattened) return [{ slide: position, issues: ['whole_slide_flattened'] }]

    const issues = new Set<CarouselExportSlideIssue>()
    if (elements.some((element) => element.type === 'text' && element.reconstruction?.mode === 'visual_fallback')) {
      issues.add('text_kept_as_image')
    }
    if (stored?.status === 'partial') {
      // Geometry-repair and retry codes leave every layer faithful and editable, so they are not issues.
      if (stored.reasonCodes.includes('media_recovery_failed')) issues.add('photo_not_separated')
      if (stored.reasonCodes.includes('clean_plate_residual_content')) issues.add('background_traces')
      if (stored.reasonCodes.some((code) => ARTWORK_CHANGED_CODES.includes(code))) issues.add('artwork_changed')
      if (stored.reasonCodes.some((code) => TEXT_STYLE_CHANGED_CODES.includes(code))) issues.add('text_style_changed')
    }
    if (elements.some((element) => element.type === 'text'
      && element.reconstruction?.mode === 'editable_reconstruction'
      && element.reconstruction.layoutSimilarity < MIN_FAITHFUL_LAYOUT_SIMILARITY)) {
      issues.add('text_style_changed')
    }
    // Text already kept as the original image looks identical, so a font notice would only confuse.
    if (issues.has('text_kept_as_image')) issues.delete('text_style_changed')
    return issues.size > 0 ? [{ slide: position, issues: [...issues] }] : []
  })
}
