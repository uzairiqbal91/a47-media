import type { ReferenceCarouselAnalysis } from '@/lib/content/eval/carousel-reference-analysis'
import {
  carouselStyleProfileSchema,
  type CarouselReferenceLayout,
  type CarouselSlideArchetype,
  type CarouselStyleProfile,
  type CarouselTextSlotContract,
} from '@/lib/content/carousel-style-profile'

const MEDIA_CONFIDENCE = 0.75
const TEXT_CONFIDENCE = 0.7
const DECORATION_CONFIDENCE = 0.68

type AnalysedComponent = ReferenceCarouselAnalysis['slides'][number]['components'][number]

function strongest(
  components: AnalysedComponent[],
  role: AnalysedComponent['role'],
  minimumConfidence: number,
): AnalysedComponent | undefined {
  return components
    .filter((component) =>
      component.role === role &&
      component.evidence.confidence >= minimumConfidence,
    )
    .sort((left, right) => right.evidence.confidence - left.evidence.confidence)[0]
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

  const media = strongest(slide.components, 'media', MEDIA_CONFIDENCE)
  const headline = strongest(slide.components, 'headline', TEXT_CONFIDENCE)
  const body = strongest(slide.components, 'body', TEXT_CONFIDENCE)
  const logoComponent = slide.components
    .filter((component) =>
      component.role === 'logo' &&
      component.semantic === 'brand_mark' &&
      component.evidence.confidence >= DECORATION_CONFIDENCE,
    )
    .sort((left, right) => right.evidence.confidence - left.evidence.confidence)[0]
  const dateBadgeComponent = slide.components
    .filter((component) =>
      component.role === 'pill' &&
      component.semantic === 'date_badge' &&
      component.evidence.confidence >= DECORATION_CONFIDENCE,
    )
    .sort((left, right) => right.evidence.confidence - left.evidence.confidence)[0]
  const sourceFooterComponent = slide.components
    .filter((component) =>
      component.role === 'footer' &&
      component.semantic === 'source_footer' &&
      component.evidence.confidence >= DECORATION_CONFIDENCE,
    )
    .sort((left, right) => right.evidence.confidence - left.evidence.confidence)[0]
  const analysisHasText = Boolean(headline || body)
  const headlineFamily = archetype.headingFamily === 'serif'
    ? 'serif'
    : archetype.headingFamily === 'condensed_sans'
      ? 'condensed_sans'
      : 'sans'
  // Per-slide analysed presence must override the broader archetype. Otherwise a body-only
  // reference receives an invented headline, while a headline-only cover receives invented body.
  const headlineSlot = resolveAnalysedSlot(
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
  if (slide.components.some((component) =>
    component.role === 'media' && component.evidence.confidence < MEDIA_CONFIDENCE,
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
    source: 'reconciled_component_analysis',
    confidence: acceptedConfidences.length > 0 ? Math.min(...acceptedConfidences) : 0.68,
    warnings: Array.from(new Set(warnings)).slice(0, 12),
  }
}

export function compileCarouselReferenceLayouts(
  profile: CarouselStyleProfile,
  analysis: ReferenceCarouselAnalysis,
): CarouselStyleProfile {
  const referenceSequence = profile.referenceSequence.map((entry) => {
    const slide = analysis.slides.find((candidate) => candidate.position === entry.position)
    const archetype = profile.slideArchetypes.find(
      (candidate) => candidate.id === entry.archetypeId,
    )
    if (!slide || !archetype) return entry
    const layout = compileLayout(archetype, slide)
    return layout ? { ...entry, layout } : entry
  })

  return carouselStyleProfileSchema.parse({
    ...profile,
    layoutAnalysisVersion: 5,
    referenceSequence,
  })
}
