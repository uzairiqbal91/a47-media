import sharp from 'sharp'
import { z } from 'zod'

import {
  callOpenRouterVision,
  callOpenRouterVisionDetailed,
  GEMINI_FLASH_LATEST_MODEL,
  parseAIResponse,
  type OpenRouterCompletion,
} from '@/lib/ai/openrouter'

/**
 * ENG-689 — the two lengths a reference slide's visible text may reach, spelled ONCE.
 *
 * A component's `text` (the exact copy read off the pixels, audit only) may run to 500; a
 * colour-semantics `observedRuns[].text` (the same words, split by colour) to 300. Three files
 * used to hardcode these — this schema, the profile schema, and the layout compiler that merges
 * stacked runs and clamps the join — and they agreed only by coincidence. The compiler copied a
 * merged 500-character run into an observedRun unclamped, so a reference body of 301–500
 * characters was legal as evidence in one field and fatal in the other: THR's eight references
 * made every run from 2026-09-15 17:51 UTC throw at the profile parse.
 *
 * `carousel-style-profile.ts` imports this file, so the constants live here, upstream.
 */
export const MAX_OBSERVED_TEXT_CHARS = 500
export const MAX_OBSERVED_RUN_CHARS = 300

const evidenceSchema = z.object({
  source: z.enum(['pixel_segmentation', 'ocr_geometry', 'vision_classification', 'reconciled']),
  confidence: z.number().min(0).max(1),
  note: z.string().max(300).optional(),
})

const boxSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  width: z.number().positive().max(1),
  height: z.number().positive().max(1),
})

const textColorSemanticsSchema = z.object({
  baseColor: z.string().regex(/^#[0-9a-f]{6}$/i),
  emphasisColor: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
  emphasisMode: z.enum(['none', 'word', 'phrase', 'line', 'mixed']).default('none'),
  confidence: z.number().min(0).max(1),
  observedRuns: z.array(z.object({
    text: z.string().min(1).max(MAX_OBSERVED_RUN_CHARS),
    color: z.string().regex(/^#[0-9a-f]{6}$/i),
    role: z.enum(['base', 'emphasis']),
  })).max(16).default([]).catch([]),
})

export const referenceBackgroundTreatmentSchema = z.object({
  type: z.enum(['none', 'solid_panel', 'linear_fade', 'uniform_overlay', 'radial_gradient']),
  box: boxSchema.optional(),
  color: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
  opacity: z.number().min(0).max(1).optional(),
  direction: z.enum(['top_to_bottom', 'bottom_to_top']).optional(),
  startPercent: z.number().min(0).max(100).optional(),
  endPercent: z.number().min(0).max(100).optional(),
  confidence: z.number().min(0).max(1),
  source: z.enum(['pixel_measurement', 'vision', 'reconciled']),
})

const referenceComponentSchema = z.object({
  componentId: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/).optional().catch(undefined),
  role: z.enum([
    'media',
    'headline',
    'body',
    'figure',
    'screenshot',
    'document',
    'logo',
    'pill',
    'divider',
    'progress',
    'footer',
    'background_panel',
    'gradient',
    'decoration',
  ]),
  box: boxSchema,
  evidence: evidenceSchema,
  semantic: z.enum([
    'date_badge',
    'photo_overlay',
    'brand_mark',
    'source_footer',
    'cta',
    'generic',
  ]).optional(),
  contentSemantic: z.object({
    kind: z.enum([
      'person_portrait',
      'person_name',
      'job_title',
      'organization_name',
      'product_name',
      'event_name',
      'event_label',
      'date',
      'time',
      'location',
      'statistic',
      'quotation',
      'topic',
      'cta_copy',
      'source_attribution',
      'legal_disclaimer',
      'generic',
    ]),
    intent: z.enum(['identify', 'inform', 'qualify', 'promote', 'act', 'attribute']).optional(),
    entityType: z.enum(['person', 'organization', 'product', 'event', 'place']).optional(),
    canonicalValue: z.string().trim().min(1).max(300).optional(),
    relations: z.array(z.object({
      type: z.enum([
        'depicts',
        'identifies',
        'has_title',
        'title_of',
        'belongs_to',
        'qualifies',
        'date_of',
        'time_of',
        'location_of',
        'calls_to_action_for',
        'attributed_to',
      ]),
      targetComponentId: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/),
    })).max(6).default([]).catch([]),
  }).optional().catch(undefined),
  fillColor: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
  fillMode: z.enum(['solid', 'outline']).optional(),
  strokeColor: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
  strokeWidthPx: z.number().min(0).max(32).optional(),
  opacity: z.number().min(0).max(1).optional(),
  cornerRadiusPx: z.number().min(0).max(160).optional(),
  gradientDirection: z.enum(['top_to_bottom', 'bottom_to_top']).optional(),
  dateLocale: z.string().min(2).max(16).optional(),
  dateFormat: z.enum(['day_month_year', 'month_day_year', 'iso']).optional(),
  align: z.enum(['left', 'center', 'right']).optional(),
  uppercase: z.boolean().optional(),
  lineCount: z.number().int().min(0).max(20).optional(),
  wordCount: z.number().int().min(0).max(160).optional(),
  textPresent: z.boolean().optional(),
  /** Exact visible copy for audit only; generation never reuses these words. */
  text: z.string().max(MAX_OBSERVED_TEXT_CHARS).optional(),
  typography: z.object({
    family: z.enum(['sans', 'condensed_sans', 'serif', 'monospace']),
    sizePx: z.number().min(10).max(180),
    weight: z.number().int().min(300).max(900),
    lineHeight: z.number().min(0.8).max(2),
    letterSpacingEm: z.number().min(-0.12).max(0.3).default(0),
    color: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
  }).optional(),
  colorSemantics: textColorSemanticsSchema.optional().catch(undefined),
})

