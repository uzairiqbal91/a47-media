/**
 * AI Video Generator — model configuration
 * Shared between frontend (form options) and backend (validation + API calls).
 */

export const AI_VIDEO_MODELS = {
  'seedance-1-5': {
    label: 'Seedance 1.5',
    provider: 'byteplus-modelark' as const,
    modelId: 'seedance-1-5-pro-251215',
    description: 'BytePlus — high motion, cinematic quality, built-in audio',
    maxPromptChars: 1500,
    maxNegativePromptChars: 500,
    options: {
      ratio: {
        label: 'Aspect Ratio',
        type: 'icon-grid' as const,
        choices: ['16:9', '4:3', '1:1', '3:4', '9:16', 'adaptive'] as const,
        labels: ['16:9', '4:3', '1:1', '3:4', '9:16', 'Smart'] as const,
        default: '16:9',
      },
      duration: {
        label: 'Duration',
        type: 'range' as const,
        min: 4,
        max: 12,
        step: 1,
        default: 5,
        suffix: 's',
      },
      resolution: {
        label: 'Resolution',
        type: 'pill-group' as const,
        choices: ['720p', '1080p'] as const,
        default: '720p',
      },
      quantity: {
        label: 'Videos',
        type: 'range' as const,
        min: 1,
        max: 4,
        step: 1,
        default: 2,
        suffix: '',
      },
      generateAudio: {
        label: 'Output sound',
        type: 'boolean' as const,
        default: true,
        help: 'AI-generated sound effects and ambient audio',
      },
    },
  },
} as const

export type ModelId = keyof typeof AI_VIDEO_MODELS

/** Display labels for video cards — includes legacy models for historical rows */
export const MODEL_LABELS: Record<string, string> = {
  'seedance-1-5': 'Seedance 1.5',
  'wan-2-6-t2v': 'Wan 2.6',  // keep for historical rows display
}

/** Derive resolution type from model config for compile-time safety */
export type SeedanceResolution = (typeof AI_VIDEO_MODELS)['seedance-1-5']['options']['resolution']['choices'][number]

/** Typed options for Seedance form submissions */
export interface SeedanceFormOptions {
  ratio: (typeof AI_VIDEO_MODELS)['seedance-1-5']['options']['ratio']['choices'][number]
  duration: number
  resolution: SeedanceResolution
  quantity: number
  generateAudio: boolean
  firstFrameUrl?: string
  lastFrameUrl?: string
  referenceImageUrl?: string
}

/** Credit cost multipliers — keyed by resolution for exhaustive checking */
/** Type guard for SeedanceResolution — validates against model config choices */
export function isSeedanceResolution(value: unknown): value is SeedanceResolution {
  return typeof value === 'string' && (AI_VIDEO_MODELS['seedance-1-5'].options.resolution.choices as readonly string[]).includes(value)
}

const RESOLUTION_MULTIPLIERS: Record<SeedanceResolution, number> = {
  '720p': 1,
  '1080p': 2,
}

/** Calculate credit cost for a single video: duration × resolution multiplier */
export function calculateVideoCreditCost(duration: number, resolution: SeedanceResolution): number {
  return duration * RESOLUTION_MULTIPLIERS[resolution]
}

export function isValidModelId(id: string): id is ModelId {
  return id in AI_VIDEO_MODELS
}

export function getDefaultOptions(modelId: ModelId): Record<string, unknown> {
  const model = AI_VIDEO_MODELS[modelId]
  const defaults: Record<string, unknown> = {}
  for (const [key, opt] of Object.entries(model.options)) {
    defaults[key] = opt.default
  }
  return defaults
}

/** Type for a video generation record from the database */
export interface AiVideoGeneration {
  id: string
  publisher_id: string
  prompt: string
  negative_prompt?: string | null
  model: ModelId
  options: Record<string, unknown>
  status: 'pending' | 'processing' | 'downloading' | 'completed' | 'failed' | 'cancelled'
  external_task_id?: string | null
  storage_path?: string | null
  video_url?: string | null
  duration_sec?: number | null
  error_message?: string | null
  credit_cost: number
  credits_refunded: boolean
  storage_provider: 'supabase' | 'tos'
  created_at: string
  updated_at: string
  completed_at?: string | null
  queue_position?: number | null
  parent_video_id?: string | null
  reupload_status?: 'pending' | 'uploading' | 'completed' | 'failed' | null
}
