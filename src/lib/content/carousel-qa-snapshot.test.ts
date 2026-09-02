import { describe, expect, it } from 'vitest'

import {
  buildAiReferenceCarouselQaSnapshot,
  buildCarouselQaSnapshot,
  carouselQaHasHardBlocker,
  carouselRequiresQaEvidence,
  readCarouselQaFromCarouselCopy,
  readCarouselQaSnapshot,
  summarizeCarouselQa,
} from './carousel-qa-snapshot'

const baseMetadata = {
  palette_analysis: { status: 'pass' },
  resolved_theme: {
    heading_font: 'Bebas Neue',
    font_provenance: {
      heading: {
        family: 'Bebas Neue', file: 'BebasNeue-Regular.ttf', source: 'bundled',
        selectionSource: 'bundled_fallback', confidence: null, exact: true,
      },
      body: {
        family: 'Montserrat', file: 'Montserrat-Medium.ttf', source: 'system_catalog',
        selectionSource: 'detector', confidence: 0.9, exact: true,
      },
    },
  },
  layout_metrics: [
    {
      position: 1,
      headingFontLoaded: true,
      bodyFontLoaded: true,
      bodyBoldFontLoaded: true,
      accentFontLoaded: true,
      fitScale: 1,
      headlineLines: 2,
      bodyLines: 2,
      headlineOverflow: false,
      bodyOverflow: false,
      copyFitStatus: 'pass',
      copyFitReasons: [],
      copyRewriteAttempts: 0,
    },
  ],
  asset_decisions: [
    {
      position: 1,
      asset_type: 'real_photo',
      image_assigned: true,
      image_rendered: true,
      style_archetype_id: 'cover',
      style_archetype_role: 'cover',
      source_url: 'https://example.com/photo.jpg',
    },
  ],
}