export const referenceSlideAnalysisSchema = z.object({
  version: z.literal(1),
  position: z.number().int().positive(),
  status: z.enum(['analysed', 'analysis_failed']),
  slideClass: z.enum(['cover', 'content', 'closing']).optional(),
  slideType: z.enum([
    'image_only',
    'full_bleed_overlay',
    'image_text_split',
    'portrait_inset',
    'text_only',
    'figure',
    'screenshot',
    'quote',
    'cover',
    'cta',
    'unknown',
  ]),
  components: z.array(referenceComponentSchema),
  backgroundTreatment: referenceBackgroundTreatmentSchema.optional(),
  overlayTreatments: z.array(referenceBackgroundTreatmentSchema).max(4).optional(),
  warnings: z.array(z.string()).default([]),
})

export const referenceCarouselAnalysisSchema = z.object({
  version: z.literal(1),
  accountId: z.string().min(1),
  analysedAt: z.string().datetime(),
  slides: z.array(referenceSlideAnalysisSchema),
})

export type ReferenceSlideAnalysis = z.infer<typeof referenceSlideAnalysisSchema>
export type ReferenceCarouselAnalysis = z.infer<typeof referenceCarouselAnalysisSchema>
export type ReferenceBackgroundTreatment = z.infer<typeof referenceBackgroundTreatmentSchema>

export function referenceOverlayTreatments(
  components: ReferenceSlideAnalysis['components'],
): ReferenceBackgroundTreatment[] {
  return components
    .filter((component) =>
      component.semantic === 'photo_overlay' ||
      (component.role === 'gradient' && component.evidence.confidence >= 0.7),
    )
    .sort((left, right) => right.evidence.confidence - left.evidence.confidence)
    .slice(0, 4)
    .map((component) => ({
      type: component.role === 'gradient' ? 'linear_fade' as const : 'uniform_overlay' as const,
      box: component.box,
      color: component.fillColor ?? '#000000',
      opacity: component.opacity ?? Math.min(0.72, Math.max(0.2, component.evidence.confidence * 0.58)),
      ...(component.role === 'gradient'
        ? {
            direction: component.gradientDirection ?? (
              component.box.y < 0.5 ? 'bottom_to_top' as const : 'top_to_bottom' as const
            ),
            startPercent: 0,
            endPercent: 100,
          }
        : {}),
      confidence: component.evidence.confidence,
      source: 'vision' as const,
    }))
}

const hex = (value: number): string => Math.max(0, Math.min(255, Math.round(value)))
  .toString(16)
  .padStart(2, '0')

