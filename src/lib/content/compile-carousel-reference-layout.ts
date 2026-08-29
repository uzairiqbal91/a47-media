import type { ReferenceCarouselAnalysis } from '@/lib/content/eval/carousel-reference-analysis'
import {
  carouselStyleProfileSchema,
  carouselSlideClassForArchetypeRole,
  MAX_LAYOUT_WARNING_CHARS,
  MAX_LAYOUT_WARNING_COUNT,
  type CarouselReferenceLayout,
  type CarouselSlideArchetype,
  type CarouselStyleProfile,
  type CarouselTextSlotContract,
} from '@/lib/content/carousel-style-profile'

const MEDIA_CONFIDENCE = 0.75
const TEXT_CONFIDENCE = 0.7
const DECORATION_CONFIDENCE = 0.68

type AnalysedComponent = ReferenceCarouselAnalysis['slides'][number]['components'][number]
type SemanticTextStyle = NonNullable<CarouselStyleProfile['semanticStyleSystem']>['textStyles'][number]

function strongestMatching(
  components: AnalysedComponent[],
  predicate: (component: AnalysedComponent) => boolean,
): AnalysedComponent | undefined {
  return components
    .filter(predicate)
    .sort((left, right) => right.evidence.confidence - left.evidence.confidence)[0]
}

function strongest(
  components: AnalysedComponent[],
  role: AnalysedComponent['role'],
  minimumConfidence: number,
): AnalysedComponent | undefined {
  return strongestMatching(
    components,
    (component) =>
      component.role === role &&
      component.evidence.confidence >= minimumConfidence,
  )
}

function preferredRoleForSlideClass(
  slide: ReferenceCarouselAnalysis['slides'][number],
): CarouselSlideArchetype['role'] {
  if (slide.slideClass === 'cover') return 'cover'
  if (slide.slideClass === 'closing') return 'close_cta'
  if (slide.slideType === 'screenshot') return 'screenshot_card'
  if (slide.slideType === 'text_only' || slide.slideType === 'quote') return 'text_editorial'
  return 'photo_explainer'
}

function overrideSlot(
  base: CarouselTextSlotContract,
  component: AnalysedComponent | undefined,
  fallbackFamily: NonNullable<CarouselTextSlotContract['typography']>['family'],
): CarouselTextSlotContract | undefined {
  if (!component) return undefined
  const lineCount = component.lineCount ?? base.targetLines
  const inferredSizePx = Math.max(
    16,
    Math.min(96, Math.round((component.box.height * 1350) / Math.max(1, lineCount) / 1.32)),
  )
  const inferredTypography: NonNullable<CarouselTextSlotContract['typography']> = {
    family: component.role === 'headline' && component.uppercase
      ? 'condensed_sans'
      : base.typography?.family ?? fallbackFamily,
    sizePx: inferredSizePx,
    weight: component.role === 'headline' ? 700 : 400,
    lineHeight: 1.32,
    letterSpacingEm: 0,
  }
  const observedWords = component.wordCount && component.wordCount > 0
    ? component.wordCount
    : undefined
  const useObservedBudget = observedWords != null && component.evidence.confidence >= 0.8
  return {
    ...base,
    presence: 'required',
    box: component.box,
    align: component.align ?? base.align,
    targetLines: Math.max(base.minLines, Math.min(base.maxLines, lineCount)),
    ...(observedWords != null ? { observedWords } : {}),
    ...(useObservedBudget
      ? {
          minWords: Math.max(1, observedWords - 1),
          maxWords: observedWords,
        }
      : {}),
    typography: component.typography ?? inferredTypography,
    ...(component.colorSemantics ? { colorSemantics: component.colorSemantics } : {}),
  }
}

function resolveAnalysedSlot(
  base: CarouselTextSlotContract,
  component: AnalysedComponent | undefined,
  analysisHasText: boolean,
  fallbackFamily: NonNullable<CarouselTextSlotContract['typography']>['family'],
): CarouselTextSlotContract | undefined {
  const override = overrideSlot(base, component, fallbackFamily)
  if (override) return override
  return analysisHasText ? { ...base, presence: 'forbidden' } : undefined
}

