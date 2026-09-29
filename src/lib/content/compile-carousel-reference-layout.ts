import {
  MAX_OBSERVED_RUN_CHARS,
  MAX_OBSERVED_TEXT_CHARS,
  type ReferenceCarouselAnalysis,
} from '@/lib/content/eval/carousel-reference-analysis'
import {
  carouselStyleProfileSchema,
  carouselSlideClassForArchetypeRole,
  ensureRequiredSlotHasRoom,
  observedWordRange,
  MAX_LAYOUT_WARNING_CHARS,
  MAX_LAYOUT_WARNING_COUNT,
  RECOVERED_COVER_HEADLINE_WARNING,
  type CarouselReferenceLayout,
  type CarouselSlideArchetype,
  type CarouselStyleProfile,
  type CarouselTextSlotContract,
} from '@/lib/content/carousel-style-profile'
import { photoSpotsFromAnalysis } from '@/lib/content/carousel-photo-spots'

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

/**
 * ENG-515 — a title set on two lines is ONE headline, not two.
 *
 * Measured on prod 2026-09-02 (Daman Markets). The reference carries "The Illusion of / being
 * busy" — five words on two staggered lines. The vision pass read both lines correctly and named
 * them `headline_part_1` / `headline_part_2`, but `compileLayout` asks `strongest()` for a SINGLE
 * headline component. Part 1 won on a confidence tie, part 2 was discarded, and every content
 * slide compiled a 3-word, one-line headline with no body. The writer produced "Fed Probability"
 * and the whole-slide model drew two words at hero scale.
 *
 * The analyser already has a line-merging rule (`mergeAdjacentOcrParagraphs`) and it could not
 * have helped twice over: it runs only on Tesseract OCR paragraphs, and its thresholds (0.018
 * vertical gap, 0.55 horizontal overlap) reject a STAGGERED title — this one gaps 0.040 and
 * overlaps 0.52. So the join happens here instead, on whatever the analyser produced.
 *
 * Two ways in, deliberately different in strictness:
 *   - The analyser SAID they are parts of one block (`<prefix>_part_N`). That is the strongest
 *     evidence available, so geometry only has to be sane — three line-heights.
 *   - No such claim: geometry alone has to carry it, so the gap is one and a half line-heights and
 *     the two parts must be set at a comparable size. A title and a small kicker two-thirds down
 *     the slide are two blocks, and merging them would invent a headline the reference never had.
 */
const STACKABLE_TEXT_ROLES: ReadonlySet<AnalysedComponent['role']> = new Set(['headline', 'body'])

/** `headline_part_2` → `headline`; undefined for an id that is not a numbered part. */
function stackedPartPrefix(componentId: string | undefined): string | undefined {
  return /^([a-z][a-z0-9_]*?)_part_\d+$/.exec(componentId ?? '')?.[1]
}

function unionBox(
  a: AnalysedComponent['box'],
  b: AnalysedComponent['box'],
): AnalysedComponent['box'] {
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  }
}

function horizontalOverlap(a: AnalysedComponent['box'], b: AnalysedComponent['box']): number {
  return Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
}

/** The height of ONE line of a block, from the part that opened it — never from the grown union. */
function lineHeightOf(component: AnalysedComponent): number {
  return component.box.height / Math.max(1, component.lineCount ?? 1)
}

/**
 * A block being accumulated. `unitLineHeight` and `blockId` are held OUTSIDE the component on
 * purpose: re-deriving either from the merged component is how the rule loosens itself.
 *
 * - The union box grows to span the inter-line gaps, so `box.height / lineCount` gets larger with
 *   every join and each successive comparison would tolerate a wider gap than the last.
 * - Renaming the component to its prefix on the first join erases the `_part_N` declaration, so a
 *   title on three declared lines would be judged by the STRICTER geometry rule from the second
 *   join onwards and lose its third line — the very defect this merge exists to repair.
 */
