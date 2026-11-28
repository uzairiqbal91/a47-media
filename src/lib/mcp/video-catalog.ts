import { z } from 'zod'
import { GALLERY_PAGE_MAX } from '@/lib/mcp/gallery/constants'
import { mcpOpenAiFileSchema } from '@/lib/mcp/chat-photo-file'
import {
  AI_VIDEO_MODELS,
  getModelAudioDefault,
  getModelDurationBounds,
  getModelResolutionChoices,
  isHiddenVideoModel,
  seedanceReferenceLimits,
  type ModelId,
} from '@/lib/ai/ai-video-models'
import { MCP_VIDEO } from '@/lib/mcp/public-tools'

/** Consumer models this MCP server can start. Staff Studio models stay off this list. */
export const MCP_V1_VIDEO_MODEL_IDS = [
  'seedance-2-5',
  'seedance-2-5-flash',
  'kling-3-0',
  'kling-3-0-turbo',
  'kling-3-0-omni',
  'gemini-omni-flash',
  'wan3.0-t2v',
  'wan3.0-i2v',
  'happyhorse-1.1-t2v',
  'happyhorse-1.1-i2v',
  'minimax-h3-max',
] as const

export type McpV1VideoModelId = (typeof MCP_V1_VIDEO_MODEL_IDS)[number]

export const MCP_VIDEO_REFERENCE_ROLES = [
  'first_frame',
  'last_frame',
  'reference_image',
  'reference_video',
  'reference_audio',
] as const

export type McpVideoReferenceRole = (typeof MCP_VIDEO_REFERENCE_ROLES)[number]

export type McpVideoReferenceCap = {
  role: McpVideoReferenceRole
  max: number
  media: 'image' | 'video' | 'audio'
}

export type McpVideoModelListing = {
  id: McpV1VideoModelId
  label: string
  promptMax: number
  durations: { min: number; max: number; default: number }
  ratios: string[]
  resolutions: string[]
  audio: { mode: 'toggle'; default: boolean } | { mode: 'fixed'; on: true }
  references: McpVideoReferenceCap[]
}

const ROLE_MEDIA: Record<McpVideoReferenceRole, McpVideoReferenceCap['media']> = {
  first_frame: 'image',
  last_frame: 'image',
  reference_image: 'image',
  reference_video: 'video',
  reference_audio: 'audio',
}

export function isMcpV1VideoModel(modelId: string): modelId is McpV1VideoModelId {
  return (MCP_V1_VIDEO_MODEL_IDS as readonly string[]).includes(modelId)
}

function ratioChoices(modelId: ModelId): string[] {
  const ratio = (AI_VIDEO_MODELS[modelId].options as { ratio?: { choices?: readonly string[] } }).ratio
  return ratio?.choices ? [...ratio.choices] : []
}

function ratioDefault(modelId: ModelId): string | undefined {
  const ratio = (AI_VIDEO_MODELS[modelId].options as { ratio?: { default?: string } }).ratio
  if (!ratio) return undefined
  return ratio.default ?? '16:9'
}

/** Roles and caps come from the registry flags, not a second copy of the model list. */
export function referenceCapsForModel(modelId: string): McpVideoReferenceCap[] {
  if (!isMcpV1VideoModel(modelId) || isHiddenVideoModel(modelId)) return []
  const model = AI_VIDEO_MODELS[modelId]
  if (modelId === 'seedance-2-5' || modelId === 'seedance-2-5-flash') {
    const limits = seedanceReferenceLimits(modelId)
    const roles: McpVideoReferenceRole[] = [
      'first_frame',
      'last_frame',
      'reference_image',
      'reference_video',
      'reference_audio',
    ]
    return roles.map((role) => ({
      role,
      media: ROLE_MEDIA[role],
      max: role === 'first_frame' || role === 'last_frame'
        ? 1
        : role === 'reference_image'
          ? limits.maxImages
          : role === 'reference_video'
            ? limits.maxVideos
            : limits.maxAudio,
    }))
  }
  // No frame flag means text only (Gemini, Wan T2V, HappyHorse T2V). Kling Turbo sets the
  // flag to false and still takes one first frame. MiniMax sets it true, so it gets both frames.
  // An image-to-video model (requiresImage) always takes its first frame; Wan 3.0 I2V also sets
  // the flag for a last frame, HappyHorse 1.1 I2V does not (ENG-2453).
  const takesFirstFrame = 'supportsFirstLastFrame' in model || model.requiresImage === true
  if (!takesFirstFrame && !('supportsReferenceImages' in model && model.supportsReferenceImages === true)) {
    return []
  }
  const caps: McpVideoReferenceCap[] = []
  if (takesFirstFrame) {
    caps.push({ role: 'first_frame', max: 1, media: 'image' })
    if ('supportsFirstLastFrame' in model && model.supportsFirstLastFrame === true) {
      caps.push({ role: 'last_frame', max: 1, media: 'image' })
    }
  }
  const maxImages = 'maxReferenceImages' in model && typeof model.maxReferenceImages === 'number'
    ? model.maxReferenceImages
    : 0
  if ('supportsReferenceImages' in model && model.supportsReferenceImages === true && maxImages > 0) {
    caps.push({ role: 'reference_image', max: maxImages, media: 'image' })
  }
  return caps
}

