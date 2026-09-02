import { z } from 'zod'

export const CAROUSEL_QA_SNAPSHOT_VERSION = 1 as const

const qaStatusSchema = z.enum(['rendering', 'pass', 'needs_review', 'failed', 'unknown'])
const reasonCodeSchema = z.string().trim().min(1).max(100)
const optionalText = z.string().trim().min(1).max(2_048).optional()

const ADVERSE_ASSET_REASON_CODES = new Set([
  'no_eligible_real_image',
  'no_semantic_image_match',
  'vision_matcher_unavailable',
  'research_source_limit_exhausted',
  'real_image_fetch_failed',
  'rights_review_required',
  'ai_generation_failed',
  'exact_person_photo_unavailable',
  'exact_event_photo_unavailable',
])

const HARD_CAROUSEL_QA_REASON_CODES = new Set([
  // ENG-416: required copy that leaves its safe region is a render defect. Overlapping a detected
  // logo is NOT — the selected reference owns that placement — so it stays a review note.
  'required_copy_outside_safe_area',
  'body_incomplete',
  'headline_required',
  'body_required',
  'headline_forbidden',
  'body_forbidden',
  'headline_overflow',
  'body_overflow',
  'copy_fit_exhausted',
  'required_copy_unrenderable',
  'missing_rendered_slide',
  'render_failed',
])

const fontSnapshotSchema = z.object({
  requestedFamily: optionalText,
  resolvedFamily: optionalText,
  file: optionalText,
  source: optionalText,
  selectionSource: optionalText,
  confidence: z.number().min(0).max(1).nullable().optional(),
  exact: z.boolean().optional(),
  loaded: z.boolean(),
  fallbackReason: optionalText,
})

const slotMetricSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
  lines: z.number().int().min(0),
  overflow: z.boolean(),
})

const normalizedBoxSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
})

/** ENG-416 evidence: what the resolver decided, and what the renderer actually placed. */
const safeAreaSnapshotSchema = z.object({
  status: z.enum(['pass', 'needs_review', 'fail', 'unknown']),
  reasonCodes: z.array(reasonCodeSchema).max(50),
  margins: z.object({
    top: z.number(),
    right: z.number(),
    bottom: z.number(),
    left: z.number(),
  }),
  safeArea: normalizedBoxSchema,
  protectedRegions: z.array(z.object({
    kind: z.string().trim().min(1).max(40),
    box: normalizedBoxSchema,
  })).max(16),
  slots: z.array(z.object({
    name: z.string().trim().min(1).max(40),
    presence: z.string().trim().min(1).max(20),
    box: normalizedBoxSchema,
    requestedBox: normalizedBoxSchema,
    maxLines: z.number().int().min(0),
    maxWords: z.number().int().min(0),
    maxCharacters: z.number().int().min(0),
    minFontSizePx: z.number().min(0),
    language: z.string().trim().min(1).max(20),
    lines: z.number().int().min(0).nullable(),
    fontSizePx: z.number().nullable(),
    truncated: z.boolean(),
    adjustments: z.array(z.string().trim().min(1).max(60)).max(6),
  })).max(8),
})

export const carouselQaSlideSnapshotSchema = z.object({
  position: z.number().int().positive(),
  status: qaStatusSchema,
  reasonCodes: z.array(reasonCodeSchema).max(50),
  rendered: z.boolean(),
  style: z.object({
    archetypeId: optionalText,
    archetypeRole: optionalText,
    referenceArchetype: optionalText,
    paletteSource: optionalText,
  }),
  asset: z.object({
    type: optionalText,
    reasonCode: optionalText,
    /** ENG-476 — medium asked of a generated image (`illustration`). Absent on real photos. */
    imageRegister: z.enum(['illustration']).optional(),
    /** ENG-476 — researched photo pool size when this slide fell back. */
    candidateCount: z.number().int().min(0).nullable().optional(),
    sourceUrl: optionalText,
    candidateId: optionalText,
    matchScore: z.number().nullable().optional(),
    assigned: z.boolean(),
    rendered: z.boolean(),
  }),
  fonts: z.object({
    heading: fontSnapshotSchema,
    body: fontSnapshotSchema,
    bodyBold: fontSnapshotSchema,
    accent: fontSnapshotSchema,
  }),
  safeArea: safeAreaSnapshotSchema.optional(),
  copyFit: z.object({
    status: z.enum(['pass', 'rewrite_failed', 'blocked', 'unknown']),
    reasons: z.array(reasonCodeSchema).max(50),
    rewriteAttempts: z.number().int().min(0),
    fitScale: z.number().nullable(),
    headlineLines: z.number().int().min(0),
    bodyLines: z.number().int().min(0),
    headlineOverflow: z.boolean(),
    bodyOverflow: z.boolean(),
    slots: z.record(z.string(), slotMetricSchema).optional(),
  }),
})