type OpenTextBlock = {
  component: AnalysedComponent
  unitLineHeight: number
  blockId: string | undefined
  joined: boolean
  /** False once any joined part arrived without a `wordCount`; the sum is then not a word count. */
  wordCountKnown: boolean
}

function continuesTextBlock(open: OpenTextBlock, next: AnalysedComponent): boolean {
  const previous = open.component
  if (previous.role !== next.role) return false
  if (!STACKABLE_TEXT_ROLES.has(previous.role)) return false
  if (horizontalOverlap(previous.box, next.box) <= 0) return false

  // A line we do not trust must not join a line we do. The merge takes the WEAKER confidence, so
  // absorbing a faint second line can drop the block under `TEXT_CONFIDENCE` and `strongest()`
  // then returns nothing at all — the slide loses its headline contract entirely, which is worse
  // than the narrow budget this merge exists to widen.
  if (next.evidence.confidence < TEXT_CONFIDENCE) return false

  const declaredSameBlock = open.blockId != null && open.blockId === stackedPartPrefix(next.componentId)

  const gap = next.box.y - (previous.box.y + previous.box.height)
  // Two DETECTIONS of the same text (a vision pass and an OCR pass reconciling, or a nested
  // emphasis run) overlap rather than stack. `mergeAdjacentOcrParagraphs` guards this with
  // `verticalGap >= -0.006`; without a lower bound here any negative gap passed and the block
  // doubled its own word and line count from text that appears once in the reference.
  if (gap < -open.unitLineHeight * 0.5) return false
  if (gap > open.unitLineHeight * (declaredSameBlock ? 3 : 1.5)) return false
  if (declaredSameBlock) return true

  const previousSize = previous.typography?.sizePx
  const nextSize = next.typography?.sizePx
  if (previousSize != null && nextSize != null) {
    const larger = Math.max(previousSize, nextSize)
    if (Math.abs(previousSize - nextSize) > larger * 0.25) return false
  }
  return true
}

/**
 * Fold stacked parts of one text block into a single component, top to bottom.
 *
 * Returns copies — the caller's analysis is never mutated — and the number of joins made, so the
 * slide can record what happened rather than silently reporting different geometry than it read.
 */
function mergeStackedTextComponents(
  components: AnalysedComponent[],
): { components: AnalysedComponent[]; merges: number } {
  const ordered = [...components].sort((left, right) => left.box.y - right.box.y || left.box.x - right.box.x)
  const taken = new Set(ordered.map((component) => component.componentId).filter(Boolean) as string[])
  const blocks: OpenTextBlock[] = []
  let merges = 0
  for (const component of ordered) {
    const open = blocks.at(-1)
    if (!open || !continuesTextBlock(open, component)) {
      blocks.push({
        component: { ...component },
        unitLineHeight: lineHeightOf(component),
        blockId: stackedPartPrefix(component.componentId),
        joined: false,
        wordCountKnown: component.wordCount != null,
      })
      continue
    }
    merges += 1
    const previous = open.component
    // A part with no `wordCount` is an UNKNOWN count, not zero. Summing it as zero produced a
    // budget narrower than either half on its own — `min 1 / max 2` for a five-word title — which
    // is the same hero-scale symptom, reached through a different door.
    if (component.wordCount == null) open.wordCountKnown = false
    // The size the block is SET at comes from the part that opened it. `overrideSlot` infers it
    // from `box.height / lineCount`, and the union box spans the inter-line gaps, so leaving it to
    // be inferred later typeset the slot ~48% too large.
    if (!previous.typography && !open.joined) {
      previous.typography = {
        family: 'sans',
        sizePx: Math.max(16, Math.min(96, Math.round((open.unitLineHeight * 1350) / 1.32))),
        weight: previous.role === 'headline' ? 700 : 400,
        lineHeight: 1.32,
        letterSpacingEm: 0,
      }
    }
    open.joined = true
    previous.box = unionBox(previous.box, component.box)
    // Capped at the analysis schema's own limits: an over-cap merge failed the whole profile's parse.
    previous.lineCount = Math.min(MAX_ANALYSED_LINES, (previous.lineCount ?? 1) + (component.lineCount ?? 1))
    previous.wordCount = Math.min(MAX_ANALYSED_WORDS, (previous.wordCount ?? 0) + (component.wordCount ?? 0))
    const text = [previous.text, component.text].filter(Boolean).join(' ').trim()
    if (text) previous.text = text.slice(0, MAX_OBSERVED_TEXT_CHARS)
    // The join is only as trustworthy as its weaker half.
    previous.evidence = {
      ...previous.evidence,
      confidence: Math.min(previous.evidence.confidence, component.evidence.confidence),
    }
  }
  return {
    components: blocks.map((block) => {
      if (!block.joined) return block.component
      // An unknown total must READ as unknown; `overrideSlot` skips the observed budget without it.
      if (!block.wordCountKnown) delete block.component.wordCount
      // Rename LAST, and only to an id no other component on this slide already answers to — two
      // components called `headline` make `evidenceComponentIds` and every `targetComponentId`
      // relation ambiguous.
      if (block.blockId && !taken.has(block.blockId)) {
        taken.add(block.blockId)
        block.component.componentId = block.blockId
      }
      return block.component
    }),
    merges,
  }
}