export function listMcpVideoModels(): McpVideoModelListing[] {
  const listed: McpVideoModelListing[] = []
  for (const id of MCP_V1_VIDEO_MODEL_IDS) {
    if (isHiddenVideoModel(id)) continue
    const model = AI_VIDEO_MODELS[id]
    const bounds = getModelDurationBounds(id)
    const audioDefault = getModelAudioDefault(id)
    listed.push({
      id,
      label: model.label,
      promptMax: model.maxPromptChars,
      durations: { min: bounds.min, max: bounds.max, default: model.options.duration.default },
      ratios: ratioChoices(id),
      resolutions: [...getModelResolutionChoices(id)],
      audio: audioDefault === undefined
        ? { mode: 'fixed', on: true }
        : { mode: 'toggle', default: audioDefault },
      references: referenceCapsForModel(id),
    })
  }
  return listed
}

export function listVideoModelsText(): string {
  return JSON.stringify({ models: listMcpVideoModels() })
}

export function validateReferenceRoles(
  modelId: string,
  references: readonly { role: string }[],
): string | null {
  const listing = listMcpVideoModels().find((model) => model.id === modelId)
  if (!listing) return 'That video model is not available. Call list_video_models.'
  const counts = new Map<string, number>()
  for (const reference of references) {
    const cap = listing.references.find((item) => item.role === reference.role)
    if (!cap) return `${listing.label} does not take a ${reference.role.replaceAll('_', ' ')}.`
    const next = (counts.get(reference.role) ?? 0) + 1
    counts.set(reference.role, next)
    if (next > cap.max) {
      const noun = cap.max === 1 ? cap.role.replaceAll('_', ' ') : `${cap.role.replaceAll('_', ' ')}s`
      return `${listing.label} allows ${cap.max} ${noun}.`
    }
  }
  return null
}

/** Undefined for a model with no shape option (an image-to-video model takes its first frame's shape). */
export function mcpVideoRatioDefault(modelId: McpV1VideoModelId): string | undefined {
  return modelId === MCP_VIDEO.model ? '16:9' : ratioDefault(modelId)
}

export const mcpVideoReferenceSchema = z.strictObject({
  id: z.uuid(),
  role: z.enum(MCP_VIDEO_REFERENCE_ROLES),
})

export const mcpVideoStartSchema = z.object({
  prompt: z.string().trim().min(1).max(5000),
  model: z.string().trim().min(1).max(40).optional(),
  duration: z.number().int().min(1).max(30).optional(),
  ratio: z.string().trim().min(1).max(20).optional(),
  resolution: z.string().trim().min(1).max(10).optional(),
  generateAudio: z.boolean().optional(),
  negativePrompt: z.string().trim().max(500).optional(),
  confirmedUsageCents: z.number().int().min(0).max(1_000_000).optional(),
  references: z.array(mcpVideoReferenceSchema).max(50).optional(),
  photo: mcpOpenAiFileSchema.optional(),
  photoToken: z.string().trim().min(20).max(4000).optional(),
  referenceChoice: z.number().int().min(1).max(GALLERY_PAGE_MAX).optional(),
  idempotencyKey: z.string().trim().min(8).max(200).regex(/^[A-Za-z0-9_.:-]+$/).optional(),
})

export type McpVideoStartInput = z.infer<typeof mcpVideoStartSchema>
