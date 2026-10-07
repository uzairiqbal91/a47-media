import { z } from 'zod'
import type { CarouselAiImageModel } from '@/lib/content/carousel-ai-models'
import { CAROUSEL_AI_REFERENCE_MODES, resolveCarouselAiImageModel } from '@/lib/content/carousel-ai-models'
import { CAROUSEL_TYPOGRAPHY_MODES } from '@/lib/content/carousel-typography-mode'
import { contentRenderStatusSchema } from '@/lib/api/v1/generation-status-schemas'

/**
 * Image models the carousel painter accepts. Kept equal to `CarouselAiImageModel`
 * so a new painter model fails this file instead of silently appearing on `/api/v1`.
 * Higgsfield is not in this list.
 */
const CAROUSEL_PAINT_IMAGE_MODELS = [
  'auto',
  'gpt-image-2.5-flare',
  'gpt-image-2.5-sunburst',
  'nano-banana-pro',
  'seedream',
  'seedream-pro',
] as const

type ListedImageModel = (typeof CAROUSEL_PAINT_IMAGE_MODELS)[number]
type _ImageModelsMatch =
  ListedImageModel extends CarouselAiImageModel
    ? CarouselAiImageModel extends ListedImageModel ? true : never
    : never
const _imageModelsMatch: _ImageModelsMatch = true
void _imageModelsMatch

/** ENG-1138 — retired ids an existing caller may still send; each paints on its replacement. */
const RETIRED_CAROUSEL_PAINT_IMAGE_MODELS = ['gpt-image-2'] as const

/** Body for `POST /api/v1/content/:id/render`. Empty object uses the cookie defaults. */
export const startContentPaintInputSchema = z.object({
  method: z.enum(['html_css', 'ai_reference']).optional(),
  imageModel: z.enum([...CAROUSEL_PAINT_IMAGE_MODELS, ...RETIRED_CAROUSEL_PAINT_IMAGE_MODELS])
    .transform((value) => resolveCarouselAiImageModel(value)!)
    .optional(),
  typographyMode: z.enum(CAROUSEL_TYPOGRAPHY_MODES).optional(),
  referenceMode: z.enum(CAROUSEL_AI_REFERENCE_MODES).optional(),
}).strict()

export type StartContentPaintInput = z.infer<typeof startContentPaintInputSchema>

/** Body for `POST /api/v1/content/:id/render/slides`. One carousel slide. Graphic is refused. */
export const startSlidePaintInputSchema = z.object({
  slideIndex: z.number().int().nonnegative(),
}).strict()

export type StartSlidePaintInput = z.infer<typeof startSlidePaintInputSchema>

/** Same document as `GET /api/v1/content/:id/render`. */
export const contentPaintStartResponseSchema = contentRenderStatusSchema

export type ContentPaintStartResponse = z.infer<typeof contentPaintStartResponseSchema>
