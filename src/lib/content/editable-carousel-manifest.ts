import { z } from 'zod'

const unit = z.number().min(0).max(1)
const positiveUnit = z.number().positive().max(1)

export const editableCarouselBoxSchema = z.object({
  x: unit,
  y: unit,
  width: positiveUnit,
  height: positiveUnit,
}).strict().refine(
  (box) => box.x + box.width <= 1.000001 && box.y + box.height <= 1.000001,
  { message: 'Element box must remain inside the canvas.' },
)

const elementBase = {
  id: z.string().min(1),
  name: z.string().min(1),
  box: editableCarouselBoxSchema,
  zIndex: z.number().int(),
  locked: z.boolean().default(false),
  visibility: z.enum(['visible', 'hidden']).optional(),
  origin: z.enum(['detected', 'inferred', 'operator']),
  confidence: z.number().min(0).max(1).optional(),
  warnings: z.array(z.string()).default([]),
}

const imageElementSchema = z.object({
  ...elementBase,
  type: z.literal('image'),
  src: z.string().min(1),
  fit: z.enum(['cover', 'contain', 'fill']).default('cover'),
  objectPosition: z.string().default('50% 50%'),
  alt: z.string().default(''),
}).strict()

const rectangleElementSchema = z.object({
  ...elementBase,
  type: z.literal('rectangle'),
  fill: z.string().min(1).optional(),
  strokeColor: z.string().min(1).optional(),
  strokeWidthPx: z.number().min(0).optional(),
  borderRadiusPx: z.number().min(0).default(0),
}).strict().superRefine((element, context) => {
  const hasFill = Boolean(element.fill)
  const hasStroke = Boolean(element.strokeColor && (element.strokeWidthPx ?? 0) > 0)
  if (!hasFill && !hasStroke) {
    context.addIssue({
      code: 'custom',
      path: ['fill'],
      message: 'Rectangle needs a fill or a visible stroke.',
    })
  }
})

const gradientElementSchema = z.object({
  ...elementBase,
  type: z.literal('gradient'),
  from: z.string().min(1),
  to: z.string().min(1),
  direction: z.enum(['to-bottom', 'to-top', 'to-left', 'to-right']),
}).strict()

const textSpanSchema = z.object({
  text: z.string().min(1),
  color: z.string().optional(),
  fontWeight: z.number().int().min(100).max(1000).optional(),
}).strict()

const textElementSchema = z.object({
  ...elementBase,
  type: z.literal('text'),
  text: z.string(),
  spans: z.array(textSpanSchema).default([]),
  color: z.string().min(1),
  fontFamily: z.string().min(1),
  detectedFontFamily: z.string().min(1).optional(),
  fontSelection: z.enum(['exact', 'substituted']).optional(),
  fontMatchScore: z.number().min(0).max(1).optional(),
  fontMatchSource: z.enum(['prompt_reference', 'visual_match', 'category_fallback']).optional(),
  fontMatchAlternatives: z.array(z.object({
    family: z.string().min(1),
    weight: z.number().int().min(100).max(1000),
    score: z.number().min(0).max(1),
  }).strict()).max(3).optional(),
  reconstruction: z.object({
    mode: z.enum(['editable_reconstruction', 'visual_fallback']),
    lines: z.array(z.string().min(1)).min(1),
    fontMatchScore: z.number().min(0).max(1),
    layoutSimilarity: z.number().min(0).max(1),
    reasonCodes: z.array(z.string().min(1)),
  }).strict().optional(),
  requestedFontSizePx: z.number().positive().optional(),
  fontSizePx: z.number().positive(),
  fontWeight: z.number().int().min(100).max(1000),
  italic: z.boolean().optional(),
  lineHeight: z.number().positive(),
  /**
   * Exact baseline-to-baseline distance measured from pixels (Seedream layers). When present the
   * exporter writes it as fixed line spacing and keeps the measured font size instead of refitting.
   */
  lineSpacingPx: z.number().positive().optional(),
  letterSpacingEm: z.number().min(-0.12).max(0.3).optional(),
  align: z.enum(['left', 'center', 'right']).default('left'),
  paddingPx: z.number().min(0).default(0),
  background: z.string().optional(),
  borderRadiusPx: z.number().min(0).default(0),
  maxLines: z.number().int().positive().optional(),
}).strict()

export const editableCarouselElementSchema = z.discriminatedUnion('type', [
  imageElementSchema,
  rectangleElementSchema,
  gradientElementSchema,
  textElementSchema,
])

export const editableCarouselManifestSchema = z.object({
  manifestVersion: z.literal(1),
  revision: z.number().int().positive(),
  canvas: z.object({
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    background: z.string().min(1),
  }).strict(),
  provenance: z.object({
    fixture: z.string().min(1),
    sourceVariantId: z.string().min(1),
    sourceMethod: z.string().min(1),
  }).strict(),
  elements: z.array(editableCarouselElementSchema).min(1),
}).strict().superRefine((manifest, context) => {
  const seen = new Set<string>()
  for (const [index, element] of manifest.elements.entries()) {
    if (seen.has(element.id)) {
      context.addIssue({
        code: 'custom',
        path: ['elements', index, 'id'],
        message: `Duplicate element id: ${element.id}`,
      })
    }
    seen.add(element.id)
  }
})

export const editableCarouselExportClassificationSchema = z.enum([
  'layered',
  'partial',
  'unavailable',
])

export const editableCarouselDocumentSchema = z.object({
  documentVersion: z.literal(1),
  classification: editableCarouselExportClassificationSchema,
  reasonCodes: z.array(z.string().min(1)),
  warnings: z.array(z.string()),
  slides: z.array(editableCarouselManifestSchema).min(1),
}).strict().superRefine((document, context) => {
  if (document.classification === 'layered' && document.reasonCodes.length > 0) {
    context.addIssue({
      code: 'custom',
      path: ['reasonCodes'],
      message: 'Layered exports cannot carry downgrade reason codes.',
    })
  }
})

export type EditableCarouselBox = z.infer<typeof editableCarouselBoxSchema>
export type EditableCarouselElement = z.infer<typeof editableCarouselElementSchema>
export type EditableCarouselManifest = z.infer<typeof editableCarouselManifestSchema>
export type EditableCarouselExportClassification = z.infer<typeof editableCarouselExportClassificationSchema>
export type EditableCarouselDocument = z.infer<typeof editableCarouselDocumentSchema>

export function parseEditableCarouselManifest(value: unknown): EditableCarouselManifest {
  return editableCarouselManifestSchema.parse(value)
}

export function parseEditableCarouselDocument(value: unknown): EditableCarouselDocument {
  return editableCarouselDocumentSchema.parse(value)
}

export function normalizedBoxToPixels(
  box: EditableCarouselBox,
  canvas: { width: number; height: number },
): { x: number; y: number; width: number; height: number } {
  return {
    x: box.x * canvas.width,
    y: box.y * canvas.height,
    width: box.width * canvas.width,
    height: box.height * canvas.height,
  }
}

export function pixelBoxToNormalized(
  box: { x: number; y: number; width: number; height: number },
  canvas: { width: number; height: number },
): EditableCarouselBox {
  return editableCarouselBoxSchema.parse({
    x: box.x / canvas.width,
    y: box.y / canvas.height,
    width: box.width / canvas.width,
    height: box.height / canvas.height,
  })
}

export function serializeEditableCarouselManifest(manifest: EditableCarouselManifest): string {
  return `${JSON.stringify(parseEditableCarouselManifest(manifest), null, 2)}\n`
}
