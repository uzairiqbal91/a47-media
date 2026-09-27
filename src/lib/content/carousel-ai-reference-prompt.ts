import type { BrandColorSource } from '@/lib/brand/brand-color-overrides'
import type {
  CarouselFontProvenance,
  CarouselRenderInput,
  CarouselRenderSlide,
} from '@/lib/content/carousel-render-contract'
import { isNamedPersonSlideAsset } from '@/lib/content/carousel-render-contract'
import { NO_REAL_PHOTO_TEXT_ONLY_CODE } from '@/lib/content/carousel-qa-snapshot'
import type { CarouselReferenceManifest } from '@/lib/content/carousel-reference-manifest'
import { describeLogoPlacement, logoPlacementBox, type LogoPlacement } from '@/lib/brand/logo-placement'
import {
  DEFAULT_CAROUSEL_STYLE_PROFILE,
  resolveCarouselReferenceEntry,
  resolveCarouselSlideTextSlots,
  type CarouselNormalizedBox,
  type CarouselReferenceLayout,
  type CarouselTextSlotContract,
} from '@/lib/content/carousel-style-profile'
import type { CarouselTypographyResolution } from '@/lib/content/carousel-typography-resolution'
import {
  projectSafeMarginsOntoProviderCanvas,
  resolveCarouselSafeAreaContract,
  type CarouselSafeAreaContract,
} from '@/lib/content/carousel-safe-areas'

export const CAROUSEL_AI_REFERENCE_PROMPT_VERSION = 'carousel-ai-reference-v8'
// v3, not v2: upstream shipped its own raw-v2 (the no-content-reference identity rule) while this
// branch was open. The raw prompt now carries BOTH that rule and the ENG-416 safe-area block, so it
// is a different prompt from either v2 and must not reuse the name.
export const CAROUSEL_AI_RAW_REFERENCE_PROMPT_VERSION = 'carousel-ai-raw-reference-v3'
export const CAROUSEL_AI_GUIDANCE_CONTRACT_VERSION = 4

export type CarouselAiGuidanceEnforcement = 'hard' | 'strong' | 'soft' | 'visual_only'

export interface CarouselAiGuidanceValue<T> {
  value: T
  source: string
  confidence: number | null
  enforcement: CarouselAiGuidanceEnforcement
}

interface CarouselAiTextSlotGuidance {
  presence: CarouselTextSlotContract['presence']
  box: CarouselNormalizedBox
  align: CarouselTextSlotContract['align']
  verticalAlign: CarouselTextSlotContract['verticalAlign']
  targetLines: number
  maxLines: number
  minWords: number
  maxWords: number
  /** Measured capacity of the box at the stated type size, not a stylistic suggestion. */
  maxCharacters: number
  typography?: CarouselTextSlotContract['typography']
  colorSemantics?: CarouselTextSlotContract['colorSemantics']
}

interface CarouselAiFontGuidance {
  family: string
  weight?: number
  style?: 'normal' | 'italic'
  sizePx?: number
  lineHeight?: number
  letterSpacingEm?: number
  exact: boolean | null
  fallbackReason?: string
}

export interface CarouselAiGuidanceContract {
  version: typeof CAROUSEL_AI_GUIDANCE_CONTRACT_VERSION
  policy: 'reference_led'
  authorityOrder: [
    'exact_copy_and_user_locks',
    'selected_layout_reference',
    'high_confidence_detection',
    'medium_confidence_detection',
    'generic_fallbacks',
  ]
  slide: {
    position: number
    total: number
    role: string
  }
  /** ENG-416. The one geometry rule the generator may never break. */
  safeArea: {
    enforcement: 'hard'
    canvasPx: { width: number; height: number }
    box: CarouselNormalizedBox
    margins: CarouselSafeAreaContract['margins']
    marginsPx: { top: number; right: number; bottom: number; left: number }
    source: CarouselSafeAreaContract['source']
    note: string
  }
  copy: {
    enforcement: 'hard'
    fields: Record<string, string>
  }
  layout: {
    source: 'reference_layout' | 'archetype_fallback'
    confidence: number | null
    /** Advisory: the LAYOUT reference decides where these sit. Do not cover them with copy. */
    protectedRegions: Array<{ kind: string; box: CarouselNormalizedBox }>
    media?: CarouselAiGuidanceValue<CarouselNormalizedBox>
    headline: CarouselAiGuidanceValue<CarouselAiTextSlotGuidance>
    body: CarouselAiGuidanceValue<CarouselAiTextSlotGuidance>
    background?: CarouselAiGuidanceValue<NonNullable<CarouselReferenceLayout['backgroundTreatment']>>
    overlays: Array<CarouselAiGuidanceValue<NonNullable<CarouselReferenceLayout['overlayTreatments']>[number]>>
    dateBadge?: CarouselAiGuidanceValue<NonNullable<CarouselReferenceLayout['dateBadge']>>
    sourceFooter?: CarouselAiGuidanceValue<NonNullable<CarouselReferenceLayout['sourceFooter']>>
    semanticElements?: CarouselAiGuidanceValue<Array<{
      componentId: string
      role: NonNullable<CarouselReferenceLayout['semanticElements']>[number]['role']
      box: CarouselNormalizedBox
      kind: NonNullable<CarouselReferenceLayout['semanticElements']>[number]['kind']
      intent?: NonNullable<CarouselReferenceLayout['semanticElements']>[number]['intent']
      entityType?: NonNullable<CarouselReferenceLayout['semanticElements']>[number]['entityType']
      relations: NonNullable<CarouselReferenceLayout['semanticElements']>[number]['relations']
    }>>
    logo: CarouselAiGuidanceValue<NonNullable<CarouselReferenceLayout['logoSlot']>>
      | { source: 'layout_reference'; enforcement: 'visual_only' }
  }
  colors: {
    background: CarouselAiGuidanceValue<string>
    foreground: CarouselAiGuidanceValue<string>
    accent: CarouselAiGuidanceValue<string>
  }
  fonts: {
    heading: CarouselAiGuidanceValue<CarouselAiFontGuidance>
    body: CarouselAiGuidanceValue<CarouselAiFontGuidance>
    accent?: CarouselAiGuidanceValue<CarouselAiFontGuidance>
  }
}

