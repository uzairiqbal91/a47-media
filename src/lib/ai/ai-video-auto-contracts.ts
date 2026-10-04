import { z } from 'zod'

export const AUTO_VIDEO_POLICY_VERSION = 1
export const MAX_VIDEO_ROUTER_THUMBNAIL_CHARS = 512_000
export const AUTO_VIDEO_OPERATIONS = [
  'create', 'animate_image', 'reference_guided', 'attach_audio', 'edit_video', 'motion_transfer',
] as const
export const AUTO_VIDEO_REFERENCE_USES = [
  'source_image', 'visual_reference', 'character_reference', 'reference_video',
  'audio_reference', 'audio_track', 'edit_video', 'appearance_image', 'motion_video',
] as const

export const autoVideoReferenceSchema = z.object({
  id: z.string().uuid(),
  type: z.enum(['image', 'video', 'audio']),
  url: z.string().url(),
  durationSec: z.number().finite().positive().optional(),
  // Browser observations for recommendation context, not verified media properties.
  width: z.number().int().positive().max(65_535).optional(),
  height: z.number().int().positive().max(65_535).optional(),
}).strict()

export const autoVideoInputsSchema = z.object({
  prompt: z.string().trim().min(1).max(5_000),
  references: z.array(autoVideoReferenceSchema).max(12),
}).strict().superRefine(({ references }, ctx) => {
  references.forEach((reference, index) => {
    if ((reference.width === undefined) !== (reference.height === undefined) ||
      (reference.type !== 'video' && reference.width !== undefined)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['references', index], message: 'Video dimensions must be supplied together for a video reference' })
    }
  })
  for (const [type, max] of [['image', 9], ['video', 3], ['audio', 3]] as const) {
    if (references.filter(ref => ref.type === type).length > max) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['references'], message: `Maximum ${max} ${type} references allowed` })
    }
  }
  if (new Set(references.map(ref => ref.id)).size !== references.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['references'], message: 'Reference IDs must be unique' })
  }
})

const referenceUseSchema = z.object({
  referenceIndex: z.number().int().nonnegative(),
  use: z.enum(AUTO_VIDEO_REFERENCE_USES),
}).strict()

export const autoVideoRouterCandidateSchema = z.object({
  model: z.string().min(1).max(100),
  operation: z.enum(AUTO_VIDEO_OPERATIONS),
  referenceUses: z.array(referenceUseSchema).max(12),
}).strict()

export const autoVideoPublicSettingsSchema = z.object({
  duration: z.union([z.number().finite().positive(), z.literal('provider_determined')]),
  ratio: z.enum(['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', 'adaptive', 'source_derived']),
  resolution: z.enum(['480p', '720p', '1080p', '720P', '1080P', 'provider_determined']),
  audio: z.enum(['generated', 'off', 'native', 'original', 'reference', 'track']),
}).strict()

export const autoVideoPlanSchema = z.object({
  version: z.literal(1),
  policyVersion: z.literal(AUTO_VIDEO_POLICY_VERSION),
  inputFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  model: z.string().min(1).max(100),
  operation: z.enum(AUTO_VIDEO_OPERATIONS),
  referenceUses: z.array(referenceUseSchema).max(12),
  settings: autoVideoPublicSettingsSchema,
  quantity: z.literal(1),
  estimatedCredits: z.number().finite().int().positive(),
  estimateKind: z.enum(['exact', 'maximum_hold', 'provider_reconciled']),
  reasonCode: z.enum(['text_generation', 'image_animation', 'reference_guidance', 'audio_attachment', 'video_edit', 'motion_transfer']),
  reason: z.string().min(1).max(500),
  warnings: z.array(z.string().min(1).max(500)).max(4),
  source: z.enum(['ai', 'deterministic']),
}).strict()

export type AutoVideoReference = z.infer<typeof autoVideoReferenceSchema>
export type AutoVideoInputs = z.infer<typeof autoVideoInputsSchema>
export type AutoVideoRouterCandidate = z.infer<typeof autoVideoRouterCandidateSchema>
export type AutoVideoOperation = typeof AUTO_VIDEO_OPERATIONS[number]
export type AutoVideoReferenceUse = typeof AUTO_VIDEO_REFERENCE_USES[number]
export type AutoVideoPublicSettings = z.infer<typeof autoVideoPublicSettingsSchema>
export type AutoVideoPlan = z.infer<typeof autoVideoPlanSchema>
export type AutoVideoReasonCode = AutoVideoPlan['reasonCode']