export async function measureBackgroundTreatment(
  buffer: Buffer,
  components: ReferenceSlideAnalysis['components'],
): Promise<ReferenceBackgroundTreatment> {
  const media = components.find((component) => component.role === 'media')
  const gradient = components.find((component) => component.role === 'gradient')
  const panel = components.find((component) => component.role === 'background_panel')
  const width = 216
  const height = 270
  const { data, info } = await sharp(buffer)
    .resize(width, height, { fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const sample = (box: { x: number; y: number; width: number; height: number }) => {
    const x0 = Math.max(0, Math.floor(box.x * width))
    const y0 = Math.max(0, Math.floor(box.y * height))
    const x1 = Math.min(width, Math.ceil((box.x + box.width) * width))
    const y1 = Math.min(height, Math.ceil((box.y + box.height) * height))
    const pixels: Array<[number, number, number]> = []
    for (let y = y0; y < y1; y += 2) {
      for (let x = x0; x < x1; x += 2) {
        const index = (y * width + x) * info.channels
        pixels.push([data[index], data[index + 1], data[index + 2]])
      }
    }
    const channelMedian = (channel: number) => {
      const values = pixels.map((pixel) => pixel[channel]).sort((a, b) => a - b)
      return values[Math.floor(values.length / 2)] ?? 0
    }
    const color: [number, number, number] = [channelMedian(0), channelMedian(1), channelMedian(2)]
    const close = pixels.filter((pixel) =>
      Math.abs(pixel[0] - color[0]) + Math.abs(pixel[1] - color[1]) + Math.abs(pixel[2] - color[2]) <= 72,
    ).length / Math.max(1, pixels.length)
    return { color: `#${hex(color[0])}${hex(color[1])}${hex(color[2])}`, uniformity: close }
  }

  if (panel?.evidence.confidence && panel.evidence.confidence >= 0.68) {
    const measured = sample(panel.box)
    return {
      type: 'solid_panel', box: panel.box, color: measured.color, opacity: 1,
      confidence: Math.min(0.96, (panel.evidence.confidence + measured.uniformity) / 2),
      source: 'reconciled',
    }
  }
  if (media && media.box.x <= 0.03 && media.box.width >= 0.94 && media.box.y <= 0.03) {
    const mediaBottom = media.box.y + media.box.height
    if (mediaBottom < 0.94) {
      const box = { x: 0, y: mediaBottom, width: 1, height: 1 - mediaBottom }
      const measured = sample(box)
      return {
        type: 'solid_panel', box, color: measured.color, opacity: 1,
        confidence: Math.min(0.95, 0.68 + measured.uniformity * 0.27),
        source: 'pixel_measurement',
      }
    }
    if (!gradient || gradient.evidence.confidence < 0.7) {
      return { type: 'none', confidence: 0.9, source: 'reconciled' }
    }
  }
  if (gradient && gradient.evidence.confidence >= 0.7) {
    const measured = sample(gradient.box)
    return {
      type: 'linear_fade', box: gradient.box, color: measured.color,
      opacity: Math.min(0.9, Math.max(0.18, gradient.evidence.confidence * 0.8)),
      direction: gradient.box.y >= 0.45 ? 'top_to_bottom' : 'bottom_to_top',
      startPercent: 0, endPercent: 100,
      confidence: Math.min(0.9, gradient.evidence.confidence), source: 'reconciled',
    }
  }
  return { type: 'none', confidence: 0.62, source: 'pixel_measurement' }
}

export interface CarouselOcrWordBox {
  text: string
  confidence: number
  bbox: { x0: number; y0: number; x1: number; y1: number }
}

export interface CarouselOcrWorker {
  recognize(
    image: Buffer,
    options?: Record<string, unknown>,
    output?: { blocks?: boolean },
  ): Promise<{
    data: {
      blocks: Array<{
        confidence: number
        paragraphs: Array<{
          confidence: number
          text: string
          bbox: { x0: number; y0: number; x1: number; y1: number }
          /** ENG-712 — word boxes ride along so a post-render gate can measure each painted word;
           *  optional because the style-analysis fakes predate them and read only `text`. */
          lines: Array<{ text: string; words?: CarouselOcrWordBox[] }>
        }>
      }> | null
    }
  }>
}

const visionComponentSchema = referenceComponentSchema.omit({ evidence: true }).extend({
  confidence: z.number().min(0).max(1),
})

const visionSlideInputSchema = z.object({
  slideType: referenceSlideAnalysisSchema.shape.slideType,
  slideClass: z.enum(['cover', 'content', 'closing']).optional(),
  components: z.array(z.unknown()),
  warnings: z.array(z.string()).default([]),
})

type VisionComponent = z.infer<typeof visionComponentSchema>

function parseVisionComponents(components: unknown[]): {
  components: VisionComponent[]
  invalidCount: number
} {
  const parsedComponents = components.flatMap((component) => {
    const result = visionComponentSchema.safeParse(component)
    return result.success ? [result.data] : []
  })
  return {
    components: parsedComponents,
    invalidCount: components.length - parsedComponents.length,
  }
}

export function parseVisionSlideAnalysis(input: unknown): {
  slideType: ReferenceSlideAnalysis['slideType']
  slideClass?: 'cover' | 'content' | 'closing'
  components: VisionComponent[]
  warnings: string[]
} {
  const parsed = visionSlideInputSchema.parse(input)
  const { components, invalidCount } = parseVisionComponents(parsed.components)
  return {
    ...parsed,
    components,
    warnings: invalidCount > 0
      ? [...parsed.warnings, `invalid_components_dropped:${invalidCount}`]
      : parsed.warnings,
  }
}

const TEXT_ROLES = new Set<ReferenceSlideAnalysis['components'][number]['role']>([
  'headline',
  'body',
])

function clampBox(box: z.infer<typeof boxSchema>): z.infer<typeof boxSchema> {
  const x = Math.max(0, Math.min(0.999, box.x))
  const y = Math.max(0, Math.min(0.999, box.y))
  return {
    x,
    y,
    width: Math.max(0.001, Math.min(1 - x, box.width)),
    height: Math.max(0.001, Math.min(1 - y, box.height)),
  }
}

function intersectionOverUnion(
  a: z.infer<typeof boxSchema>,
  b: z.infer<typeof boxSchema>,
): number {
  const left = Math.max(a.x, b.x)
  const top = Math.max(a.y, b.y)
  const right = Math.min(a.x + a.width, b.x + b.width)
  const bottom = Math.min(a.y + a.height, b.y + b.height)
  const intersection = Math.max(0, right - left) * Math.max(0, bottom - top)
  const union = a.width * a.height + b.width * b.height - intersection
  return union > 0 ? intersection / union : 0
}

function unionBoxes(
  a: z.infer<typeof boxSchema>,
  b: z.infer<typeof boxSchema>,
): z.infer<typeof boxSchema> {
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  const right = Math.max(a.x + a.width, b.x + b.width)
  const bottom = Math.max(a.y + a.height, b.y + b.height)
  return clampBox({ x, y, width: right - x, height: bottom - y })
}

function horizontalOverlapRatio(
  a: z.infer<typeof boxSchema>,
  b: z.infer<typeof boxSchema>,
): number {
  const overlap = Math.max(
    0,
    Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x),
  )
  return overlap / Math.max(0.001, Math.min(a.width, b.width))
}

function mergeAdjacentOcrParagraphs(
  components: ReferenceSlideAnalysis['components'],
): ReferenceSlideAnalysis['components'] {
  const ordered = [...components].sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x)
  const merged: ReferenceSlideAnalysis['components'] = []
  for (const component of ordered) {
    const previous = merged.at(-1)
    if (!previous) {
      merged.push(component)
      continue
    }
    const verticalGap = component.box.y - (previous.box.y + previous.box.height)
    const sameParagraph =
      verticalGap >= -0.006 &&
      verticalGap <= 0.018 &&
      horizontalOverlapRatio(previous.box, component.box) >= 0.55
    if (!sameParagraph) {
      merged.push(component)
      continue
    }
    const previousLines = previous.lineCount ?? 1
    const componentLines = component.lineCount ?? 1
    previous.box = unionBoxes(previous.box, component.box)
    previous.lineCount = previousLines + componentLines
    previous.wordCount = (previous.wordCount ?? 0) + (component.wordCount ?? 0)
    previous.evidence.confidence = Math.min(
      previous.evidence.confidence,
      component.evidence.confidence,
    )
  }
  return merged
}