/**
 * ENG-451 — the evidence an AI WHOLE-SLIDE render can honestly give.
 *
 * `carouselQaSlideSnapshotSchema` above describes a slide this codebase LAID OUT: it names the
 * fonts it loaded, the boxes it measured, whether a headline overflowed. The ai_reference renderer
 * does none of that — the model draws the entire slide as one image, so there are no font objects
 * and no text boxes in existence to measure. Forcing it into that shape would mean writing
 * placeholder metrics for measurements nobody took, and this repo has already learned once what
 * that costs: a gate cleared by evidence about a different thing (see
 * `20260813_render_variant_carries_its_own_qa.sql`). So the AI render gets its own shape, holding
 * what it actually knows, and the SUMMARY — the part the gate judges — stays identical.
 *
 * `kind` is required and is what keeps the two apart. Without it a union would accept an html_css
 * slide that had LOST its `fonts`/`copyFit` evidence as a valid AI slide, quietly turning a defect
 * into a pass. An html slide never carries `kind`, so it must still satisfy the full shape.
 */
export const carouselQaAiSlideSnapshotSchema = z.object({
  kind: z.literal('ai_reference'),
  position: z.number().int().positive(),
  status: qaStatusSchema,
  reasonCodes: z.array(reasonCodeSchema).max(50),
  rendered: z.boolean(),
  model: optionalText,
  requestedModel: optionalText,
  referenceMode: optionalText,
  fellBackFrom: z.array(z.string().trim().min(1).max(120)).max(10).optional(),
  error: optionalText,
})

export const carouselQaSummarySchema = z.object({
  status: qaStatusSchema,
  renderedCount: z.number().int().min(0),
  expectedCount: z.number().int().min(0),
  reasonCodes: z.array(reasonCodeSchema).max(50),
  safeSummary: z.string().trim().min(1).max(1_000),
})

const carouselQaSnapshotHeadSchema = carouselQaSummarySchema.extend({
  version: z.literal(CAROUSEL_QA_SNAPSHOT_VERSION),
  generatedAt: z.string().datetime({ offset: true }),
  runId: z.string().trim().min(1).max(500),
  contentOutputId: z.string().trim().min(1).max(500),
  paletteStatus: z.enum(['pass', 'degraded', 'unknown']),
})

/** What each BUILDER writes — one renderer, one slide shape, checked strictly at write time. */
export const carouselQaLaidOutSnapshotSchema = carouselQaSnapshotHeadSchema.extend({
  slides: z.array(carouselQaSlideSnapshotSchema).max(30),
})
export const carouselQaAiSnapshotSchema = carouselQaSnapshotHeadSchema.extend({
  slides: z.array(carouselQaAiSlideSnapshotSchema).max(30),
})

/**
 * What the READER accepts: either renderer's evidence. The summary fields — the only part
 * `carouselQaHasHardBlocker` judges — are identical in both, so the gate's rules do not vary by
 * renderer; only the per-slide detail an operator can be shown does.
 */
export const carouselQaSnapshotSchema = carouselQaSnapshotHeadSchema.extend({
  slides: z.array(z.union([carouselQaSlideSnapshotSchema, carouselQaAiSlideSnapshotSchema])).max(30),
})