/**
 * ENG-711 — the canvas the chosen provider will actually paint on, when it is not 4:5. Passed by
 * the renderer for GPT Image models (3:4); omitted for a provider that paints 1080x1350 exactly.
 * See {@link projectSafeMarginsOntoProviderCanvas} for the geometry and the measurement behind it.
 */
export interface CarouselAiProviderCanvas {
  aspect: { width: number; height: number }
}

/**
 * The numbers that tell a provider where text may go — for the canvas it really paints on.
 *
 * Shared by both prompt shapes so the raw and the structured prompt cannot describe two different
 * boundaries. With no provider canvas (or one that is not taller than 4:5) the numbers are the
 * contract's own and `trim` is null, so each builder's original wording is produced byte-for-byte.
 */
export function resolvePromptSafeMargins(params: {
  canvas: { width: number; height: number }
  margins: CarouselSafeAreaContract['margins']
  providerCanvas?: CarouselAiProviderCanvas
}): {
  px: { top: number; right: number; bottom: number; left: number }
  trim: { canvasPx: { width: number; height: number }; cropPx: number; ratio: string } | null
} {
  const { canvas, margins, providerCanvas } = params
  const projection = providerCanvas
    ? projectSafeMarginsOntoProviderCanvas({ margins, canvas, providerAspect: providerCanvas.aspect })
    : null
  if (!projection || projection.cropPx === 0) {
    return {
      px: {
        top: Math.round(margins.top * canvas.height),
        right: Math.round(margins.right * canvas.width),
        bottom: Math.round(margins.bottom * canvas.height),
        left: Math.round(margins.left * canvas.width),
      },
      trim: null,
    }
  }
  const { canvasPx, cropPx } = projection
  return {
    px: {
      // Ceil, not round: a margin that includes trimmed rows must never come up a pixel short.
      top: Math.ceil(projection.margins.top * canvasPx.height),
      right: Math.round(projection.margins.right * canvasPx.width),
      bottom: Math.ceil(projection.margins.bottom * canvasPx.height),
      left: Math.round(projection.margins.left * canvasPx.width),
    },
    trim: { canvasPx, cropPx, ratio: `${providerCanvas!.aspect.width}:${providerCanvas!.aspect.height}` },
  }
}

/** The opening line: the canvas the provider paints, and what is kept of it. */
function describeCanvas(
  canvas: { width: number; height: number },
  trim: ReturnType<typeof resolvePromptSafeMargins>['trim'],
): string {
  if (!trim) return `${canvas.width} x ${canvas.height} pixels (4:5 portrait)`
  return `${trim.ratio} portrait, ${trim.canvasPx.width} x ${trim.canvasPx.height} pixels — only the central 4:5 (${canvas.width} x ${canvas.height}) is kept: the top ${trim.cropPx}px and the bottom ${trim.cropPx}px of your canvas are trimmed after you paint`
}

function clean(value: string | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim()
}

function boundedConfidence(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value)) return null
  return Math.max(0, Math.min(1, value))
}

function detectedEnforcement(
  confidence: number | null | undefined,
  source: 'reference_layout' | 'archetype_fallback' = 'reference_layout',
): CarouselAiGuidanceEnforcement {
  if (source === 'archetype_fallback') return 'visual_only'
  const bounded = boundedConfidence(confidence)
  if (bounded != null && bounded >= 0.85) return 'strong'
  if (bounded != null && bounded >= 0.6) return 'soft'
  return 'visual_only'
}