function compileLayout(
  archetype: CarouselSlideArchetype,
  slide: ReferenceCarouselAnalysis['slides'][number],
): CarouselReferenceLayout | undefined {
  if (slide.status !== 'analysed') return undefined

  const media = strongestMatching(
    slide.components,
    (component) =>
      ['media', 'screenshot', 'figure', 'document'].includes(component.role) &&
      component.evidence.confidence >= MEDIA_CONFIDENCE,
  )
  const headline = strongest(slide.components, 'headline', TEXT_CONFIDENCE)
  const body = strongest(slide.components, 'body', TEXT_CONFIDENCE)
  const logoComponent = strongestMatching(
    slide.components,
    (component) =>
      component.role === 'logo' &&
      component.semantic === 'brand_mark' &&
      component.evidence.confidence >= DECORATION_CONFIDENCE,
  )
  const dateBadgeComponent = strongestMatching(
    slide.components,
    (component) =>
      component.role === 'pill' &&
      component.semantic === 'date_badge' &&
      component.evidence.confidence >= DECORATION_CONFIDENCE,
  )
  const sourceFooterComponent = strongestMatching(
    slide.components,
    (component) =>
      component.role === 'footer' &&
      component.semantic === 'source_footer' &&
      component.evidence.confidence >= DECORATION_CONFIDENCE,
  )
  const semanticElements = slide.components.flatMap((component, index) => {
    if (!component.contentSemantic || component.evidence.confidence < TEXT_CONFIDENCE) return []
    if (!['media', 'headline', 'body', 'figure', 'screenshot', 'document', 'logo', 'pill', 'footer'].includes(component.role)) return []
    return [{
      componentId: component.componentId ?? `component_${index + 1}`,
      role: component.role as 'media' | 'headline' | 'body' | 'figure' | 'screenshot' | 'document' | 'logo' | 'pill' | 'footer',
      box: component.box,
      ...component.contentSemantic,
      ...(component.text ? { observedText: component.text } : {}),
      confidence: component.evidence.confidence,
    }]
  })
  const analysisHasText = Boolean(headline || body)
  const headlineFamily = archetype.headingFamily === 'serif'
    ? 'serif'
    : archetype.headingFamily === 'condensed_sans'
      ? 'condensed_sans'
      : 'sans'
  // Per-slide analysed presence must override the broader archetype. Otherwise a body-only
  // reference receives an invented headline, while a headline-only cover receives invented body.
  const invalidComponentWasDropped = slide.warnings.some((warning) =>
    warning.startsWith('invalid_components_dropped:'),
  )
  const recoverMissingCoverHeadline = slide.slideClass === 'cover' &&
    !headline && Boolean(body) && invalidComponentWasDropped
  const headlineSlot = recoverMissingCoverHeadline
    ? { ...archetype.slots.headline, presence: 'required' as const }
    : resolveAnalysedSlot(
        archetype.slots.headline,
        headline,
        analysisHasText,
        headlineFamily,
      )
  const bodySlot = resolveAnalysedSlot(archetype.slots.body, body, analysisHasText, 'sans')
  if (
    !media &&
    !headlineSlot &&
    !bodySlot &&
    !logoComponent &&
    !dateBadgeComponent &&
    !sourceFooterComponent &&
    !slide.overlayTreatments?.length
  ) {
    return undefined
  }

  let backgroundTreatment = slide.backgroundTreatment
  let mediaBox = media?.box
  if (
    backgroundTreatment?.type === 'solid_panel' &&
    backgroundTreatment.box &&
    bodySlot?.presence === 'required' &&
    backgroundTreatment.box.y > bodySlot.box.y
  ) {
    const fontSizePx = bodySlot.typography?.sizePx ?? 31
    const panelPadding = Math.max(0.018, Math.min(0.045, (fontSizePx / 1350) * 0.95))
    const panelY = Math.max(0, bodySlot.box.y - panelPadding)
    backgroundTreatment = {
      ...backgroundTreatment,
      box: {
        ...backgroundTreatment.box,
        y: panelY,
        height: 1 - panelY,
      },
      source: 'reconciled',
    }
    if (
      mediaBox &&
      mediaBox.x <= 0.03 &&
      mediaBox.y <= 0.03 &&
      mediaBox.width >= 0.94 &&
      mediaBox.y + mediaBox.height > panelY
    ) {
      mediaBox = { ...mediaBox, height: panelY - mediaBox.y }
    }
  }

  const acceptedConfidences = [
    media?.evidence.confidence,
    headline?.evidence.confidence,
    body?.evidence.confidence,
    logoComponent?.evidence.confidence,
    dateBadgeComponent?.evidence.confidence,
    sourceFooterComponent?.evidence.confidence,
    ...(slide.overlayTreatments ?? []).map((treatment) => treatment.confidence),
  ].filter((value): value is number => value != null)
  const warnings = [...slide.warnings]
  if (recoverMissingCoverHeadline) {
    warnings.push('headline_geometry_recovered_from_archetype_after_invalid_component')
  }
  if (slide.components.some((component) =>
    ['media', 'screenshot', 'figure', 'document'].includes(component.role) &&
    component.evidence.confidence < MEDIA_CONFIDENCE,
  )) {
    warnings.push('media_geometry_below_confidence_threshold')
  }
  for (const role of ['headline', 'body'] as const) {
    if (slide.components.some((component) =>
      component.role === role && component.evidence.confidence < TEXT_CONFIDENCE,
    )) {
      warnings.push(`${role}_geometry_below_confidence_threshold`)
    }
  }

  return {
    ...(mediaBox ? { mediaBox } : {}),
    ...(headlineSlot ? { headlineSlot } : {}),
    ...(headlineSlot
      ? { headlineHighlightMode: headlineSlot.colorSemantics?.emphasisColor ? 'accent_text' as const : 'none' as const }
      : {}),
    ...(bodySlot ? { bodySlot } : {}),
    ...(logoComponent
      ? { logoSlot: { box: logoComponent.box, confidence: logoComponent.evidence.confidence } }
      : {}),
    ...(backgroundTreatment ? { backgroundTreatment } : {}),
    overlayTreatments: slide.overlayTreatments ?? [],
    ...(dateBadgeComponent
      ? {
          dateBadge: {
            box: dateBadgeComponent.box,
            align: dateBadgeComponent.align ?? 'center',
            fillColor: dateBadgeComponent.fillColor ?? '#c33436',
            textColor: dateBadgeComponent.typography?.color ?? '#ffffff',
            opacity: dateBadgeComponent.opacity ?? 1,
            cornerRadiusPx: dateBadgeComponent.cornerRadiusPx ?? 0,
            locale: dateBadgeComponent.dateLocale ?? 'en-GB',
            format: dateBadgeComponent.dateFormat ?? 'day_month_year',
            ...(dateBadgeComponent.typography
              ? { typography: dateBadgeComponent.typography }
              : {}),
            confidence: dateBadgeComponent.evidence.confidence,
          },
        }
      : {}),
    ...(sourceFooterComponent
      ? {
          sourceFooter: {
            present: true as const,
            box: sourceFooterComponent.box,
            align: sourceFooterComponent.align ?? 'left',
            ...(sourceFooterComponent.typography
              ? { typography: sourceFooterComponent.typography }
              : {}),
            confidence: sourceFooterComponent.evidence.confidence,
          },
        }
      : {}),
    semanticElements,
    source: 'reconciled_component_analysis',
    confidence: acceptedConfidences.length > 0 ? Math.min(...acceptedConfidences) : 0.68,
    // Both dimensions, at the funnel every warning passes through — ENG-427 hotfix, 2026-08-28.
    //
    // This used to clamp the COUNT only. The strings arrive partly from us and partly from the
    // VISION MODEL's free-form `warnings` array, which no prompt constrains, so a single English
    // sentence over the limit made `carouselStyleProfileSchema.parse` throw and killed the whole
    // carousel — the same crash a too-long OCR reason caused in production, from a producer no
    // clamp on our own strings can reach.
    warnings: Array.from(new Set(warnings))
      .slice(0, MAX_LAYOUT_WARNING_COUNT)
      .map((warning) => warning.slice(0, MAX_LAYOUT_WARNING_CHARS)),
  }
}