describe('carousel QA snapshot', () => {
  it('passes only when every rendered slide clears hard runtime checks', () => {
    const snapshot = buildCarouselQaSnapshot({
      runId: 'run-1',
      contentOutputId: 'output-1',
      phase: 'complete',
      expectedSlideCount: 1,
      imageUrls: ['https://example.com/slide-1.png'],
      renderMetadata: baseMetadata,
    })

    expect(snapshot.status).toBe('pass')
    expect(snapshot.slides[0]).toMatchObject({
      status: 'pass',
      rendered: true,
      fonts: {
        heading: { requestedFamily: 'Bebas Neue', resolvedFamily: 'Bebas Neue', loaded: true },
      },
    })
    expect(summarizeCarouselQa(snapshot)).toEqual({
      status: 'pass', renderedCount: 1, expectedCount: 1, reasonCodes: [],
      safeSummary: 'Rendered 1/1 slides; all runtime checks passed.',
    })
  })

  it('keeps successful provenance codes informational and ignores unused font slots', () => {
    const snapshot = buildCarouselQaSnapshot({
      runId: 'run-1',
      contentOutputId: 'output-1',
      phase: 'complete',
      expectedSlideCount: 1,
      imageUrls: ['https://example.com/slide-1.png'],
      renderMetadata: {
        ...baseMetadata,
        layout_metrics: [{
          ...baseMetadata.layout_metrics[0],
          bodyFontLoaded: false,
          bodyLines: 0,
        }],
        asset_decisions: [{
          ...baseMetadata.asset_decisions[0],
          reason_code: 'verified_source_relevant_image',
          reason_codes: ['operator_source_primary_image'],
        }],
      },
    })

    expect(snapshot.status).toBe('pass')
    expect(snapshot.reasonCodes).toEqual([])
    expect(snapshot.slides[0].asset.reasonCode).toBe('verified_source_relevant_image')
  })

  it('fails closed for missing output and flags font, copy, palette, and fallback evidence', () => {
    const snapshot = buildCarouselQaSnapshot({
      runId: 'run-2',
      contentOutputId: 'output-2',
      phase: 'failed',
      expectedSlideCount: 2,
      imageUrls: ['https://example.com/slide-1.png', ''],
      renderMetadata: {
        ...baseMetadata,
        palette_analysis: { status: 'degraded' },
        layout_metrics: [{
          ...baseMetadata.layout_metrics[0],
          headingFontLoaded: false,
          fitScale: 0.8,
          copyFitStatus: 'rewrite_failed',
          headlineOverflow: true,
        }],
        asset_decisions: [{
          ...baseMetadata.asset_decisions[0],
          asset_type: 'ai_fallback',
          reason_code: 'no_eligible_real_image',
        }],
      },
    })

    expect(snapshot.status).toBe('failed')
    expect(snapshot.reasonCodes).toEqual(expect.arrayContaining([
      'heading_font_not_loaded',
      'copy_fit_below_threshold',
      'copy_rewrite_failed',
      'headline_overflow',
      'ai_fallback_used',
      'palette_measurement_unavailable',
      'missing_rendered_slide',
      'render_failed',
    ]))
    expect(snapshot.slides[1]).toMatchObject({ status: 'failed', rendered: false })
  })

  it('surfaces a refused named-person photo on the operator QA record', () => {
    const snapshot = buildCarouselQaSnapshot({
      runId: 'run-person-gate',
      contentOutputId: 'output-person-gate',
      phase: 'complete',
      expectedSlideCount: 1,
      imageUrls: ['https://example.com/slide-1.png'],
      renderMetadata: {
        ...baseMetadata,
        asset_decisions: [{
          ...baseMetadata.asset_decisions[0],
          asset_type: 'ai_fallback',
          reason_code: 'exact_person_photo_unavailable',
        }],
      },
    })
    expect(snapshot.slides[0].reasonCodes).toEqual(expect.arrayContaining([
      'ai_fallback_used',
      'exact_person_photo_unavailable',
    ]))
  })

  it('ENG-476 — carries image_register and candidate_count from asset_decisions into the QA asset', () => {
    const snapshot = buildCarouselQaSnapshot({
      runId: 'run-eng-476',
      contentOutputId: 'output-eng-476',
      phase: 'complete',
      expectedSlideCount: 1,
      imageUrls: ['https://example.com/slide-1.png'],
      renderMetadata: {
        ...baseMetadata,
        asset_decisions: [{
          ...baseMetadata.asset_decisions[0],
          asset_type: 'ai_fallback',
          image_register: 'illustration',
          candidate_count: 12,
          reason_code: 'no_semantic_image_match',
          image_assigned: true,
          image_rendered: true,
          source_url: undefined,
        }],
      },
    })

    expect(snapshot.slides[0].asset).toMatchObject({
      type: 'ai_fallback',
      imageRegister: 'illustration',
      candidateCount: 12,
      reasonCode: 'no_semantic_image_match',
    })
    expect(snapshot.slides[0].reasonCodes).toEqual(expect.arrayContaining([
      'ai_fallback_used',
      'no_semantic_image_match',
    ]))
  })

  it('flags an unusable uploaded heading face from layout metrics', () => {
    const snapshot = buildCarouselQaSnapshot({
      runId: 'run-3',
      contentOutputId: 'output-3',
      phase: 'complete',
      expectedSlideCount: 1,
      imageUrls: ['https://example.com/slide-1.png'],
      renderMetadata: {
        ...baseMetadata,
        layout_metrics: [{
          ...baseMetadata.layout_metrics[0],
          headingFontLoaded: false,
          uploadedFont: 'unusable',
        }],
      },
    })
    expect(snapshot.reasonCodes).toEqual(expect.arrayContaining([
      'heading_font_not_loaded',
      'uploaded_heading_font_unusable',
    ]))
  })

  it('reads only a valid versioned snapshot from carousel render metadata', () => {
    const snapshot = buildCarouselQaSnapshot({
      runId: 'run-1', contentOutputId: 'output-1', phase: 'complete', expectedSlideCount: 1,
      imageUrls: ['https://example.com/slide-1.png'], renderMetadata: baseMetadata,
    })
    expect(readCarouselQaFromCarouselCopy({ render_metadata: { qa_snapshot: snapshot } })).toEqual(snapshot)
    expect(readCarouselQaFromCarouselCopy({ render_metadata: { qa_snapshot: { status: 'pass' } } })).toBeNull()
  })

  it('marks exhausted copy fitting as a hard approval blocker', () => {
    const snapshot = buildCarouselQaSnapshot({
      runId: 'run-blocked',
      contentOutputId: 'output-blocked',
      phase: 'complete',
      expectedSlideCount: 1,
      imageUrls: [''],
      renderMetadata: {
        ...baseMetadata,
        layout_metrics: [{
          ...baseMetadata.layout_metrics[0],
          copyFitStatus: 'blocked',
          copyFitReasons: ['body_incomplete'],
          copyRewriteAttempts: 2,
        }],
      },
    })

    expect(snapshot.reasonCodes).toEqual(expect.arrayContaining([
      'copy_fit_exhausted',
      'required_copy_unrenderable',
      'body_incomplete',
      'missing_rendered_slide',
    ]))
    expect(carouselQaHasHardBlocker(snapshot)).toBe(true)
  })
})

