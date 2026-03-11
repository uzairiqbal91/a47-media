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
        choices: ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16', 'adaptive'] as const,
        labels: ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16', 'Smart'] as const,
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
        choices: ['480p', '720p', '1080p'] as const,
        default: '720p',
      },
      quantity: {
        label: 'Videos',
        type: 'range' as const,
        min: 1,
        max: 4,
        step: 1,
        default: 1,
        suffix: '',
      },
      generateAudio: {
        label: 'Output sound',
        type: 'boolean' as const,
        default: true,
        help: 'AI-generated sound effects and ambient audio',
      },
      watermark: {
        label: 'Watermark',
        type: 'boolean' as const,
        default: false,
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

/** Typed options for Seedance form submissions */
export interface SeedanceFormOptions {
  ratio: string
  duration: number
  resolution: string
  quantity: number
  generateAudio: boolean
  watermark: boolean
  firstFrameUrl?: string
  lastFrameUrl?: string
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
  status: 'pending' | 'processing' | 'completed' | 'failed' | 'cancelled'
  external_task_id?: string | null
  storage_path?: string | null
  video_url?: string | null
  duration_sec?: number | null
  error_message?: string | null
  created_at: string
  updated_at: string
  completed_at?: string | null
}
