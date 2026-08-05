import { describe, expect, it } from 'vitest'

import {
  buildCarouselQaSnapshot,
  carouselQaHasHardBlocker,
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