function colorSemanticsFromComponent(
  component: AnalysedComponent,
): CarouselTextSlotContract['colorSemantics'] | undefined {
  if (component.colorSemantics) return component.colorSemantics
  if (!component.typography?.color) return undefined
  return {
    baseColor: component.typography.color,
    emphasisMode: 'none',
    confidence: component.evidence.confidence,
    observedRuns: component.text
      ? [{ text: component.text, color: component.typography.color, role: 'base' }]
      : [],
  }
}

function semanticStyleId(params: {
  slideClass: string
  archetypeRole: string
  visualRole: string
  contentKind: string
  index: number
}): string {
  return [
    params.slideClass,
    params.archetypeRole,
    params.visualRole,
    params.contentKind,
    String(params.index + 1),
  ].join('-').replace(/[^a-z0-9_-]/gi, '_').toLowerCase().slice(0, 80)
}

function compileSemanticStyleSystem(
  profile: CarouselStyleProfile,
  analysis: ReferenceCarouselAnalysis,
  referenceSequence: CarouselStyleProfile['referenceSequence'],
): CarouselStyleProfile['semanticStyleSystem'] | undefined {
  const paletteColors = profile.colors
    ? [profile.colors.background, profile.colors.foreground, profile.colors.accent]
    : []
  const paletteGroups = paletteColors.length > 0
    ? [{
        id: 'selected-reference',
        source: 'selected_reference' as const,
        authorityWeight: 0.8,
        tokens: Array.from(new Set(paletteColors)).map((value, index) => ({
          id: ['background', 'foreground', 'accent'][index] ?? `color-${index + 1}`,
          value,
          roles: index === 0
            ? ['background' as const]
            : index === 1
              ? ['text' as const]
              : ['emphasis' as const],
          confidence: 0.9,
        })),
      }]
    : []

  const textStyles: SemanticTextStyle[] = []
  referenceSequence.forEach((entry) => {
    const slide = analysis.slides.find((candidate) => candidate.position === entry.position)
    const archetype = profile.slideArchetypes.find((candidate) => candidate.id === entry.archetypeId)
    if (!slide || !archetype || slide.status !== 'analysed') return
    const slideClass = entry.slideClass ?? slide.slideClass ?? carouselSlideClassForArchetypeRole(archetype.role)
    slide.components.forEach((component, index) => {
      if (!component.contentSemantic || component.evidence.confidence < TEXT_CONFIDENCE) return
      if (component.role !== 'headline' && component.role !== 'body') return
      const colorSemantics = colorSemanticsFromComponent(component)
      if (!component.typography && !colorSemantics) return
      const componentId = component.componentId ?? `component_${index + 1}`
      textStyles.push({
        id: semanticStyleId({
          slideClass,
          archetypeRole: archetype.role,
          visualRole: component.role,
          contentKind: component.contentSemantic.kind,
          index: textStyles.length,
        }),
        slideClass,
        archetypeRole: archetype.role,
        visualRole: component.role,
        contentKind: component.contentSemantic.kind,
        ...(component.typography ? { typography: component.typography } : {}),
        ...(colorSemantics ? { colorSemantics } : {}),
        confidence: component.evidence.confidence,
        evidenceComponentIds: [componentId],
      })
    })
  })

  if (paletteGroups.length === 0 && textStyles.length === 0) return undefined
  return {
    version: 1,
    paletteGroups,
    textStyles: textStyles.slice(0, 96),
  }
}