describe('carouselRequiresQaEvidence — who the ENG-197 gate binds', () => {
  const slides = [{ content: { headline: 'one' } }, { content: { headline: 'two' } }]

  it('GRANDFATHERS a carousel with no renderer key — the 979 on production', () => {
    // Measured 2026-08-13: 979 live carousels carry slides and no `render_metadata.renderer`.
    // The first spelling of this gate demanded a snapshot from all of them, which none could ever
    // produce without a re-render that itself resets the piece to `draft`. 35 awaiting review and
    // 2 approved would have become permanently un-approvable.
    expect(carouselRequiresQaEvidence({ slides })).toBe(false)
    expect(carouselRequiresQaEvidence({ slides, render_metadata: {} })).toBe(false)
    expect(carouselRequiresQaEvidence({ slides, render_metadata: { version: 2 } })).toBe(false)
  })

  it('BINDS anything this pipeline rendered, snapshot present or not', () => {
    expect(carouselRequiresQaEvidence({ slides, render_metadata: { renderer: 'html_css' } })).toBe(true)
    expect(carouselRequiresQaEvidence({ slides, render_metadata: { renderer: 'ai_reference' } })).toBe(true)
    // A renderer that did not finish verifying stays gated on purpose — re-render is the remedy.
    expect(
      carouselRequiresQaEvidence({ slides, render_metadata: { renderer: 'html_css', qa_snapshot: null } }),
    ).toBe(true)
  })

  it('is not fooled by a blank or non-string renderer', () => {
    expect(carouselRequiresQaEvidence({ slides, render_metadata: { renderer: '   ' } })).toBe(false)
    expect(carouselRequiresQaEvidence({ slides, render_metadata: { renderer: 7 } })).toBe(false)
  })

  it('never fires on a non-carousel', () => {
    expect(carouselRequiresQaEvidence({ render_metadata: { renderer: 'html_css' } })).toBe(false)
    expect(carouselRequiresQaEvidence({ slides: [], render_metadata: { renderer: 'html_css' } })).toBe(false)
    expect(carouselRequiresQaEvidence(null)).toBe(false)
  })
})

