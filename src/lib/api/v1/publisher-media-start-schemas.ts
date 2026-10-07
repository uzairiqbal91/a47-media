import { z } from 'zod'
import {
  MAX_BATCH_SIZE,
  MAX_NEGATIVE_PROMPT_LENGTH,
  MAX_PROMPT_LENGTH,
  MAX_REFERENCE_IMAGES,
  VALID_GPT_QUALITIES,
  VALID_GPT_SIZES,
  RETIRED_IMAGE_MODELS,
  resolveImageModelChoice,
  VALID_MODELS,
} from '@/lib/ai/ai-image-models'
import { publisherGenerationSchema } from '@/lib/api/v1/generation-status-schemas'

/** Same text `deduct_credits` raises. v1 returns this string and no extra fields. */
export const INSUFFICIENT_CREDITS_ERROR = 'Insufficient credits'

export const startPublisherImageInputSchema = z.object({
  prompt: z.string().trim().min(1).max(MAX_PROMPT_LENGTH),
  // ENG-1138 — a retired id is still accepted and read as its replacement.
  model: z.enum([...VALID_MODELS, ...Object.keys(RETIRED_IMAGE_MODELS) as Array<keyof typeof RETIRED_IMAGE_MODELS>])
    .transform((model) => resolveImageModelChoice(model))
    .optional(),
  count: z.number().int().min(1).max(MAX_BATCH_SIZE).optional(),
  size: z.string().trim().min(1).max(32).optional(),
  negative_prompt: z.string().max(MAX_NEGATIVE_PROMPT_LENGTH).optional(),
  reference_image_urls: z.array(z.string().min(1).max(2000)).max(MAX_REFERENCE_IMAGES).optional(),
  watermark: z.boolean().optional(),
  quality: z.enum(VALID_GPT_QUALITIES).optional(),
  gpt_size: z.enum(VALID_GPT_SIZES).optional(),
}).strict()

export const startPublisherVideoInputSchema = z.object({
  prompt: z.string().trim().min(1).max(5000),
  model: z.string().trim().min(1).max(80),
  negativePrompt: z.string().max(500).optional(),
  options: z.record(z.string(), z.unknown()).optional(),
  parentVideoId: z.string().uuid().optional(),
  draftPreview: z.boolean().optional(),
}).strict()

export const startPublisherVoiceInputSchema = z.object({
  text: z.string().trim().min(1).max(10_000),
  voice: z.discriminatedUnion('type', [
    z.object({
      type: z.literal('stock'),
      model: z.string().trim().min(1).max(80),
      voiceId: z.string().trim().min(1).max(80),
    }).strict(),
    z.object({
      type: z.literal('clone'),
      cloneId: z.string().uuid(),
    }).strict(),
  ]),
  generationId: z.string().uuid().optional(),
}).strict()

export const publisherMediaStartResponseSchema = z.object({
  generations: z.array(publisherGenerationSchema).min(1),
})

export type PublisherMediaStartResponse = z.infer<typeof publisherMediaStartResponseSchema>
