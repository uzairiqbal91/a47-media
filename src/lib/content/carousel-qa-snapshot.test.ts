import { describe, expect, it } from 'vitest'

import {
  buildCarouselQaSnapshot,
  carouselQaHasHardBlocker,
  carouselRequiresQaEvidence,
  readCarouselQaFromCarouselCopy,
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
 * ENG-526 / QA-028 — the approval gate read every renderer's evidence against ONE renderer's shape.
 *
 * `html_css` lays the slide out itself, so it can measure fonts, copy-fit and safe areas, and its
 * snapshot carries `style` / `asset` / `fonts` / `copyFit` per slide. `ai_reference` asks the model
 * to draw the whole slide — there is no text object to measure — so it writes none of those four.
 *
 * The reader demanded all four, so `ai_reference` evidence parsed as null and the gate answered
 * "Render and verify every carousel slide before approval." Measured on production: 247 of 270
 * gated carousels un-approvable and un-publishable, spanning 2026-07-28 to 2026-09-03, with
 * re-rendering — the documented remedy — reproducing the same state.
 *
 * The evidence was never absent. It was unreadable.
 */
describe('ENG-526 — the gate reads ai_reference evidence, without loosening what blocks', () => {
  /** The shape `render-ai-reference-carousel.ts` actually writes, from production run 3f85ee6a. */
  const aiReferenceSnapshot = {
    version: 1,
    status: 'needs_review',
    renderedCount: 5,
    expectedCount: 5,
    reasonCodes: ['ai_generated_whole_slide', 'exact_copy_ocr_pending', 'reference_faces_masked'],
    safeSummary: 'AI-reference slides rendered. Compare visually and verify exact copy before selecting.',
    slides: [
      {
        position: 1,
        status: 'needs_review',
        model: 'gpt-image-2',
        reason_codes: ['ai_generated_whole_slide'],
        content_asset: { asset_type: 'real_photo', reason_code: 'verified_source_relevant_image' },
        reference_trace: [{ index: 0, label: 'style', status: 'loaded', facesMasked: 1 }],
      },
    ],
  }

  const copyFor = (qa: unknown) => ({
    slides: [{ id: 'a' }],
    render_metadata: { renderer: 'ai_reference', qa_snapshot: qa },
  })

  it('reads an ai_reference snapshot instead of discarding it as absent', () => {
    const qa = readCarouselQaFromCarouselCopy(copyFor(aiReferenceSnapshot))
    expect(qa).not.toBeNull()
    expect(qa?.status).toBe('needs_review')
    expect(qa?.reasonCodes).toContain('exact_copy_ocr_pending')
  })

  it('lets a complete ai_reference render through the gate', () => {
    const copy = copyFor(aiReferenceSnapshot)
    expect(carouselRequiresQaEvidence(copy)).toBe(true)
    const qa = readCarouselQaFromCarouselCopy(copy)
    expect(qa).not.toBeNull()
    expect(carouselQaHasHardBlocker(qa)).toBe(false)
  })

  it('STILL refuses an incomplete ai_reference render — the safety rule does not move', () => {
    const failed = {
      ...aiReferenceSnapshot,
      status: 'failed',
      renderedCount: 3,
      reasonCodes: ['missing_rendered_slide', 'ai_reference_render_failed'],
    }
    const qa = readCarouselQaFromCarouselCopy(copyFor(failed))
    expect(qa).not.toBeNull()
    expect(carouselQaHasHardBlocker(qa)).toBe(true)
  })

  it('STILL refuses a rendered slide whose required copy left the safe area (ENG-416)', () => {
    const escaped = {
      ...aiReferenceSnapshot,
      reasonCodes: ['ai_generated_whole_slide', 'required_copy_outside_safe_area'],
    }
    const qa = readCarouselQaFromCarouselCopy(copyFor(escaped))
    expect(carouselQaHasHardBlocker(qa)).toBe(true)
  })

  it('still refuses evidence that is genuinely absent or too thin to be evidence', () => {
    expect(readCarouselQaFromCarouselCopy(copyFor(undefined))).toBeNull()
    expect(readCarouselQaFromCarouselCopy(copyFor(null))).toBeNull()
    expect(readCarouselQaFromCarouselCopy(copyFor({ status: 'pass' }))).toBeNull()
    expect(readCarouselQaFromCarouselCopy(copyFor({ slides: [] }))).toBeNull()
  })
})