export type CarouselQaStatus = z.infer<typeof qaStatusSchema>
export type CarouselQaSummary = z.infer<typeof carouselQaSummarySchema>
export type CarouselQaSnapshot = z.infer<typeof carouselQaSnapshotSchema>
export type CarouselQaLaidOutSnapshot = z.infer<typeof carouselQaLaidOutSnapshotSchema>
export type CarouselQaAiSnapshot = z.infer<typeof carouselQaAiSnapshotSchema>
/** A slide this codebase laid out itself, so it can report fonts, boxes and copy fit. */
export type CarouselQaLaidOutSlide = z.infer<typeof carouselQaSlideSnapshotSchema>
/** A slide an image model drew whole; there are no fonts or text boxes to report. */
export type CarouselQaAiSlide = z.infer<typeof carouselQaAiSlideSnapshotSchema>
export type CarouselQaSlide = CarouselQaSnapshot['slides'][number]

/**
 * Narrow a slide to the laid-out shape before reading `fonts`, `copyFit`, `style` or `asset`.
 * An ai_reference slide has none of those, and the guard is what stops a reader inventing them.
 */
export function isLaidOutCarouselQaSlide(slide: CarouselQaSlide): slide is CarouselQaLaidOutSlide {
  return !('kind' in slide)
}

type BuildCarouselQaSnapshotInput = Readonly<{
  runId: string
  contentOutputId: string
  phase: 'rendering' | 'complete' | 'failed'
  expectedSlideCount: number
  imageUrls: readonly string[]
  renderMetadata: Record<string, unknown>
}>

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(record) : []
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function number(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function boolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined
}

function boundedReasonCodes(values: Iterable<unknown>): string[] {
  return Array.from(new Set(Array.from(values)
    .map(text)
    .filter((value): value is string => Boolean(value))
    .map((value) => value.slice(0, 100))))
    .slice(0, 50)
}

function fontSnapshot(input: {
  requestedFamily?: unknown
  provenance?: unknown
  loaded?: unknown
}): z.infer<typeof fontSnapshotSchema> {
  const provenance = record(input.provenance)
  return {
    requestedFamily: text(input.requestedFamily),
    resolvedFamily: text(provenance.family),
    file: text(provenance.file),
    source: text(provenance.source),
    selectionSource: text(provenance.selectionSource),
    confidence: number(provenance.confidence) ?? null,
    exact: boolean(provenance.exact),
    loaded: boolean(input.loaded) ?? false,
    fallbackReason: text(provenance.fallbackReason),
  }
}

function normalizedBox(value: unknown): { x: number; y: number; width: number; height: number } {
  const box = record(value)
  return {
    x: number(box.x) ?? 0,
    y: number(box.y) ?? 0,
    width: number(box.width) ?? 0,
    height: number(box.height) ?? 0,
  }
}

/**
 * ENG-416 evidence read off `layout_metrics[].safeArea`. Absent for legacy renders and for the
 * AI whole-slide path before its own OCR verification lands — the snapshot stays valid either way.
 */
function safeAreaSnapshot(
  metric: Record<string, unknown>,
): z.infer<typeof safeAreaSnapshotSchema> | undefined {
  const audit = record(metric.safeArea)
  if (!audit.slots && !audit.safeArea) return undefined
  const margins = record(audit.margins)
  const status = audit.status === 'pass' || audit.status === 'needs_review' || audit.status === 'fail'
    ? audit.status
    : 'unknown'
  const parsed = safeAreaSnapshotSchema.safeParse({
    status,
    reasonCodes: boundedReasonCodes(
      Array.isArray(metric.safeAreaReasonCodes) ? metric.safeAreaReasonCodes : [],
    ),
    margins: {
      top: number(margins.top) ?? 0,
      right: number(margins.right) ?? 0,
      bottom: number(margins.bottom) ?? 0,
      left: number(margins.left) ?? 0,
    },
    safeArea: normalizedBox(audit.safeArea),
    protectedRegions: records(audit.protectedRegions).map((region) => ({
      kind: text(region.kind) ?? 'unknown',
      box: normalizedBox(region.box),
    })),
    slots: records(audit.slots).map((slot) => {
      const budget = record(slot.budget)
      return {
        name: text(slot.name) ?? 'unknown',
        presence: text(slot.presence) ?? 'optional',
        box: normalizedBox(slot.box),
        requestedBox: normalizedBox(slot.requestedBox),
        maxLines: Math.max(0, Math.trunc(number(budget.maxLines) ?? 0)),
        maxWords: Math.max(0, Math.trunc(number(budget.maxWords) ?? 0)),
        maxCharacters: Math.max(0, Math.trunc(number(budget.maxCharacters) ?? 0)),
        minFontSizePx: Math.max(0, number(budget.minFontSizePx) ?? 0),
        language: text(budget.language) ?? 'latin',
        lines: number(slot.lines) ?? null,
        fontSizePx: number(slot.fontSizePx) ?? null,
        truncated: boolean(slot.truncated) ?? false,
        adjustments: Array.isArray(slot.adjustments)
          ? slot.adjustments.map(text).filter((value): value is string => Boolean(value)).slice(0, 6)
          : [],
      }
    }).slice(0, 8),
  })
  return parsed.success ? parsed.data : undefined
}

