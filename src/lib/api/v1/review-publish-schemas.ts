import { z } from 'zod'

export const reviewActionSchema = z.enum(['approve', 'reject'])

/** Body for `POST /api/v1/content/:id/review`. `review_status` is not accepted. */
export const reviewDecisionInputSchema = z.object({
  action: reviewActionSchema,
  rejection_reason: z.string().trim().min(1).max(4_000).optional(),
}).strict()

export type ReviewDecisionInput = z.infer<typeof reviewDecisionInputSchema>

export const reviewReadResponseSchema = z.object({
  role: z.literal('read'),
  content_output_id: z.string().uuid(),
  review_status: z.string().nullable(),
  regulated: z.boolean(),
  decision_path: z.enum(['content_feed', 'compliance']),
  compliance_piece: z.object({
    id: z.string().uuid(),
    status: z.string(),
  }).nullable(),
})

export type ReviewReadResponse = z.infer<typeof reviewReadResponseSchema>

export const reviewDecisionResponseSchema = z.object({
  role: z.literal('propose'),
  content_output_id: z.string().uuid(),
  action: reviewActionSchema,
  review_status: z.string().nullable(),
})

export type ReviewDecisionResponse = z.infer<typeof reviewDecisionResponseSchema>

export const publishEligibilityResponseSchema = z.object({
  role: z.literal('read'),
  content_output_id: z.string().uuid(),
  review_status: z.string().nullable(),
  regulated: z.boolean(),
  blockers: z.array(z.string()),
  /** Cheap gates passed. Claim check, compliance hash, and the live post still run at execute. */
  live_publish: z.enum(['blocked', 'needs_execute_gates']),
})

export type PublishEligibilityResponse = z.infer<typeof publishEligibilityResponseSchema>

/** Body for the Workbench dry-run. A live post is not this route. */
export const workbenchPublishInputSchema = z.object({
  confirm_internal_only: z.literal(true),
}).strict()

export const workbenchPublishResponseSchema = z.object({
  role: z.literal('execute'),
  channel: z.literal('workbench'),
  live: z.literal(false),
  content_output_id: z.string().uuid(),
  published: z.literal('internal'),
  review_status: z.literal('published'),
})

export const SOCIAL_PLATFORMS = ['instagram', 'facebook', 'x', 'linkedin', 'youtube', 'tiktok'] as const

export const socialPublishInputSchema = z.object({
  confirm_execute: z.literal(true),
  platform: z.enum(SOCIAL_PLATFORMS),
  postType: z.string().trim().min(1).max(64).optional(),
  includeSources: z.boolean().optional(),
}).strict()

export type SocialPublishInput = z.infer<typeof socialPublishInputSchema>

export const socialPublishResponseSchema = z.object({
  role: z.literal('execute'),
  channel: z.literal('social'),
  content_output_id: z.string().uuid(),
  platform: z.enum(SOCIAL_PLATFORMS),
  status: z.enum(['uploading', 'unknown']),
  post_row_id: z.string().nullable(),
  external_id: z.string().nullable(),
  retry_safe: z.boolean(),
})

export const wordpressPublishInputSchema = z.object({
  confirm_execute: z.literal(true),
  postStatus: z.enum(['publish', 'draft']).optional(),
  category: z.string().trim().min(1).max(200).optional(),
  title: z.string().trim().min(1).max(300).optional(),
}).strict()

export type WordpressPublishInput = z.infer<typeof wordpressPublishInputSchema>

export const wordpressPublishResponseSchema = z.object({
  role: z.literal('execute'),
  channel: z.literal('wordpress'),
  content_output_id: z.string().uuid(),
  status: z.enum(['completed', 'already_published']),
  external_id: z.string().nullable(),
  url: z.string().nullable(),
  post_status: z.string().nullable(),
  /** Set when the post went out without its featured picture (ENG-588). */
  warning: z.string().optional(),
})

export const complianceApproveInputSchema = z.object({
  expectedVersion: z.number().int().positive().optional(),
}).strict()

export const complianceRejectInputSchema = z.object({
  reason: z.string().trim().min(1).max(4_000),
  expectedVersion: z.number().int().positive().optional(),
}).strict()

export const complianceSubmitInputSchema = z.object({}).strict()

export const complianceDecisionResponseSchema = z.object({
  role: z.literal('propose'),
  piece_id: z.string().uuid(),
  action: z.enum(['approve', 'reject', 'submit']),
  status: z.string(),
})

export type ComplianceDecisionResponse = z.infer<typeof complianceDecisionResponseSchema>
