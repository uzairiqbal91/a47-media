import { NO_MADE_UP_ARTWORK, NO_PHOTO_NO_INVENTED_WRITING, NO_PHOTO_NO_PEOPLE, NO_PHOTO_STORY_SUBJECT, personLikenessNames, personLikenessRule, subjectIsMadeUpArtwork, subjectIsWriting, subjectShowsPeople } from '@/lib/content/no-photo-picture-subject'
import { aspectRatioLabel } from '@/lib/media/aspect-ratio-label'
import type { BrandColorSource } from '@/lib/brand/brand-color-overrides'
import type {
  CarouselFontProvenance,
  CarouselRenderInput,
  CarouselRenderSlide,
} from '@/lib/content/carousel-render-contract'
import { isNamedPersonSlideAsset, personLikenessOf } from '@/lib/content/carousel-render-contract'
import { paintsNoPictureByRequest, type NoPhotoPictureRegister } from '@/lib/content/carousel-qa-snapshot'
import { isDeckReference, slideShowsBrandMark, type CarouselReferenceManifest } from '@/lib/content/carousel-reference-manifest'
import type { GraphicWordCheck } from '@/lib/content/graphic-word-check'
import { describeLogoPlacement, logoPlacementBox, type LogoPlacement } from '@/lib/brand/logo-placement'
import { providerWindowBox } from '@/lib/content/carousel-photo-window-geometry'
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
  formatInstagramSafeZonePrompt,
  projectSafeMarginsOntoProviderCanvas,
  resolveCarouselSafeAreaContract,
  type CarouselSafeAreaContract,
  type InstagramCarouselSafeZone,
} from '@/lib/content/carousel-safe-areas'

// v11 (ENG-1890): an operator's example sets layout and type; the brand kit's palette sets the colours.
// v10 (ENG-1539): the Instagram carousel safe zone rides with the text safe area.
// v9 (ENG-889): the no-picture and figure rules, the small-label rule and the one word repaint.
export const CAROUSEL_AI_REFERENCE_PROMPT_VERSION = 'carousel-ai-reference-v12'
// v3, not v2: upstream shipped its own raw-v2 (the no-content-reference identity rule) while this
// branch was open. The raw prompt now carries BOTH that rule and the ENG-416 safe-area block, so it
// is a different prompt from either v2 and must not reuse the name.
// v4 (ENG-889): a slide with no CONTENT picture keeps STYLE's picture instead of going "typographic,
// data-led"; the secondary text is visible copy; the deck constants and the DECK ANCHOR ride along.
// v5 (ENG-891, staging run 51373c39): every slide is told its STYLE reference's measured TYPE SIZE, the
// DECK ANCHOR gives typeface, weight, case and palette (sizes from the TYPE SIZE line where given), a
// masthead logo states its height, and a short photo window gets one repaint told where to reach.
// v6 (ENG-1539): the Instagram carousel safe zone, beside the text safe area.
// v7 (ENG-1905): the DECK ANCHOR's decorations stay on the cover; a slide whose own STYLE shows none is told so.
export const CAROUSEL_AI_RAW_REFERENCE_PROMPT_VERSION = 'carousel-ai-raw-reference-v8'
// 6 (ENG-1539): the guidance contract now carries the Instagram zone. 5 was ENG-889.
export const CAROUSEL_AI_GUIDANCE_CONTRACT_VERSION = 6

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
    /** ENG-1539. The painter reads this; `enforcement` says whether it limits the slide. */
    instagram: InstagramCarouselSafeZone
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
 * the renderer for GPT Image models (3:4); omitted for a provider that paints 4:5 exactly.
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
  /** ENG-1539. When the zone is a hard limit, the pixel margins are at least the Instagram rules. */
  instagram?: InstagramCarouselSafeZone
}): {
  px: { top: number; right: number; bottom: number; left: number }
  trim: { canvasPx: { width: number; height: number }; cropPx: number; ratio: string } | null
} {
  const { canvas, providerCanvas } = params
  // A generated set's prompt cannot promise a margin thinner than Instagram. Advisory leaves the
  // contract's own margins untouched, so an existing set's prompt stays the one it already had.
  const zone = params.instagram
  const margins = zone?.enforcement === 'hard'
    ? {
        top: Math.max(params.margins.top, zone.margins.top),
        right: Math.max(params.margins.right, zone.margins.right),
        bottom: Math.max(params.margins.bottom, zone.margins.bottom),
        left: Math.max(params.margins.left, zone.margins.left),
      }
    : params.margins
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
  const shape = aspectRatioLabel(canvas.width, canvas.height)
  if (!trim) return `${canvas.width} x ${canvas.height} pixels (${shape} portrait)`
  return `${trim.ratio} portrait, ${trim.canvasPx.width} x ${trim.canvasPx.height} pixels — only the central ${shape} (${canvas.width} x ${canvas.height}) is kept: the top ${trim.cropPx}px and the bottom ${trim.cropPx}px of your canvas are trimmed after you paint`
}

function clean(value: string | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim()
}

/** ENG-889 — the slide's second text block, one entry per stored line (a fact list keeps its rows). */
function secondaryLines(slide: Pick<CarouselRenderSlide, 'secondaryBody'>): string[] {
  return (slide.secondaryBody ?? '').split(/\r?\n/).map((line) => clean(line)).filter(Boolean)
}

/** One field of the copy the painter is told to paint, as the painted-words check expects it. */
export interface CarouselPaintedCopyField {
  field: 'dateBadge' | 'eyebrow' | 'headline' | 'body' | 'secondaryBody' | 'attribution' | 'sourceFooter'
  label: string
  text: string
}

/**
 * ENG-889 — every populated text field of the slide, in reading order: the painter's VISIBLE COPY
 * and the painted-words check's expectation are both read from this one list, so a field the
 * painter is handed is a field the check looks for, and the other way round.
 *
 * The secondary text is in it now. The copy stage stores it (fact lists, CTA lines, "Save this") only
 * where the slide's reference has that block, and the painter was never handed it: Aurum n=8 lost
 * every fact list, and the story with them. The highlighted phrase is not a field of its own here: it
 * is part of the headline (the prompt names it separately so the accent lands on it).
 */
export function carouselPaintedCopyFields(slide: CarouselRenderSlide): CarouselPaintedCopyField[] {
  const fields: CarouselPaintedCopyField[] = [
    { field: 'dateBadge', label: 'Date badge', text: clean(slide.dateLabel) },
    { field: 'eyebrow', label: 'Eyebrow', text: clean(slide.eyebrow) },
    { field: 'headline', label: 'Headline', text: clean(slide.headline) },
    { field: 'body', label: 'Body', text: clean(slide.body) },
    { field: 'secondaryBody', label: 'Secondary text', text: secondaryLines(slide).join('\n') },
    { field: 'attribution', label: 'Attribution', text: clean(slide.attribution) },
    { field: 'sourceFooter', label: 'Source footer', text: clean(slide.sourceLine) },
  ]
  return fields.filter((field) => field.text)
}

