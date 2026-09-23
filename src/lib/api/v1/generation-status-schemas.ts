import { z } from 'zod'

/** The only states a Bearer status read may return. */
export const observableStatusSchema = z.enum(['queued', 'running', 'ready', 'failed'])

export type ObservableStatus = z.infer<typeof observableStatusSchema>

export const publisherGenerationKindSchema = z.enum(['image', 'video', 'voice'])

export type PublisherGenerationKind = z.infer<typeof publisherGenerationKindSchema>

export const publisherGenerationSchema = z.object({
  id: z.string().uuid(),
  kind: publisherGenerationKindSchema,
  status: observableStatusSchema,
  publisher_id: z.string().uuid(),
  created_at: z.string(),
  completed_at: z.string().nullable(),
  error_message: z.string().nullable(),
  output_url: z.string().nullable(),
})

export type PublisherGeneration = z.infer<typeof publisherGenerationSchema>

export const renderVariantStatusSchema = z.object({
  id: z.string().uuid(),
  status: observableStatusSchema,
  is_selected: z.boolean(),
  image_count: z.number().int().nonnegative(),
  attempt_number: z.number().int().positive(),
  updated_at: z.string(),
})

export const contentRenderStatusSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(['carousel', 'graphic']),
  spec_name: z.string(),
  status: observableStatusSchema,
  rendered_slides: z.number().int().nonnegative(),
  expected_slides: z.number().int().positive().nullable(),
  variants: z.array(renderVariantStatusSchema),
  slide_regen: z.object({
    status: observableStatusSchema,
    variant_id: z.string().uuid().nullable(),
  }),
})

export type ContentRenderStatus = z.infer<typeof contentRenderStatusSchema>
