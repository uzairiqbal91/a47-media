import { describe, expect, it } from 'vitest'

import { photoPolicyAfterLatestAsk } from './format-intent'
import {
  buildCarouselQaSnapshot,
  carouselQaHasHardBlocker,
  carouselRequiresQaEvidence,
  ILLUSTRATIONS_BY_REQUEST_CODE,
  NO_REAL_PHOTO_ARTWORK_CHOSEN_CODE,
  NO_REAL_PHOTO_ARTWORK_UNATTENDED_CODE,
  NO_REAL_PHOTO_TEXT_ONLY_CODE,
  noPhotoPictureRegister,
  PHOTO_STYLE_PICTURE_ILLUSTRATED_CODE,
  noRealPhotoTextOnlyNote,
  paintedSlideReviewNote,
  readCarouselQaFromCarouselCopy,
  slideListLabel,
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

  it('ENG-825: a failed picture\'s error class is recorded, not reviewed — the QA reads exactly what it read before', () => {
    const snapshot = buildCarouselQaSnapshot({
      runId: 'run-825',
      contentOutputId: 'output-825',
      phase: 'complete',
      expectedSlideCount: 1,
      imageUrls: ['https://example.com/slide-1.png'],
      renderMetadata: {
        ...baseMetadata,
        asset_decisions: [{
          ...baseMetadata.asset_decisions[0],
          asset_type: 'typographic_fallback',
          image_assigned: false,
          image_rendered: false,
          reason_code: 'ai_generation_failed',
          reason_codes: ['picture_failed_moderation'],
          picture_failure: { error_class: 'moderation', error_detail: 'Seedream API error 400', provider: 'byteplus', model: 'seedream' },
        }],
      },
    })

    expect(snapshot.reasonCodes).toEqual(['typographic_fallback_used', 'ai_generation_failed'])
    expect(snapshot.reasonCodes).not.toContain('picture_failed_moderation')
  })

  it('ENG-757 C: a web-found photo on a slide is a review note, so is one admitted unverified', () => {
    const snapshot = buildCarouselQaSnapshot({
      runId: 'run-web',
      contentOutputId: 'output-web',
      phase: 'complete',
      expectedSlideCount: 1,
      imageUrls: ['https://example.com/slide-1.png'],
      renderMetadata: {
        ...baseMetadata,
        asset_decisions: [{
          ...baseMetadata.asset_decisions[0],
          reason_code: 'web_search_relevant_image',
          reason_codes: ['web_photo_placed', 'unverified_web_photo_admitted'],
        }],
      },
    })
    expect(snapshot.status).toBe('needs_review')
    expect(snapshot.reasonCodes).toEqual(['web_photo_placed', 'unverified_web_photo_admitted'])
  })

  it('ENG-1893: a still from the piece\'s own video placed on an unconfirmed face is on the summary (the publish hold reads it)', () => {
    const snapshot = buildCarouselQaSnapshot({
      runId: 'run-still',
      contentOutputId: 'output-still',
      phase: 'complete',
      expectedSlideCount: 1,
      imageUrls: ['https://example.com/slide-1.png'],
      renderMetadata: {
        ...baseMetadata,
        asset_decisions: [{
          ...baseMetadata.asset_decisions[0],
          reason_code: 'verified_source_relevant_image',
          reason_codes: ['strong_semantic_match', 'source_video_frame_unconfirmed'],
        }],
      },
    })
    expect(snapshot.status).toBe('needs_review')
    expect(snapshot.reasonCodes).toEqual(['source_video_frame_unconfirmed'])
  })

  it('ENG-2385 — a portrait on a slide that mentions an event is on the piece\'s review codes, where the hold reads it', () => {
    const snapshot = buildCarouselQaSnapshot({
      runId: 'run-portrait',
      contentOutputId: 'output-portrait',
      phase: 'complete',
      expectedSlideCount: 1,
      imageUrls: ['https://example.com/slide-1.png'],
      renderMetadata: {
        ...baseMetadata,
        asset_decisions: [{ ...baseMetadata.asset_decisions[0], reason_code: 'verified_source_relevant_image', reason_codes: ['strong_semantic_match', 'named_person_portrait'] }],
      },
    })
    expect(snapshot.status).toBe('needs_review')
    expect(snapshot.reasonCodes).toEqual(['named_person_portrait'])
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

  it('ENG-762 — a text card with no picture box is not a fallback and adds no review reason', () => {
    const snapshot = buildCarouselQaSnapshot({
      runId: 'run-no-picture',
      contentOutputId: 'output-no-picture',
      phase: 'complete',
      expectedSlideCount: 1,
      imageUrls: ['https://example.com/slide-1.png'],
      renderMetadata: {
        ...baseMetadata,
        asset_decisions: [{
          ...baseMetadata.asset_decisions[0],
          asset_type: 'typographic_fallback',
          reason_code: 'layout_has_no_picture',
        }],
      },
    })
    expect(snapshot.slides[0].reasonCodes).not.toContain('typographic_fallback_used')
    expect(snapshot.slides[0].reasonCodes).not.toContain('layout_has_no_picture')
  })

  it('ENG-890 — type set smaller by design (a cover kept whole) is information, not a review reason', () => {
    const snapshot = (setSmallerByDesign?: string) => buildCarouselQaSnapshot({
      runId: 'run-cover-smaller',
      contentOutputId: 'output-cover-smaller',
      phase: 'complete',
      expectedSlideCount: 1,
      imageUrls: ['https://example.com/slide-1.png'],
      renderMetadata: {
        ...baseMetadata,
        layout_metrics: [{ ...baseMetadata.layout_metrics[0], fitScale: 0.82, ...(setSmallerByDesign ? { setSmallerByDesign } : {}) }],
      },
    })
    expect(snapshot('cover').slides[0].reasonCodes).not.toContain('copy_fit_below_threshold')
    expect(snapshot().slides[0].reasonCodes).toContain('copy_fit_below_threshold')
  })

  it('ENG-890 round 3 — the operator\'s unsupported claim and a meaning note go to a reviewer; the slide still passes its copy fit', () => {
    const snapshot = buildCarouselQaSnapshot({
      runId: 'run-notes',
      contentOutputId: 'output-notes',
      phase: 'complete',
      expectedSlideCount: 1,
      imageUrls: ['https://example.com/slide-1.png'],
      renderMetadata: {
        ...baseMetadata,
        layout_metrics: [{ ...baseMetadata.layout_metrics[0], copyReviewNotes: ['operator_claim_unsupported', 'caveat_slide'] }],
      },
    })
    expect(snapshot.slides[0].status).toBe('needs_review')
    expect(snapshot.slides[0].reasonCodes).toEqual(expect.arrayContaining(['operator_claim_unsupported', 'caveat_slide']))
    expect(snapshot.slides[0].reasonCodes).not.toContain('copy_rewrite_failed')
    expect(snapshot.slides[0].copyFit.status).toBe('pass')
  })

  it('ENG-761 — an illustration the operator asked for is "by request", not a fallback', () => {
    const snapshot = buildCarouselQaSnapshot({
      runId: 'run-illustrations-only',
      contentOutputId: 'output-illustrations-only',
      phase: 'complete',
      expectedSlideCount: 1,
      imageUrls: ['https://example.com/slide-1.png'],
      renderMetadata: {
        ...baseMetadata,
        asset_decisions: [{
          ...baseMetadata.asset_decisions[0],
          asset_type: 'ai_fallback',
          reason_code: 'no_semantic_image_match',
          reason_codes: ['illustrations_by_request'],
        }],
      },
    })
    expect(snapshot.slides[0].reasonCodes).toContain('illustrations_by_request')
    expect(snapshot.slides[0].reasonCodes).not.toContain('ai_fallback_used')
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

  it('ENG-720 — a refused or unchecked named-person picture is a review reason, not only a nested field', () => {
    for (const code of ['generated_figure_refused', 'generated_figure_check_unavailable', 'content_picture_out_of_time']) {
      const snapshot = buildCarouselQaSnapshot({
        runId: 'run-figure',
        contentOutputId: 'output-figure',
        phase: 'complete',
        expectedSlideCount: 1,
        imageUrls: ['https://example.com/slide-1.png'],
        renderMetadata: {
          ...baseMetadata,
          asset_decisions: [{
            ...baseMetadata.asset_decisions[0],
            asset_type: code === 'generated_figure_refused' ? 'typographic_fallback' : 'ai_fallback',
            reason_code: 'vision_matcher_unavailable',
            reason_codes: [code],
          }],
        },
      })
      expect(snapshot.status).toBe('needs_review')
      expect(snapshot.slides[0].reasonCodes).toContain(code)
    }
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
 * "Render and verify every carousel slide before approval." Measured on production: 254 of 277
 * gated carousels un-approvable and un-publishable, spanning 2026-07-28 to 2026-09-03, with
 * re-rendering — the documented remedy — reproducing the same state.
 *
 * The evidence was never absent. It was unreadable.
 */
describe('ENG-526 — the gate reads ai_reference evidence, without loosening what blocks', () => {
  /**
   * The shape `render-ai-reference-carousel.ts` actually writes, from production run 3f85ee6a.
   *
   * One `slides` entry PER RENDERED SLIDE — measured across all 259 `ai_reference` snapshots on
   * production 2026-09-04, `slides.length === renderedCount` without exception. A fixture that
   * claims five rendered slides and carries one cannot catch a reader that starts checking the
   * two against each other, which is a guard the summary fallback removes.
   */
  const aiSlide = (position: number) => ({
    position,
    status: 'needs_review',
    model: 'gpt-image-2',
    reason_codes: ['ai_generated_whole_slide'],
    content_asset: { asset_type: 'real_photo', reason_code: 'verified_source_relevant_image' },
    reference_trace: [{ index: 0, label: 'style', status: 'loaded', facesMasked: 1 }],
  })

  const aiReferenceSnapshot = {
    version: 1,
    status: 'needs_review',
    renderedCount: 5,
    expectedCount: 5,
    reasonCodes: ['ai_generated_whole_slide', 'exact_copy_ocr_pending', 'reference_faces_masked'],
    safeSummary: 'AI-reference slides rendered. Compare visually and verify exact copy before selecting.',
    slides: [1, 2, 3, 4, 5].map(aiSlide),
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
      slides: [1, 2, 3].map(aiSlide),
      reasonCodes: ['missing_rendered_slide', 'ai_reference_render_failed'],
    }
    const qa = readCarouselQaFromCarouselCopy(copyFor(failed))
    expect(qa).not.toBeNull()
    expect(carouselQaHasHardBlocker(qa)).toBe(true)
  })

  it('STILL refuses any renderer that REPORTS copy outside the safe area (ENG-416)', () => {
    // What this asserts is that the fallback does not loosen `HARD_CAROUSEL_QA_REASON_CODES`.
    // What it must NOT be read as is a guarantee about `ai_reference` — see the test below.
    const escaped = {
      ...aiReferenceSnapshot,
      reasonCodes: ['ai_generated_whole_slide', 'required_copy_outside_safe_area'],
    }
    const qa = readCarouselQaFromCarouselCopy(copyFor(escaped))
    expect(carouselQaHasHardBlocker(qa)).toBe(true)
  })

  it('does not pretend the gate MEASURES an ai_reference slide — it only counts them', () => {
    // `required_copy_outside_safe_area` is produced by `safeAreaSnapshot`, reached only from
    // `buildCarouselQaSnapshot`, which reads `renderMetadata.layout_metrics`.
    // `render-ai-reference-carousel.ts` writes no `layout_metrics` and hand-writes its snapshot, so
    // that code is UNREACHABLE on this path: spreading it onto a fixture proves the reason-code
    // list still works, not that escaped copy on an AI-drawn slide is caught.
    //
    // For a COMPLETE ai_reference render the codes it can emit are `ai_generated_whole_slide`,
    // `exact_copy_ocr_pending` and the three brand-isolation notes — none of them hard. So the
    // gate here means "every slide rendered, under a version we understand", and nothing more.
    // Pinning that keeps the next reader from mistaking a passing gate for a measured layout.
    const complete = readCarouselQaFromCarouselCopy(copyFor(aiReferenceSnapshot))
    expect(carouselQaHasHardBlocker(complete)).toBe(false)
    expect(complete?.reasonCodes.some((code) => code.includes('safe_area'))).toBe(false)

    // The one thing it does enforce, now from the counts rather than a status a writer must set.
    const short = { ...aiReferenceSnapshot, status: 'needs_review', renderedCount: 3 }
    expect(carouselQaHasHardBlocker(readCarouselQaFromCarouselCopy(copyFor(short)))).toBe(true)
  })

  it('refuses a snapshot stamped with a version it does not understand', () => {
    // The summary schema carries no `version`, so without an explicit guard a v2 snapshot would
    // degrade to five fields and be judged under v1 semantics — failing OPEN on exactly the day a
    // version literal exists to make it fail closed.
    const v2 = { ...aiReferenceSnapshot, version: 2 }
    expect(readCarouselQaFromCarouselCopy(copyFor(v2))).toBeNull()
  })

  it('hands the client a shape it can render — the panel reads `slides` to decide', () => {
    // The reader may now return a summary, and `CarouselQaDetails` narrows on `'slides' in qa`.
    // Pinning that the summary genuinely lacks the key keeps the two ends of the wire agreeing.
    const qa = readCarouselQaFromCarouselCopy(copyFor(aiReferenceSnapshot))
    expect(qa).not.toBeNull()
    expect('slides' in (qa as object)).toBe(false)
    expect('paletteStatus' in (qa as object)).toBe(false)
  })

  it('still refuses evidence that is genuinely absent or too thin to be evidence', () => {
    expect(readCarouselQaFromCarouselCopy(copyFor(undefined))).toBeNull()
    expect(readCarouselQaFromCarouselCopy(copyFor(null))).toBeNull()
    expect(readCarouselQaFromCarouselCopy(copyFor({ status: 'pass' }))).toBeNull()
    expect(readCarouselQaFromCarouselCopy(copyFor({ slides: [] }))).toBeNull()
  })
})

describe('ENG-889 — the painted slides a reviewer must look at, by name', () => {
  it('names the text-only slides and the slides whose painted words are wrong', () => {
    expect(paintedSlideReviewNote({ styleTextOnly: [3, 2], paintedTextMismatch: [4] })).toBe(
      'Slides 2 and 3 came out text-only where the style set shows a picture. The painted words on slide 4 do not match the copy; check the spelling before approving.',
    )
    expect(paintedSlideReviewNote({ styleTextOnly: [1], paintedTextMismatch: [] })).toBe('Slide 1 came out text-only where the style set shows a picture.')
    expect(paintedSlideReviewNote({ styleTextOnly: [], paintedTextMismatch: [] })).toBeUndefined()
    // ENG-1346 — a repaint kept with its picture unchecked is named.
    expect(paintedSlideReviewNote({ styleTextOnly: [], paintedTextMismatch: [], pictureUnchecked: [5, 3] })).toBe(
      'Slides 3 and 5 were repainted as an illustration, but the check for a real-photo look could not run; make sure they cannot pass for a real photo before approving.',
    )
    // Staging, 29 Sep — artwork that looks like a real photograph is named too.
    expect(paintedSlideReviewNote({ styleTextOnly: [], paintedTextMismatch: [], artworkReadsAsPhoto: [3] })).toBe(
      'Slide 3 was meant to be painted artwork, not a photo, but it looks like a real photograph; replace or approve knowingly.',
    )
    // Item 16 — a slide that repeats the cover's picture subject.
    expect(paintedSlideReviewNote({ styleTextOnly: [], paintedTextMismatch: [], repeatsCoverSubject: [2, 6] })).toBe(
      'Slides 2 and 6 repeat the cover\'s picture subject; retry them for a picture of their own.',
    )
    // ENG-1501 — a repeat of another slide's picture, not the cover's.
    expect(paintedSlideReviewNote({ styleTextOnly: [], paintedTextMismatch: [], repeatsOtherSlide: [3] })).toBe(
      'Slide 3 repeats another slide\'s picture subject; retry it for a picture of its own.',
    )
    // ENG-891 (staging run 51373c39) — a photo window still short of the set's photo.
    expect(paintedSlideReviewNote({ styleTextOnly: [], paintedTextMismatch: [], windowShort: [2, 3] })).toBe(
      'The photo on slides 2 and 3 stops well short of where the style set\'s photo reaches (the copy was set large); check they read as a full photo before approving.',
    )
    // Review, round 1 — the lower-stakes note comes AFTER the painted-words one, so the 1,000-character
    // bound drops it first.
    const both = paintedSlideReviewNote({ styleTextOnly: [], paintedTextMismatch: [4], windowShort: [2] })!
    expect(both.indexOf('The painted words on slide 4')).toBeLessThan(both.indexOf('The photo on slide 2'))
    expect(both.indexOf('The photo on slide 2')).toBeGreaterThan(0)
    expect(paintedSlideReviewNote({ styleTextOnly: [], paintedTextMismatch: [], artworkReadsAsPhoto: [4, 2] })).toBe(
      'Slides 2 and 4 were meant to be painted artwork, not a photo, but they look like real photographs; replace or approve knowingly.',
    )
  })

  it('the no-real-photo note reads as it did', () => {
    expect(noRealPhotoTextOnlyNote([3, 1])).toBe('No suitable real photo for slides 1 and 3, so they are text-only (no illustrations, as asked).')
    expect(slideListLabel([5, 2, 9])).toEqual({ label: 'slides 2, 5 and 9', count: 3 })
  })
})

describe('ENG-1358 — the register of a no-photo slide\'s AI picture', () => {
  it('ENG-2233 PR B — is drawn on a style set whose pictures are all drawings, unless the operator said "no illustrations"', () => {
    expect(noPhotoPictureRegister({ styleSetDrawn: true })).toBe('illustration')
    expect(noPhotoPictureRegister({ photoPolicy: 'real_photos', styleSetDrawn: true })).toBe('illustration')
    expect(noPhotoPictureRegister({ photoPolicy: 'real_photos', noIllustrations: true, styleSetDrawn: true })).toBe('photographic')
    expect(noPhotoPictureRegister({ styleSetDrawn: false })).toBe('photographic')
  })

  it('is photographic for every deck, with or without a photo ask', () => {
    expect(noPhotoPictureRegister({})).toBe('photographic')
    expect(noPhotoPictureRegister({ photoPolicy: 'real_photos' })).toBe('photographic')
    expect(noPhotoPictureRegister({ photoPolicy: 'real_photos_with_people', reasonCodes: ['photo_desk_no_photo_artwork'] })).toBe('photographic')
  })

  it('"illustrations only" keeps illustrations, by its policy or its slide code', () => {
    expect(noPhotoPictureRegister({ photoPolicy: 'illustrations_only' })).toBe('illustration')
    expect(noPhotoPictureRegister({ reasonCodes: [ILLUSTRATIONS_BY_REQUEST_CODE] })).toBe('illustration')
  })

  it('ENG-1162 — a later chat photo ask turns an illustrations-only deck photographic', () => {
    expect(noPhotoPictureRegister({ photoPolicy: photoPolicyAfterLatestAsk('illustrations_only', 1) })).toBe('photographic')
    expect(noPhotoPictureRegister({ photoPolicy: photoPolicyAfterLatestAsk('illustrations_only', 0) })).toBe('illustration')
    // A slide kept from the illustrations-only render still carries its code: the current policy wins.
    expect(noPhotoPictureRegister({ photoPolicy: photoPolicyAfterLatestAsk('illustrations_only', 1), reasonCodes: [ILLUSTRATIONS_BY_REQUEST_CODE] })).toBe('photographic')
  })

  it('ENG-2038 — a "no illustrations" deck and the ENG-917 artwork slides take the photo-style picture', () => {
    expect(noPhotoPictureRegister({ photoPolicy: 'real_photos', noIllustrations: true })).toBe('photographic')
    expect(noPhotoPictureRegister({ reasonCodes: [NO_REAL_PHOTO_ARTWORK_UNATTENDED_CODE] })).toBe('photographic')
    expect(noPhotoPictureRegister({ reasonCodes: [NO_REAL_PHOTO_ARTWORK_CHOSEN_CODE] })).toBe('photographic')
    // Only an explicit "illustrations only" ask still draws artwork.
    expect(noPhotoPictureRegister({ photoPolicy: 'illustrations_only' })).toBe('illustration')
    expect(noPhotoPictureRegister({ reasonCodes: [NO_REAL_PHOTO_TEXT_ONLY_CODE] })).toBe('illustration')
    // A layered story picture the check swapped for an illustration stays one on the painted path.
    expect(noPhotoPictureRegister({ reasonCodes: [PHOTO_STYLE_PICTURE_ILLUSTRATED_CODE] })).toBe('illustration')
  })

  it('a layered snapshot keeps the photographic register on the slide', () => {
    const snapshot = buildCarouselQaSnapshot({
      runId: 'run-1',
      contentOutputId: 'output-1',
      phase: 'complete',
      expectedSlideCount: 1,
      imageUrls: ['u1'],
      renderMetadata: { asset_decisions: [{ position: 1, asset_type: 'ai_fallback', reason_code: 'no_semantic_image_match', image_register: 'photographic' }] },
    })
    expect(snapshot.slides[0].asset.imageRegister).toBe('photographic')
  })
})
