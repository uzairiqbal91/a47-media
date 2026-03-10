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
        type: 'select' as const,
        choices: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'] as const,
        default: '16:9',
      },
      duration: {
        label: 'Duration',
        type: 'select' as const,
        choices: [5, 10] as const,
        default: 5,
        suffix: 's',
      },
      generateAudio: {
        label: 'Generate Audio',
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
  'wan-2-6-t2v': {
    label: 'Wan 2.6',
    provider: 'dashscope' as const,
    modelId: 'wan2.6-t2v',
    description: 'Alibaba DashScope — creative, detailed, up to 15s duration',
    maxPromptChars: 1500,
    maxNegativePromptChars: 500,
    options: {
      size: {
        label: 'Resolution',
        type: 'select' as const,
        choices: [
          { label: '16:9 (1280×720)',      value: '1280*720' },
          { label: '9:16 (720×1280)',      value: '720*1280' },
          { label: '16:9 HD (1920×1080)', value: '1920*1080' },
          { label: '9:16 HD (1080×1920)', value: '1080*1920' },
          { label: '1:1 (960×960)',        value: '960*960' },
        ] as const,
        default: '1280*720',
      },
      duration: {
        label: 'Duration',
        type: 'range' as const,
        min: 2,
        max: 15,
        default: 5,
        suffix: 's',
      },
      promptExtend: {
        label: 'AI Prompt Enhancement',
        type: 'boolean' as const,
        default: true,
        help: 'LLM rewrites your prompt for better results',
      },
      watermark: {
        label: 'AI Watermark',
        type: 'boolean' as const,
        default: false,
      },
    },
  },
} as const

export type ModelId = keyof typeof AI_VIDEO_MODELS

export function isValidModelId(id: string): id is ModelId {
  return id in AI_VIDEO_MODELS
}

/** Human-readable labels derived from the model registry */
export const MODEL_LABELS: Record<ModelId, string> = Object.fromEntries(
  Object.entries(AI_VIDEO_MODELS).map(([k, v]) => [k, v.label])
) as Record<ModelId, string>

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