function safeSummary(
  status: CarouselQaStatus,
  renderedCount: number,
  expectedCount: number,
  reasonCodes: string[],
): string {
  if (status === 'rendering') return `Rendering carousel slides (${renderedCount}/${expectedCount}).`
  if (status === 'pass') return `Rendered ${renderedCount}/${expectedCount} slides; all runtime checks passed.`
  if (status === 'failed') {
    return `Carousel render failed (${renderedCount}/${expectedCount} slides available). Review: ${reasonCodes.join(', ') || 'render_failed'}.`
  }
  if (status === 'needs_review') {
    return `Rendered ${renderedCount}/${expectedCount} slides; review required for: ${reasonCodes.join(', ')}.`
  }
  return 'Carousel QA evidence is unavailable.'
}

export function buildCarouselQaSnapshot(input: BuildCarouselQaSnapshotInput): CarouselQaLaidOutSnapshot {
  const metadata = input.renderMetadata
  const metrics = records(metadata.layout_metrics)
  const decisions = records(metadata.asset_decisions)
  const resolvedTheme = record(metadata.resolved_theme)
  const provenance = record(resolvedTheme.font_provenance)
  const palette = record(metadata.palette_analysis)
  const paletteStatus = palette.status === 'pass' || palette.status === 'degraded'
    ? palette.status
    : 'unknown'
  const renderedCount = input.imageUrls.filter(Boolean).length

  const slides = Array.from({ length: input.expectedSlideCount }, (_, index) => {
    const position = index + 1
    const metric = metrics.find((candidate) => number(candidate.position) === position) ?? {}
    const decision = decisions.find((candidate) => number(candidate.position) === position) ?? {}
    const reasons: unknown[] = []
    const rendered = Boolean(input.imageUrls[index])

    if (!rendered) reasons.push('missing_rendered_slide')
    if (metric.copyFitStatus === 'rewrite_failed') reasons.push('copy_rewrite_failed')
    if (metric.copyFitStatus === 'blocked') {
      reasons.push('copy_fit_exhausted', 'required_copy_unrenderable')
      if (Array.isArray(metric.copyFitReasons)) reasons.push(...metric.copyFitReasons)
    }
    const safeArea = safeAreaSnapshot(metric)
    if (safeArea) reasons.push(...safeArea.reasonCodes)
    if (metric.headlineOverflow === true) reasons.push('headline_overflow')
    if (metric.bodyOverflow === true) reasons.push('body_overflow')
    if ((number(metric.fitScale) ?? 1) < 0.94) reasons.push('copy_fit_below_threshold')
    if (metric.headingFontLoaded === false && (number(metric.headlineLines) ?? 0) > 0) {
      reasons.push('heading_font_not_loaded')
    }
    if (metric.uploadedFont === 'unusable') {
      reasons.push('uploaded_heading_font_unusable')
    }
    if (metric.bodyFontLoaded === false && (number(metric.bodyLines) ?? 0) > 0) {
      reasons.push('body_font_not_loaded')
    }
    if (decision.image_assigned === true && decision.image_rendered === false) {
      reasons.push('assigned_image_not_rendered')
    }
    if (decision.asset_type === 'ai_fallback') reasons.push('ai_fallback_used')
    if (decision.asset_type === 'typographic_fallback') reasons.push('typographic_fallback_used')
    if (Array.isArray(decision.reason_codes)) {
      reasons.push(...decision.reason_codes.filter(
        (reason): reason is string => typeof reason === 'string' && ADVERSE_ASSET_REASON_CODES.has(reason),
      ))
    }
    if (typeof decision.reason_code === 'string' && ADVERSE_ASSET_REASON_CODES.has(decision.reason_code)) {
      reasons.push(decision.reason_code)
    }

    const reasonCodes = boundedReasonCodes(reasons)
    const status: CarouselQaStatus = input.phase === 'rendering'
      ? 'rendering'
      : !rendered
        ? 'failed'
        : reasonCodes.length > 0
          ? 'needs_review'
          : 'pass'

    const slotResult = z.record(z.string(), slotMetricSchema).safeParse(metric.slotMetrics)
    const copyReasons = boundedReasonCodes([
      ...(Array.isArray(metric.copyFitReasons) ? metric.copyFitReasons : []),
    ])

    return {
      position,
      status,
      reasonCodes,
      rendered,
      style: {
        archetypeId: text(decision.style_archetype_id),
        archetypeRole: text(decision.style_archetype_role),
        referenceArchetype: text(decision.reference_archetype),
        paletteSource: text(decision.palette_source),
      },
      asset: {
        type: text(decision.asset_type),
        reasonCode: text(decision.reason_code),
        imageRegister: decision.image_register === 'illustration' ? 'illustration' : undefined,
        candidateCount: number(decision.candidate_count) ?? null,
        sourceUrl: text(decision.source_url),
        candidateId: text(decision.candidate_id),
        matchScore: number(decision.match_score) ?? null,
        assigned: boolean(decision.image_assigned) ?? false,
        rendered: boolean(decision.image_rendered) ?? false,
      },
      fonts: {
        heading: fontSnapshot({
          requestedFamily: resolvedTheme.heading_font,
          provenance: provenance.heading,
          loaded: metric.headingFontLoaded,
        }),
        body: fontSnapshot({
          provenance: provenance.body,
          loaded: metric.bodyFontLoaded,
        }),
        bodyBold: fontSnapshot({
          provenance: provenance.bodyBold,
          loaded: metric.bodyBoldFontLoaded,
        }),
        accent: fontSnapshot({
          provenance: provenance.accent,
          loaded: metric.accentFontLoaded,
        }),
      },
      ...(safeArea ? { safeArea } : {}),
      copyFit: {
        status: metric.copyFitStatus === 'pass' ||
          metric.copyFitStatus === 'rewrite_failed' ||
          metric.copyFitStatus === 'blocked'
          ? metric.copyFitStatus
          : 'unknown',
        reasons: copyReasons,
        rewriteAttempts: Math.max(0, Math.trunc(number(metric.copyRewriteAttempts) ?? 0)),
        fitScale: number(metric.fitScale) ?? null,
        headlineLines: Math.max(0, Math.trunc(number(metric.headlineLines) ?? 0)),
        bodyLines: Math.max(0, Math.trunc(number(metric.bodyLines) ?? 0)),
        headlineOverflow: boolean(metric.headlineOverflow) ?? false,
        bodyOverflow: boolean(metric.bodyOverflow) ?? false,
        ...(slotResult.success ? { slots: slotResult.data } : {}),
      },
    }
  })

  const summaryReasons: unknown[] = slides.flatMap((slide) => slide.reasonCodes)
  if (paletteStatus === 'degraded') summaryReasons.push('palette_measurement_unavailable')
  if (input.phase === 'failed') summaryReasons.push('render_failed')
  if (input.phase !== 'rendering' && renderedCount < input.expectedSlideCount) {
    summaryReasons.push('missing_rendered_slide')
  }
  const reasonCodes = boundedReasonCodes(summaryReasons)
  const status: CarouselQaStatus = input.phase === 'rendering'
    ? 'rendering'
    : input.phase === 'failed' || renderedCount < input.expectedSlideCount
      ? 'failed'
      : reasonCodes.length > 0
        ? 'needs_review'
        : 'pass'

  return carouselQaLaidOutSnapshotSchema.parse({
    version: CAROUSEL_QA_SNAPSHOT_VERSION,
    generatedAt: new Date().toISOString(),
    runId: input.runId,
    contentOutputId: input.contentOutputId,
    status,
    renderedCount,
    expectedCount: input.expectedSlideCount,
    reasonCodes,
    safeSummary: safeSummary(status, renderedCount, input.expectedSlideCount, reasonCodes),
    paletteStatus,
    slides,
  })
}