export function compileCarouselReferenceLayouts(
  profile: CarouselStyleProfile,
  analysis: ReferenceCarouselAnalysis,
): CarouselStyleProfile {
  const referenceSequence = profile.referenceSequence.map((entry) => {
    const slide = analysis.slides.find((candidate) => candidate.position === entry.position)
    let archetype = profile.slideArchetypes.find(
      (candidate) => candidate.id === entry.archetypeId,
    )
    if (!slide || !archetype) return entry
    const targetSlideClass = profile.referenceKind === 'multi_seed_set'
      ? entry.slideClass
      : slide.slideClass ?? entry.slideClass
    if (
      targetSlideClass &&
      carouselSlideClassForArchetypeRole(archetype.role) !== targetSlideClass
    ) {
      const preferredRole = targetSlideClass === 'cover'
        ? 'cover'
        : targetSlideClass === 'closing'
          ? 'close_cta'
          : preferredRoleForSlideClass({ ...slide, slideClass: 'content' })
      archetype = profile.slideArchetypes.find((candidate) => candidate.role === preferredRole)
        ?? archetype
    }
    const layout = compileLayout(archetype, slide)
    return layout
      ? {
          ...entry,
          archetypeId: archetype.id,
          slideClass: targetSlideClass,
          layout,
        }
      : entry
  })

  const hasAnalysedReference = referenceSequence.some(
    (entry) => entry.layout != null,
  )
  const semanticStyleSystem = compileSemanticStyleSystem(profile, analysis, referenceSequence)

  return carouselStyleProfileSchema.parse({
    ...profile,
    layoutAnalysisVersion: hasAnalysedReference ? 8 : profile.layoutAnalysisVersion,
    ...(semanticStyleSystem ? { semanticStyleSystem } : {}),
    referenceSequence,
    referenceAnalysis: analysis,
  })
}
