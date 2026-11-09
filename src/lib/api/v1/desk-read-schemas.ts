import { z } from 'zod'

export type DeskReadResult<T> =
  | { ok: true; data: T }
  | { ok: false; reason: 'not_found' | 'forbidden' | 'server_error' }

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

export const mediaLibraryItemSchema = z.object({
  key: z.string(),
  id: z.string().uuid(),
  type: z.enum(['image', 'video', 'voice']),
  title: z.string(),
  createdAt: z.string(),
  status: z.string(),
  refunded: z.boolean(),
  isFavorite: z.boolean(),
  mediaUrl: z.string().nullable(),
  posterUrl: z.string().nullable().optional(),
  durationSeconds: z.number().nullable(),
  prompt: z.string().nullable(),
  model: z.string().nullable(),
  provider: z.string().nullable().optional(),
  queuePosition: z.number().nullable().optional(),
  errorMessage: z.string().nullable().optional(),
  reuploadStatus: z.string().nullable().optional(),
  modelLabel: z.string().nullable().optional(),
  voiceLabel: z.string().nullable().optional(),
  negativePrompt: z.string().nullable().optional(),
  videoOptions: z.record(z.string(), z.unknown()).nullable().optional(),
  audioSourceKind: z.enum(['voiceover', 'sound-scene', 'story-voice', 'reel-voice']).optional(),
  requestedDurationSeconds: z.number().nullable().optional(),
  creditsCharged: z.number().nullable().optional(),
})

export const mediaLibrarySchema = z.object({
  items: z.array(mediaLibraryItemSchema),
  nextCursor: z.string().nullable(),
})

export type MediaLibrary = z.infer<typeof mediaLibrarySchema>

export const CREDIT_TRANSACTION_TYPES = [
  'purchase',
  'deduction',
  'bonus',
  'refund',
  'reservation',
  'reservation_release',
] as const

export const creditTransactionSchema = z.object({
  id: z.string().uuid(),
  publisher_id: z.string().uuid(),
  type: z.string(),
  amount: z.number(),
  description: z.string().nullable(),
  related_run_id: z.string().uuid().nullable(),
  stripe_payment_id: z.string().nullable(),
  balance_after: z.number(),
  created_at: z.string(),
  workspace_id: z.string().uuid().nullable().optional(),
  dedupe_id: z.string().uuid().nullable().optional(),
  media_request_id: z.string().uuid().nullable().optional(),
})

export const creditTransactionsSchema = z.object({
  transactions: z.array(creditTransactionSchema),
  total: z.number(),
  page: z.number(),
  limit: z.number(),
})

export type CreditTransactions = z.infer<typeof creditTransactionsSchema>

export const creditTransactionDetailSchema = z.object({
  request: z
    .object({
      kind: z.string(),
      prompt: z.string(),
      negativePrompt: z.string().nullable(),
      settings: z.unknown(),
    })
    .nullable(),
})

export type CreditTransactionDetail = z.infer<typeof creditTransactionDetailSchema>

export const feedLaneSchema = z.enum(['trending', 'local_angle', 'calendar', 'evergreen'])

export const feedIdeaCardSchema = z.object({
  id: z.string().uuid(),
  clusterId: z.string().uuid(),
  lane: feedLaneSchema,
  score: z.number().nullable(),
  relevanceReasoning: z.string().nullable(),
  trendSignal: z.string().nullable(),
  credibility: z.number().nullable(),
  complianceFlag: z.enum(['clear', 'amber']),
  localizedAngle: z.string().nullable(),
})

export const feedLanesSchema = z.object({
  trending: z.array(feedIdeaCardSchema),
  local_angle: z.array(feedIdeaCardSchema),
  calendar: z.array(feedIdeaCardSchema),
  evergreen: z.array(feedIdeaCardSchema),
})

export const workspaceFeedSchema = z.object({
  state: z.enum(['ok', 'empty', 'all_filtered', 'no_source', 'screen_unavailable']),
  workspaceId: z.string().uuid(),
  forDate: z.string(),
  filteredCount: z.number(),
  lanes: feedLanesSchema,
  message: z.string().optional(),
})

export type WorkspaceFeed = z.infer<typeof workspaceFeedSchema>