function colorEnforcement(source: BrandColorSource | undefined): {
  confidence: number | null
  enforcement: CarouselAiGuidanceEnforcement
} {
  if (source === 'manual') return { confidence: 1, enforcement: 'hard' }
  if (source === 'selected_style') return { confidence: 0.9, enforcement: 'strong' }
  if (source === 'detected') return { confidence: 0.7, enforcement: 'soft' }
  if (source === 'legacy') return { confidence: 0.6, enforcement: 'soft' }
  return { confidence: null, enforcement: 'visual_only' }
}

function fontEnforcement(provenance: CarouselFontProvenance | undefined): CarouselAiGuidanceEnforcement {
  if (!provenance) return 'visual_only'
  if (provenance.selectionSource === 'manual') return 'hard'
  if (provenance.source === 'workspace_upload' && provenance.exact) return 'hard'
  if (provenance.selectionSource === 'fallback' || provenance.selectionSource === 'bundled_fallback') {
    return 'visual_only'
  }
  return detectedEnforcement(provenance.confidence)
}

function fontGuidance(params: {
  family: string
  weight?: number
  provenance?: CarouselFontProvenance
}): CarouselAiGuidanceValue<CarouselAiFontGuidance> {
  return {
    value: {
      family: params.provenance?.family || params.family,
      ...(params.weight ? { weight: params.weight } : {}),
      exact: params.provenance?.exact ?? null,
      ...(params.provenance?.fallbackReason
        ? { fallbackReason: params.provenance.fallbackReason }
        : {}),
    },
    source: params.provenance
      ? `${params.provenance.source}:${params.provenance.selectionSource}`
      : 'theme_fallback',
    confidence: boundedConfidence(params.provenance?.confidence),
    enforcement: fontEnforcement(params.provenance),
  }
}

function textSlotGuidance(
  slot: CarouselTextSlotContract,
  resolved: CarouselSafeAreaContract['slots'][keyof CarouselSafeAreaContract['slots']],
): CarouselAiTextSlotGuidance {
  return {
    presence: slot.presence,
    // The RESOLVED box: clamped inside the safe area, so the generator is never handed a
    // rectangle it would have to break the safe area to fill.
    box: resolved.box,
    align: slot.align,
    verticalAlign: slot.verticalAlign,
    targetLines: slot.targetLines,
    maxLines: Math.min(slot.maxLines, Math.max(1, resolved.budget.maxLines)),
    minWords: Math.min(slot.minWords, resolved.budget.maxWords),
    maxWords: Math.min(slot.maxWords, resolved.budget.maxWords),
    maxCharacters: resolved.budget.maxCharacters,
    ...(slot.typography ? { typography: slot.typography } : {}),
    ...(slot.colorSemantics ? { colorSemantics: slot.colorSemantics } : {}),
  }
}

function guidanceValue<T>(params: {
  value: T
  source: string
  confidence?: number | null
  layoutSource?: 'reference_layout' | 'archetype_fallback'
}): CarouselAiGuidanceValue<T> {
  const confidence = boundedConfidence(params.confidence)
  return {
    value: params.value,
    source: params.source,
    confidence,
    enforcement: detectedEnforcement(confidence, params.layoutSource),
  }
}