describe('carousel safe-area evidence (ENG-416)', () => {
  const safeAreaAudit = {
    version: 1,
    status: 'pass',
    margins: { top: 0.05, right: 0.05, bottom: 0.05, left: 0.05 },
    safeArea: { x: 0.05, y: 0.05, width: 0.9, height: 0.9 },
    protectedRegions: [
      { id: 'logo', kind: 'logo', box: { x: 0.82, y: 0.04, width: 0.14, height: 0.12 }, source: 'workspace_logo_default', confidence: null },
    ],
    slots: [{
      name: 'headline', presence: 'required',
      box: { x: 0.07, y: 0.08, width: 0.745, height: 0.14 },
      requestedBox: { x: 0.07, y: 0.08, width: 0.86, height: 0.14 },
      budget: { maxLines: 3, maxWords: 11, maxCharacters: 69, minFontSizePx: 32, measuredAtFontSizePx: 54, language: 'latin' },
      adjustments: ['avoided_protected_region'],
      lines: 2, fontSizePx: 54, truncated: false,
    }],
    violations: [],
  }

  const snapshotWith = (audit: Record<string, unknown>, reasonCodes: string[]) => buildCarouselQaSnapshot({
    runId: 'run-1',
    contentOutputId: 'output-1',
    phase: 'complete',
    expectedSlideCount: 1,
    imageUrls: ['https://example.com/slide-1.png'],
    renderMetadata: {
      ...baseMetadata,
      layout_metrics: [{
        ...baseMetadata.layout_metrics[0],
        safeArea: audit,
        safeAreaStatus: audit.status,
        safeAreaReasonCodes: reasonCodes,
      }],
    },
  })

  it('records the resolved margins, slot bounds and copy budgets', () => {
    const snapshot = snapshotWith(safeAreaAudit, [])

    expect(snapshot.status).toBe('pass')
    expect(snapshot.slides[0].safeArea?.status).toBe('pass')
    expect(snapshot.slides[0].safeArea?.margins).toEqual({ top: 0.05, right: 0.05, bottom: 0.05, left: 0.05 })
    expect(snapshot.slides[0].safeArea?.slots[0]).toMatchObject({
      name: 'headline',
      maxWords: 11,
      maxCharacters: 69,
      adjustments: ['avoided_protected_region'],
    })
    expect(snapshot.slides[0].safeArea?.protectedRegions[0].kind).toBe('logo')
  })

  it('needs review when copy overruns its measured budget', () => {
    const snapshot = snapshotWith(
      { ...safeAreaAudit, status: 'needs_review' },
      ['copy_over_budget'],
    )

    expect(snapshot.status).toBe('needs_review')
    expect(snapshot.reasonCodes).toContain('copy_over_budget')
    expect(carouselQaHasHardBlocker(snapshot)).toBe(false)
  })

  it('hard-blocks required copy that leaves the safe area', () => {
    const outside = snapshotWith(
      { ...safeAreaAudit, status: 'fail' },
      ['text_outside_safe_area', 'required_copy_outside_safe_area'],
    )

    expect(carouselQaHasHardBlocker(outside)).toBe(true)
  })

  it('does not block on a logo overlap — the selected reference owns that placement', () => {
    const covered = snapshotWith(
      { ...safeAreaAudit, status: 'needs_review' },
      ['text_overlaps_protected_region'],
    )

    expect(covered.status).toBe('needs_review')
    expect(carouselQaHasHardBlocker(covered)).toBe(false)
  })
})

/**
 * ENG-451 — the ai_reference renderer's QA record must be READABLE by the gate that clears a
 * carousel for publishing. It was not: the renderer hand-wrote an object literal, nothing checked
 * it on the way in, and `readCarouselQaFromCarouselCopy` could not parse it on the way out. The
 * gate reads unreadable evidence as NO evidence and refuses. Measured on production 2026-09-02:
 * 231 carousels — every ai_reference render since 2026-08-13 — with 100% of their images present
 * and the renderer's own verdict `needs_review`, all un-approvable and un-publishable.
 */
