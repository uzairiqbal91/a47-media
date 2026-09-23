import { z } from 'zod'

/**
 * ENG-738 Studio read shapes.
 * Reads: `studio_generations`, `studio_settings`, `studio_assets`.
 * Asset `storage_path` values live in the private `studio` bucket.
 * Spend is the team USD cap (`daily_cap_usd`), not publisher `credits`.
 */

export const studioAssetRefSchema = z.object({
  id: z.string().uuid(),
  kind: z.string(),
  storage_path: z.string(),
})

export const studioJobStatusSchema = z.object({
  id: z.string().uuid(),
  status: z.string(),
  kind: z.string(),
  model_id: z.string(),
  endpoint: z.string(),
  created_by: z.string().uuid(),
  created_at: z.string(),
  submitted_at: z.string().nullable(),
  completed_at: z.string().nullable(),
  error_message: z.string().nullable(),
  cost_estimate_usd: z.number(),
  assets: z.array(studioAssetRefSchema),
})

export type StudioJobStatus = z.infer<typeof studioJobStatusSchema>

export const studioJobEstimateSchema = z.object({
  id: z.string().uuid(),
  usd: z.number(),
  daily_cap_usd: z.number(),
})

export type StudioJobEstimate = z.infer<typeof studioJobEstimateSchema>