export function buildCarouselAiGuidanceContract(params: {
  input: CarouselRenderInput
  slide: CarouselRenderSlide
  typographyResolution?: CarouselTypographyResolution
}): CarouselAiGuidanceContract {
  const { input, slide } = params
  const profile = input.styleProfile ?? DEFAULT_CAROUSEL_STYLE_PROFILE
  const resolvedSlots = resolveCarouselSlideTextSlots(profile, slide)
  const referenceLayout = resolveCarouselReferenceEntry(profile, slide)?.layout
  const safeAreaContract = resolveCarouselSafeAreaContract({
    profile,
    slide,
    canvas: { width: input.width, height: input.height },
    hasBrandMark: Boolean(input.theme.brandMarkUrl?.trim()),
    logoPlacement: input.theme.logoPlacement,
    copySample: `${slide.headline} ${slide.body ?? ''}`,
  })
  const layoutSource = referenceLayout ? 'reference_layout' : 'archetype_fallback'
  const layoutConfidence = boundedConfidence(referenceLayout?.confidence)
  const copyFields = Object.fromEntries([
    ['dateBadge', slide.dateLabel],
    ['eyebrow', slide.eyebrow],
    ['headline', slide.headline],
    ['highlightedPhrase', (
      resolvedSlots.headline.colorSemantics?.emphasisColor ||
      (referenceLayout?.headlineHighlightMode && referenceLayout.headlineHighlightMode !== 'none')
    )
      ? slide.highlightPhrase
      : undefined],
    ['body', slide.body],
    ['attribution', slide.attribution],
    ['sourceFooter', slide.sourceLine],
  ].map(([key, value]) => [key, clean(value)]).filter(([, value]) => value))

  const color = (
    value: string,
    role: 'background' | 'text' | 'accent',
  ): CarouselAiGuidanceValue<string> => {
    const source = input.theme.colorProvenance?.[role]
    const resolved = colorEnforcement(source)
    return {
      value,
      source: source ?? 'theme_fallback',
      confidence: resolved.confidence,
      enforcement: resolved.enforcement,
    }
  }

  /** A colour the model may see but must not treat as a spec — the attached reference decides. */
  const referenceLedColor = (value: string): CarouselAiGuidanceValue<string> => ({
    value,
    source: 'attached_style_reference',
    confidence: 0,
    enforcement: 'visual_only',
  })

  const layoutValue = <T>(params: {
    value: T
    source: string
    confidence?: number | null
    layoutSource?: 'reference_layout' | 'archetype_fallback'
  }) => {
    const confidence = boundedConfidence(params.confidence ?? layoutConfidence)
    const source = params.layoutSource ?? layoutSource
    return {
      value: params.value,
      source: params.source,
      confidence: source === 'archetype_fallback' ? null : confidence,
      enforcement: detectedEnforcement(confidence, source),
    } satisfies CarouselAiGuidanceValue<T>
  }

  return {
    version: CAROUSEL_AI_GUIDANCE_CONTRACT_VERSION,
    policy: 'reference_led',
    authorityOrder: [
      'exact_copy_and_user_locks',
      'selected_layout_reference',
      'high_confidence_detection',
      'medium_confidence_detection',
      'generic_fallbacks',
    ],
    slide: {
      position: slide.position,
      total: input.slides.length,
      role: slide.styleArchetypeRole ?? slide.kind,
    },
    safeArea: {
      enforcement: 'hard',
      canvasPx: { width: input.width, height: input.height },
      box: safeAreaContract.safeArea,
      margins: safeAreaContract.margins,
      marginsPx: {
        top: Math.round(safeAreaContract.margins.top * input.height),
        right: Math.round(safeAreaContract.margins.right * input.width),
        bottom: Math.round(safeAreaContract.margins.bottom * input.height),
        left: Math.round(safeAreaContract.margins.left * input.width),
      },
      source: safeAreaContract.source,
      note: 'No glyph of any text element may cross this rectangle, at any font size.',
    },
    copy: { enforcement: 'hard', fields: copyFields },
    layout: {
      source: layoutSource,
      confidence: layoutConfidence,
      protectedRegions: safeAreaContract.protectedRegions.map((region) => ({
        kind: region.kind,
        box: region.box,
      })),
      ...(referenceLayout?.mediaBox
        ? {
            media: layoutValue({
              value: referenceLayout.mediaBox,
              source: 'reference_layout.media',
              layoutSource: 'reference_layout',
            }),
          }
        : {}),
      headline: layoutValue({
        value: textSlotGuidance(resolvedSlots.headline, safeAreaContract.slots.headline),
        source: referenceLayout?.headlineSlot
          ? 'reference_layout.headline'
          : 'archetype_fallback.headline',
        layoutSource: referenceLayout?.headlineSlot ? 'reference_layout' : 'archetype_fallback',
      }),
      body: layoutValue({
        value: textSlotGuidance(resolvedSlots.body, safeAreaContract.slots.body),
        source: referenceLayout?.bodySlot
          ? 'reference_layout.body'
          : 'archetype_fallback.body',
        layoutSource: referenceLayout?.bodySlot ? 'reference_layout' : 'archetype_fallback',
      }),
      ...(referenceLayout?.backgroundTreatment
        ? {
            background: guidanceValue({
              value: referenceLayout.backgroundTreatment,
              source: `reference_layout.background:${referenceLayout.backgroundTreatment.source}`,
              confidence: referenceLayout.backgroundTreatment.confidence,
            }),
          }
        : {}),
      overlays: (referenceLayout?.overlayTreatments ?? []).map((overlay) => guidanceValue({
        value: overlay,
        source: `reference_layout.overlay:${overlay.source}`,
        confidence: overlay.confidence,
      })),
      ...(referenceLayout?.dateBadge
        ? {
            dateBadge: guidanceValue({
              value: referenceLayout.dateBadge,
              source: 'reference_layout.date_badge',
              confidence: referenceLayout.dateBadge.confidence,
            }),
          }
        : {}),
      ...(referenceLayout?.sourceFooter
        ? {
            sourceFooter: guidanceValue({
              value: referenceLayout.sourceFooter,
              source: 'reference_layout.source_footer',
              confidence: referenceLayout.sourceFooter.confidence,
            }),
          }
        : {}),
      ...(referenceLayout?.semanticElements?.length
        ? {
            semanticElements: guidanceValue({
              value: referenceLayout.semanticElements.map((element) => ({
                componentId: element.componentId,
                role: element.role,
                box: element.box,
                kind: element.kind,
                ...(element.intent ? { intent: element.intent } : {}),
                ...(element.entityType ? { entityType: element.entityType } : {}),
                relations: element.relations,
              })),
              source: 'reference_layout.content_semantics',
              confidence: Math.min(...referenceLayout.semanticElements.map((element) => element.confidence)),
            }),
          }
        : {}),
      logo: referenceLayout?.logoSlot
        ? guidanceValue({
            value: referenceLayout.logoSlot,
            source: 'reference_layout.logo_slot',
            confidence: referenceLayout.logoSlot.confidence,
          })
        : { source: 'layout_reference', enforcement: 'visual_only' },
    },
    // With an operator attachment in play the theme is the neutral house default, not this
    // client's look. Handing those hexes over at their usual strength is the channel that beat the
    // reference on staging 2026-08-30 — a prescribed `#586435` outranks any instruction to follow
    // an image. Same shape, so the contract is unchanged; what drops is the AUTHORITY: sourced to
    // the attachment, zero confidence, `visual_only`, which is the level the layout reference
    // already uses for "look at this, do not obey it as a spec".
    colors: input.referenceLed
      ? {
          background: referenceLedColor(input.theme.background),
          foreground: referenceLedColor(input.theme.foreground),
          accent: referenceLedColor(input.theme.accent),
        }
      : {
          background: color(input.theme.background, 'background'),
          foreground: color(input.theme.foreground, 'text'),
          accent: color(input.theme.accent, 'accent'),
        },
    fonts: {
      heading: params.typographyResolution
        ? {
            value: {
              family: params.typographyResolution.selected.family,
              weight: params.typographyResolution.selected.weight,
              style: params.typographyResolution.selected.style,
              sizePx: params.typographyResolution.detected.sizePx,
              lineHeight: params.typographyResolution.detected.lineHeight,
              letterSpacingEm: params.typographyResolution.detected.letterSpacingEm,
              exact: params.typographyResolution.compatibility === 'exact',
              ...(params.typographyResolution.fallbackReason
                ? { fallbackReason: params.typographyResolution.fallbackReason }
                : {}),
            },
            source: `typography_resolution:${params.typographyResolution.mode}`,
            confidence: params.typographyResolution.score / 100,
            enforcement: params.typographyResolution.enforcement,
          }
        : fontGuidance({
            family: input.theme.headingFontResolvedName ?? input.theme.headingFont,
            weight: input.theme.headingFontWeight,
            provenance: input.theme.fontProvenance?.heading,
          }),
      body: fontGuidance({
        family: input.theme.bodyFont,
        weight: input.theme.bodyFontWeight,
        provenance: input.theme.fontProvenance?.body,
      }),
      ...(input.theme.accentFont
        ? {
            accent: fontGuidance({
              family: input.theme.accentFont,
              weight: input.theme.accentFontWeight,
              provenance: input.theme.fontProvenance?.accent,
            }),
          }
        : {}),
    },
  }
}