describe('ai_reference carousel QA evidence', () => {
  // The exact per-slide shape the renderer writes, snake_case and all.
  const rendererSlide = (position: number, over: Record<string, unknown> = {}) => ({
    position,
    status: 'needs_review',
    reason_codes: ['ai_generated_whole_slide', 'exact_copy_ocr_pending'],
    model: 'gpt-image-2',
    requested_model: 'gpt-image-2',
    reference_mode: 'raw',
    reference_manifest: { entries: [{ role: 'style', index: 0 }] },
    reference_trace: [{ host: 'example.test', index: 0, label: 'style', status: 'loaded' }],
    ...over,
  })

  const complete = () =>
    buildAiReferenceCarouselQaSnapshot({
      runId: 'run-ai-1',
      contentOutputId: 'co-ai-1',
      phase: 'complete',
      expectedSlideCount: 3,
      imageUrls: ['https://cdn.test/1.png', 'https://cdn.test/2.png', 'https://cdn.test/3.png'],
      slides: [rendererSlide(1), rendererSlide(2), rendererSlide(3)],
    })

  it('produces a record the publish gate can actually read', () => {
    const snapshot = complete()

    // The whole bug in one assertion: round-trip through storage and back out through the reader
    // the publish and review routes use.
    const readBack = readCarouselQaFromCarouselCopy({
      slides: [{}, {}, {}],
      render_metadata: { renderer: 'ai_reference', qa_snapshot: snapshot },
    })

    expect(readBack).not.toBeNull()
    expect(readBack?.status).toBe('needs_review')
    expect(readBack?.renderedCount).toBe(3)
  })

  it('does not block a fully rendered carousel — AI provenance is a review note, not a defect', () => {
    const snapshot = complete()

    expect(snapshot.status).toBe('needs_review')
    expect(carouselQaHasHardBlocker(snapshot)).toBe(false)
    expect(snapshot.reasonCodes).toContain('ai_generated_whole_slide')
    expect(snapshot.reasonCodes).toContain('exact_copy_ocr_pending')
  })

  it('reads the renderer’s snake_case reason codes rather than dropping them', () => {
    // `reason_codes` is the renderer's spelling; `reasonCodes` is the schema's. Silently dropping
    // the former would produce a snapshot that says a slide has nothing to review.
    expect(complete().slides[0].reasonCodes).toEqual([
      'ai_generated_whole_slide',
      'exact_copy_ocr_pending',
    ])
  })

  it('answers "did this slide render" from the position-aligned urls, not the slide’s own claim', () => {
    const snapshot = buildAiReferenceCarouselQaSnapshot({
      runId: 'run-ai-2',
      contentOutputId: 'co-ai-2',
      phase: 'complete',
      expectedSlideCount: 3,
      // Slide 2 was withheld — the url array carries '' at its position.
      imageUrls: ['https://cdn.test/1.png', '', 'https://cdn.test/3.png'],
      // …and the slide still claims `needs_review` for itself.
      slides: [rendererSlide(1), rendererSlide(2), rendererSlide(3)],
    })

    expect(snapshot.slides.map((slide) => slide.rendered)).toEqual([true, false, true])
    expect(snapshot.renderedCount).toBe(2)
    expect(snapshot.status).toBe('failed')
    expect(snapshot.reasonCodes).toContain('missing_rendered_slide')
    expect(carouselQaHasHardBlocker(snapshot)).toBe(true)
  })

  it('hard-blocks a setup failure', () => {
    const snapshot = buildAiReferenceCarouselQaSnapshot({
      runId: 'run-ai-3',
      contentOutputId: 'co-ai-3',
      phase: 'failed',
      expectedSlideCount: 4,
      imageUrls: [],
      slides: [],
      extraReasonCodes: ['ai_reference_setup_failed'],
    })

    expect(snapshot.status).toBe('failed')
    expect(snapshot.reasonCodes).toContain('ai_reference_setup_failed')
    expect(carouselQaHasHardBlocker(snapshot)).toBe(true)
  })

  it('says the palette was never measured instead of claiming it passed', () => {
    // An AI render measures no palette. 'unknown' is the honest value; 'pass' would be a claim
    // about a check that never ran.
    expect(complete().paletteStatus).toBe('unknown')
  })

  it('refuses an html_css slide that has lost its layout evidence', () => {
    // The union's failure mode if `kind` were not required: a laid-out slide stripped of its
    // `fonts`/`copyFit` measurements would validate as an AI slide and be read as clean.
    const stripped = {
      version: 1,
      generatedAt: new Date().toISOString(),
      runId: 'run-x',
      contentOutputId: 'co-x',
      paletteStatus: 'pass',
      status: 'pass',
      renderedCount: 1,
      expectedCount: 1,
      reasonCodes: [],
      safeSummary: 'Rendered 1/1 slides; all runtime checks passed.',
      slides: [{ position: 1, status: 'pass', reasonCodes: [], rendered: true }],
    }

    expect(readCarouselQaSnapshot(stripped)).toBeNull()
  })
})
