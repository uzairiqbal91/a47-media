import { describe, expect, it } from 'vitest'

import { compileCarouselReferenceLayouts } from '@/lib/content/compile-carousel-reference-layout'
import type { ReferenceCarouselAnalysis } from '@/lib/content/eval/carousel-reference-analysis'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'

describe('compileCarouselReferenceLayouts', () => {
  it('preserves detected brand-mark geometry for generation and export', () => {
    const profile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceCount: 1,
      referenceSequence: [{ position: 1, archetypeId: 'cover' }],
    }
    const analysis: ReferenceCarouselAnalysis = {
      version: 1,
      accountId: 'logo-layout',
      analysedAt: '2026-08-06T08:00:00.000Z',
      slides: [{
        version: 1,
        position: 1,
        status: 'analysed',
        slideType: 'cover',
        components: [{
          role: 'logo',
          semantic: 'brand_mark',
          box: { x: 0.84, y: 0.035, width: 0.11, height: 0.1 },
          evidence: { source: 'vision_classification', confidence: 0.93 },
        }],
        warnings: [],
      }],
    }

    const compiled = compileCarouselReferenceLayouts(profile, analysis)
    expect(compiled.referenceSequence[0].layout?.logoSlot).toEqual({
      box: { x: 0.84, y: 0.035, width: 0.11, height: 0.1 },
      confidence: 0.93,
    })
  })

  it('keeps reconciled geometry on its exact reference position', () => {
    const profile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceCount: 2,
      referenceSequence: [
        { position: 1, archetypeId: 'cover' },
        { position: 2, archetypeId: 'photo-explainer' },
      ],
    }
    const analysis: ReferenceCarouselAnalysis = {
      version: 1,
      accountId: 'evolving-ai',
      analysedAt: '2026-07-31T08:00:00.000Z',
      slides: [{
        version: 1,
        position: 2,
        status: 'analysed',
        slideType: 'portrait_inset',
        components: [
          {
            role: 'media',
            box: { x: 0.1685, y: 0.1422, width: 0.663, height: 0.7874 },
            evidence: { source: 'reconciled', confidence: 0.946 },
            textPresent: false,
          },
          {
            role: 'body',
            box: { x: 0.04, y: 0.0733, width: 0.8817, height: 0.054 },
            evidence: { source: 'reconciled', confidence: 0.87 },
            align: 'left',
            lineCount: 2,
            wordCount: 8,
            textPresent: true,
            typography: {
              family: 'sans',
              sizePx: 32,
              weight: 400,
              lineHeight: 1.28,
              letterSpacingEm: 0.01,
              color: '#f1eee8',
            },
          },
        ],
        warnings: [],
      }],
    }

    const compiled = compileCarouselReferenceLayouts(profile, analysis)

    expect(compiled.layoutAnalysisVersion).toBe(4)
    expect(compiled.referenceSequence[0].layout).toBeUndefined()
    expect(compiled.referenceSequence[1].layout?.mediaBox).toEqual(
      { x: 0.1685, y: 0.1422, width: 0.663, height: 0.7874 },
    )
    expect(compiled.referenceSequence[1].layout?.bodySlot?.box).toEqual(
      { x: 0.04, y: 0.0733, width: 0.8817, height: 0.054 },
    )
    expect(compiled.referenceSequence[1].layout?.bodySlot?.typography).toEqual({
      family: 'sans',
      sizePx: 32,
      weight: 400,
      lineHeight: 1.28,
      letterSpacingEm: 0.01,
      color: '#f1eee8',
    })
    expect(compiled.referenceSequence[1].layout?.bodySlot).toMatchObject({
      observedWords: 8,
      minWords: 7,
      maxWords: 8,
    })
  })

  it('records source footer geometry only when the reference visibly contains one', () => {
    const profile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceCount: 2,
      referenceSequence: [
        { position: 1, archetypeId: 'cover' },
        { position: 2, archetypeId: 'photo-explainer' },
      ],
    }
    const analysis: ReferenceCarouselAnalysis = {
      version: 1,
      accountId: 'example',
      analysedAt: '2026-08-04T08:00:00.000Z',
      slides: [
        {
          version: 1,
          position: 1,
          status: 'analysed',
          slideType: 'cover',
          components: [{
            role: 'headline',
            box: { x: 0.08, y: 0.72, width: 0.84, height: 0.12 },
            evidence: { source: 'reconciled', confidence: 0.9 },
          }],
          warnings: [],
        },
        {
          version: 1,
          position: 2,
          status: 'analysed',
          slideType: 'image_text_split',
          components: [{
            role: 'footer',
            semantic: 'source_footer',
            box: { x: 0.06, y: 0.94, width: 0.72, height: 0.025 },
            evidence: { source: 'vision_classification', confidence: 0.91 },
            align: 'left',
            typography: {
              family: 'sans', sizePx: 18, weight: 400, lineHeight: 1.15,
              letterSpacingEm: 0, color: '#d0d0d0',
            },
          }],
          warnings: [],
        },
      ],
    }

    const compiled = compileCarouselReferenceLayouts(profile, analysis)

    expect(compiled.referenceSequence[0].layout?.sourceFooter).toBeUndefined()
    expect(compiled.referenceSequence[1].layout?.sourceFooter).toEqual({
      present: true,
      box: { x: 0.06, y: 0.94, width: 0.72, height: 0.025 },
      align: 'left',
      typography: {
        family: 'sans', sizePx: 18, weight: 400, lineHeight: 1.15,
        letterSpacingEm: 0, color: '#d0d0d0',
      },
      confidence: 0.91,
    })
  })

  it('falls back independently when a component is below its confidence threshold', () => {
    const profile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceCount: 2,
      referenceSequence: [
        { position: 1, archetypeId: 'cover' },
        { position: 2, archetypeId: 'photo-explainer' },
      ],
    }
    const analysis: ReferenceCarouselAnalysis = {
      version: 1,
      accountId: 'example',
      analysedAt: '2026-07-31T08:00:00.000Z',
      slides: [{
        version: 1,
        position: 2,
        status: 'analysed',
        slideType: 'portrait_inset',
        components: [
          {
            role: 'media',
            box: { x: 0.2, y: 0.2, width: 0.6, height: 0.6 },
            evidence: { source: 'vision_classification', confidence: 0.5 },
          },
          {
            role: 'body',
            box: { x: 0.05, y: 0.05, width: 0.9, height: 0.08 },
            evidence: { source: 'reconciled', confidence: 0.9 },
          },
        ],
        warnings: [],
      }],
    }

    const compiled = compileCarouselReferenceLayouts(profile, analysis)
    const layout = compiled.referenceSequence[1].layout

    expect(layout?.mediaBox).toBeUndefined()
    expect(layout?.bodySlot?.box).toEqual({ x: 0.05, y: 0.05, width: 0.9, height: 0.08 })
    expect(layout?.bodySlot?.typography).toMatchObject({
      family: 'sans',
      weight: 400,
      lineHeight: 1.32,
    })
    expect(layout?.warnings).toContain('media_geometry_below_confidence_threshold')
  })

  it('inherits a serif headline from the selected archetype when analysis has no font estimate', () => {
    const profile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceCount: 1,
      referenceSequence: [{ position: 1, archetypeId: 'cover' }],
      slideArchetypes: DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes.map((archetype) =>
        archetype.id === 'cover' ? { ...archetype, headingFamily: 'serif' as const } : archetype,
      ),
    }
    const analysis: ReferenceCarouselAnalysis = {
      version: 1,
      accountId: 'serif-cover',
      analysedAt: '2026-08-02T00:00:00.000Z',
      slides: [{
        version: 1,
        position: 1,
        status: 'analysed',
        slideType: 'full_bleed_overlay',
        components: [{
          role: 'headline',
          box: { x: 0.08, y: 0.08, width: 0.5, height: 0.13 },
          evidence: { source: 'reconciled', confidence: 0.9 },
          lineCount: 2,
          textPresent: true,
        }],
        warnings: [],
      }],
    }

    const layout = compileCarouselReferenceLayouts(profile, analysis).referenceSequence[0].layout
    expect(layout?.headlineSlot?.typography?.family).toBe('serif')
  })

  it('forbids an archetype headline when analysed reference text contains body only', () => {
    const profile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceCount: 1,
      referenceSequence: [{ position: 1, archetypeId: 'text-editorial' }],
    }
    const analysis: ReferenceCarouselAnalysis = {
      version: 1,
      accountId: 'body-only',
      analysedAt: '2026-07-31T08:00:00.000Z',
      slides: [{
        version: 1,
        position: 1,
        status: 'analysed',
        slideType: 'image_text_split',
        components: [
          { role: 'media', box: { x: 0, y: 0, width: 1, height: 0.7 }, evidence: { source: 'reconciled', confidence: 0.85 } },
          { role: 'body', box: { x: 0.08, y: 0.76, width: 0.8, height: 0.17 }, evidence: { source: 'reconciled', confidence: 0.85 }, align: 'left', lineCount: 4 },
        ],
        warnings: [],
      }],
    }

    const compiled = compileCarouselReferenceLayouts(profile, analysis)
    expect(compiled.referenceSequence[0].layout?.headlineSlot?.presence).toBe('forbidden')
    expect(compiled.referenceSequence[0].layout?.bodySlot?.presence).toBe('required')
    expect(compiled.referenceSequence[0].layout?.mediaBox?.height).toBe(0.7)
  })

  it('moves a solid panel above body ink when measured panel geometry cuts through the text', () => {
    const profile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceCount: 1,
      referenceSequence: [{ position: 1, archetypeId: 'photo-explainer' }],
    }
    const analysis: ReferenceCarouselAnalysis = {
      version: 1,
      accountId: 'panel-reconciliation',
      analysedAt: '2026-07-31T08:00:00.000Z',
      slides: [{
        version: 1,
        position: 1,
        status: 'analysed',
        slideType: 'image_text_split',
        components: [
          { role: 'media', box: { x: 0, y: 0, width: 1, height: 0.8 }, evidence: { source: 'reconciled', confidence: 0.9 } },
          { role: 'body', box: { x: 0.075, y: 0.7593, width: 0.7758, height: 0.1647 }, evidence: { source: 'reconciled', confidence: 0.94 }, align: 'left', lineCount: 4 },
        ],
        backgroundTreatment: {
          type: 'solid_panel',
          box: { x: 0, y: 0.8, width: 1, height: 0.2 },
          color: '#1a1917',
          opacity: 1,
          confidence: 0.9,
          source: 'pixel_measurement',
        },
        warnings: [],
      }],
    }

    const layout = compileCarouselReferenceLayouts(profile, analysis).referenceSequence[0].layout
    expect(layout?.backgroundTreatment?.source).toBe('reconciled')
    expect(layout?.backgroundTreatment?.box?.y).toBeLessThan(0.7593)
    expect(layout?.mediaBox?.height).toBeCloseTo(layout!.backgroundTreatment!.box!.y)
  })

  it('preserves an independently detected photo tint and semantic date badge', () => {
    const profile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceCount: 1,
      referenceSequence: [{ position: 1, archetypeId: 'cover' }],
    }
    const analysis: ReferenceCarouselAnalysis = {
      version: 1,
      accountId: 'berita-ks',
      analysedAt: '2026-08-04T08:00:00.000Z',
      slides: [{
        version: 1,
        position: 1,
        status: 'analysed',
        slideType: 'cover',
        components: [
          {
            role: 'media',
            box: { x: 0, y: 0, width: 1, height: 0.76 },
            evidence: { source: 'reconciled', confidence: 0.91 },
          },
          {
            role: 'pill',
            semantic: 'date_badge',
            box: { x: 0.052, y: 0.704, width: 0.186, height: 0.045 },
            evidence: { source: 'vision_classification', confidence: 0.93 },
            align: 'center',
            fillColor: '#c33436',
            opacity: 0.96,
            cornerRadiusPx: 2,
            dateLocale: 'ms-MY',
            dateFormat: 'day_month_year',
            typography: {
              family: 'sans', sizePx: 24, weight: 700, lineHeight: 1,
              letterSpacingEm: 0, color: '#ffffff',
            },
          },
        ],
        backgroundTreatment: {
          type: 'solid_panel', box: { x: 0, y: 0.76, width: 1, height: 0.24 },
          color: '#010102', opacity: 1, confidence: 0.94, source: 'pixel_measurement',
        },
        overlayTreatments: [{
          type: 'linear_fade', box: { x: 0, y: 0, width: 1, height: 0.22 },
          color: '#f39a26', opacity: 0.58, direction: 'bottom_to_top',
          startPercent: 0, endPercent: 100, confidence: 0.88, source: 'vision',
        }],
        warnings: [],
      }],
    }

    const layout = compileCarouselReferenceLayouts(profile, analysis).referenceSequence[0].layout
    expect(layout?.overlayTreatments).toHaveLength(1)
    expect(layout?.overlayTreatments?.[0]).toMatchObject({ color: '#f39a26', opacity: 0.58 })
    expect(layout?.dateBadge).toMatchObject({
      fillColor: '#c33436',
      locale: 'ms-MY',
      format: 'day_month_year',
      cornerRadiusPx: 2,
    })
  })
})
