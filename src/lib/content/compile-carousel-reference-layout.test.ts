import { describe, expect, it } from 'vitest'

import { compileCarouselReferenceLayouts } from '@/lib/content/compile-carousel-reference-layout'
import type { ReferenceCarouselAnalysis } from '@/lib/content/eval/carousel-reference-analysis'
import {
  DEFAULT_CAROUSEL_STYLE_PROFILE,
  carouselStyleProfileSchema,
  resolveCarouselSlideTextSlots,
} from '@/lib/content/carousel-style-profile'

describe('compileCarouselReferenceLayouts', () => {
  it('does not mark an empty component scan as completed analysis', () => {
    const profile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceCount: 1,
      referenceSequence: [{ position: 1, archetypeId: 'cover' }],
    }
    const analysis: ReferenceCarouselAnalysis = {
      version: 1,
      accountId: 'empty-scan',
      analysedAt: '2026-08-18T08:00:00.000Z',
      slides: [{
        version: 1,
        position: 1,
        status: 'analysis_failed',
        slideType: 'portrait_inset',
        components: [],
        warnings: ['no_valid_components'],
      }],
    }

    const compiled = compileCarouselReferenceLayouts(profile, analysis)
    expect(compiled.layoutAnalysisVersion).toBe(0)
    expect(compiled.referenceSequence[0].layout).toBeUndefined()
    expect(compiled.referenceAnalysis?.slides[0].warnings).toContain('no_valid_components')
  })

  it('uses Gemini slide class to prevent a content seed being treated as a cover', () => {
    const profile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceCount: 1,
      referenceSequence: [{ position: 1, archetypeId: 'cover', slideClass: 'cover' as const }],
    }
    const analysis: ReferenceCarouselAnalysis = {
      version: 1,
      accountId: 'content-seed',
      analysedAt: '2026-08-18T08:00:00.000Z',
      slides: [{
        version: 1,
        position: 1,
        status: 'analysed',
        slideClass: 'content',
        slideType: 'portrait_inset',
        components: [{
          role: 'headline',
          box: { x: 0.1, y: 0.72, width: 0.8, height: 0.12 },
          evidence: { source: 'vision_classification', confidence: 0.91 },
          textPresent: true,
        }],
        warnings: [],
      }],
    }

    const compiled = compileCarouselReferenceLayouts(profile, analysis)
    expect(compiled.referenceSequence[0]).toMatchObject({
      archetypeId: 'photo-explainer',
      slideClass: 'content',
    })
  })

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

    expect(compiled.layoutAnalysisVersion).toBe(8)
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
    // ENG-762 — the sample's count is a target; the range is the archetype's, not observed ± 1.
    expect(compiled.referenceSequence[1].layout?.bodySlot).toMatchObject({ observedWords: 8 })
    // The archetype's body range (12–42 for a photo explainer), untouched by the 8-word sample.
    expect(compiled.referenceSequence[1].layout?.bodySlot?.maxWords).toBeGreaterThan(8)
    expect(compiled.referenceSequence[1].layout?.bodySlot?.minWords).toBeLessThan(
      compiled.referenceSequence[1].layout!.bodySlot!.maxWords,
    )
  })

  it('keeps detected colour semantics scoped to the exact reference layout', () => {
    const profile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceCount: 1,
      referenceSequence: [{ position: 1, archetypeId: 'cover' }],
    }
    const analysis: ReferenceCarouselAnalysis = {
      version: 1, accountId: 'semantic-colours', analysedAt: '2026-08-19T08:00:00.000Z',
      slides: [{
        version: 1, position: 1, status: 'analysed', slideClass: 'cover', slideType: 'cover',
        components: [{
          role: 'headline', box: { x: 0.1, y: 0.2, width: 0.8, height: 0.15 },
          evidence: { source: 'vision_classification', confidence: 0.94 },
          typography: { family: 'sans', sizePx: 54, weight: 400, lineHeight: 1.1, letterSpacingEm: 0, color: '#ffffff' },
          contentSemantic: { kind: 'generic', relations: [] },
          colorSemantics: {
            baseColor: '#ffffff', emphasisColor: '#e6bd32', emphasisMode: 'phrase', confidence: 0.92,
            observedRuns: [{ text: 'Across Multiple Timeframes', color: '#e6bd32', role: 'emphasis' }],
          },
        }], warnings: [],
      }],
    }

    const compiled = compileCarouselReferenceLayouts(profile, analysis)
    expect(compiled.referenceSequence[0].layout?.headlineSlot?.colorSemantics).toMatchObject({
      baseColor: '#ffffff', emphasisColor: '#e6bd32', emphasisMode: 'phrase',
    })
    expect(compiled.slideArchetypes.every((item) =>
      item.slots.headline.colorSemantics == null
    )).toBe(true)
    expect(compiled.semanticStyleSystem?.textStyles).toEqual([expect.objectContaining({
      slideClass: 'cover',
      archetypeRole: 'cover',
      visualRole: 'headline',
      contentKind: 'generic',
      colorSemantics: expect.objectContaining({ emphasisColor: '#e6bd32' }),
    })])

    const derivedCoverSlots = resolveCarouselSlideTextSlots(compiled, {
      position: 2,
      kind: 'cover',
      styleArchetypeRole: 'cover',
    })
    const derivedContentSlots = resolveCarouselSlideTextSlots(compiled, {
      position: 2,
      kind: 'news',
      styleArchetypeRole: 'photo_explainer',
    })
    expect(derivedCoverSlots.headline.colorSemantics?.emphasisColor).toBe('#e6bd32')
    expect(derivedContentSlots.headline.colorSemantics).toEqual(
      expect.objectContaining({ baseColor: '#ffffff', emphasisColor: '#e6bd32' }),
    )
    // Semantic colour fallback must not shrink general carousel copy to a source-specific text size.
    expect(derivedContentSlots.headline.typography).toEqual(
      DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes.find(
        (archetype) => archetype.role === 'text_editorial',
      )?.slots.headline.typography,
    )
  })

  it('preserves different semantic colours for person names and job titles', () => {
    const profile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceCount: 1,
      referenceSequence: [{ position: 1, archetypeId: 'cover' }],
    }
    const analysis: ReferenceCarouselAnalysis = {
      version: 1, accountId: 'semantic-text-colours', analysedAt: '2026-08-19T08:00:00.000Z',
      slides: [{
        version: 1, position: 1, status: 'analysed', slideClass: 'cover', slideType: 'cover',
        components: [
          {
            componentId: 'person_name',
            role: 'headline',
            box: { x: 0.08, y: 0.42, width: 0.28, height: 0.05 },
            evidence: { source: 'vision_classification', confidence: 0.94 },
            text: 'Habib Akiki',
            typography: { family: 'sans', sizePx: 44, weight: 400, lineHeight: 1.1, letterSpacingEm: 0, color: '#e6bd32' },
            contentSemantic: { kind: 'person_name', intent: 'identify', entityType: 'person', relations: [] },
          },
          {
            componentId: 'person_title',
            role: 'body',
            box: { x: 0.08, y: 0.48, width: 0.62, height: 0.035 },
            evidence: { source: 'vision_classification', confidence: 0.92 },
            text: 'Director of Research and Market Education',
            typography: { family: 'sans', sizePx: 28, weight: 400, lineHeight: 1.1, letterSpacingEm: 0, color: '#ffffff' },
            contentSemantic: {
              kind: 'job_title',
              intent: 'qualify',
              entityType: 'person',
              relations: [{ type: 'title_of', targetComponentId: 'person_name' }],
            },
          },
        ],
        warnings: [],
      }],
    }

    const compiled = compileCarouselReferenceLayouts(profile, analysis)
    const styles = compiled.semanticStyleSystem?.textStyles
    expect(styles).toEqual(expect.arrayContaining([
      expect.objectContaining({
        visualRole: 'headline',
        contentKind: 'person_name',
        colorSemantics: expect.objectContaining({ baseColor: '#e6bd32', emphasisMode: 'none' }),
      }),
      expect.objectContaining({
        visualRole: 'body',
        contentKind: 'job_title',
        colorSemantics: expect.objectContaining({ baseColor: '#ffffff', emphasisMode: 'none' }),
      }),
    ]))
    expect(resolveCarouselSlideTextSlots(compiled, {
      position: 2,
      kind: 'cover',
      styleArchetypeRole: 'cover',
    }).headline.colorSemantics).toBeUndefined()
  })

  it('compiles content semantics and relationships into generation guidance', () => {
    const profile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceCount: 1,
      referenceSequence: [{ position: 1, archetypeId: 'cover' }],
    }
    const analysis: ReferenceCarouselAnalysis = {
      version: 1,
      accountId: 'semantic-layout',
      analysedAt: '2026-08-18T08:00:00.000Z',
      slides: [{
        version: 1,
        position: 1,
        status: 'analysed',
        slideClass: 'cover',
        slideType: 'cover',
        components: [{
          componentId: 'speaker_name',
          role: 'headline',
          box: { x: 0.07, y: 0.45, width: 0.25, height: 0.04 },
          evidence: { source: 'vision_classification', confidence: 0.94 },
          text: 'Habib Akiki',
          contentSemantic: {
            kind: 'person_name',
            intent: 'identify',
            entityType: 'person',
            canonicalValue: 'Habib Akiki',
            relations: [{ type: 'has_title', targetComponentId: 'speaker_title' }],
          },
        }],
        warnings: [],
      }],
    }

    const layout = compileCarouselReferenceLayouts(profile, analysis).referenceSequence[0].layout
    expect(layout?.semanticElements).toEqual([expect.objectContaining({
      componentId: 'speaker_name',
      role: 'headline',
      kind: 'person_name',
      entityType: 'person',
      observedText: 'Habib Akiki',
      relations: [{ type: 'has_title', targetComponentId: 'speaker_title' }],
    })])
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

  it('recovers a required cover headline slot when Gemini reported an invalid dropped component', () => {
    const profile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceCount: 1,
      referenceSequence: [{ position: 1, archetypeId: 'cover', slideClass: 'cover' as const }],
    }
    const analysis: ReferenceCarouselAnalysis = {
      version: 1,
      accountId: 'dropped-cover-headline',
      analysedAt: '2026-08-19T08:00:00.000Z',
      slides: [{
        version: 1,
        position: 1,
        status: 'analysed',
        slideClass: 'cover',
        slideType: 'full_bleed_overlay',
        components: [
          { role: 'media', box: { x: 0, y: 0, width: 1, height: 0.76 }, evidence: { source: 'reconciled', confidence: 0.91 } },
          { role: 'body', box: { x: 0.06, y: 0.82, width: 0.88, height: 0.06 }, evidence: { source: 'reconciled', confidence: 0.9 }, lineCount: 1 },
        ],
        warnings: ['invalid_components_dropped:1'],
      }],
    }

    const layout = compileCarouselReferenceLayouts(profile, analysis).referenceSequence[0].layout
    expect(layout?.headlineSlot?.presence).toBe('required')
    expect(layout?.warnings).toContain('headline_geometry_recovered_from_archetype_after_invalid_component')
  })

  it('uses a detected screenshot as the primary visual region', () => {
    const profile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceCount: 1,
      referenceSequence: [{ position: 1, archetypeId: 'screenshot-card', slideClass: 'content' as const }],
    }
    const screenshotBox = { x: 0.12, y: 0.42, width: 0.76, height: 0.34 }
    const analysis: ReferenceCarouselAnalysis = {
      version: 1,
      accountId: 'screenshot-visual',
      analysedAt: '2026-08-19T08:00:00.000Z',
      slides: [{
        version: 1,
        position: 1,
        status: 'analysed',
        slideClass: 'content',
        slideType: 'screenshot',
        components: [
          { role: 'headline', box: { x: 0.08, y: 0.12, width: 0.84, height: 0.12 }, evidence: { source: 'reconciled', confidence: 0.92 }, lineCount: 2 },
          { role: 'screenshot', box: screenshotBox, evidence: { source: 'reconciled', confidence: 0.94 } },
        ],
        warnings: [],
      }],
    }

    const layout = compileCarouselReferenceLayouts(profile, analysis).referenceSequence[0].layout
    expect(layout?.mediaBox).toEqual(screenshotBox)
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