/** The VISIBLE COPY block both prompts carry: one line per field, the secondary text one per row. */
function visibleCopyBlock(slide: CarouselRenderSlide): string {
  const highlight = clean(slide.highlightPhrase)
  return carouselPaintedCopyFields(slide).flatMap((field) => {
    const rows = field.text.split('\n')
    const line = rows.length > 1
      ? `${field.label} (${rows.length} lines, each on its own line, in this order):\n${rows.join('\n')}`
      : `${field.label}: ${field.text}`
    // ENG-1581 (staging, 22 Oct: "Test headline here" was painted, then "HEADLINE HERE" again as a second
    // banner) — the phrase is words OF the headline, painted once, never a line of its own.
    return field.field === 'headline' && highlight
      ? [line, `Highlighted phrase (words of the headline above, not a separate line: paint the headline's words once, with these in the accent treatment): ${highlight}`]
      : [line]
  }).join('\n')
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

function fontEnforcement(
  provenance: CarouselFontProvenance | undefined,
  referenceLed = false,
): CarouselAiGuidanceEnforcement {
  if (!provenance) return 'visual_only'
  if (provenance.selectionSource === 'manual') return 'hard'
  // ENG-1796 — a font picked in the finder is saved as `detector` with the finder's own score, but
  // the brand chose it, so it is the brand's own font. An operator's attached reference still
  // outranks it, as it did before.
  if (provenance.chosen && !referenceLed) return 'hard'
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
  referenceLed?: boolean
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
    enforcement: fontEnforcement(params.provenance, params.referenceLed),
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
    // ENG-889 — its rows kept as rows; every other field is one line.
    ['secondaryBody', secondaryLines(slide).join('\n')],
    ['attribution', slide.attribution],
    ['sourceFooter', slide.sourceLine],
  ].map(([key, value]) => [key, key === 'secondaryBody' ? value : clean(value)]).filter(([, value]) => value))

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
  /** ENG-1890 — the brand kit's colour on a piece painted from an example: the example sets the layout only. */
  const brandLedColor = (value: string): CarouselAiGuidanceValue<string> => ({
    value,
    source: 'brand_kit',
    confidence: 0.9,
    enforcement: 'strong',
  })
  // ENG-1893 — also without `referenceLed`: a look copied in chat is a one-off style set (its fonts
  // and layout are the set's, at their usual strength), and its colours are still the brand's.
  const brandColoursLead = (input.referenceBrandPalette?.length ?? 0) > 0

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
      instagram: safeAreaContract.instagram,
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
    colors: brandColoursLead
      ? {
          background: brandLedColor(input.theme.background),
          foreground: brandLedColor(input.theme.foreground),
          accent: brandLedColor(input.theme.accent),
        }
      : input.referenceLed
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
            referenceLed: input.referenceLed,
          }),
      body: fontGuidance({
        family: input.theme.bodyFont,
        weight: input.theme.bodyFontWeight,
        provenance: input.theme.fontProvenance?.body,
        referenceLed: input.referenceLed,
      }),
      ...(input.theme.accentFont
        ? {
            accent: fontGuidance({
              family: input.theme.accentFont,
              weight: input.theme.accentFontWeight,
              provenance: input.theme.fontProvenance?.accent,
              referenceLed: input.referenceLed,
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
export function stampedLogoRule(
  manifest: CarouselReferenceManifest,
  placement: LogoPlacement | null | undefined,
  /**
   * ENG-979 — the slide and the painter's real canvas, for a logo stamped in the STYLE's own mark box
   * (the operator's attached logo, `withOperatorLogoStamped`): the area is named in the painter's
   * pixels, as `logoPlacementRule` names a painted mark's.
   */
  canvas?: { slide: { width: number; height: number }; trim?: { canvasPx: { width: number; height: number }; cropPx: number } | null },
): string {
  if (!manifest.logoStamped) return ''
  if (!placement) {
    const logo = manifest.logo
    if (!logo || logo.placement === 'none' || !canvas) return ''
    const painted = canvas.trim?.canvasPx ?? canvas.slide
    const { x0, y0, x1, y1 } = paintedLogoArea(logo.box, canvas.slide, canvas.trim)
    return `
LOGO AREA — HARD CONSTRAINT:
- The brand logo is added to this slide AFTER you paint, inside x ${x0} to ${x1} px and y ${y0} to ${y1} px of your ${painted.width} x ${painted.height} canvas${logo.placement === 'style_mark' ? ', where STYLE shows a publisher\'s mark' : ''}.
- Leave that area clear: no text, no logo, no wordmark, no placeholder, no badge there. Keep the background there calm so the logo will read.
- Do not paint any logo, brand name mark or watermark anywhere on the slide. A logo or placeholder visible in STYLE or LAYOUT is not to be reproduced, in its own spot or anywhere else.
`
  }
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
export const NO_ILLUSTRATIONS_TEXT_ONLY_RULE = '- TEXT-ONLY SLIDE — HARD CONSTRAINT: this deck is real photos only (no illustrations) and this slide has no real photograph. Paint NO picture of any kind: no photograph, illustration, drawing, scene, landscape, object, icon art or figure, and none carried over from STYLE or LAYOUT. Where the reference has a picture, use a plain brand-colour field instead. The slide is typography, flat colour fields and simple shapes only.'

function textOnlyByRequest(slide: CarouselRenderSlide): boolean {
  // ENG-981 — a layout text card on such a deck too: STYLE's picture is never carried onto it.
  return paintsNoPictureByRequest(slide.asset?.reasonCodes)
}

/**
 * ENG-1358 (Andre, 20 Oct) — a slide with no real photo carries a PHOTOGRAPHIC-style AI picture, not an
 * illustration, for every client; never a news photo of anything real. Decision 2 word for word: no
 * people or faces of any kind (not anonymous, incidental or from behind), no writing, signs, logos or
 * screens, no buildings, streets, skylines, landmarks or recognisable places. Objects, materials,
 * nature details and close-ups only. The ENG-985 picture checks still read every paint.
 * ENG-2233 (Andre, 22 Nov) — the subject is now the real thing the copy names (product, vehicle, building,
 * place, scene, its own mark included); people and invented writing are still never allowed
 * (`no-photo-picture-subject.ts`).
 */
export const NO_PHOTO_PHOTOGRAPHIC_PICTURE_RULE = `- PHOTOGRAPHIC STYLE, AI-MADE — HARD CONSTRAINT: there is no real photograph behind this slide, so its picture is an AI-made image with a realistic photographic look, in STYLE's light and colour. Its subject is ${NO_PHOTO_STORY_SUBJECT}. ${NO_PHOTO_NO_PEOPLE} ${NO_PHOTO_NO_INVENTED_WRITING} ${NO_MADE_UP_ARTWORK}`

/**
 * ENG-889 — a slide with no CONTENT picture keeps STYLE's picture, with a subject of its own.
 *
 * The line this replaces told the painter to "use only abstract, typographic, data-led, architectural
 * … imagery". On 679 of 1,086 painted slides since 20 Sep (63%) there was no CONTENT picture, and the
 * painter did what it was told: text on a flat field, or icons and charts, on sets built on photos and
 * artwork — the owner's worst complaint. The identity rules are kept word for word, and made
 * stronger: no real person, no real logo, and — the owner's decision — never a fake photo. With no
 * real photograph for the slide the picture is ARTWORK even when STYLE's is a photograph (ENG-476's
 * honesty rule; a painted "protest photo" and a photoreal minister with a Medicare card are in the
 * 28 Sep audit). On a slide whose figure ban holds, the picture has no people at all.
 */
export function noContentPictureRule(options: {
  figureBan?: boolean
  register?: NoPhotoPictureRegister
  /**
   * ENG-2231 (Andre, 22 Nov) — the real people this slide's picture shows as a likeness (no real photo of them
   * passed): photo-real in the photographic register, drawn in the illustration one. Replaces the no-person lines.
   */
  likenessNames?: readonly string[]
} = {}): string {
  const likeness = (options.likenessNames ?? []).filter(Boolean)
  // ENG-2231 — a likeness slide: the picture is the named person, as close to them as the model can.
  if (likeness.length > 0) {
    const depiction = options.register === 'photographic' ? 'photo_real' as const : 'drawn' as const
    return [
      `- NO CONTENT REFERENCE IS AVAILABLE: no real photo of ${personLikenessNames(likeness)} was found, so this slide's picture is your likeness of them. Do not add any other identifiable person.`,
      `- KEEP STYLE'S PICTURE: where STYLE carries a photograph, illustration, collage or other artwork, this slide carries a picture in the same place, at the same scale and framing, in STYLE's ${depiction === 'photo_real' ? 'light and colours' : 'colours and treatment'}, showing ${personLikenessNames(likeness)}. Where STYLE has no picture, keep this slide as STYLE is.`,
      `- ${personLikenessRule(likeness, depiction)}`,
    ].join('\n')
  }
  // ENG-1358 — the photographic register: STYLE's picture is kept, as a photo-style image of things
  // with no people at all (the figure ban is then always on), no writing and no real places.
  if (options.register === 'photographic') {
    return [
      '- NO CONTENT REFERENCE IS AVAILABLE: do not generate any identifiable person or face. Do not infer a spokesperson or executive from the story topic.',
      `- KEEP STYLE'S PICTURE: where STYLE carries a photograph, illustration, collage or other artwork, this slide carries a picture in the same place, at the same scale and framing, in STYLE's light and colours, with a new subject drawn from the VISIBLE COPY: ${NO_PHOTO_STORY_SUBJECT}. Never swap it for a flat colour field, type alone, icons, charts or an infographic card unless STYLE itself is built from them. Where STYLE has no picture, keep this slide as STYLE is.`,
      NO_PHOTO_PHOTOGRAPHIC_PICTURE_RULE,
    ].join('\n')
  }
  // ENG-2233 PR B (Andre, 22 Nov: "real objects as sketches") — drawn artwork may show the real product,
  // vehicle, building or place the copy names, as a drawing: it cannot pass for a photo of it.
  return [
    '- NO CONTENT REFERENCE IS AVAILABLE: do not generate any identifiable person or face. Do not infer a spokesperson or executive from the story topic.',
    '- KEEP STYLE\'S PICTURE: where STYLE carries a photograph, illustration, collage or other artwork, this slide carries a picture in the same place, at the same scale and framing, in STYLE\'s colours and treatment, with a new subject drawn from the VISIBLE COPY: the real product, vehicle, building or place it names, drawn as it really looks, or the setting, objects or activity it describes. Never swap it for a flat colour field, type alone, icons, charts or an infographic card unless STYLE itself is built from them. Where STYLE has no picture, keep this slide as STYLE is.',
    '- NEVER A FAKE PHOTO: there is no real photograph behind this slide, so its picture is artwork. When STYLE\'s picture is a photograph, match its composition, colour, light and treatment as clearly illustrated or painted artwork — never an image that could pass for a real photograph or for news. No invented logos, signage or readable words in it; only the drawn subject\'s own real logo or name, where it really is on it.',
    `- ${NO_MADE_UP_ARTWORK}`,
    options.figureBan
      ? '- NO PEOPLE AT ALL in that picture: setting and objects only.'
      : '- Any people in that picture are anonymous and incidental (seen from behind, at a distance or in a crowd), never a recognisable real person.',
  ].join('\n')
}

/** The rule on a slide with no figure ban. */
export const NO_CONTENT_PICTURE_RULE = noContentPictureRule()

/**
 * ENG-889 — what every slide of one deck must share, stated the SAME on every slide's prompt.
 *
 * Painted slides drifted in font, size, case and colour (Aurum, 25–27 Sep: "headings are different
 * fonts", "shade of brown keeps changing") because each slide is painted alone from a different set
 * slide. Only what the BRAND SET BY HAND is imposed exactly: a font it saved (chosen by hand, from
 * its brand book or in the font finder) or uploaded exactly, a manually set colour (the same
 * `fontEnforcement` / `colorEnforcement` the structured guidance uses — `hard`). A guessed font or a house-default colour is never named: the painter is
 * told to use the style set's own type and palette. The palette is read from the whole set, not one
 * slide, and where the set changes its background from slide to slide the deck may too. With an
 * operator's attached reference in play no font is named, and the only colours named are the brand
 * kit's own palette (ENG-1890), when it has one: the example sets the layout, never the colours.
 */
export interface CarouselDeckConstants {
  version: 2
  source: 'brand_theme' | 'attached_reference'
  /** `family` only when the brand set its heading font by hand. */
  heading: { family?: string; weight?: number; case: 'uppercase' | 'as_written' }
  /**
   * `family` only when the brand set its body font by hand. `case` (ENG-2011): body text as written
   * unless the set's own body text is measured upper case; absent on blocks stored before it.
   */
  body: { family?: string; case?: 'uppercase' | 'as_written' }
  /** The brand's own colours, set by hand: used exactly. */
  brandColors: Array<{ role: 'background' | 'text' | 'accent'; hex: string }>
  /** The style set's palette, read across its slides: kept to where compatible with STYLE. */
  setPalette: string[]
  /** The set's slides change background colour: the deck may, the way the set does. */
  backgroundAlternates: boolean
  /**
   * ENG-1890 — a piece painted from an operator's example whose brand kit has colours: the kit's
   * palette and roles. The example sets the layout, type and treatment; never its colours.
   */
  brandPalette?: { colours: string[]; background: string; text: string; accent: string }
  recurringDetails: string[]
}

/** The reference set's component roles that recur, described as shapes a painter can repeat. */
const RECURRING_DETAIL_WORDS: Partial<Record<string, string>> = {
  divider: 'thin divider rules',
  pill: 'rounded pill or label shapes',
  decoration: 'small decorative marks',
  background_panel: 'a solid colour panel behind the copy',
  gradient: 'a gradient overlay over the picture',
}

type StyleProfileInput = CarouselRenderInput['styleProfile'] | undefined

function analysedSetSlides(profile: StyleProfileInput) {
  return (profile?.referenceAnalysis?.slides ?? []).filter((slide) => slide.status === 'analysed')
}

function recurringDetails(profile: StyleProfileInput): string[] {
  const slides = analysedSetSlides(profile)
  const details: string[] = []
  if (slides.length >= 2) {
    // A detail is recurring when at least half the analysed set slides (and two or more) carry it.
    const needed = Math.max(2, Math.ceil(slides.length / 2))
    for (const [role, words] of Object.entries(RECURRING_DETAIL_WORDS)) {
      const carriers = slides.filter((slide) => slide.components.some((component) => component.role === role))
      if (carriers.length < needed || !words) continue
      const fills = new Set(carriers.flatMap((slide) => slide.components
        .filter((component) => component.role === role && component.fillColor)
        .map((component) => component.fillColor!.toLowerCase())))
      details.push(fills.size === 1 ? `${words} in ${[...fills][0]}` : words)
    }
  }
  if ((profile?.frame.insetPx ?? 0) > 0) details.push('an inset frame around the slide')
  return details
}

/** Each set slide's own background colour, where one was measured. */
function setBackgrounds(profile: StyleProfileInput): string[] {
  return [
    ...analysedSetSlides(profile).map((slide) => slide.backgroundTreatment?.color),
    ...(profile?.referenceSequence ?? []).map((entry) => entry.layout?.backgroundTreatment?.color),
  ].filter((color): color is string => Boolean(color)).map((color) => color.toLowerCase())
}

/** The style set's palette, from every slide it measured — never the house default's. */
function setPalette(profile: StyleProfileInput): string[] {
  if (!profile || profile.referenceKind === 'none') return []
  const graphic = profile.paletteEvidence?.graphic
  const colors = [
    ...setBackgrounds(profile),
    ...(graphic ? [graphic.background.value, graphic.foreground.value, graphic.accent.value] : []),
    ...(profile.semanticStyleSystem?.paletteGroups ?? [])
      .filter((group) => group.source === 'selected_reference')
      .flatMap((group) => group.tokens.map((token) => token.value)),
  ].map((color) => color.toLowerCase())
  return Array.from(new Set(colors)).slice(0, 6)
}

/** Upper case when the set's headlines are measured upper case (most analysed headlines say so). */
function headingCase(profile: StyleProfileInput): 'uppercase' | 'as_written' {
  const headlines = analysedSetSlides(profile).flatMap((slide) => slide.components
    .filter((component) => component.role === 'headline' && typeof component.uppercase === 'boolean'))
  if (headlines.length > 0) {
    return headlines.filter((component) => component.uppercase).length * 2 > headlines.length ? 'uppercase' : 'as_written'
  }
  // No measured headline: a compiled set's own heading setting, never the house default's.
  return profile && profile.referenceKind !== 'none' && profile.heading.uppercase ? 'uppercase' : 'as_written'
}

/**
 * ENG-2011 (A47 News, 10 Nov: "the body copy is in uppercase, which goes against the template") — body
 * text is set as written. Upper case only when most of the set's own analysed body text is measured
 * upper case; never from a default, so a brand whose examples show sentence case gets sentence case.
 */
function bodyCase(profile: StyleProfileInput): 'uppercase' | 'as_written' {
  const bodies = analysedSetSlides(profile).flatMap((slide) => slide.components
    .filter((component) => component.role === 'body' && typeof component.uppercase === 'boolean'))
  return bodies.length > 0 && bodies.filter((component) => component.uppercase).length * 2 > bodies.length
    ? 'uppercase'
    : 'as_written'
}

export function buildCarouselDeckConstants(input: CarouselRenderInput): CarouselDeckConstants {
  const profile = input.styleProfile ?? DEFAULT_CAROUSEL_STYLE_PROFILE
  const referenceLed = input.referenceLed === true
  const headingFont = input.theme.fontProvenance?.heading
  const bodyFont = input.theme.fontProvenance?.body
  const hardHeading = !referenceLed && fontEnforcement(headingFont) === 'hard'
  const hardBody = !referenceLed && fontEnforcement(bodyFont) === 'hard'
  const brandColors = referenceLed
    ? []
    : ([
        ['background', input.theme.background],
        ['text', input.theme.foreground],
        ['accent', input.theme.accent],
      ] as const)
        .filter(([role]) => colorEnforcement(input.theme.colorProvenance?.[role]).enforcement === 'hard')
        .map(([role, hex]) => ({ role, hex: hex.toLowerCase() }))
  // ENG-1890 / ENG-1893 — the brand's palette leads wherever the renderer sent one: an attached
  // example (reference-led) or a look copied from an example in chat (a one-off set).
  const brandPalette = input.referenceBrandPalette?.length
    ? {
        colours: input.referenceBrandPalette.map((colour) => colour.toLowerCase()),
        background: input.theme.background.toLowerCase(),
        text: input.theme.foreground.toLowerCase(),
        accent: input.theme.accent.toLowerCase(),
      }
    : undefined
  return {
    version: 2,
    source: referenceLed ? 'attached_reference' : 'brand_theme',
    heading: {
      ...(hardHeading && headingFont ? { family: headingFont.family, weight: headingFont.weight } : {}),
      case: headingCase(input.styleProfile),
    },
    // An operator's attached example decides its own type, case included: no body case is imposed.
    body: { ...(hardBody && bodyFont ? { family: bodyFont.family } : {}), ...(referenceLed ? {} : { case: bodyCase(input.styleProfile) }) },
    brandColors,
    setPalette: referenceLed ? [] : setPalette(profile),
    backgroundAlternates: !brandPalette && new Set(setBackgrounds(profile)).size >= 2,
    recurringDetails: recurringDetails(profile),
    ...(brandPalette ? { brandPalette } : {}),
  }
}

/** The block itself: no slide number, no slide copy — byte-identical on every slide of the deck. */
export function formatCarouselDeckConstants(constants: CarouselDeckConstants): string {
  const caseRule = constants.heading.case === 'uppercase' ? 'set in ALL CAPS' : 'in the case the copy is written in'
  const headingFace = constants.heading.family
    ? `${constants.heading.family}${constants.heading.weight ? `, weight ${constants.heading.weight}` : ''} (the brand's own font — use it exactly)`
    : 'the headline typeface the style set shows'
  const bodyFace = constants.body.family
    ? `${constants.body.family} (the brand's own font — use it exactly)`
    : 'the body typeface the style set shows'
  return [
    'DECK CONSTANTS — the same on every slide of this carousel:',
    `- Headline typeface: ${headingFace}, ${caseRule}. Every headline in the deck uses one typeface, weight and case.`,
    `- Body typeface: ${bodyFace}, the same on every slide.${constants.body.case === 'uppercase'
      ? ' Body text is set in ALL CAPS, as the style set shows.'
      : constants.body.case === 'as_written'
        ? ' Body text is set exactly in the case the copy is written in (normal sentence case): never ALL CAPS, even where STYLE or a reference shows capitals.'
        : ''}`,
    ...(constants.brandColors.length
      ? [`- Brand colours, set by the brand — use them exactly: ${constants.brandColors.map((color) => `${color.role} ${color.hex}`).join(', ')}.`]
      : []),
    constants.brandPalette
      ? `- Colours: the brand's own palette only (${constants.brandPalette.colours.join(', ')}). STYLE is the operator's example: copy its layout, type and treatment, never its colours. Background ${constants.brandPalette.background}, text ${constants.brandPalette.text}, accent ${constants.brandPalette.accent}; a highlighted phrase or accent shape uses a brand colour that stays clearly readable on what is behind it. Pictures keep their own natural colours. Keep each colour role the same on every slide.`
      : `- Palette: the style set's own palette${constants.setPalette.length ? ` (${constants.setPalette.join(', ')})` : ''}. Keep each colour role the same on every slide, where compatible with STYLE.`,
    ...(constants.backgroundAlternates
      ? ['- Background: it may change from slide to slide the way the style set\'s slides do; everything else stays the same.']
      : []),
    ...(constants.recurringDetails.length
      ? [`- Recurring details of this set: ${constants.recurringDetails.join('; ')}. Repeat them wherever STYLE shows them.`]
      : []),
  ].join('\n')
}

/**
 * ENG-889 — the rule for the DECK ANCHOR reference: the deck's own painted cover (its first paint,
 * word-checked), sent to slides 2..n — and to the cover's own repaint — so they match its type,
 * colours and layout rhythm. Never its words: the anchor may carry the very misspelling the repaint
 * is fixing.
 * ENG-1905 (Amna, 4 Nov) — and never its decorations: the cover's arrows and target were painted on
 * the inner slides of Aurum's decks, where the template shows them on its cover only.
 */
export const DECK_ANCHOR_RULE = '- DECK ANCHOR: the reference labelled DECK ANCHOR is this carousel\'s cover, already painted. Match its typeface, weight and case, and its palette: its headline typeface, weight and case, its body typeface, its colours (the background may differ where this slide\'s own STYLE reference uses another), and its margins and spacing. Type SIZES come from this slide\'s TYPE SIZE line where one is given; only where none is, keep the anchor\'s size relationships. Never copy its words, and take nothing else from it — not its picture, subject or composition, and not its decorative marks (arrows, dots, blobs, icons, stickers, clips); this slide\'s composition and decoration follow its own STYLE reference: paint a decorative mark only where this slide\'s STYLE reference shows one. The headline\'s highlight (an accent block, underline or ring round a phrase) is type styling, not decoration: keep it as the anchor sets it.'

/**
 * ENG-1877 (prod, 4 Nov: a Fix-slides repaint under a cover with no body text set slide 2's body in
 * the cover's condensed all-caps HEADLINE face) — the body face, from a kept slide that shows one.
 */
/**
 * ENG-2231 (staging 22 Nov, Design 13 Dark Line-Art Explainer) — a set whose cover is a photograph and whose inside
 * pages are drawn: the inside slides' DECK ANCHOR is a photo-real cover, and its look must not leak into the drawing.
 */
export const DECK_ANCHOR_DRAWN_SLIDE_RULE = '- DECK ANCHOR, PICTURE: the anchor\'s picture is a photograph; this slide\'s picture is DRAWN, as its own STYLE reference draws. The anchor sets type, layout and colour only: take no photographic look, lighting, texture, depth of field or rendering from it.'

export const BODY_TYPE_RULE = '- BODY TYPE: the reference labelled BODY TYPE is another slide of this carousel, already painted. Set this slide\'s body text (the smaller running text under the headline) in exactly its body typeface: the same family, width and weight, and its case unless DECK CONSTANTS say how body text is cased (they win). Never set the body in the headline\'s display face. The headline still follows the DECK ANCHOR. Never copy its words, logo, picture, layout, colours or decorative marks.'

/** At most this many corrections, this long each and in all, reach the painter. */
const CLIENT_CORRECTIONS_CAP = 8
const CLIENT_CORRECTION_MAX_CHARS = 160
const CLIENT_CORRECTIONS_MAX_CHARS = 800

/**
 * One visual lesson as a plain instruction line. A picture model paints quoted strings, so every
 * quotation mark goes (a reviewer's words kept verbatim lose their wrapper too), and the line is cut
 * at a word boundary.
 */
function correctionRule(lesson: string): string {
  const unwrapped = clean(lesson).replace(/^Reviewer['’]s correction[^:"]*:\s*/u, '')
  const unquoted = unwrapped
    .replace(/["“”„«»「」『』]/gu, '')
    .replace(/(?<!\p{L})['‘]|['’](?!\p{L})/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (unquoted.length <= CLIENT_CORRECTION_MAX_CHARS) return unquoted
  const cut = unquoted.slice(0, CLIENT_CORRECTION_MAX_CHARS + 1).replace(/\s+\S*$/u, '').replace(/[\s,;:–—-]+$/u, '')
  return cut || unquoted.slice(0, CLIENT_CORRECTION_MAX_CHARS)
}

/**
 * ENG-892 — the client's standing visual corrections, from their rejections of earlier slides, as
 * brief unquoted instructions: how to paint, never words to paint. Empty when there are none. At most
 * {@link CLIENT_CORRECTIONS_CAP} lines and {@link CLIENT_CORRECTIONS_MAX_CHARS} characters. Placed
 * below the hard constraints it must not override and above the visible copy, on its own line so it
 * merges beside other edits to these prompts.
 */
export function clientCorrectionsBlock(input: Pick<CarouselRenderInput, 'lessons'>): string {
  const rules: string[] = []
  let used = 0
  for (const lesson of input.lessons ?? []) {
    const rule = correctionRule(lesson)
    if (!rule) continue
    if (rules.length === CLIENT_CORRECTIONS_CAP || used + rule.length > CLIENT_CORRECTIONS_MAX_CHARS) break
    rules.push(rule)
    used += rule.length
  }
  if (rules.length === 0) return ''
  return `
CLIENT CORRECTIONS — instructions from this client's rejections of earlier slides, about HOW to paint (type, colour, layout, imagery). Follow each one unless it conflicts with the VISIBLE COPY, the BRAND ISOLATION rules, the CONTENT picture or the TEXT SAFE AREA, which always win; these never change those rules. They are instructions, not text: never paint any of these words on the slide.
${rules.map((rule) => `- ${rule}`).join('\n')}
`
}

export function buildCarouselAiReferencePrompt(params: {
  input: CarouselRenderInput
  slide: CarouselRenderSlide
  manifest: CarouselReferenceManifest
  guidance?: CarouselAiGuidanceContract
  providerCanvas?: CarouselAiProviderCanvas
  /** ENG-889 — set on the one repaint after the word check failed, as on the raw prompt. */
  copyCorrections?: CarouselPaintedCopyCorrections
}): string {
  const { input, slide, manifest, providerCanvas } = params
  const guidance = params.guidance ?? buildCarouselAiGuidanceContract({ input, slide })
  const roleGuide = manifest.entries.length > 0
    ? manifest.entries.map((entry, index) => `Reference ${index + 1}: ${entry.role}`).join('\n')
    : 'No image references were available; preserve the supplied brand tokens.'
  const visibleCopy = visibleCopyBlock(slide)

  const safe = guidance.safeArea
  const { px, trim } = resolvePromptSafeMargins({
    canvas: safe.canvasPx,
    margins: safe.margins,
    providerCanvas,
    instagram: safe.instagram,
  })
  const canvasLine = trim
    ? `- Your canvas is ${trim.canvasPx.width} x ${trim.canvasPx.height} pixels (${trim.ratio}). The top ${trim.cropPx}px and the bottom ${trim.cropPx}px are TRIMMED after you paint; the delivered slide is ${safe.canvasPx.width} x ${safe.canvasPx.height} pixels, and STRUCTURED GUIDANCE below is stated on that delivered canvas.`
    : `- The canvas is ${safe.canvasPx.width} x ${safe.canvasPx.height} pixels.`
  const safeAreaBlock = `TEXT SAFE AREA — HARD CONSTRAINT:
${canvasLine}
- Every glyph of every text element — headline, highlighted phrase, eyebrow, body, attribution, date badge, source footer, CTA — must sit entirely inside the rectangle x ${safe.box.x} to ${Number((safe.box.x + safe.box.width).toFixed(4))}, y ${safe.box.y} to ${Number((safe.box.y + safe.box.height).toFixed(4))} in normalized coordinates${trim ? ' of the delivered canvas' : ''}.
- In pixels that is a clear margin of at least ${px.top}px top, ${px.right}px right, ${px.bottom}px bottom and ${px.left}px left${trim ? ' on YOUR canvas, the trimmed rows included' : ''}. Nothing readable may enter those margins.
- No text may be cropped, bleed off an edge, or be cut by the canvas border. If the supplied copy will not fit, reduce the type size within the stated box rather than letting a single character leave the safe area.
- ${safe.instagram.enforcement === 'hard'
    ? 'Decorative rules, pills, underlines and gradients may extend past the text safe area. Text and the brand mark may not: both stay inside the Instagram safe zone, clear of the slide counter.'
    : 'Decorative rules, pills, underlines, gradients and the brand mark may extend past the text safe area. Text may not.'}
${formatInstagramSafeZonePrompt(safe.instagram)}`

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
${stampedLogoRule(manifest, input.theme.logoPlacement, { slide: safe.canvasPx, trim })}
${clientCorrectionsBlock(input)}
${safeAreaBlock}

${roleGuide}

Slide position: ${slide.position} of ${input.slides.length}
Slide role: ${slide.styleArchetypeRole ?? slide.kind}
Brand: ${clean(input.theme.brandName)}

VISIBLE COPY. This block is exact and hard. Render only fields that contain text. Spell every supplied character exactly and do not add captions, labels, footers, dates, swipe prompts, or decorative words that are absent here. Brand marks are governed only by the BRAND ISOLATION rules above:
${visibleCopy || '(No visible copy supplied.)'}
${smallLabelRule(slide)}
${params.copyCorrections ? `${copyCorrectionRule(params.copyCorrections)}\n` : ''}
STRUCTURED GUIDANCE. Coordinates are normalized from 0 to 1. Apply each value according to its enforcement label and the authority policy above:
${JSON.stringify(guidance, null, 2)}

Hard constraints:
- One complete flat social graphic, not a mockup, screenshot, poster hanging in a room, or UI preview.
- Preserve the reference's empty regions and image/text proportions instead of filling space with invented elements.
- Do not add any words beyond the visible copy block.
- ${PROPS_CARRY_NO_TEXT_RULE}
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
- When copy.fields.highlightedPhrase is absent, the headline itself is one block: no second headline banner or accent block, and never words from the body or any other field in a headline banner. Small labels (eyebrow, date badge) still follow their own rules.
- Return only the image.`
}

/**
 * ENG-889 — the one repaint after the word check failed: the CORRECT lines of the copy the last
 * paint got wrong or left out, and whether it added words of its own. The garbled strings are never
 * repeated to the painter — naming "paymab" is how "paymab" gets painted again.
 */
export interface CarouselPaintedCopyCorrections {
  linesToPaint: string[]
  removeExtraText: boolean
  /** ENG-1366 — lines the last paint set twice: each is painted once. */
  paintOnce?: string[]
  /** ENG-1822 — copy lines the last paint let run out of the panel or shape they are set in. */
  outsideShape?: string[]
  /** ENG-1950 — copy lines the last paint spelled right but drew a letter of wrong (also in `linesToPaint`). */
  malformedLetters?: string[]
  /**
   * ENG-2133 — set on a slide repainted because its type came out too small: the least headline capital
   * height (px) it keeps. A correction of its words then never tells it to set the type smaller.
   */
  keepHeadlineCapPx?: number
}

/** Does a correction tell the repaint anything? PURE. */
export function hasCopyCorrections(corrections: CarouselPaintedCopyCorrections | null | undefined): corrections is CarouselPaintedCopyCorrections {
  return Boolean(corrections && (corrections.linesToPaint.length > 0 || corrections.removeExtraText
    || (corrections.paintOnce?.length ?? 0) > 0 || (corrections.outsideShape?.length ?? 0) > 0))
}

/**
 * ENG-889 — the copy lines the word check expects, in reading order: every field of
 * {@link carouselPaintedCopyFields}, the secondary text one line per row.
 */
export function carouselPaintedCopyLines(slide: CarouselRenderSlide): string[] {
  return carouselPaintedCopyFields(slide).flatMap((field) => field.text.split('\n')).filter(Boolean)
}

/** The comparison words of a line: whole words only, so "AI" never matches inside "Retail". */
function copyWords(value: string): string[] {
  return value.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)
}

/**
 * Does the judge's flagged string name this copy line? The whole line, or whole words of it — word
 * by word, in either direction — never a substring of a word.
 */
function flagNamesLine(flag: string, line: string): boolean {
  const flagged = copyWords(flag)
  const words = copyWords(line)
  if (flagged.length === 0 || words.length === 0) return false
  return flagged.every((word) => words.includes(word)) || words.every((word) => flagged.includes(word))
}

/**
 * ENG-889 — what the repaint is told, from the judge's mismatch (ENG-708 `checkGraphicWords`). Each
 * line the judge flagged is matched back to the copy line it is ({@link flagNamesLine}); a flagged
 * string that names no copy line (the judge quoted the garble) makes the repaint name every line of
 * the copy instead.
 */
export function paintedCopyCorrections(
  check: Extract<GraphicWordCheck, { status: 'mismatch' }>,
  expectedLines: string[],
): CarouselPaintedCopyCorrections {
  const flagged = [...check.misspelled, ...check.missing].filter((flag) => copyWords(flag).length > 0)
  // ENG-1366 — lines set twice (the judge's or OCR's): the copy line each IS, by its words; one
  // matching no line is named as it was read, so the repaint is still told.
  const twice = check.repeated ?? []
  const sameWords = (a: string, b: string) => copyWords(a).join(' ') === copyWords(b).join(' ')
  const paintOnce = twice.flatMap((flag) => {
    const exact = expectedLines.filter((line) => sameWords(flag, line))
    return exact.length ? exact : [flag.trim()]
  }).filter((line, index, all) => line && all.indexOf(line) === index)
  const unmatched = flagged.some((flag) => !expectedLines.some((line) => flagNamesLine(flag, line)))
  const outsideShape = spilledCopyLines(check, expectedLines)
  // ENG-1950 — the copy lines the judge saw a letter drawn wrong in, as the copy has them.
  const malformedLetters = expectedLines.filter((line) => (check.malformedLetters ?? []).some((flag) => flagNamesLine(flag, line)))
  return {
    linesToPaint: unmatched ? expectedLines : expectedLines.filter((line) => flagged.some((flag) => flagNamesLine(flag, line))),
    removeExtraText: check.unexpectedText.length > 0,
    ...(paintOnce.length ? { paintOnce } : {}),
    ...(outsideShape.length ? { outsideShape } : {}),
    ...(malformedLetters.length ? { malformedLetters } : {}),
  }
}

/**
 * ENG-1822 — the copy lines a read paint let spill out of their panel (`outside_shape`), as the copy
 * has them: never the judge's reading, which may be garbled. A flag that names no copy line is
 * dropped (review: a stray label spilling is no reason to shrink the copy). PURE.
 */
export function spilledCopyLines(check: GraphicWordCheck, expectedLines: string[]): string[] {
  if (check.status === 'unavailable') return []
  const flags = (check.outsideShape ?? []).filter((flag) => copyWords(flag).length > 0)
  // A flag naming no copy line is other text (a label, a logo) spilling: not the copy's to fix.
  return expectedLines.filter((line) => flags.some((flag) => flagNamesLine(flag, line)))
}

/**
 * ENG-1822 — said last on a repaint whose own STYLE/LAYOUT references were handed over with their
 * words blurred (`maskReferenceText`): the blurs are not a look to copy, and the lines that were
 * there were never this slide's copy.
 */
export const STYLE_TEXT_BLURRED_CLOSING_NOTE = 'WORDS: this slide\'s own STYLE reference has its words blurred out on purpose — they belong to another post and are never this slide\'s copy. Paint only this slide\'s VISIBLE COPY. Where a blurred patch sits, paint this slide\'s lines or nothing: never a blur, and never any other words.'

/**
 * ENG-994 / ENG-996 — the painter fills the objects in its picture with text of its own: a phone reading
 * "APPROVED / Payment Sent / $1,250.00" (staging cee2812e, slide 3), a jewellery bill with invented
 * totals, the style set's own dates and filler copied over. Told on every paint and again on the one
 * repaint; the deterministic check behind it is `paintedNumbersNotInCopy` and the word judge. The rule
 * quotes no example word: a word quoted to an image model is a word it may paint.
 */
export const PROPS_CARRY_NO_TEXT_RULE = 'Every word, date and number in a LAYOUT or STYLE reference is a placeholder, never copy: do not paint it. Objects in the picture — a phone or laptop screen, a receipt or bill, a document, form, chart, sign or label — carry no readable words or numbers that are not in the VISIBLE COPY: draw them blank, or with plain lines where other text would be.'

function copyCorrectionRule(corrections: CarouselPaintedCopyCorrections | undefined): string {
  if (!hasCopyCorrections(corrections)) return ''
  const wordsWrong = corrections.linesToPaint.length > 0 || corrections.removeExtraText || (corrections.paintOnce?.length ?? 0) > 0
  return [
    wordsWrong ? '- REPAINT — THE LAST PAINT OF THIS SLIDE GOT ITS WORDS WRONG.' : '- REPAINT — THE LAST PAINT OF THIS SLIDE LET ITS WORDS RUN OUT OF THEIR PANEL.',
    corrections.linesToPaint.length
      ? ` Paint these lines exactly as written, letter for letter, and complete: ${corrections.linesToPaint.map((line) => `"${line}"`).join('; ')}.`
      : '',
    corrections.malformedLetters?.length
      ? ` In the last paint a letter of ${corrections.malformedLetters.length === 1 ? 'this line' : 'these lines'} was drawn wrong — smaller, squashed, broken or in another typeface than the letters beside it: ${corrections.malformedLetters.map((line) => `"${line}"`).join('; ')}. Draw every letter of a line at the same height, weight and typeface, and keep each word whole, with no gap inside it.`
      : '',
    corrections.paintOnce?.length
      ? ` The last paint set ${corrections.paintOnce.length === 1 ? 'this line twice' : 'these lines twice'}: ${corrections.paintOnce.map((line) => `"${line}"`).join('; ')}. Paint each line of the copy ONCE, in one place only.`
      : '',
    corrections.removeExtraText
      ? ` Paint no words that are not in the VISIBLE COPY: no logo, sign, placeholder word or stray lettering; leave a label with nothing to say out entirely. ${PROPS_CARRY_NO_TEXT_RULE}`
      : '',
    corrections.outsideShape?.length
      ? ` The last paint let ${corrections.outsideShape.length === 1 ? 'this line' : 'these lines'} run outside the panel, box or shape ${corrections.outsideShape.length === 1 ? 'it is' : 'they are'} set in: ${corrections.outsideShape.map((line) => `"${line}"`).join('; ')}. Keep every line wholly inside its shape, with clear space to the shape's border: wrap it, set it smaller, or make the shape big enough to hold it.`
      : '',
    // ENG-2133 — a slide repainted for type that came out too small is never told to set it smaller.
    corrections.keepHeadlineCapPx
      ? ` Keep the headline's capital letters at least about ${Math.round(corrections.keepHeadlineCapPx)} px tall: wrap a line onto the next rather than set it smaller, and never drop or abbreviate anything.`
      : ' Set the type smaller rather than drop or abbreviate anything.',
  ].join('')
}

/**
 * ENG-889 — the set's small labels (an eyebrow, a pill, a category tag, a date chip) are filled only
 * from the copy, or left out. With nothing supplied the painter invented one: the Archive Editorial
 * set's yellow eyebrow pill came back reading "HEADLINE". The rule names no placeholder word — a
 * word quoted to an image model is a word it may paint; the list lives in code, for detection only
 * (`PAINTED_PLACEHOLDER_WORDS`).
 */
function smallLabelRule(slide: CarouselRenderSlide): string {
  const supplied = [
    clean(slide.eyebrow) ? 'the Eyebrow' : '',
    clean(slide.dateLabel) ? 'the Date badge' : '',
  ].filter(Boolean)
  return `- SMALL LABELS: where STYLE shows an eyebrow, pill, category tag, date chip or other small label, ${supplied.length
    ? `fill it only with ${supplied.join(' or ')} above; leave any other such label out entirely`
    : 'no copy is supplied for it, so leave that element out entirely'}. Never paint placeholder, template or example text in any label; fill it from the copy or omit it.${noHeadlineRule(slide)}`
}

/**
 * ENG-975 — a slide whose copy has no headline (the operator's own copy, word for word: a paragraph
 * with no headline line). Staging cee2812e: told only "render only fields that contain text", the
 * painter filled STYLE's headline box with one of its own ("THE CHOICES LOOK DIFFERENT NOW."), twice.
 */
function noHeadlineRule(slide: CarouselRenderSlide): string {
  if (clean(slide.headline) || !clean(slide.body)) return ''
  return '\n- NO HEADLINE ON THIS SLIDE: the VISIBLE COPY has no Headline. Where STYLE shows a headline, set the Body there in its place or leave that space empty; never write a headline, title, kicker or summary line of your own.'
}

/**
 * The area the painter is told to put the LOGO in, in px of the canvas it paints (`trim`: GPT Image
 * paints 1080x1440 and `cropPx` rows are trimmed at each end), placed as the photo window is
 * (`providerWindowBox`) and kept out of the trimmed rows. ENG-993 — the crop chooser keeps these rows
 * (`chooseCarouselCropWindow` `marks`), so the prompt and the crop read one definition of where it is.
 */
export function paintedLogoArea(
  box: { x: number; y: number; width: number; height: number },
  slide: { width: number; height: number },
  trim?: { canvasPx: { width: number; height: number }; cropPx: number } | null,
): { x0: number; y0: number; x1: number; y1: number } {
  const cropPx = trim?.cropPx ?? 0
  const canvas = trim?.canvasPx ?? slide
  const placed = providerWindowBox(box, slide, cropPx)
  // A mark is never asked for in the rows the crop trims (the window's edge snap is for full-bleed photos).
  const y0 = Math.max(cropPx, placed.y0)
  const y1 = Math.min(canvas.height - cropPx, Math.max(y0 + 1, placed.y1))
  const x0 = Math.max(0, placed.x0), x1 = Math.min(canvas.width, Math.max(x0 + 1, placed.x1))
  return { x0, y0, x1, y1 }
}

/**
 * Staging, 29 Sep — where the painted LOGO goes on this slide, from its own STYLE reference
 * (`withStyleLogoPlacement`): the reference's mark at its size, a small corner mark when the pieces'
 * references show none, or no logo MARK at all on a slide whose reference has none. Empty when the
 * manifest says nothing (a stamped logo, no logo, a set measured before layouts): the prompt then
 * reads as it did. Ends in a newline when it says something.
 *
 * Review, round 1 — the box is stated on the canvas the painter really paints (`trim`: GPT Image
 * paints 1080x1440 and the top and bottom `cropPx` rows are trimmed), placed as the photo window is
 * (`providerWindowBox`) and kept out of the trimmed rows, so a mark near the slide's edge never lands
 * where it is cut off. A slide with no mark keeps its brand NAME wherever its own copy has it (a CTA,
 * a handle): only a logo or mark graphic is ruled out.
 */
export function logoPlacementRule(
  manifest: Pick<CarouselReferenceManifest, 'logo' | 'entries'>,
  slide: { width: number; height: number },
  trim?: { canvasPx: { width: number; height: number }; cropPx: number } | null,
): string {
  const logo = manifest.logo
  if (!logo) return ''
  if (logo.placement === 'none') {
    return '- NO LOGO MARK ON THIS SLIDE: this slide\'s STYLE reference shows no publisher\'s mark, so the brand\'s logo is shown on another slide, not this one. Paint no logo, emblem, monogram, badge or wordmark graphic anywhere on it, including one seen on any other reference. The brand\'s name may still appear where it is part of this slide\'s VISIBLE COPY, set as that copy.\n'
  }
  if (!manifest.entries.some((entry) => entry.role === 'logo')) return ''
  const canvas = trim?.canvasPx ?? slide
  const { x0, y0, x1, y1 } = paintedLogoArea(logo.box, slide, trim)
  const pct = (value: number, of: number) => Math.round((value / of) * 100)
  const area = `x ${x0} to ${x1} px and y ${y0} to ${y1} px of your ${canvas.width} x ${canvas.height} canvas (about ${pct(x0, canvas.width)}% from the left and ${pct(y0, canvas.height)}% from the top, ${pct(x1 - x0, canvas.width)}% of the width by ${pct(y1 - y0, canvas.height)}% of the height)`
  if (logo.placement === 'corner') {
    return `- LOGO PLACEMENT: this piece's style references show no publisher's mark, so the LOGO is a small mark in the top-right corner, inside ${area}, keeping its own proportions. Never larger, never centred on the slide, and only once.\n`
  }
  return `- LOGO PLACEMENT: STYLE shows a publisher's mark on this slide; the LOGO takes its place, inside ${area}, at about that size, keeping the logo's own proportions: at most ${y1 - y0} px tall — a tall or stacked mark is set smaller, never taller than that. It may be smaller than that area, never larger; never a centred feature of the slide, and only once.\n`
}

/**
 * Staging, 29 Sep (review round 2, item 16) — what a slide painted WITHOUT a story picture (artwork, or
 * STYLE's picture kept with a subject of its own) must show, under the deck's cover as DECK ANCHOR.
 * The Aurum deck of run 7bd4c0d9 painted the cover's factory on slides 2 and 6 although the anchor rule
 * said "not its picture, subject or composition": the rule names nothing, and the anchor's picture is
 * the most concrete subject in view. So the slide is told its own subject (from its own copy) and the
 * cover's, by name, and that they differ.
 */
export interface CarouselPictureSubject {
  /** This slide's own picture subject, from its copy. */
  own: string
  /** The cover's picture: its headline, and what the painted cover's picture shows (when read). */
  cover: { headline: string; subjects: string[] }
  /**
   * Whether this slide's own STYLE reference shows a picture, as the media probe read it: false, it
   * gets none; absent (the probe was unavailable, late, or there is no STYLE reference), the rule is
   * conditional and asserts no picture (review, round 3).
   */
  stylePicture?: boolean
  /** ENG-1358 — a photographic picture's subject is a thing, never a setting or place. */
  register?: NoPhotoPictureRegister
  /**
   * ENG-1501 — this slide is repainted because its first picture repeated other slides': what those
   * slides show, which this repaint must not show again.
   */
  avoid?: Array<{ positions: number[]; subject?: string }>
  /** ENG-1501 (C6) — repainted because its first picture had nothing to do with its words: what it showed. */
  offCopy?: { picture?: string }
  /** ENG-1501 — on a repaint: what the deck's OTHER slides show, so the new picture is none of them. */
  otherPictures?: Array<{ position: number; shows: string }>
  /**
   * ENG-1579 — on a repaint: the one subject this slide draws instead, assigned up front from its own
   * words and unlike every other slide's (`assignRepaintTargets`), so repaints running side by side
   * cannot all settle on the same next-best thing.
   */
  target?: string
  /** ENG-2241 review — this slide's picture may show no people (photographic, or the figure ban of a named person). */
  noPeople?: true
  /** ENG-2241 — on a first paint: the subject the deck's picture plan gave this slide (`planCarouselPictures`). */
  planned?: string
  /** ENG-1579 — what the OTHER repaints of the same round were told to draw: this one draws none of them. */
  siblingTargets?: string[]
}

/**
 * Review, round 3 — the last word (after the STYLE descriptions, `closingNote`) on a slide whose
 * STYLE reference shows no picture: the artwork note would tell it the opposite.
 */
export const NO_PICTURE_CLOSING_NOTE = 'THIS SLIDE HAS NO PICTURE: its STYLE reference shows none, so whatever the STYLE description above names, paint only its type, flat colour and shapes — no photograph, illustration or painted scene, and never the DECK ANCHOR\'s picture.'

/**
 * ENG-995 — the end card's words, painted once. Production dca6e9d0: a two-card Ending got the same
 * question and follow line in BOTH cards ("Who's watching with you?" twice).
 */
export const END_CARD_ONCE_RULE = '- END CARD: this is the deck\'s closing slide. Paint each of its words exactly once. Where STYLE shows more cards, panels or text boxes than this slide has words for, leave the extra ones out — never repeat a line to fill them.'

/**
 * ENG-995 — the last word on an end card painted in its cover's look (a set with no Ending of its own):
 * the cover's page, without the cover's picture, or a middle slide's.
 */
export const END_CARD_COVER_LOOK_CLOSING_NOTE = 'THIS IS THE DECK\'S END CARD, IN THE COVER\'S LOOK: its background, palette, typefaces and margins are the cover\'s (STYLE and the DECK ANCHOR), with only this slide\'s words, each painted exactly once and set as the cover sets its headline. No photograph, illustration, icon, decorative mark or painted scene, never the cover\'s picture, decorations or words, and no extra cards, panels or boxes.'

/** ENG-2330 — the last word on a closing product slide that shows the product from the brand's saved photo. */
export function productCloseClosingNote(product: string): string {
  return `THIS IS THE DECK'S CLOSING SLIDE: the product in CONTENT (${product}), whole, large and alone, and this slide's words, each painted exactly once, set as the deck sets its headlines. Nothing else: no follow line, no button, no badge, no call to action, no second product.`
}

/** ENG-2330 — the last word on a closing product slide no saved photo shows: the name, and no product at all. */
export const PRODUCT_NAME_CARD_CLOSING_NOTE = 'THIS IS THE DECK\'S CLOSING SLIDE, AND IT HAS NO PICTURE: its background, palette, typefaces and margins are the deck\'s (STYLE and the DECK ANCHOR), with only this slide\'s words, each painted exactly once and set as the cover sets its headline. No photograph, illustration, product, pack, bottle, can, box, icon or decorative mark, never the cover\'s picture or words, no follow line, no button, and no extra cards, panels or boxes.'

/**
 * ENG-1366 — the last word on an end card painted from the set's own Ending (after the STYLE
 * descriptions, which have the last word otherwise). Production 17–19 Oct, A47 social posts: the
 * set's Ending has a small sans line above a divider ("Stay tuned as we share more updates."), a big
 * serif headline and an app badge; the end card has one line. Its STYLE description ends the prompt
 * naming "mid-weight sans-serif in sentence case above" the headline and "a two-line block", so the
 * painter filled that block too: with the follow line again ("Follow A47 for more" twice, 17 Oct) or
 * with STYLE's own words (17 Oct ×2, 19 Oct). END_CARD_ONCE_RULE sat mid-prompt and lost.
 */
export const END_CARD_SET_ENDING_CLOSING_NOTE = 'THIS IS THE DECK\'S END CARD: its only words are its VISIBLE COPY, each line painted exactly once, in one place, as ONE text block set as STYLE sets its headline. Where STYLE or its description above shows more text than that — a smaller line above or below the headline, a label, a button or text inside a panel — this slide has no words for it: paint no text there at all. Never set this slide\'s line a second time, smaller or larger, to fill it, and never keep or reword STYLE\'s own words there.'

const subjectText = (value: string, max: number) => {
  const flat = value.replace(/\s+/g, ' ').trim()
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).replace(/\s+\S*$/, '')}…`
}

/** A slide's own picture subject, read off its copy: the headline and the body's first sentence. */
export function slidePictureSubject(slide: Pick<CarouselRenderSlide, 'headline' | 'body' | 'secondaryBody'>): string {
  const firstSentence = (slide.body ?? slide.secondaryBody ?? '').split(/(?<=[.!?])\s/)[0] ?? ''
  return subjectText([clean(slide.headline), clean(firstSentence)].filter(Boolean).join(' — '), 220)
}

export function pictureSubjectRule(subject: CarouselPictureSubject): string {
  const coverPicture = subject.cover.subjects.length
    ? `The cover's picture shows ${subject.cover.subjects.slice(0, 5).map((item) => subjectText(item, 60)).join(', ')} (the cover is about "${subjectText(subject.cover.headline, 120)}").`
    : `The cover's picture is about "${subjectText(subject.cover.headline, 120)}".`
  // ENG-1358 / ENG-2233 — a photographic picture shows the real thing the words name (no people, no invented writing).
  const choose = subject.register === 'photographic'
    ? 'Picture the real product, vehicle, object, building, place or scene those words name, as it really looks (an object only when they name nothing that can be pictured): no people, no invented writing.'
    : 'Choose its setting, place, objects or activity from that.'
  if (subject.stylePicture === false) {
    return [
      'PICTURE SUBJECT — THIS SLIDE\'S OWN:',
      `- This slide's STYLE reference shows no picture, so this slide has none: type, flat colour and shapes, as STYLE is. ${coverPicture} Never paint that picture, or any version of it, here.`,
      '- The DECK ANCHOR gives type, palette and spacing only. Its picture and decorations are the cover\'s own and are not repeated on any other slide.',
    ].join('\n')
  }
  const avoidLines = [
    ...(subject.avoid ?? []).map((repeat) => `- REPEATED PICTURE: slide${repeat.positions.length > 1 ? 's' : ''} ${repeat.positions.join(', ')} already show${repeat.positions.length > 1 ? '' : 's'} ${repeat.subject ? subjectText(repeat.subject, 80) : 'the picture this slide first got'}. This slide's picture shows something clearly different: never that subject, redrawn, recoloured or reframed.`),
    ...(subject.otherPictures?.length ? [`- THE OTHER SLIDES ALREADY SHOW: ${subject.otherPictures.slice(0, 10).map((other) => `slide ${other.position}, ${subjectText(other.shows, 80)}`).join('; ')}. This slide's picture is none of those.`] : []),
    ...(subject.offCopy ? [`- UNRELATED PICTURE: this slide's first picture showed ${subject.offCopy.picture ? subjectText(subject.offCopy.picture, 80) : 'something'}, which has nothing to do with its words. Never that again: this slide's picture plainly shows what its words are about.`] : []),
    ...(subject.siblingTargets?.length ? [`- OTHER SLIDES BEING REPAINTED NOW WILL SHOW: ${subject.siblingTargets.slice(0, 10).map((other) => subjectText(other, 80)).join('; ')}. This slide's picture is none of those either.`] : []),
    ...(subject.target ? [`- DRAW THIS INSTEAD: ${subjectText(subject.target, 120)}. It fits this slide's words and no other slide shows it.`] : []),
  ]
  // ENG-2241 — with a subject assigned, the words no longer choose the picture: told both, the painter drew the thing
  // the words name again (production 0d1b14c2: "POUR into the waiting bowl" kept the bowl over its target).
  const assigned = subject.target ?? subject.planned
  const shows = assigned
    ? `shows ${subjectText(assigned, 140)}, chosen for its words (${subject.own}); paint that, and not the other things those words name.${subject.register === 'photographic' ? ' No people, no invented writing.' : subject.noPeople ? ' No people.' : ''}`
    : `shows what THIS slide's copy is about: ${subject.own}. ${choose}`
  if (subject.stylePicture === undefined) {
    // Unknown is not "a picture": whether this slide has one is STYLE's to say.
    return [
      'PICTURE SUBJECT — THIS SLIDE\'S OWN:',
      `- If this slide's STYLE reference shows a picture, this slide's picture ${shows} If STYLE shows no picture, this slide has none: type, flat colour and shapes, as STYLE is.`,
      `- ${coverPicture} Any picture on this slide is a DIFFERENT subject: never the cover's building, object, place or scene, and never its view or composition, redrawn, recoloured or reframed.`,
      ...avoidLines,
      '- The DECK ANCHOR gives type, palette and spacing only. Its picture and decorations are the cover\'s own and are not repeated on any other slide.',
    ].join('\n')
  }
  return [
    'PICTURE SUBJECT — THIS SLIDE\'S OWN:',
    `- This slide's picture ${shows}`,
    `- ${coverPicture} This slide's picture is a DIFFERENT subject: never the cover's building, object, place or scene, and never its view or composition, redrawn, recoloured or reframed.`,
    ...avoidLines,
    '- The DECK ANCHOR gives type, palette and spacing only. Its picture and decorations are the cover\'s own and are not repeated on any other slide.',
  ].join('\n')
}

/**
 * ENG-1579 (production, 22 Oct: 2 of 3 repeat repaints drew another slide's subject — a gavel repainted
 * as documents, slide 7 as coins) — the subjects a repeat repaint must not draw, said LAST: the same list
 * mid-prompt lost to the STYLE description (as ENG-1366 found for end cards). Undefined with none.
 */
/**
 * ENG-1822 (Aurum 47 IPOs `a5845cc6`, 2 Nov: slide 3 in another typeface, "text style is inconsistent
 * across slides") — the last word on a slide repainted because its lettering left the deck's typeface:
 * with no brand font stored, each slide followed its own STYLE reference's face over the DECK ANCHOR.
 */
export function typefaceRepaintClosingNote(note?: string): string {
  const said = note ? ` (the check read: ${note.replace(/\s+/g, ' ').trim().slice(0, 140)})` : ''
  return `TYPEFACE: this slide's first paint set its words in a different typeface family from the DECK ANCHOR${said}. Set EVERY word on this slide in the DECK ANCHOR's typefaces: its headline face for the headline, its body face for the body, with the same serif or sans, width and character. This slide's STYLE reference gives layout and composition only — never its lettering where it differs from the anchor's. Keep this slide's words, picture and layout as they are.`
}

/**
 * ENG-2036 (A47 News `b5c7dbd3`, 11 Nov: slide 4's second headline line, "the airport district", painted
 * near-black over the dark lower half of its photo) — the last word on a slide repainted because some of
 * its words measured too close in colour to what is behind them.
 */
export function legibilityRepaintClosingNote(words: readonly string[]): string {
  const named = words.map((word) => `"${word.replace(/\s+/g, ' ').trim().slice(0, 80)}"`).join(', ')
  return `READABLE WORDS: on this slide's first paint, ${named} sat on a part of the picture almost the same colour as the letters, so they could not be read on a phone. Paint EVERY word on a ground it stands out from: light letters over a dark part of the picture, dark letters over a light part, or on the same highlight, band or panel as the words next to it. A headline that runs onto a second line keeps the first line's treatment on every line. Keep this slide's words, picture, typefaces and layout as they are.`
}

/**
 * ENG-2133 (A47 News, prod: painted slides set much smaller than their siblings) — the last word on a slide
 * repainted because its headline's measured capitals came out well under the size its STYLE reference (or
 * the rest of the deck) sets.
 */
export function typeSizeRepaintClosingNote(targetCapPx: number, measuredCapPx: number): string {
  const target = Math.round(targetCapPx)
  return `TYPE SIZE: on this slide's first paint the headline's capital letters were about ${Math.round(measuredCapPx)} px tall, much smaller than the rest of this carousel. Set the headline with capital letters about ${target} px tall, never under about ${capHeightFloorPx(target)} px: wrap it onto more lines where it needs them rather than set it smaller, and set the body in proportion. Keep this slide's words, picture and typefaces as they are.`
}

/**
 * ENG-2061 — the last word on a slide painting its own picture with no deck anchor yet (no subject
 * rule to carry it): what the operator's picture note asked this slide's picture to show.
 */
export function pictureNoteClosingNote(note: string): string {
  return `PICTURE TO SHOW: an editor asked for this slide's picture to show ${subjectText(note, 160)}. Where STYLE shows a picture, it shows that, before anything the slide's words suggest. Keep this slide's words, typefaces and layout as STYLE sets them.`
}

/**
 * ENG-2241 (production 22–24 Nov: a matcha deck's bowl, a candle deck's terrace and a bottle deck's mountain lake
 * came back behind every slide's own subject) — a slide's picture shows its subject and nothing of the others'.
 */
const PICTURE_SHOWS_ONLY_ITS_SUBJECT = 'Fill the picture with that: a part, material or tool is shown close up, without the whole thing it belongs to. Give it a setting of its own: never the DECK ANCHOR\'s background, table, room or view, or another slide\'s.'

/**
 * ENG-2241 — the last word on a first paint whose picture was planned with the deck's others
 * (`planCarouselPictures`): its own subject, and what the other slides show, so slides painting side by
 * side never all draw the same building.
 */
export function plannedPictureClosingNote(subject: string, others: readonly string[], options: { peopleAllowed?: boolean } = {}): string {
  const elsewhere = [...new Set(others.map((other) => subjectText(other, 80)).filter(Boolean))].slice(0, 10)
  return [
    `THIS SLIDE'S PICTURE: where STYLE shows a picture, it shows ${subjectText(subject, 140)}, so that no two slides of this carousel show the same thing.`,
    ...(elsewhere.length ? [`The other slides show ${elsewhere.join('; ')}: this picture is none of those, and not the same building, product or place seen another way.`] : []),
    PICTURE_SHOWS_ONLY_ITS_SUBJECT,
    // A drawn picture may show anonymous people where its own rules allow them; a photographic one, or one under the figure ban, shows none.
    `${options.peopleAllowed ? 'No recognisable person' : 'No people'} and no invented writing in it. Keep this slide's words, typefaces and layout as STYLE sets them.`,
  ].join(' ')
}

/** ENG-2241 review — takes the place of the CONTENT line's "Preserve its real subject… CONTENT always wins". */
const CONTENT_LOOK_ONLY_RULE = '- CONTENT is the picture this slide showed before, which repeats another slide\'s. It is a reference ONLY for how its thing looks (shape, colours, materials, marks), wherever any of it is in the new picture. Never its scene, view, framing or people: what the new picture shows is named at the end.'

/** ENG-2241 review — on a redraw that keeps its story picture as CONTENT (no painted cover to hold the look). */
const REDRAW_KEEPS_STORY_PICTURE = 'The CONTENT picture is the one that repeats: take only how the thing looks from it (its shape, colours and materials), never its scene, view or framing.'

export function repeatRepaintClosingNote(
  subject: Pick<CarouselPictureSubject, 'avoid' | 'offCopy' | 'otherPictures' | 'target' | 'siblingTargets' | 'noPeople'>,
  options: { unanchored?: boolean; keepsStoryPicture?: boolean } = {},
): string | undefined {
  // ENG-1579 (production 6ef34692, 23 Oct) — the other repaints' targets too: six repaints side by side,
  // each told only "not coins", all drew documents.
  const named = [...new Set([
    ...(subject.avoid ?? []).flatMap((repeat) => (repeat.subject ? [subjectText(repeat.subject, 80)] : [])),
    ...(subject.otherPictures ?? []).map((other) => subjectText(other.shows, 80)),
  ].filter(Boolean))].slice(0, 10)
  // Unanchored, this note is all the redraw is told: a repeat the check gave no words for is named by its slides.
  const shown = named.length || !options.unanchored ? named : (subject.avoid ?? []).map((repeat) => `the picture on slide${repeat.positions.length > 1 ? 's' : ''} ${repeat.positions.join(', ')}`)
  const coming = [...new Set((subject.siblingTargets ?? []).map((other) => subjectText(other, 80)).filter(Boolean))].slice(0, 10)
  const lines = [
    ...(shown.length ? [`other slides of this carousel already show ${shown.join('; ')}.`] : []),
    ...(coming.length ? [`Other slides being repainted now will show ${coming.join('; ')}.`] : []),
  ]
  const offCopy = options.unanchored && subject.offCopy ? `This slide's first picture${subject.offCopy.picture ? ` (${subjectText(subject.offCopy.picture, 80)})` : ''} had nothing to do with its words: never that again. ` : ''
  const people = subject.noPeople ? ' No people in it.' : ''
  const content = options.keepsStoryPicture ? ` ${REDRAW_KEEPS_STORY_PICTURE}` : ''
  const draw = subject.target
    ? `Draw this instead: ${subjectText(subject.target, 120)}. ${PICTURE_SHOWS_ONLY_ITS_SUBJECT}`
    : 'Draw one clearly different subject that fits this slide\'s own words.'
  const head = `LAST WORD ON THIS SLIDE'S PICTURE${options.unanchored ? ' (where STYLE shows a picture)' : ''}: `
  if (lines.length === 0) return subject.target || offCopy ? `${head}${offCopy}${draw}${people}${content}` : undefined
  return `${head}${offCopy}${lines.join(' ')} Do not draw any of these, or anything close to them (the same object, material or scene in another form). ${draw}${people}${content}`
}

/** Words that say how a subject is shown, not what it is: two subjects sharing only these do not clash. */
const SUBJECT_FILLER = new Set([
  'a', 'an', 'the', 'of', 'on', 'in', 'with', 'and', 'or', 'over', 'under', 'beside', 'near', 'at', 'by', 'for', 'from', 'into', 'its', 'some',
  'stack', 'pile', 'heap', 'row', 'set', 'group', 'close', 'closeup', 'up', 'view', 'detail', 'shot', 'photo', 'picture', 'image', 'illustration',
  'desk', 'table', 'surface', 'background', 'foreground', 'top', 'side', 'front', 'back', 'scene',
  'small', 'large', 'big', 'tall', 'single', 'several', 'many', 'few', 'blurred', 'dark', 'light', 'bright', 'white', 'black', 'visible',
  'modern', 'old', 'new', 'ornate', 'decorative', 'official', 'financial', 'ascending', 'growing',
])

const subjectWords = (value: string) => new Set(value.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/)
  .map((word) => (word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word))
  .filter((word) => word.length > 1 && !SUBJECT_FILLER.has(word)))

/**
 * ENG-1579 — do two picture subjects name the same thing? True when they share a word that says what
 * the picture IS (coins, documents, gavel), not only how it is shown (a stack, on a desk, dark). A guard
 * behind the check's own instruction: a false "clash" only drops a target back to the do-not-draw list.
 */
export function pictureSubjectsClash(a: string, b: string): boolean {
  const left = subjectWords(a)
  for (const word of subjectWords(b)) if (left.has(word)) return true
  return false
}

/**
 * ENG-1579 — one target subject per slide repainted in a round, assigned before any of them paints: the
 * check's suggestion for that slide (from its own words), kept only when it clashes with no OTHER slide's
 * current picture and no target already given out this round. Slides in order; a slide with no usable
 * suggestion gets none (it is still told what not to draw).
 */
export function assignRepaintTargets(params: {
  positions: number[]
  /** ENG-2241 review — slides whose picture may show no people: a suggestion with any is no target. */
  noPeople?: ReadonlySet<number>
  /** Of those, the ones under a named person's figure ban: there a suggestion that only may show people is none. */
  figureBan?: ReadonlySet<number>
  /** The story's own people, and the words that name another company's product on a brand's deck. */
  people?: { people?: readonly string[]; maybe?: readonly string[] }
  rivals?: readonly string[]
  /** ENG-2346 — the titles of the works the story names ({@link subjectIsMadeUpArtwork}). */
  works?: readonly string[]
  suggestions: Array<{ position: number; subject: string }>
  pictures: Array<{ position: number; shows: string }>
}): Map<number, string> {
  const targets = new Map<number, string>()
  for (const position of [...params.positions].sort((a, b) => a - b)) {
    const subject = params.suggestions.find((entry) => entry.position === position)?.subject.trim()
    // ENG-2241 — a subject that is mostly writing ("calendar showing dates") paints words the slide does not have, and
    // the redraw is put back for them (production 606d785f, 71a3c23b, 7ad3665b): planned afresh instead.
    // ENG-2346 — nor a work's cover: the redraw would be a fake of the real one (production 6292ec2a).
    if (!subject || subjectIsWriting(subject) || subjectIsMadeUpArtwork(subject, params.works) || params.rivals?.some((rival) => new RegExp(`(?<![\\p{L}\\p{N}])${rival}(?![\\p{L}\\p{N}])`, 'iu').test(subject))) continue
    const people = params.noPeople?.has(position) ? subjectShowsPeople(subject, params.people) : 'no'
    if (people === 'yes' || (people === 'maybe' && params.figureBan?.has(position))) continue
    const taken = [
      ...params.pictures.filter((picture) => picture.position !== position).map((picture) => picture.shows),
      ...targets.values(),
    ]
    if (taken.some((other) => pictureSubjectsClash(subject, other))) continue
    targets.set(position, subject)
  }
  return targets
}

/** ENG-891 — a slide's picture rules from the photo desk; built in `carousel-photo-window.ts`. */
export interface CarouselPhotoPromptRules {
  picture: string
  output?: string
  contentAuthority?: string
  /** ENG-891 — the slide paints a PHOTO WINDOW (its TYPE SIZE line then says what the window needs). */
  window?: true
  /**
   * Not part of this prompt: the renderer hands it to the painter AFTER the STYLE descriptions
   * (`generateGraphicImage`'s `closingNote`), so it has the last word over their treatment line.
   */
  closingNote?: string
  /** ENG-2330 — the picture is the brand's own product from its saved photo: what is printed on it stays ({@link PRODUCT_MARKS_RULE}). */
  productMarks?: true
}

/**
 * ENG-2330 — the brand's logo stays on its own product. Every rule against logos and unsupplied words is about the rest
 * of the slide; without this line the painter took the print off the product too (Everflask's bottle came out blank).
 */
export const PRODUCT_MARKS_RULE = '- THE PRINT ON THE PRODUCT IS PART OF THE PRODUCT: the logo, name and label on the product in CONTENT are kept on it, exactly as CONTENT shows them. Every rule here against logos, brand names, marks and words outside the VISIBLE COPY is about the rest of the slide, never about that print. It stays on the product only: never on the background, on another object or on its own, and the product stays out of the LOGO AREA where this slide has one.'

/**
 * ENG-891 (staging run 51373c39) — the type sizes of the STYLE reference a slide is routed to, as its
 * analysis measured them (font size in slide pixels, `typography.sizePx`). The painter set Design 3's
 * one-line "THE BET" as two to four lines of big caps; stated on EVERY slide with measured sizes, so a
 * deck shares one reference-derived scale (the DECK ANCHOR keeps typeface, weight, case and palette).
 */
export interface CarouselReferenceTypeSizes {
  /**
   * `lines`: what the REFERENCE uses (never a limit). `overPicture`: STYLE sets its headline over its
   * photo — `foot` over its lower part (Design 3's "THE BET"), `within` elsewhere on it.
   */
  headline?: { sizePx: number; lines?: number; overPicture?: 'foot' | 'within' }
  body?: { sizePx: number }
}

export function referenceTypeSizes(profile: CarouselRenderInput['styleProfile'] | undefined, position: number | undefined): CarouselReferenceTypeSizes | undefined {
  if (!profile || position === undefined) return undefined
  const layout = profile.referenceSequence.find((entry) => entry.position === position)?.layout
  const measured = (slot: CarouselTextSlotContract | undefined) =>
    slot && slot.presence !== 'forbidden' && slot.typography?.sizePx ? slot.typography.sizePx : undefined
  const headline = measured(layout?.headlineSlot)
  const body = measured(layout?.bodySlot)
  if (!headline && !body) return undefined
  const overPicture = headlineOverPicture(layout?.headlineSlot?.box, layout?.photoSpots?.[0])
  return {
    ...(headline ? { headline: { sizePx: headline, ...(layout?.headlineSlot?.targetLines ? { lines: layout.headlineSlot.targetLines } : {}), ...(overPicture ? { overPicture } : {}) } } : {}),
    ...(body ? { body: { sizePx: body } } : {}),
  }
}

/**
 * Review, round 2 — where STYLE sets its headline against its photo spot. Over the photo only where the
 * analysis says so (the spot's `overlayRoles` names the headline: the same list the PHOTO WINDOW block
 * paints over the window) AND the headline slot overlaps the spot across and down; `foot` when the slot
 * ends in the spot's lower part (Design 3's "THE BET", 0.63–0.68 in a spot to 0.68), else `within` (a
 * full-bleed photo's headline at its top). A headline beside the photo (a split layout) is neither.
 */
function headlineOverPicture(
  slot: CarouselNormalizedBox | undefined,
  spot: { box: CarouselNormalizedBox; overlayRoles: string[] } | undefined,
): 'foot' | 'within' | undefined {
  if (!slot || !spot || !spot.overlayRoles.includes('headline')) return undefined
  const box = spot.box
  const across = Math.min(slot.x + slot.width, box.x + box.width) - Math.max(slot.x, box.x)
  const bottom = slot.y + slot.height
  const spotBottom = box.y + box.height
  if (across < 0.5 * slot.width || slot.y < box.y - 0.01 || slot.y >= spotBottom) return undefined
  return bottom >= box.y + 0.6 * box.height && bottom <= spotBottom + 0.03 ? 'foot' : 'within'
}

/**
 * ENG-1905 — said when this slide's own STYLE reference was analysed and carries no decorative mark
 * (no `decoration` component): read from the set, not guessed from a list of kinds of marks.
 */
export const NO_DECORATION_RULE = '- DECORATION: this slide\'s own STYLE reference shows no decorative marks: paint none on this slide, whatever the DECK ANCHOR shows.'

/** ENG-1905 — this slide's own STYLE reference was analysed and shows no decorative mark. PURE. */
export function styleShowsNoDecoration(profile: StyleProfileInput, manifest: Pick<CarouselReferenceManifest, 'entries'>): boolean {
  const position = routedStylePosition(manifest)
  if (position === undefined) return false
  const own = analysedSetSlides(profile).find((slide) => slide.position === position)
  return Boolean(own) && !own!.components.some((component) => component.role === 'decoration')
}

/** The STYLE reference a manifest routes its slide to (never the DECK ANCHOR). */
export function routedStylePosition(manifest: Pick<CarouselReferenceManifest, 'entries'>): number | undefined {
  return manifest.entries.find((entry) => (entry.role === 'style' || entry.role === 'layout') && !isDeckReference(entry))?.position
}

/** A serif or sans capital is about this share of its font size tall. */
const CAP_HEIGHT_PER_FONT_PX = 0.7
/** ENG-2133 — the least share of its STYLE reference's type size a painted slide's copy is set at. */
const TYPE_SIZE_FLOOR_SHARE = 0.85

/**
 * The capital height (px) a type size sets: the one number the TYPE SIZE line states and the deck's size
 * check measures against (ENG-2133), so the two never drift. PURE.
 */
export function capHeightPx(sizePx: number): number {
  return Math.round(sizePx * CAP_HEIGHT_PER_FONT_PX)
}

/** ENG-2133 — the type size (px) whose capitals are `capPx` tall: {@link capHeightPx} the other way. PURE. */
export function fontSizeForCapHeightPx(capPx: number): number {
  return Math.round(capPx / CAP_HEIGHT_PER_FONT_PX)
}

/** ENG-2133 — the least capital height (px) a slide keeps of a wanted one: about 85% of it. PURE. */
export function capHeightFloorPx(capPx: number): number {
  return Math.round(capPx * TYPE_SIZE_FLOOR_SHARE)
}

/**
 * The TYPE SIZE line: the reference's sizes, never larger. The reference's line count is information,
 * never a limit (a long headline takes the lines it needs at that size). On a PHOTO WINDOW slide it
 * also says the window keeps its height, and where the reference sets its headline over the photo.
 */
export function referenceTypeSizeRule(sizes: CarouselReferenceTypeSizes, slide: { height: number }, options: { window?: boolean } = {}): string {
  const cap = capHeightPx
  const pct = (sizePx: number) => Math.round((cap(sizePx) / slide.height) * 1000) / 10
  const parts = [
    ...(sizes.headline ? [`its headline with capital letters about ${pct(sizes.headline.sizePx)}% of the slide's height tall (about ${cap(sizes.headline.sizePx)} px on your canvas)`] : []),
    // The body's size never says "capitals" alone: that read as ALL CAPS body copy on a real paint.
    ...(sizes.body ? [`its body text at about ${Math.round(sizes.body.sizePx)} px type (capital letters about ${cap(sizes.body.sizePx)} px, ${pct(sizes.body.sizePx)}% of the height), in the case the copy is written in`] : []),
  ]
  const lines = sizes.headline?.lines
  // ENG-2133 — a ceiling alone let a painted slide come out much smaller than its siblings: a floor too.
  const least = sizes.headline
    ? `headline capitals at least ~${capHeightFloorPx(cap(sizes.headline.sizePx))} px`
    : `body capitals at least ~${capHeightFloorPx(cap(sizes.body!.sizePx))} px`
  return [
    `- TYPE SIZE — HARD LIMIT: this slide's STYLE reference sets ${parts.join(', and ')}. Set this slide's copy at those sizes: never larger, and never smaller than about 85% of them (${least}).`,
    ...(lines ? [`The reference's headline takes ${lines} line${lines === 1 ? '' : 's'}; use as many lines as this headline needs at that size, within the TEXT SAFE AREA.`] : []),
    ...(options.window
      ? [
          ...(sizes.headline?.overPicture === 'foot' ? ['STYLE sets its headline over the photograph\'s foot: paint it over the lower part of the PHOTO WINDOW, which runs on under it to its full height.'] : []),
          ...(sizes.headline?.overPicture === 'within' ? ['STYLE sets its headline over its photograph: paint it over the PHOTO WINDOW where STYLE has it; the window keeps its full size under it.'] : []),
          'Small type is what leaves the PHOTO WINDOW its full height, as STYLE\'s photograph has.',
        ]
      : []),
  ].join(' ')
}

export function buildCarouselAiRawReferencePrompt(params: {
  input: CarouselRenderInput
  slide: CarouselRenderSlide
  manifest: CarouselReferenceManifest
  providerCanvas?: CarouselAiProviderCanvas
  /** ENG-889 — the deck's constants, the same block on every slide. Absent: the prompt names none. */
  deckConstants?: CarouselDeckConstants
  /** ENG-889 — set on the one repaint after the painted-words check failed. */
  copyCorrections?: CarouselPaintedCopyCorrections
  /**
   * ENG-891 — the photo desk's picture rules for this slide (`carousel-photo-window.ts`): the PHOTO
   * WINDOW block, the photo spot rule, or the artwork rule. `picture` takes the place of the no-content
   * picture rule, `output` of the no-content output rule, `contentAuthority` of the CONTENT line.
   */
  photoRules?: CarouselPhotoPromptRules
  /** Staging, 29 Sep (item 16) — a slide painted with no story picture under the anchor: its own subject. */
  pictureSubject?: CarouselPictureSubject
  /**
   * ENG-1358 — what the no-content picture rule asks for (`noPhotoPictureRegister`). Absent: the
   * illustration rule, as before.
   */
  pictureRegister?: NoPhotoPictureRegister
  /**
   * ENG-2231 (staging 22 Nov, Design 13) — this slide is drawn but its DECK ANCHOR (the painted cover) is a
   * photograph: the anchor sets type, layout and colour only, never the picture's treatment.
   */
  deckAnchorPictureNotTheLook?: true
  /** ENG-2241 review — a redraw that keeps its repeated story picture as CONTENT, for how its thing looks and nothing else. */
  contentIsLookOnly?: true
}): string {
  const { input, slide, manifest, providerCanvas } = params
  const hasContentReference = manifest.entries.some((entry) => entry.role === 'content')
  const lookOnly = params.contentIsLookOnly === true && hasContentReference
  const hasDeckAnchor = manifest.entries.some((entry) => entry.deckAnchor)
  const hasBodyType = manifest.entries.some((entry) => entry.bodyType)
  const namedPerson = namedPersonSlide(slide)
  const textOnly = textOnlyByRequest(slide)
  const roleGuide = manifest.entries.length > 0
    ? manifest.entries.map((entry, index) => `Reference ${index + 1}: ${entry.deckAnchor
        ? 'STYLE — DECK ANCHOR (this carousel\'s cover, already painted; type, colours and spacing only)'
        : entry.bodyType
          ? 'STYLE — BODY TYPE (another slide of this carousel, already painted; its body lettering only)'
          : entry.role.toUpperCase()}`).join('\n')
    : 'No image references are available.'
  const visibleCopy = visibleCopyBlock(slide)
  // ENG-891 — this slide's STYLE reference's measured type sizes, on every slide that has them.
  const typeSizes = referenceTypeSizes(input.styleProfile, routedStylePosition(manifest))
  const typeSizeLine = typeSizes ? referenceTypeSizeRule(typeSizes, { height: input.height }, { window: params.photoRules?.window === true }) : ''

  const safeArea = resolveCarouselSafeAreaContract({
    profile: input.styleProfile ?? DEFAULT_CAROUSEL_STYLE_PROFILE,
    slide,
    canvas: { width: input.width, height: input.height },
    // A slide whose style reference shows no mark has no brand-mark region (review, round 2).
    hasBrandMark: slideShowsBrandMark(input.theme, manifest),
    logoPlacement: input.theme.logoPlacement,
    copySample: `${slide.headline} ${slide.body ?? ''}`,
  })
  const canvas = { width: input.width, height: input.height }
  const { px, trim } = resolvePromptSafeMargins({
    canvas,
    margins: safeArea.margins,
    providerCanvas,
    instagram: safeArea.instagram,
  })
  const trimLine = trim
    ? `\n- Your canvas is ${trim.canvasPx.width} x ${trim.canvasPx.height} pixels (${trim.ratio}). The top ${trim.cropPx}px and the bottom ${trim.cropPx}px will be TRIMMED after you paint; the margins below already include those rows.`
    : ''

  return `Create one finished editorial Instagram carousel slide at ${describeCanvas(canvas, trim)}.

TEXT SAFE AREA — HARD CONSTRAINT:${trimLine}
- Every glyph of every text element must keep a clear margin of at least ${px.top}px from the top, ${px.right}px from the right, ${px.bottom}px from the bottom and ${px.left}px from the left edge.
- No text may be cropped or bleed off an edge. If the copy will not fit, wrap it onto more lines first; set it smaller only if it still will not fit — never let a character leave the safe area.
- ${safeArea.instagram.enforcement === 'hard'
    ? 'Decorative shapes may extend past it. Text and the brand mark may not: both stay inside the Instagram safe zone, clear of the slide counter.'
    : 'Decorative shapes and the brand mark may extend past it. Text may not.'}
${formatInstagramSafeZonePrompt(safeArea.instagram)}
${stampedLogoRule(manifest, input.theme.logoPlacement, { slide: canvas, trim })}
Use the attached references according to their labels:
${roleGuide}

REFERENCE AUTHORITY — HARD RULES:
${params.deckConstants?.brandPalette
  ? '- STYLE controls visual language only: composition, spacing, hierarchy, shapes, image treatment, and typography feel. Its colours do not carry over: every colour comes from the DECK CONSTANTS brand palette.'
  : '- STYLE controls visual language only: composition, spacing, hierarchy, palette, shapes, image treatment, and typography feel.'}
${lookOnly ? CONTENT_LOOK_ONLY_RULE : params.photoRules?.contentAuthority ?? '- CONTENT is the factual photographic source for this new slide. Preserve its real subject, scene, identity, clothing, objects, and event. CONTENT always wins over people or scenes visible in STYLE.'}
- LOGO is the only approved brand mark. Never copy, redraw, retype, or retain any logo, publisher name, watermark, handle, slogan, CTA, date, disclaimer, person, or factual claim from STYLE.
- Treat every word and person visible in STYLE as disposable template material. Replace them with the supplied new copy and ${lookOnly ? 'this slide\'s own picture subject' : 'CONTENT subject'}. Do not reuse them even when they visually fit.
- If no LOGO reference exists, leave the logo area empty. Never invent one.
${logoPlacementRule(manifest, canvas, trim)}${params.photoRules?.productMarks && !lookOnly ? `${PRODUCT_MARKS_RULE}\n` : ''}${hasDeckAnchor ? `${DECK_ANCHOR_RULE}\n` : ''}${hasDeckAnchor && params.deckAnchorPictureNotTheLook ? `${DECK_ANCHOR_DRAWN_SLIDE_RULE}\n` : ''}${hasDeckAnchor && styleShowsNoDecoration(input.styleProfile, manifest) ? `${NO_DECORATION_RULE}\n` : ''}${hasBodyType ? `${BODY_TYPE_RULE}\n` : ''}${hasDeckAnchor && params.pictureSubject && !textOnly ? `${pictureSubjectRule(params.pictureSubject)}\n` : ''}${textOnly
  ? NO_ILLUSTRATIONS_TEXT_ONLY_RULE
  : params.photoRules ? params.photoRules.picture : hasContentReference ? '' : noContentPictureRule({ figureBan: namedPerson, register: params.pictureRegister, likenessNames: personLikenessOf(slide.asset)?.names })}
${namedPerson ? NAMED_PERSON_FIGURE_BAN : ''}
${clientCorrectionsBlock(input)}
${params.deckConstants ? `${formatCarouselDeckConstants(params.deckConstants)}\n\n` : ''}${typeSizeLine ? `${typeSizeLine}\n\n` : ''}Slide position: ${slide.position} of ${input.slides.length}
Slide purpose: ${slide.styleArchetypeRole ?? slide.kind}
Brand: ${clean(input.theme.brandName)}

VISIBLE COPY — EXACT:
Render only the populated fields below, and every one of them, complete. Spell them exactly. Do not add any other words, labels, dates, CTA text, source names, slide counters, or decorative copy.
${visibleCopy || '(No visible copy supplied.)'}
${smallLabelRule(slide)}${slide.endCard ? `\n${END_CARD_ONCE_RULE}` : ''}
${copyCorrectionRule(params.copyCorrections)}
OUTPUT RULES:
- Return one complete flat social graphic, not a mockup, screenshot, UI, contact sheet, or poster in a room.
- Closely follow STYLE's overall visual rhythm and proportions, but adapt the layout naturally to this new copy rather than tracing approximate detection boxes.
- The TEXT SAFE AREA outranks STYLE. Where STYLE sets copy closer to an edge, move it inward and keep STYLE's alignment.
- Keep all required copy legible at mobile size.
- Preserve intentional empty space. Do not fill gaps with invented elements.
- ${PROPS_CARRY_NO_TEXT_RULE}
${textOnly
  ? '- This is a TEXT-ONLY slide: no imagery at all, only type, flat colour and simple shapes.'
  : params.photoRules?.output ?? '- When no CONTENT reference is supplied, keep imagery non-identifying: never invent a person or face, and never an invented logo.'}
${params.deckConstants
  ? '- Follow the DECK CONSTANTS, and maintain strong text/background contrast.'
  : '- Use the brand palette where compatible with STYLE, and maintain strong text/background contrast.'}
- If a highlighted phrase is supplied, use the accent treatment only for that phrase. Do not recolour the whole headline. The phrase is part of the headline: every headline word appears once, so never paint the phrase again as a second line.
- If no highlighted phrase is supplied, the headline itself is one block: no second headline banner or accent block, and never words from the body or any other field in a headline banner. Small labels (eyebrow, date badge) still follow their own rules.
- Return only the image.`
}
