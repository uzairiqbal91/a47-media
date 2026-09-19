import { describe, expect, it } from 'vitest'
import { describeCarouselExportSlideIssues } from './carousel-export-slide-issues'
import type { CarouselEditableReconstruction } from './carousel-editable-reconstruction'
import type { EditableCarouselDocument } from './editable-carousel-manifest'

function document(slides: Array<Array<Record<string, unknown>>>): Pick<EditableCarouselDocument, 'slides'> {
  return { slides: slides.map((elements) => ({ elements })) } as unknown as Pick<EditableCarouselDocument, 'slides'>
}

function reconstruction(
  slides: Array<{ position: number; status: 'ready' | 'partial' | 'failed'; reasonCodes: string[] }>,
): Pick<CarouselEditableReconstruction, 'slides'> {
  return { slides: slides.map((slide) => ({ ...slide, sourceImageUrl: 'https://x/s.png', sourceBindings: [] })) }
}

describe('describeCarouselExportSlideIssues', () => {
  it('omits fully editable slides and names a slide shipped as flattened artwork', () => {
    const doc = document([
      [{ id: 'slide-1-background', type: 'image' }, { id: 'slide-1-headline', type: 'text' }],
      [{ id: 'slide-2-selected-artwork', type: 'image' }, { id: 'slide-2-headline', type: 'text' }],
      [{ id: 'slide-3-faithful-fallback', type: 'image' }],
    ])
    expect(describeCarouselExportSlideIssues(doc, null)).toEqual([
      { slide: 2, issues: ['whole_slide_flattened'] },
      { slide: 3, issues: ['whole_slide_flattened'] },
    ])
  })

  it('reports text kept as an image and maps stored partial reasons per slide', () => {
    const doc = document([
      [{ id: 'slide-1-headline', type: 'text', reconstruction: { mode: 'visual_fallback' } }],
      [{ id: 'slide-2-background', type: 'image' }],
      [{ id: 'slide-3-background', type: 'image' }],
      [{ id: 'slide-4-background', type: 'image' }],
    ])
    const stored = reconstruction([
      { position: 1, status: 'ready', reasonCodes: [] },
      { position: 2, status: 'partial', reasonCodes: ['media_recovery_failed', 'clean_plate_residual_content'] },
      { position: 3, status: 'partial', reasonCodes: ['headline_font_match_failed', 'headline_geometry_repaired'] },
      { position: 4, status: 'partial', reasonCodes: ['clean_plate_retry_used', 'headline_geometry_repaired'] },
    ])
    // Slides 3 and 4 only retried or nudged a box — everything stays editable and faithful.
    expect(describeCarouselExportSlideIssues(doc, stored)).toEqual([
      { slide: 1, issues: ['text_kept_as_image'] },
      { slide: 2, issues: ['photo_not_separated', 'background_traces'] },
    ])
  })

  it('flags repainted or clipped artwork and a visibly different headline font or layout', () => {
    const doc = document([
      [{ id: 'slide-1-background', type: 'image' }],
      [{ id: 'slide-2-background', type: 'image' }],
      [{ id: 'slide-3-headline', type: 'text', reconstruction: { mode: 'editable_reconstruction', layoutSimilarity: 0.8 } }],
      [{ id: 'slide-4-headline', type: 'text', reconstruction: { mode: 'editable_reconstruction', layoutSimilarity: 0.97 } }],
      [{ id: 'slide-5-headline', type: 'text', reconstruction: { mode: 'visual_fallback', layoutSimilarity: 0.5 } }],
    ])
    const stored = reconstruction([
      { position: 1, status: 'partial', reasonCodes: ['clean_plate_repainted_artwork'] },
      { position: 2, status: 'partial', reasonCodes: ['media_edge_clipped', 'headline_font_match_medium_confidence'] },
      { position: 3, status: 'ready', reasonCodes: [] },
      { position: 4, status: 'ready', reasonCodes: [] },
      { position: 5, status: 'partial', reasonCodes: ['headline_font_match_low_confidence'] },
    ])
    expect(describeCarouselExportSlideIssues(doc, stored)).toEqual([
      { slide: 1, issues: ['artwork_changed'] },
      { slide: 2, issues: ['artwork_changed', 'text_style_changed'] },
      { slide: 3, issues: ['text_style_changed'] },
      // Slide 5 keeps the original lettering image, so a font notice would be noise.
      { slide: 5, issues: ['text_kept_as_image'] },
    ])
  })

  it('treats a failed stored slide as wholly flattened and tolerates slides without elements', () => {
    const doc = { slides: [{}, {}] } as unknown as Pick<EditableCarouselDocument, 'slides'>
    const stored = reconstruction([{ position: 2, status: 'failed', reasonCodes: ['editable_reconstruction_slide_failed'] }])
    expect(describeCarouselExportSlideIssues(doc, stored)).toEqual([{ slide: 2, issues: ['whole_slide_flattened'] }])
  })
})