type BuildAiReferenceCarouselQaSnapshotInput = Readonly<{
  runId: string
  contentOutputId: string
  phase: 'complete' | 'failed'
  expectedSlideCount: number
  /** Position-aligned; an empty string is a slide that was withheld, exactly as elsewhere. */
  imageUrls: readonly string[]
  /** The renderer's own per-slide notes, in the snake_case shape it already writes. */
  slides: readonly unknown[]
  /** Whole-render reasons that belong to no single slide (e.g. a setup failure). */
  extraReasonCodes?: readonly string[]
  /** Overrides `new Date()` — the repair path passes the render's original timestamp. */
  generatedAt?: string
}>

/**
 * ENG-451 — build a READABLE QA record for an ai_reference render.
 *
 * WHY THIS EXISTS. `render-ai-reference-carousel.ts` used to hand-write its snapshot as an object
 * literal and hand it to `completeCarouselRenderVariant`, whose parameter is typed `unknown`. So
 * nothing validated it on the way in, and `readCarouselQaFromCarouselCopy` — which parses with
 * `carouselQaSnapshotSchema` — could not read it on the way out. The gate reads an unreadable
 * record as NO record and refuses. Measured on production 2026-09-02: 231 carousels, every
 * ai_reference render since 2026-08-13, all with 100% of their images present and the renderer's
 * own verdict `needs_review` (which does not block), all of them un-approvable and un-publishable.
 *
 * It went unnoticed for three weeks because the format was only ever checked at READ time, at the
 * last step of the operator's workflow. Routing every write through this function moves the check
 * to write time: a shape this cannot produce now throws in the renderer, where it is one run's
 * failure, instead of silently accumulating into a backlog nobody can publish.
 *
 * The SUMMARY fields are computed exactly as `buildCarouselQaSnapshot` computes them, because the
 * summary is the part the gate judges and the two renderers must not be able to disagree about it.
 */