function inferOcrTextRole(text: string): 'headline' | 'body' {
  const words = text
    .replace(/[^\p{L}\p{N}'’ -]/gu, ' ')
    .split(/\s+/)
    .filter((word) => word.length >= 2)
  if (words.length === 0) return 'body'
  const letters = text.match(/\p{L}/gu) ?? []
  const uppercaseLetters = text.match(/\p{Lu}/gu) ?? []
  const uppercaseRatio = uppercaseLetters.length / Math.max(1, letters.length)
  if (uppercaseRatio >= 0.72) return 'headline'
  const titleCaseWords = words.filter((word) => /^\p{Lu}/u.test(word)).length
  return titleCaseWords / words.length >= 0.5 ? 'headline' : 'body'
}

export async function extractOcrTextComponents(
  buffer: Buffer,
  worker: CarouselOcrWorker,
): Promise<ReferenceSlideAnalysis['components']> {
  const metadata = await sharp(buffer).metadata()
  if (!metadata.width || !metadata.height) return []
  const prepared = await sharp(buffer)
    .resize({ width: Math.max(1200, metadata.width), withoutEnlargement: false })
    .grayscale()
    .normalize()
    .sharpen()
    .png()
    .toBuffer()
  const preparedMetadata = await sharp(prepared).metadata()
  const width = preparedMetadata.width ?? metadata.width
  const height = preparedMetadata.height ?? metadata.height
  const result = await worker.recognize(prepared, {}, { blocks: true })
  const paragraphs = (result.data.blocks ?? [])
    .flatMap((block) => block.paragraphs)
    .filter((paragraph) =>
      paragraph.confidence >= 50 &&
      paragraph.text.replace(/\s+/g, '').length >= 2 &&
      paragraph.bbox.x1 > paragraph.bbox.x0 &&
      paragraph.bbox.y1 > paragraph.bbox.y0,
    )
  return mergeAdjacentOcrParagraphs(paragraphs.map((paragraph) => ({
    role: inferOcrTextRole(paragraph.text),
    text: paragraph.text.trim().replace(/\s+/g, ' '),
    box: clampBox({
      x: paragraph.bbox.x0 / width,
      y: paragraph.bbox.y0 / height,
      width: (paragraph.bbox.x1 - paragraph.bbox.x0) / width,
      height: (paragraph.bbox.y1 - paragraph.bbox.y0) / height,
    }),
    evidence: {
      source: 'ocr_geometry',
      confidence: Math.min(0.99, paragraph.confidence / 100),
      note: 'Tesseract paragraph geometry; semantic role is reconciled with vision separately.',
    },
    lineCount: Math.max(1, paragraph.lines.filter((line) => line.text.trim()).length),
    wordCount: paragraph.text.trim().split(/\s+/).filter(Boolean).length,
    textPresent: true,
  })))
}

function isStrongOcrRecoveryCandidate(
  component: ReferenceSlideAnalysis['components'][number],
): boolean {
  return component.evidence.confidence >= 0.75 &&
    component.box.width >= 0.18 &&
    component.box.height >= 0.035 &&
    (component.wordCount ?? 0) >= 2
}

export function reconcileOcrText(
  visionComponents: ReferenceSlideAnalysis['components'],
  ocrComponents: ReferenceSlideAnalysis['components'],
): ReferenceSlideAnalysis['components'] {
  if (ocrComponents.length === 0) return visionComponents
  const visionText = visionComponents.filter((component) => TEXT_ROLES.has(component.role))
  const nonText = visionComponents.filter(
    (component) => component.role !== 'headline' && component.role !== 'body',
  )
  if (visionText.length === 0) {
    return [
      ...nonText,
      ...ocrComponents.filter(isStrongOcrRecoveryCandidate),
    ]
  }

  const matchedOcr = new Set<ReferenceSlideAnalysis['components'][number]>()
  const assignments = new Map<number, Array<{
    component: ReferenceSlideAnalysis['components'][number]
    iou: number
  }>>()
  for (const ocr of ocrComponents) {
    const semantic = visionText
      .map((candidate, index) => ({
        index,
        candidate,
        iou: intersectionOverUnion(ocr.box, candidate.box),
    }))
      .sort((a, b) => b.iou - a.iou)[0]
    if (!semantic || semantic.iou < 0.05) continue
    matchedOcr.add(ocr)
    assignments.set(semantic.index, [
      ...(assignments.get(semantic.index) ?? []),
      { component: ocr, iou: semantic.iou },
    ])
  }

  const reconciled = visionText.map((semantic, index) => {
    const matches = assignments.get(index)
    if (!matches?.length) return semantic
    const mergedBox = matches
      .slice(1)
      .reduce((box, match) => unionBoxes(box, match.component.box), matches[0].component.box)
    const lineCount = matches.reduce(
      (total, match) => total + (match.component.lineCount ?? 1),
      0,
    )
    const wordCount = matches.reduce(
      (total, match) => total + (match.component.wordCount ?? 0),
      0,
    )
    const ocrRoles = matches.map((match) => match.component.role)
    const reconciledRole =
      semantic.role === 'headline' && ocrRoles.every((role) => role === 'body')
        ? 'body' as const
        : semantic.role
    return {
      ...semantic,
      box: mergedBox,
      role: reconciledRole,
      lineCount,
      ...(wordCount > 0 ? { wordCount } : {}),
      textPresent: true,
      evidence: {
        source: 'reconciled' as const,
        confidence: Math.min(semantic.evidence.confidence, ...matches.map(
          (match) => match.component.evidence.confidence,
        )),
        note: `OCR geometry with vision semantic role; ${matches.length} region(s) matched.`,
      },
    }
  })
  const recovered = ocrComponents
    .filter((component) => !matchedOcr.has(component))
    .filter(isStrongOcrRecoveryCandidate)
    .filter((component) => visionText.every(
      (candidate) => intersectionOverUnion(component.box, candidate.box) < 0.05,
    ))
    .map((component) => ({
      ...component,
      evidence: {
        ...component.evidence,
        note: 'OCR recovery added text omitted by Gemini; role remains OCR-inferred.',
      },
    }))
  return [...nonText, ...reconciled, ...recovered]
}

function needsOcrRecovery(
  vision: Pick<ReturnType<typeof parseVisionSlideAnalysis>, 'slideType' | 'warnings'>,
  components: ReferenceSlideAnalysis['components'],
): boolean {
  if (vision.warnings.some((warning) => warning.startsWith('invalid_components_dropped:'))) {
    return true
  }
  if (vision.slideType === 'image_only') return false
  const roles = new Set(components.map((component) => component.role))
  return !roles.has('headline')
}

function refineMediaFromTextPanel(
  components: ReferenceSlideAnalysis['components'],
): ReferenceSlideAnalysis['components'] {
  const mediaIndex = components.findIndex((component) => component.role === 'media')
  if (mediaIndex < 0) return components
  const media = components[mediaIndex]
  const largeBottomText = components
    .filter((component) =>
      TEXT_ROLES.has(component.role) &&
      component.box.y >= 0.55 &&
      component.box.width >= 0.5,
    )
    .sort((a, b) => a.box.y - b.box.y)[0]
  const looksFullFrame =
    media.box.x <= 0.03 &&
    media.box.y <= 0.03 &&
    media.box.width >= 0.94 &&
    media.box.height >= 0.94
  if (!looksFullFrame || !largeBottomText) return components

  const refined = [...components]
  refined[mediaIndex] = {
    ...media,
    box: {
      x: 0,
      y: 0,
      width: 1,
      height: Math.max(0.1, largeBottomText.box.y - 0.05),
    },
    evidence: {
      source: 'reconciled',
      confidence: Math.min(media.evidence.confidence, largeBottomText.evidence.confidence),
      note: 'Full-frame vision box clipped at the independently detected lower text panel.',
    },
  }
  return refined
}

export function inferSlideTypeFromGeometry(
  modelType: ReferenceSlideAnalysis['slideType'],
  components: ReferenceSlideAnalysis['components'],
): ReferenceSlideAnalysis['slideType'] {
  const media = components.find((component) => component.role === 'media')
  const text = components.filter((component) => TEXT_ROLES.has(component.role))
  if (!media || text.length === 0) return modelType

  const mediaCenter = media.box.x + media.box.width / 2
  const insetHorizontally =
    media.box.width >= 0.42 &&
    media.box.width <= 0.86 &&
    Math.abs(mediaCenter - 0.5) <= 0.1
  const textBottom = Math.max(...text.map((component) => component.box.y + component.box.height))
  const textAboveMedia = textBottom <= media.box.y + 0.025
  const mediaDominatesHeight = media.box.height >= 0.55
  if (insetHorizontally && textAboveMedia && mediaDominatesHeight) return 'portrait_inset'

  const textBelowMedia = text.some(
    (component) => component.box.y >= media.box.y + media.box.height - 0.025,
  )
  const textAboveWideMedia =
    media.box.width >= 0.9 &&
    textAboveMedia
  if (
    media.box.width >= 0.9 &&
    media.box.height < 0.9 &&
    (textBelowMedia || textAboveWideMedia)
  ) {
    return 'image_text_split'
  }

  return modelType
}

/**
 * Locates photo-like texture without asking the model for pixel coordinates.
 * It is intentionally conservative: weak evidence is returned as null instead of becoming a
 * plausible full-frame fallback.
 */
export async function measureReferenceMediaBox(buffer: Buffer): Promise<{
  box: z.infer<typeof boxSchema>
  confidence: number
} | null> {
  const width = 180
  const height = 225
  const { data } = await sharp(buffer)
    .resize(width, height, { fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })

  const rowTexture = Array.from({ length: height }, () => 0)
  const columnTexture = Array.from({ length: width }, () => 0)
  for (let y = 0; y < height; y += 1) {
    for (let x = 1; x < width; x += 1) {
      const offset = (y * width + x) * 3
      const previous = offset - 3
      const delta =
        Math.abs(data[offset] - data[previous]) +
        Math.abs(data[offset + 1] - data[previous + 1]) +
        Math.abs(data[offset + 2] - data[previous + 2])
      rowTexture[y] += delta / (width - 1)
      columnTexture[x] += delta / height
    }
  }
  for (let y = 1; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 3
      const previous = offset - width * 3
      const delta =
        Math.abs(data[offset] - data[previous]) +
        Math.abs(data[offset + 1] - data[previous + 1]) +
        Math.abs(data[offset + 2] - data[previous + 2])
      rowTexture[y] += delta / width
      columnTexture[x] += delta / (height - 1)
    }
  }

  const sortedRows = [...rowTexture].sort((a, b) => a - b)
  const threshold = Math.max(22, sortedRows[Math.floor(sortedRows.length * 0.58)] ?? 22)
  const activeRows = rowTexture.map((value) => value >= threshold)
  const runs: Array<{ start: number; end: number }> = []
  let start = -1
  activeRows.forEach((active, index) => {
    if (active && start < 0) start = index
    if ((!active || index === activeRows.length - 1) && start >= 0) {
      const end = active && index === activeRows.length - 1 ? index : index - 1
      if (end - start >= height * 0.12) runs.push({ start, end })
      start = -1
    }
  })
  const run = runs.sort((a, b) => (b.end - b.start) - (a.end - a.start))[0]
  if (!run) return null

  const sortedColumns = [...columnTexture].sort((a, b) => a - b)
  const columnThreshold = Math.max(18, sortedColumns[Math.floor(sortedColumns.length * 0.45)] ?? 18)
  const columns = columnTexture
    .map((value, index) => ({ value, index }))
    .filter(({ value }) => value >= columnThreshold)
    .map(({ index }) => index)
  const left = columns.length ? Math.min(...columns) : 0
  const right = columns.length ? Math.max(...columns) : width - 1
  const coverage = (run.end - run.start + 1) / height
  const box = clampBox({
    x: left / width,
    y: run.start / height,
    width: (right - left + 1) / width,
    height: coverage,
  })
  return {
    box,
    confidence: Math.min(0.95, 0.55 + Math.abs(coverage - 0.5) * 0.35),
  }
}

/**
 * Measures a centred inset frame from edges that persist across most of its sides.
 * This detects the container boundary rather than high-contrast subjects inside the media.
 */
export async function measureInsetFrameBox(buffer: Buffer): Promise<{
  box: z.infer<typeof boxSchema>
  confidence: number
} | null> {
  const { data, info } = await sharp(buffer)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const { width, height, channels } = info
  if (width < 100 || height < 100 || channels < 3) return null

  const colourDelta = (offset: number, previous: number): number =>
    Math.abs(data[offset] - data[previous]) +
    Math.abs(data[offset + 1] - data[previous + 1]) +
    Math.abs(data[offset + 2] - data[previous + 2])
  const edgeThreshold = 55
  const verticalStart = Math.floor(height * 0.12)
  const verticalEnd = Math.floor(height * 0.94)
  const verticalSamples = Math.ceil((verticalEnd - verticalStart) / 3)
  const verticalScores = Array.from({ length: width }, (_, x) => {
    let count = 0
    let strength = 0
    if (x === 0) return { index: x, count, strength }
    for (let y = verticalStart; y < verticalEnd; y += 3) {
      const offset = (y * width + x) * channels
      const delta = colourDelta(offset, offset - channels)
      if (delta >= edgeThreshold) {
        count += 1
        strength += delta
      }
    }
    return { index: x, count, strength }
  })
  const strongest = (
    start: number,
    end: number,
    scores: Array<{ index: number; count: number; strength: number }>,
  ) => scores
    .slice(Math.floor(start), Math.ceil(end))
    .sort((a, b) => b.count - a.count || b.strength - a.strength)[0]
  const left = strongest(width * 0.05, width * 0.45, verticalScores)
  const right = strongest(width * 0.55, width * 0.95, verticalScores)
  if (!left || !right || right.index <= left.index) return null
  const sidePersistence = Math.min(left.count, right.count) / Math.max(1, verticalSamples)
  if (sidePersistence < 0.45) return null

  const horizontalScores = Array.from({ length: height }, (_, y) => {
    let count = 0
    let strength = 0
    if (y === 0) return { index: y, count, strength }
    for (let x = left.index; x <= right.index; x += 3) {
      const offset = (y * width + x) * channels
      const delta = colourDelta(offset, offset - width * channels)
      if (delta >= edgeThreshold) {
        count += 1
        strength += delta
      }
    }
    return { index: y, count, strength }
  })
  const top = strongest(height * 0.08, height * 0.4, horizontalScores)
  const bottom = strongest(height * 0.55, height * 0.98, horizontalScores)
  if (!top || !bottom || bottom.index <= top.index) return null
  const horizontalSamples = Math.ceil((right.index - left.index + 1) / 3)
  const horizontalPersistence =
    Math.min(top.count, bottom.count) / Math.max(1, horizontalSamples)
  if (horizontalPersistence < 0.45) return null

  const box = clampBox({
    x: left.index / width,
    y: top.index / height,
    width: (right.index - left.index) / width,
    height: (bottom.index - top.index) / height,
  })
  const centred = 1 - Math.min(1, Math.abs(box.x + box.width / 2 - 0.5) * 5)
  return {
    box,
    confidence: Math.min(
      0.99,
      0.55 + sidePersistence * 0.2 + horizontalPersistence * 0.2 + centred * 0.04,
    ),
  }
}

const VISION_SYSTEM = `You analyse exactly one Instagram carousel slide.
Return one JSON object in exactly this schema:
{
  "slideType": "image_only|full_bleed_overlay|image_text_split|portrait_inset|text_only|figure|screenshot|quote|cover|cta|unknown",
  "slideClass": "cover|content|closing",
  "components": [{
    "componentId": "speaker_name",
    "role": "media|headline|body|figure|screenshot|document|logo|pill|divider|progress|footer|background_panel|gradient|decoration",
    "box": {"x": 0.0, "y": 0.0, "width": 1.0, "height": 1.0},
    "confidence": 0.0,
    "semantic": "date_badge|photo_overlay|brand_mark|source_footer|cta|generic",
    "contentSemantic": {
      "kind": "person_portrait|person_name|job_title|organization_name|product_name|event_name|event_label|date|time|location|statistic|quotation|topic|cta_copy|source_attribution|legal_disclaimer|generic",
      "intent": "identify|inform|qualify|promote|act|attribute",
      "entityType": "person|organization|product|event|place",
      "canonicalValue": "normalized meaning when visible",
      "relations": [{"type": "depicts|identifies|has_title|title_of|belongs_to|qualifies|date_of|time_of|location_of|calls_to_action_for|attributed_to", "targetComponentId": "another_component_id"}]
    },
    "fillColor": "#c33436",
    "fillMode": "solid|outline",
    "strokeColor": "#c33436",
    "strokeWidthPx": 2,
    "opacity": 0.55,
    "cornerRadiusPx": 4,
    "gradientDirection": "top_to_bottom|bottom_to_top",
    "dateLocale": "ms-MY",
    "dateFormat": "day_month_year|month_day_year|iso",
    "align": "left|center|right",
    "uppercase": false,
    "lineCount": 1,
    "wordCount": 4,
    "textPresent": true,
    "text": "exact visible words",
    "typography": {
      "family": "sans|condensed_sans|serif|monospace",
      "sizePx": 31,
      "weight": 400,
      "lineHeight": 1.3,
      "letterSpacingEm": 0,
      "color": "#ffffff"
    },
    "colorSemantics": {
      "baseColor": "#ffffff",
      "emphasisColor": "#e6bd32",
      "emphasisMode": "none|word|phrase|line|mixed",
      "confidence": 0.9,
      "observedRuns": [{"text": "exact visible run", "color": "#e6bd32", "role": "base|emphasis"}]
    }
  }],
  "warnings": []
}
Use a JSON object for every box, never an array. Use only the listed snake_case enum values.
Give every detected component a short unique componentId. contentSemantic describes what the
component means, independently from its visual role. For example, a headline can also be a
person_name, and a body block can be that person's job_title. Link related components by id: a
portrait depicts a person_name; a job_title is title_of that person; dates, times, locations and
CTAs point to the event or subject they qualify. Use canonicalValue only for meaning visibly
supported by the pixels. Do not guess an identity, relationship, date, place, or organization.
Detect semantic components and their normalized boxes (0..1 relative to the full slide). Do not
invent text blocks. If the slide is only a photograph, return image_only with one media component.
Distinguish charts/figures, screenshots/documents, logos, pills, dividers and progress dots. Omit
text-only properties from non-text components. A visible date label must be a pill component with
semantic date_badge, its exact box, fillMode, fillColor or strokeColor/strokeWidthPx, text typography, locale, and dateFormat. A coloured
or dark translucent layer over a photograph must be a gradient or decoration component with
semantic photo_overlay, its exact box, fillColor, opacity, and gradientDirection. Do not merge a
photo overlay with a separate lower text panel. Text components must say whether pixels contain
text, include the exact visible words, their alignment, case, observed line and word counts, and
estimated typography at the original
1080x1350 canvas size. Estimate the visible font class, pixel size, weight, line height, tracking,
and text color from the actual pixels; do not substitute a generic design-system value. When one
text component visibly uses more than one colour, set typography.color to its base colour and add
colorSemantics with the base, semantic emphasis colour, emphasis granularity, and exact observed
colour runs. Do not treat anti-aliasing, shadows, outlines, or compression noise as emphasis. A source,
credit, or attribution line is a footer component with semantic source_footer only when those
pixels are visibly present. Do not infer a footer from slide position, empty space, a progress
indicator, a logo, or a CTA. This is analysis of existing pixels, not a
request to design a replacement.`

export async function analyseReferenceSlide(params: {
  buffer: Buffer
  position: number
  ocrWorker?: CarouselOcrWorker
  /**
   * ENG-1274 — the canvas the picture is measured against (a 9:16 reel template is 1080x1920), and
   * a tighter clock for a request a person is waiting on. Absent: the carousel defaults, unchanged.
   */
  canvas?: { width: number; height: number }
  visionTimeoutMs?: number
  visionMaxRetries?: number
  /** ENG-1281 — each vision completion (its cost and request id), for the caller to record. */
  onCompletion?: (completion: OpenRouterCompletion) => Promise<void> | void
}): Promise<ReferenceSlideAnalysis> {
  const [measuredMedia, measuredInset] = await Promise.all([
    measureReferenceMediaBox(params.buffer).catch(() => null),
    measureInsetFrameBox(params.buffer).catch(() => null),
  ])
  if (!process.env.OPENROUTER_API_KEY?.trim()) {
    const ocrComponents = params.ocrWorker
      ? await extractOcrTextComponents(params.buffer, params.ocrWorker).catch(() => [])
      : []
    return {
      version: 1,
      position: params.position,
      status: 'analysis_failed',
      slideType: 'unknown',
      components: [
        ...(measuredMedia ? [{
            role: 'media',
            box: measuredMedia.box,
            evidence: {
              source: 'pixel_segmentation',
              confidence: measuredMedia.confidence,
              note: 'Vision classification unavailable: OPENROUTER_API_KEY is unset.',
            },
          } as const] : []),
        ...ocrComponents,
      ],
      warnings: ['vision_unavailable'],
    }
  }

  try {
    const image = await sharp(params.buffer)
      .resize({ width: 768, height: 960, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 84 })
      .toBuffer()
    let vision: ReturnType<typeof parseVisionSlideAnalysis> | null = null
    let visionError: unknown = null
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const call = params.onCompletion
          ? async (...args: Parameters<typeof callOpenRouterVisionDetailed>) => {
            const completion = await callOpenRouterVisionDetailed(...args)
            // A failing recorder never fails (or re-pays) the read itself.
            await Promise.resolve().then(() => params.onCompletion?.(completion)).catch(() => undefined)
            return completion.content
          }
          : callOpenRouterVision
        const raw = await call(
          params.canvas ? VISION_SYSTEM.replace('1080x1350', `${params.canvas.width}x${params.canvas.height}`) : VISION_SYSTEM,
          [{ base64: image.toString('base64'), mimeType: 'image/jpeg' }],
          attempt === 0
            ? `Analyse slide ${params.position}. Return slideType, slideClass, components, and warnings.`
            : `Retry slide ${params.position}. The prior response was not valid JSON. Return one compact, complete JSON object only.`,
          // Explicit Gemini for measurement (2026-08-17): this call produces the per-position slot
          // layouts that copy contracts and render guidance consume — the vision default (Maverick)
          // was inherited from document parsing, not chosen for spatial precision.
          {
            temperature: 0,
            // Semantic relationships plus exact visible copy can exceed the earlier 4.2k cap and
            // truncate JSON. The cap is a ceiling, not a requested output size.
            maxTokens: 6500,
            timeout: params.visionTimeoutMs ?? 90_000,
            ...(params.visionMaxRetries !== undefined ? { maxRetries: params.visionMaxRetries } : {}),
            model: GEMINI_FLASH_LATEST_MODEL,
            responseFormat: { type: 'json_object' },
          },
        )
        vision = parseVisionSlideAnalysis(parseAIResponse(raw))
        if (attempt > 0) vision.warnings.push(`vision_json_retry_succeeded:${attempt}`)
        break
      } catch (error) {
        visionError = error
      }
    }
    if (!vision) throw visionError ?? new Error('Gemini returned no valid slide analysis')
    let components: ReferenceSlideAnalysis['components'] = vision.components.map(
      ({ confidence, ...component }) => ({
        ...component,
        box: clampBox(component.box),
        evidence: {
          source: 'vision_classification' as const,
          confidence,
        },
      }),
    )
    let ocrComponents: ReferenceSlideAnalysis['components'] = []
    if (params.ocrWorker && needsOcrRecovery(vision, components)) {
      let ocrFailed = false
      try {
        ocrComponents = await extractOcrTextComponents(params.buffer, params.ocrWorker)
      } catch (error) {
        ocrFailed = true
        // TRUNCATED, and that is load-bearing. `carousel-style-profile.ts:407` types this array as
        // `z.string().max(120)`, and this is the only warning in this file built from an arbitrary
        // error message — every other one interpolates a number or a fixed token.
        //
        // ENG-427 hotfix, prod 2026-08-28. The OCR preflight's reason names every missing runtime
        // file, which runs to several hundred characters. Before that guard existed the OCR call
        // HUNG, so this line never ran; once it degraded properly the long reason landed here, blew
        // the 120-char cap, and Zod rejected the whole `referenceSequence` — turning a handled
        // degrade into a failed carousel. Two runs died this way at 03:29 and 03:34 before it was
        // caught. A diagnostic must never be able to fail the thing it is diagnosing.
        vision.warnings.push(
          `ocr_recovery_failed:${error instanceof Error ? error.message : String(error)}`.slice(0, 120),
        )
      }
      if (!ocrFailed) {
        const beforeRecovery = components.length
        components = reconcileOcrText(components, ocrComponents)
        const recoveredCount = Math.max(0, components.length - beforeRecovery)
        vision.warnings.push(
          recoveredCount > 0
            ? `ocr_recovery_applied:${recoveredCount}`
            : 'ocr_recovery_found_no_usable_text',
        )
      }
    }
    const visionMediaIndex = components.findIndex((component) => component.role === 'media')
    if (
      measuredMedia &&
      measuredMedia.confidence >= 0.78 &&
      (visionMediaIndex >= 0 || vision.slideType === 'image_only')
    ) {
      const media = {
        role: 'media' as const,
        box: measuredMedia.box,
        evidence: {
          source: 'reconciled' as const,
          confidence: measuredMedia.confidence,
          note: visionMediaIndex >= 0
            ? 'Pixel geometry overrides the model media box; model supplies semantic role.'
            : 'Pixel evidence supplies the image-only media region.',
        },
      }
      if (visionMediaIndex >= 0) components.splice(visionMediaIndex, 1, media)
      else components.unshift(media)
    } else if (measuredMedia && visionMediaIndex >= 0) {
      vision.warnings.push(
        `low_confidence_pixel_media_not_applied:${measuredMedia.confidence.toFixed(2)}`,
      )
    }
    components = refineMediaFromTextPanel(components)
    if (components.length === 0) {
      return {
        version: 1,
        position: params.position,
        status: 'analysis_failed',
        slideClass: vision.slideClass,
        slideType: vision.slideType,
        components: [],
        warnings: [...vision.warnings, 'no_valid_components'],
      }
    }
    let slideType = inferSlideTypeFromGeometry(vision.slideType, components)
    if (slideType === 'portrait_inset' && measuredInset) {
      const insetConfidence = measuredInset.confidence ?? 0
      if (insetConfidence >= 0.8) {
        const mediaIndex = components.findIndex((component) => component.role === 'media')
        if (mediaIndex >= 0) {
          components[mediaIndex] = {
            ...components[mediaIndex],
            box: measuredInset.box,
            evidence: {
              source: 'reconciled',
              confidence: insetConfidence,
              note: 'Persistent pixel edges supply the centred inset-frame geometry.',
            },
          }
        }
      }
    }
    const fullFrameBackgrounds = components.filter((component) =>
      component.role === 'background_panel' &&
      component.box.width * component.box.height >= 0.95,
    )
    if (fullFrameBackgrounds.length > 0) {
      components = components.filter((component) => !fullFrameBackgrounds.includes(component))
      vision.warnings.push('full_frame_background_recorded_as_slide_property')
    }
    slideType = inferSlideTypeFromGeometry(slideType, components)
    if (slideType !== vision.slideType) {
      vision.warnings.push(`geometry_reclassified:${vision.slideType}->${slideType}`)
    }
    const backgroundTreatment = await measureBackgroundTreatment(params.buffer, components)
    const overlayTreatments = referenceOverlayTreatments(components).filter((treatment) =>
      treatment.box == null ||
      backgroundTreatment.box == null ||
      intersectionOverUnion(treatment.box, backgroundTreatment.box) < 0.82,
    )
    return referenceSlideAnalysisSchema.parse({
      version: 1,
      position: params.position,
      status: 'analysed',
      slideClass: vision.slideClass,
      slideType,
      components,
      backgroundTreatment,
      overlayTreatments,
      warnings: vision.warnings,
    })
  } catch (error) {
    return {
      version: 1,
      position: params.position,
      status: 'analysis_failed',
      slideType: 'unknown',
      components: measuredMedia
        ? [{
            role: 'media',
            box: measuredMedia.box,
            evidence: {
              source: 'pixel_segmentation',
              confidence: measuredMedia.confidence,
            },
          }]
        : [],
      warnings: [`vision_failed:${error instanceof Error ? error.message : String(error)}`],
    }
  }
}