/**
 * ENG-720 — the whole-slide painter's figure ban on a named-person slide with no verified photo.
 *
 * Keyed on the CONDITION (the slide's subject requirement is a named person), not on one outcome
 * of it: it holds when the generated picture was refused for a figure, when generation failed,
 * and when a picture passed as clear — in every case the STYLE pictures beside it may be of
 * politicians, and the painter must not add the silhouette the content step was told not to draw.
 * Measured 2026-09-18: without a ban on figures, "no identifiable person" was satisfied by a
 * faceless man in a suit at a podium.
 */
export const NAMED_PERSON_FIGURE_BAN = '- NAMED-PERSON SLIDE, NO VERIFIED PHOTOGRAPH: do not draw any human figure at all — no person, silhouette, outline, shadow-shape, crowd, bust, hand, arm or partial body, and none added from STYLE. A faceless figure is still a figure. Empty podiums, chairs and microphones are fine; nobody stands at them.'

/**
 * ENG-803 — the brand set where its logo goes, so the renderer STAMPS the real file there after
 * painting (the LOGO reference is not sent). The painter's only job is to leave that corner clear.
 * Empty when the logo is not stamped: the prompt then reads exactly as it did.
 */
export function stampedLogoRule(manifest: CarouselReferenceManifest, placement: LogoPlacement | null | undefined): string {
  if (!manifest.logoStamped || !placement) return ''
  const { box } = logoPlacementBox(placement)
  return `
LOGO AREA — HARD CONSTRAINT:
- The brand logo is added to this slide AFTER you paint, in the ${describeLogoPlacement(placement)} (about ${Math.round(box.width * 100)}% of the width by ${Math.round(box.height * 100)}% of the height, in from the edge).
- Leave that area clear: no text, no logo, no wordmark, no placeholder, no badge there. Keep the background there calm so the logo will read.
- Do not paint any logo, brand name mark or watermark anywhere on the slide. A logo or placeholder visible in STYLE or LAYOUT is not to be reproduced, in its own spot or anywhere else.
`
}

function namedPersonSlide(slide: CarouselRenderSlide): boolean {
  return isNamedPersonSlideAsset(slide.asset)
}

/**
 * ENG-856 — the operator said "no illustrations" and no real photo passed for this slide, so the
 * content step drew nothing. The whole-slide painter must not paint a picture in its place either:
 * without this line the no-content rule below asks it for "abstract, landscape or environmental
 * imagery", which is an AI picture on the very slide the operator ruled one out of.
 */
