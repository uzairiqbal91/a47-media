import { z } from 'zod'

export type DeskReadResult<T> =
  | { ok: true; data: T }
  | { ok: false; reason: 'not_found' | 'server_error' }

export const v1IdParamSchema = z.string().uuid()

export const workspaceSummarySchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  slug: z.string(),
  onboarding_status: z.string(),
  unlocked: z.boolean(),
})

export type WorkspaceSummary = z.infer<typeof workspaceSummarySchema>

export const workspaceContentItemSchema = z.object({
  id: z.string().uuid(),
  review_status: z.string().nullable(),
  spec_name: z.string(),
  created_at: z.string().nullable(),
  title: z.string(),
})

export const workspaceContentSchema = z.object({
  items: z.array(workspaceContentItemSchema),
})

export type WorkspaceContent = z.infer<typeof workspaceContentSchema>

export const mediaJobSchema = z.object({
  id: z.string().uuid(),
  status: z.string(),
  publisher_id: z.string().uuid(),
  video_url: z.string().nullable(),
  created_at: z.string(),
  completed_at: z.string().nullable(),
  error_message: z.string().nullable(),
  model: z.string(),
  provider: z.string(),
})

export type MediaJob = z.infer<typeof mediaJobSchema>

export const publisherCreditsSchema = z.object({
  balance: z.number(),
})

export type PublisherCredits = z.infer<typeof publisherCreditsSchema>