export function buildAiReferenceCarouselQaSnapshot(
  input: BuildAiReferenceCarouselQaSnapshotInput,
): CarouselQaAiSnapshot {
  const renderedCount = input.imageUrls.filter((url) => typeof url === 'string' && url.trim() !== '').length

  const slides = input.slides.slice(0, 30).map((value, index) => {
    const slide = record(value)
    // `reason_codes` is the renderer's spelling and `reasonCodes` the schema's; stored records use
    // the former. Accept both rather than making the repair path a second, divergent normalizer.
    const reasons = boundedReasonCodes([
      ...(Array.isArray(slide.reasonCodes) ? slide.reasonCodes : []),
      ...(Array.isArray(slide.reason_codes) ? slide.reason_codes : []),
    ])
    const status = text(slide.status)
    return {
      kind: 'ai_reference' as const,
      position: Math.max(1, Math.trunc(number(slide.position) ?? index + 1)),
      status: (status === 'pass' || status === 'needs_review' || status === 'failed' || status === 'rendering'
        ? status
        : 'unknown') as CarouselQaStatus,
      reasonCodes: reasons,
      // The url array is position-aligned, so this is the one honest answer to "did this slide
      // produce a picture" — not the renderer's own claim about itself.
      rendered: typeof input.imageUrls[index] === 'string' && input.imageUrls[index].trim() !== '',
      ...(text(slide.model) ? { model: text(slide.model) } : {}),
      ...(text(slide.requestedModel ?? slide.requested_model)
        ? { requestedModel: text(slide.requestedModel ?? slide.requested_model) }
        : {}),
      ...(text(slide.referenceMode ?? slide.reference_mode)
        ? { referenceMode: text(slide.referenceMode ?? slide.reference_mode) }
        : {}),
      ...(text(slide.error) ? { error: text(slide.error) } : {}),
    }
  })

  const summaryReasons: unknown[] = [
    ...slides.flatMap((slide) => slide.reasonCodes),
    ...(input.extraReasonCodes ?? []),
  ]
  if (input.phase === 'failed') summaryReasons.push('render_failed')
  if (renderedCount < input.expectedSlideCount) summaryReasons.push('missing_rendered_slide')
  const reasonCodes = boundedReasonCodes(summaryReasons)

  const status: CarouselQaStatus = input.phase === 'failed' || renderedCount < input.expectedSlideCount
    ? 'failed'
    : reasonCodes.length > 0
      ? 'needs_review'
      : 'pass'

  return carouselQaAiSnapshotSchema.parse({
    version: CAROUSEL_QA_SNAPSHOT_VERSION,
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    runId: input.runId,
    contentOutputId: input.contentOutputId,
    status,
    renderedCount,
    expectedCount: input.expectedSlideCount,
    reasonCodes,
    safeSummary: safeSummary(status, renderedCount, input.expectedSlideCount, reasonCodes),
    // An AI render never measures a palette — 'unknown' says so, rather than claiming a pass.
    paletteStatus: 'unknown',
    slides,
  })
}