export const NO_ILLUSTRATIONS_TEXT_ONLY_RULE = '- TEXT-ONLY SLIDE — HARD CONSTRAINT: the operator asked for no illustrations and no real photograph passed the checks for this slide. Paint NO picture of any kind: no photograph, illustration, drawing, scene, landscape, object, icon art or figure, and none carried over from STYLE or LAYOUT. Where the reference has a picture, use a plain brand-colour field instead. The slide is typography, flat colour fields and simple shapes only.'

function textOnlyByRequest(slide: CarouselRenderSlide): boolean {
  return slide.asset?.reasonCodes?.includes(NO_REAL_PHOTO_TEXT_ONLY_CODE) === true
}

export function buildCarouselAiReferencePrompt(params: {
  input: CarouselRenderInput
  slide: CarouselRenderSlide
  manifest: CarouselReferenceManifest
  guidance?: CarouselAiGuidanceContract
  providerCanvas?: CarouselAiProviderCanvas
}): string {
  const { input, slide, manifest, providerCanvas } = params
  const guidance = params.guidance ?? buildCarouselAiGuidanceContract({ input, slide })
  const roleGuide = manifest.entries.length > 0
    ? manifest.entries.map((entry, index) => `Reference ${index + 1}: ${entry.role}`).join('\n')
    : 'No image references were available; preserve the supplied brand tokens.'
  const visibleCopy = [
    ['Date badge', slide.dateLabel],
    ['Eyebrow', slide.eyebrow],
    ['Headline', slide.headline],
    ['Highlighted phrase', slide.highlightPhrase],
    ['Body', slide.body],
    ['Attribution', slide.attribution],
    ['Source footer', slide.sourceLine],
  ].filter(([, value]) => clean(value)).map(([label, value]) => `${label}: ${clean(value)}`).join('\n')

  const safe = guidance.safeArea
  const { px, trim } = resolvePromptSafeMargins({ canvas: safe.canvasPx, margins: safe.margins, providerCanvas })
  const canvasLine = trim
    ? `- Your canvas is ${trim.canvasPx.width} x ${trim.canvasPx.height} pixels (${trim.ratio}). The top ${trim.cropPx}px and the bottom ${trim.cropPx}px are TRIMMED after you paint; the delivered slide is ${safe.canvasPx.width} x ${safe.canvasPx.height} pixels, and STRUCTURED GUIDANCE below is stated on that delivered canvas.`
    : `- The canvas is ${safe.canvasPx.width} x ${safe.canvasPx.height} pixels.`
  const safeAreaBlock = `TEXT SAFE AREA — HARD CONSTRAINT:
${canvasLine}
- Every glyph of every text element — headline, highlighted phrase, eyebrow, body, attribution, date badge, source footer, CTA — must sit entirely inside the rectangle x ${safe.box.x} to ${Number((safe.box.x + safe.box.width).toFixed(4))}, y ${safe.box.y} to ${Number((safe.box.y + safe.box.height).toFixed(4))} in normalized coordinates${trim ? ' of the delivered canvas' : ''}.
- In pixels that is a clear margin of at least ${px.top}px top, ${px.right}px right, ${px.bottom}px bottom and ${px.left}px left${trim ? ' on YOUR canvas, the trimmed rows included' : ''}. Nothing readable may enter those margins.
- No text may be cropped, bleed off an edge, or be cut by the canvas border. If the supplied copy will not fit, reduce the type size within the stated box rather than letting a single character leave the safe area.
- Decorative rules, pills, underlines, gradients and the brand mark may extend past the text safe area. Text may not.`

  return `Create one finished editorial Instagram carousel slide at ${describeCanvas(safe.canvasPx, trim)}.

REFERENCE-LED AUTHORITY POLICY:
1. Exact supplied copy and user-locked settings are hard constraints.
2. The selected LAYOUT reference image is the primary visual source of truth.
3. High-confidence detected guidance clarifies the reference.
4. Medium-confidence guidance is approximate only.
5. Generic fallbacks apply only when the reference and stronger evidence are silent.

Detected measurements never replace the attached layout reference. When a detected value visibly conflicts with the layout reference, follow the reference unless that value is marked hard. Values marked strong should be followed closely, soft values are approximate anchors, and visual_only values must be inferred from the reference rather than enforced numerically.

CONTENT SEMANTICS describe the reference's information pattern, not reusable facts. Preserve useful
relationships such as portrait + person name + title, or event + date + time + CTA, only when the
VISIBLE COPY supplies equivalent facts. Never copy, infer, or recreate the reference's people,
organizations, dates, claims, or calls to action.

The references are role-labelled below. Reproduce the LAYOUT reference's composition, spacing, typography hierarchy, color treatment, overlays, gradients, dividers, logo SLOT placement, and copy density for this exact slide position. STYLE references may clarify recurring visual language. The CONTENT reference is the hard source of truth for the photograph and every depicted person.

CONTENT IMAGE FIDELITY — HARD CONSTRAINT:
- Preserve the CONTENT reference's actual photographic subject and scene. Do not reinterpret, regenerate, beautify, replace, or invent the person or environment.
- Preserve facial identity and facial geometry, expression, apparent age, skin tone, hairstyle, body shape, pose, hand choice and position, finger geometry, gaze, clothing, accessories, and visible objects.
- Do not mirror the person, change which hand is raised, change the gesture, make the subject smile, or synthesize a different camera moment.
- Cropping, proportional scaling, masking, and non-destructive color treatment are allowed only when needed to fit the LAYOUT composition. They must not change the subject's features or scene contents.
- When CONTENT conflicts with LAYOUT or STYLE about a person, pose, clothing, room, or photographic detail, CONTENT always wins. LAYOUT controls placement, not identity or reality.
${namedPersonSlide(slide) ? NAMED_PERSON_FIGURE_BAN : ''}
${textOnlyByRequest(slide) ? NO_ILLUSTRATIONS_TEXT_ONLY_RULE : ''}
BRAND ISOLATION — HARD CONSTRAINT:
- LAYOUT, STYLE, and CONTENT references are forbidden sources of brand identity. Ignore and remove their logos, publisher names, watermarks, mastheads, initials, slogans, and brand marks.
- A logo visible inside a LAYOUT or STYLE reference defines placement only. It is a placeholder, not artwork to reproduce.
- Only the image explicitly labelled LOGO is the workspace's approved brand mark. If a LOGO reference exists, use only that exact mark without retyping, redrawing, translating, restyling, or combining it with a reference publisher's mark.
- When STRUCTURED GUIDANCE includes layout.logo.value.box, place the approved LOGO inside that exact normalized box. Do not move it toward the subject, panel, or page centre.
- If no LOGO reference exists, leave the logo slot empty. Never invent a logo and never use a template/reference logo as fallback.
- The final image must not contain any residual template publisher branding underneath or beside the workspace logo.
${stampedLogoRule(manifest, input.theme.logoPlacement)}
${safeAreaBlock}

${roleGuide}

Slide position: ${slide.position} of ${input.slides.length}
Slide role: ${slide.styleArchetypeRole ?? slide.kind}
Brand: ${clean(input.theme.brandName)}

VISIBLE COPY. This block is exact and hard. Render only fields that contain text. Spell every supplied character exactly and do not add captions, labels, footers, dates, swipe prompts, or decorative words that are absent here. Brand marks are governed only by the BRAND ISOLATION rules above:
${visibleCopy || '(No visible copy supplied.)'}

STRUCTURED GUIDANCE. Coordinates are normalized from 0 to 1. Apply each value according to its enforcement label and the authority policy above:
${JSON.stringify(guidance, null, 2)}

Hard constraints:
- One complete flat social graphic, not a mockup, screenshot, poster hanging in a room, or UI preview.
- Preserve the reference's empty regions and image/text proportions instead of filling space with invented elements.
- Do not add any words beyond the visible copy block.
- The TEXT SAFE AREA above outranks every layout, style and detection cue. When the reference's own copy sits closer to an edge than the safe area allows, move the copy inward and keep the reference's alignment and hierarchy.
- Keep every text element inside the box named for it in layout.headline.value.box / layout.body.value.box, and inside its stated maxLines and maxCharacters. Those are measured capacities of the real text box.
- layout.protectedRegions marks the logo, date pill and photographic elements the reference reserves. Do not lay copy over them.
- Keep all required text legible at mobile size.
- If a reference conflicts with the exact supplied copy, preserve its geometry and replace its words with the supplied copy.
- Never reproduce branding from LAYOUT, STYLE, or CONTENT references; only the explicit LOGO reference is approved brand artwork.
- Treat the CONTENT photograph as preserved source material, not a prompt to create a similar photograph.
- STRUCTURED GUIDANCE fonts.heading is the only font-family authority for the headline. Do not combine it with another reference or theme font.
- Follow fonts.heading.style exactly. When it is normal, keep the headline upright and do not invent italic styling. Do not introduce cursive, script, brush, or handwritten styling unless fonts.heading.family explicitly names such a family.
- Preserve the detected font size, weight, line height, letter spacing, target line count, and text box. Reduce size only as much as required to fit the exact copy safely.
- Colour a headline phrase only when copy.fields.highlightedPhrase is present. Use layout.headline.value.colorSemantics.emphasisColor when supplied, otherwise use colors.accent. Keep all remaining headline words in colorSemantics.baseColor (or the specified base text colour). Never recolour the whole headline merely because an emphasis colour exists.
- Return only the image.`
}