/** Apply {@link mergeStackedTextComponents} to every analysed slide, recording each join. */
function withStackedTextMerged(analysis: ReferenceCarouselAnalysis): ReferenceCarouselAnalysis {
  return {
    ...analysis,
    slides: analysis.slides.map((slide) => {
      if (slide.status !== 'analysed') return slide
      const { components, merges } = mergeStackedTextComponents(slide.components)
      if (merges === 0) return slide
      return {
        ...slide,
        components,
        warnings: [...slide.warnings, `stacked_text_parts_merged:${merges}`],
      }
    }),
  }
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
  // `observedWords` is capped at 160 by the schema, and the same parse that rejects an over-budget
  // slot rejects an over-cap observation — clamp it for the same reason.
  const observedWords = component.wordCount && component.wordCount > 0
    ? Math.min(160, component.wordCount)
    : undefined
  // ENG-762 — the sample's word count is a TARGET the writer aims at, never the range. This used
  // to write `minWords = observed − 1, maxWords = observed`: a byline made the cover's bottom slot
  // 2–3 words, a 28-word paragraph a 27–28 window, and no writer or rewriter can hit a one-word
  // window, so the deck shipped "Najib got it." where the story should be (staging 43e7c6f8). The
  // archetype's range stays the range; the measured text box (`applyCarouselCopyBudget`) stays the
  // ceiling. Legacy profiles that carry the old window are widened on read
  // (`widenObservedWordWindow`).
  return {
    ...base,
    presence: 'required',
    box: component.box,
    align: component.align ?? base.align,
    targetLines: Math.max(base.minLines, Math.min(base.maxLines, lineCount)),
    ...(observedWords != null ? { observedWords } : {}),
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

/** The analysis schema's caps on a component's counts (`referenceComponentSchema`). */
const MAX_ANALYSED_LINES = 20
const MAX_ANALYSED_WORDS = 160

/**
 * A text slot's lines in the order the schema demands (min ≤ target ≤ max). Every producer above
 * is meant to write them so; this is the net at the one parse every compiled profile goes through,
 * so a reading no producer anticipated degrades one slot's line target instead of failing the whole
 * profile, and with it every carousel render in the workspace (staging 7bd4c0d9).
 */
function slotLinesInRange<T extends { minLines: number; targetLines: number; maxLines: number }>(slot: T): T {
  const maxLines = Math.max(slot.minLines, slot.maxLines)
  const targetLines = Math.max(slot.minLines, Math.min(maxLines, slot.targetLines))
  return maxLines === slot.maxLines && targetLines === slot.targetLines ? slot : { ...slot, maxLines, targetLines }
}

function withSlotLinesInRange<E extends { layout?: CarouselReferenceLayout }>(entry: E): E {
  const layout = entry.layout
  if (!layout) return entry
  return {
    ...entry,
    layout: {
      ...layout,
      ...(layout.headlineSlot ? { headlineSlot: slotLinesInRange(layout.headlineSlot) } : {}),
      ...(layout.bodySlot ? { bodySlot: slotLinesInRange(layout.bodySlot) } : {}),
      ...(layout.secondaryBodySlot ? { secondaryBodySlot: slotLinesInRange(layout.secondaryBodySlot) } : {}),
    },
  }
}

/** ENG-762 — see the call in `compileLayout`. Shared with the backfill for stored profiles. */
function secondaryBodySlotFor(
  archetype: CarouselSlideArchetype,
  slide: ReferenceCarouselAnalysis['slides'][number],
  headline: AnalysedComponent | undefined,
  body: AnalysedComponent | undefined,
): CarouselTextSlotContract | undefined {
  const secondary = strongestMatching(
    slide.components,
    (component) =>
      (component.role === 'body' || component.role === 'headline') &&
      component !== headline &&
      component !== body &&
      component.evidence.confidence >= TEXT_CONFIDENCE &&
      (component.wordCount ?? 0) >= 2,
  )
  const override = secondary ? overrideSlot(archetype.slots.body, secondary, 'sans') : undefined
  if (!override || !secondary) return undefined
  // The block's measured line count bounds it: three rows in the cover's one-line title box ran
  // down into the byline (staging 91fd94d6).
  const lines = Math.max(1, Math.min(12, secondary.lineCount ?? override.targetLines))
  // A block read with more lines than the body allows (nine rows against a six-line body) keeps its
  // measured rows: the box and type were measured for them, and a target over the ceiling failed the
  // whole profile's parse (staging 7bd4c0d9). Below the ceiling, the measured count still bounds it.
  const maxLines = Math.max(lines, Math.min(override.maxLines, lines + 1))
  // Its words come from the block itself where the body archetype's range cannot hold it: a body the
  // archetype forbids (0–0 words would drop the title the reference shows), or a block outside the
  // body's range (a one-line title told to write 12–22 words).
  const observed = override.observedWords
  const words = observed != null && (override.maxWords === 0 || observed < override.minWords || observed > override.maxWords)
    ? observedWordRange(observed)
    : {}
  return {
    ...override,
    ...words,
    presence: 'optional' as const,
    targetLines: lines,
    minLines: Math.min(override.minLines, lines),
    maxLines,
  }
}


/**
 * ENG-762 — give a profile compiled before the second slot existed its `secondaryBodySlot`s from
 * the analysis it already stores, without a re-scan (a vision call per reference). Pure and
 * idempotent: a layout that has the slot, a slide with no second block, or a profile with no
 * stored analysis all come back unchanged, so the cached-profile path can call this on every read.
 */
export function attachSecondaryBodySlots(profile: CarouselStyleProfile): CarouselStyleProfile {
  if (!profile.referenceAnalysis) return profile
  const analysis = withStackedTextMerged(profile.referenceAnalysis)
  let changed = false
  const referenceSequence = profile.referenceSequence.map((entry) => {
    if (!entry.layout || entry.layout.secondaryBodySlot) return entry
    const slide = analysis.slides.find((candidate) => candidate.position === entry.position)
    const archetype = profile.slideArchetypes.find((candidate) => candidate.id === entry.archetypeId)
    if (!slide || slide.status !== 'analysed' || !archetype) return entry
    const headline = strongest(slide.components, 'headline', TEXT_CONFIDENCE)
    const body = strongest(slide.components, 'body', TEXT_CONFIDENCE)
    const secondaryBodySlot = secondaryBodySlotFor(archetype, slide, headline, body)
    if (!secondaryBodySlot) return entry
    changed = true
    return { ...entry, layout: { ...entry.layout, secondaryBodySlot } }
  })
  return changed ? { ...profile, referenceSequence } : profile
}

/**
 * The room a reconciled body panel keeps above its body copy, normalised to the slide height: about
 * one line of the body's type, 1.8–4.5%. Shared with the pixel reading of a photo spot, which never
 * runs the photo past it (`withPixelReadPhotoSpots`).
 */
export function bodyPanelPadding(fontSizePx: number | undefined): number {
  return Math.max(0.018, Math.min(0.045, ((fontSizePx ?? 31) / 1350) * 0.95))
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
  const resolvedHeadlineSlot = recoverMissingCoverHeadline
    ? { ...archetype.slots.headline, presence: 'required' as const }
    : resolveAnalysedSlot(
        archetype.slots.headline,
        headline,
        analysisHasText,
        headlineFamily,
      )
  const resolvedBodySlot = resolveAnalysedSlot(archetype.slots.body, body, analysisHasText, 'sans')
  // ENG-847 — a text block the scan read where the archetype forbids that slot inherits the
  // forbidden slot's 0–0 words; never store a required slot nobody can write into.
  const headlineSlot = resolvedHeadlineSlot
    ? ensureRequiredSlotHasRoom(resolvedHeadlineSlot, 'headline', headline?.lineCount)
    : undefined
  const bodySlot = resolvedBodySlot
    ? ensureRequiredSlotHasRoom(resolvedBodySlot, 'body', body?.lineCount)
    : undefined
  // ENG-762 — the strongest text block left over once the headline and the body are chosen: the
  // stat card's label rows inside its panel, the cover's story-title line. A two-slot contract
  // dropped it, so the panel rendered empty with a five-word headline and the cover lost its title
  // (staging 43e7c6f8). It keeps its own box and type; the writer fills it as `secondary_body`.
  const secondaryBodySlot = secondaryBodySlotFor(archetype, slide, headline, body)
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
    const panelY = Math.max(0, bodySlot.box.y - bodyPanelPadding(bodySlot.typography?.sizePx))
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
    warnings.push(RECOVERED_COVER_HEADLINE_WARNING)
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
    // ENG-891 — where the reference shows a photograph (the photo window's place), measured now.
    // Cut at the reconciled solid panel, as mediaBox is above (review, 1 Oct).
    photoSpots: photoSpotsFromAnalysis(slide, backgroundTreatment),
    ...(headlineSlot ? { headlineSlot } : {}),
    ...(headlineSlot
      ? { headlineHighlightMode: headlineSlot.colorSemantics?.emphasisColor ? 'accent_text' as const : 'none' as const }
      : {}),
    ...(bodySlot ? { bodySlot } : {}),
    ...(secondaryBodySlot ? { secondaryBodySlot } : {}),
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
    // ENG-689 — `component.text` may run to MAX_OBSERVED_TEXT_CHARS (the stacked-title merge above
    // joins runs up to that length); an observed run is capped shorter, and the profile parse that
    // follows is a hard `.parse`. Clamp here, at the one producer, or a wordy reference body takes
    // the whole workspace's run down with it.
    observedRuns: component.text
      ? [{ text: component.text.slice(0, MAX_OBSERVED_RUN_CHARS), color: component.typography.color, role: 'base' }]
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
  rawAnalysis: ReferenceCarouselAnalysis,
): CarouselStyleProfile {
  // ENG-515 — join stacked title lines ONCE, here, so the compiled layout, the semantic style
  // system and the stored `referenceAnalysis` cannot disagree about how many headlines a slide has.
  const analysis = withStackedTextMerged(rawAnalysis)
  const referenceSequence = profile.referenceSequence.map((entry) => {
    const slide = analysis.slides.find((candidate) => candidate.position === entry.position)
    let archetype = profile.slideArchetypes.find(
      (candidate) => candidate.id === entry.archetypeId,
    )
    if (!slide || !archetype) return entry
    // A seed set's classes are the operator's own (Cover / Content / Ending picked by hand, or a
    // set's roles — ENG-785); a scraped deck's come from the pixels.
    const targetSlideClass = profile.referenceKind === 'multi_seed_set' || profile.referenceKind === 'reference_set'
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
    referenceSequence: referenceSequence.map(withSlotLinesInRange),
    referenceAnalysis: analysis,
  })
}