export function summarizeCarouselQa(snapshot: CarouselQaSnapshot): CarouselQaSummary {
  return carouselQaSummarySchema.parse({
    status: snapshot.status,
    renderedCount: snapshot.renderedCount,
    expectedCount: snapshot.expectedCount,
    reasonCodes: snapshot.reasonCodes,
    safeSummary: snapshot.safeSummary,
  })
}

export function readCarouselQaSnapshot(value: unknown): CarouselQaSnapshot | null {
  const parsed = carouselQaSnapshotSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

export function readCarouselQaFromCarouselCopy(value: unknown): CarouselQaSnapshot | null {
  const copy = record(value)
  const metadata = record(copy.render_metadata)
  return readCarouselQaSnapshot(metadata.qa_snapshot)
}

/**
 * Is this carousel subject to the ENG-197 QA gate at all?
 *
 * THE ONE PREDICATE. The review route, the publish route and the agent's `review` capability all
 * ask this — they must not each spell it out, because they must not be able to disagree.
 *
 * WHY IT IS NOT "does it have slides". That was the first spelling, and it was retroactive: it
 * demanded a snapshot from every carousel ever made, including the 979 on production that predate
 * this feature entirely. Their only remedy would have been a full re-render, which itself resets
 * the piece to `draft` — so 35 items awaiting review and 2 already approved became permanently
 * un-approvable, and 3 approved ones un-publishable. A gate that no existing row can satisfy is
 * not a gate, it is an outage.
 *
 * `render_metadata.renderer` is the discriminator because it is written by exactly the renderers
 * that also emit `qa_snapshot`, and by nothing before them. Measured on production: 979 legacy
 * carousels carry no `renderer` key at all; every carousel that has one came from this pipeline.
 * So the gate binds precisely the population that can satisfy it, and binds every future render.
 *
 * A carousel WITH a renderer key but NO snapshot stays gated on purpose — that is a render which
 * did not finish its verification, and re-rendering is the honest remedy.
 */
export function carouselRequiresQaEvidence(carouselCopy: unknown): boolean {
  const copy = record(carouselCopy)
  if (!Array.isArray(copy.slides) || copy.slides.length === 0) return false
  const renderer = record(copy.render_metadata).renderer
  return typeof renderer === 'string' && renderer.trim() !== ''
}

export function carouselQaHasHardBlocker(
  qa: CarouselQaSnapshot | CarouselQaSummary | null | undefined,
): boolean {
  if (!qa) return false
  if (qa.status === 'failed') return true
  return qa.reasonCodes.some((reason) => HARD_CAROUSEL_QA_REASON_CODES.has(reason))
}