export function buildCarouselAiRawReferencePrompt(params: {
  input: CarouselRenderInput
  slide: CarouselRenderSlide
  manifest: CarouselReferenceManifest
  providerCanvas?: CarouselAiProviderCanvas
}): string {
  const { input, slide, manifest, providerCanvas } = params
  const hasContentReference = manifest.entries.some((entry) => entry.role === 'content')
  const namedPerson = namedPersonSlide(slide)
  const textOnly = textOnlyByRequest(slide)
  const roleGuide = manifest.entries.length > 0
    ? manifest.entries.map((entry, index) => `Reference ${index + 1}: ${entry.role.toUpperCase()}`).join('\n')
    : 'No image references are available.'
  const visibleCopy = [
    ['Date badge', slide.dateLabel],
    ['Eyebrow', slide.eyebrow],
    ['Headline', slide.headline],
    ['Highlighted phrase', slide.highlightPhrase],
    ['Body', slide.body],
    ['Attribution', slide.attribution],
    ['Source footer', slide.sourceLine],
  ].filter(([, value]) => clean(value)).map(([label, value]) => `${label}: ${clean(value)}`).join('\n')

  const safeArea = resolveCarouselSafeAreaContract({
    profile: input.styleProfile ?? DEFAULT_CAROUSEL_STYLE_PROFILE,
    slide,
    canvas: { width: input.width, height: input.height },
    hasBrandMark: Boolean(input.theme.brandMarkUrl?.trim()),
    logoPlacement: input.theme.logoPlacement,
    copySample: `${slide.headline} ${slide.body ?? ''}`,
  })
  const canvas = { width: input.width, height: input.height }
  const { px, trim } = resolvePromptSafeMargins({ canvas, margins: safeArea.margins, providerCanvas })
  const trimLine = trim
    ? `\n- Your canvas is ${trim.canvasPx.width} x ${trim.canvasPx.height} pixels (${trim.ratio}). The top ${trim.cropPx}px and the bottom ${trim.cropPx}px will be TRIMMED after you paint; the margins below already include those rows.`
    : ''

  return `Create one finished editorial Instagram carousel slide at ${describeCanvas(canvas, trim)}.

TEXT SAFE AREA — HARD CONSTRAINT:${trimLine}
- Every glyph of every text element must keep a clear margin of at least ${px.top}px from the top, ${px.right}px from the right, ${px.bottom}px from the bottom and ${px.left}px from the left edge.
- No text may be cropped or bleed off an edge. If the copy will not fit, set it smaller — never let a character leave the safe area.
- Decorative shapes and the brand mark may extend past it. Text may not.
${stampedLogoRule(manifest, input.theme.logoPlacement)}
Use the attached references according to their labels:
${roleGuide}

REFERENCE AUTHORITY — HARD RULES:
- STYLE controls visual language only: composition, spacing, hierarchy, palette, shapes, image treatment, and typography feel.
- CONTENT is the factual photographic source for this new slide. Preserve its real subject, scene, identity, clothing, objects, and event. CONTENT always wins over people or scenes visible in STYLE.
- LOGO is the only approved brand mark. Never copy, redraw, retype, or retain any logo, publisher name, watermark, handle, slogan, CTA, date, disclaimer, person, or factual claim from STYLE.
- Treat every word and person visible in STYLE as disposable template material. Replace them with the supplied new copy and CONTENT subject. Do not reuse them even when they visually fit.
- If no LOGO reference exists, leave the logo area empty. Never invent one.
${textOnly
  ? NO_ILLUSTRATIONS_TEXT_ONLY_RULE
  : hasContentReference ? '' : `- NO CONTENT REFERENCE IS AVAILABLE: do not generate any identifiable person, face, product, product design, or logo. Do not infer a spokesperson, executive, device, or branded object from the story topic. Use only abstract, typographic, data-led, architectural, landscape, or non-identifying environmental imagery that is supported by the supplied copy.`}
${namedPerson ? NAMED_PERSON_FIGURE_BAN : ''}
Slide position: ${slide.position} of ${input.slides.length}
Slide purpose: ${slide.styleArchetypeRole ?? slide.kind}
Brand: ${clean(input.theme.brandName)}

VISIBLE COPY — EXACT:
Render only the populated fields below. Spell them exactly. Do not add any other words, labels, dates, CTA text, source names, slide counters, or decorative copy.
${visibleCopy || '(No visible copy supplied.)'}

OUTPUT RULES:
- Return one complete flat social graphic, not a mockup, screenshot, UI, contact sheet, or poster in a room.
- Closely follow STYLE's overall visual rhythm and proportions, but adapt the layout naturally to this new copy rather than tracing approximate detection boxes.
- The TEXT SAFE AREA outranks STYLE. Where STYLE sets copy closer to an edge, move it inward and keep STYLE's alignment.
- Keep all required copy legible at mobile size.
- Preserve intentional empty space. Do not fill gaps with invented elements.
${textOnly
  ? '- This is a TEXT-ONLY slide: no imagery at all, only type, flat colour and simple shapes.'
  : '- When no CONTENT reference is supplied, keep imagery non-identifying and never invent a person, face, product, product design, or logo.'}
- Use the brand palette where compatible with STYLE, and maintain strong text/background contrast.
- If a highlighted phrase is supplied, use the accent treatment only for that phrase. Do not recolour the whole headline.
- Return only the image.`
}
