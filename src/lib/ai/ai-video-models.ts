/**
 * AI Video Generator — model configuration
 * Shared between frontend (form options) and backend (validation + API calls).
 */

import {
  BYTEPLUS_TAX_MULTIPLIER,
  SEEDANCE_2_PROVIDER_USD_PER_MILLION_TOKENS,
  SEEDANCE_TOKENS_PER_SECOND,
  SEEDANCE_WITH_VIDEO_MINIMUM_COMBINED_SECONDS,
  VIDEO_COST_USD_PER_SECOND,
  seedanceTokenCents,
  videoUsageCents,
} from '@/lib/usage/prices'

export { BYTEPLUS_TAX_MULTIPLIER, SEEDANCE_WITH_VIDEO_MINIMUM_COMBINED_SECONDS }

export const HAPPYHORSE_R2V_MAX_REFERENCE_IMAGES = 9
export const HAPPYHORSE_R2V_MAX_REFERENCE_IMAGE_MB = 20
export const HAPPYHORSE_R2V_MIN_REFERENCE_IMAGE_PX = 300
export const HAPPYHORSE_R2V_MAX_REFERENCE_IMAGE_PX = 6000

/**
 * MiniMax H3 Max through fal. Native audio is always on (no toggle). The duration range and
 * the 768p default are from fal's public pages and are confirmed on our own account during the
 * price-confirmation runs (ENG-1135).
 */
const MINIMAX_H3_SHARED_OPTIONS = {
  duration: {
    label: 'Duration',
    type: 'range' as const,
    min: 2,
    max: 15,
    step: 1,
    default: 5,
    suffix: 's',
  },
  resolution: {
    label: 'Resolution',
    type: 'pill-group' as const,
    choices: ['480p', '768p', '1080p'] as const,
    default: '768p',
  },
  quantity: {
    label: 'Videos',
    type: 'range' as const,
    min: 1,
    max: 1,
    step: 1,
    default: 1,
    suffix: '',
  },
}

/**
 * ENG-1729: the DashScope model every Wan 3.0 mode calls — Prime, the faster tier. Was
 * `wan3.0-video`. Rows store our registry keys (`wan3.0-t2v` …), never this, and running tasks
 * are polled by task id, so swapping it moves only new submissions.
 */
export const WAN3_WIRE_MODEL = 'wan3.0-video-prime'

export const AI_VIDEO_MODELS = {
  'seedance-1-5': {
    label: 'Seedance 1.5',
    provider: 'byteplus' as const,
    hidden: true as const,
    modelId: 'seedance-1-5-pro-251215',
    description: 'BytePlus — high motion, cinematic quality, built-in audio',
    maxPromptChars: 1500,
    maxNegativePromptChars: 500,
    requiresImage: false as const,
    requiresReferences: false as const,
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
        max: 2,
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
  'seedance-2-5': {
    label: 'Seedance 2.5',
    provider: 'byteplus' as const,
    modelId: 'dreamina-seedance-2-5-260628',
    description: 'BytePlus — multimodal references (images, video, audio), native audio',
    maxPromptChars: 5000,
    maxNegativePromptChars: 500,
    requiresImage: false as const,
    requiresReferences: false as const,
    supportsMultimodalRefs: true,
    supportsFirstLastFrame: true,
    // BytePlus rejects an explicit ratio on strict-frame generation (a request pinning
    // first_frame and/or last_frame) with InvalidParameter.TaskTypeConstraint — the output
    // must inherit the frame's aspect ratio, so `adaptive` is the only accepted value.
    // ENG-356: nine live 9:16 first+last requests failed this way before it was declared here.
    // Config-driven (R12) rather than a modelId comparison, so the dated provider id above
    // stays the single place it is written and a second constrained model is one line here.
    strictFrameRatio: 'adaptive',
    options: {
      ratio: {
        label: 'Aspect Ratio',
        type: 'icon-grid' as const,
        choices: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', 'adaptive'] as const,
        labels: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', 'Smart'] as const,
        default: 'adaptive',
      },
      duration: { label: 'Duration', type: 'range' as const, min: 4, max: 30, step: 1, default: 5, suffix: 's' },
      // BytePlus model list for dreamina-seedance-2-5-260628: 480p, 720p, 1080p. No 4K.
      // These pills are finished clips. Preview is still the separate 480p draft that can
      // be promoted to the same take at 1080p. Default is 480p so the first generate
      // holds the smaller credit amount (6 credits for 5s, not 10).
      resolution: { label: 'Resolution', type: 'pill-group' as const, choices: ['480p', '720p', '1080p'] as const, default: '480p' },
      quantity: { label: 'Videos', type: 'range' as const, min: 1, max: 2, step: 1, default: 1, suffix: '' },
      generateAudio: {
        label: 'Output sound',
        type: 'boolean' as const,
        default: true,
        help: 'AI-generated sound effects, voice, and background music',
      },
    },
  },
  // ENG-2134: BytePlus ModelArk, live 15 Nov 2026. 480p / 720p only, 4–30 s, native audio, the same
  // tasks as 2.5 (text, first/last frame, references, edit, extend) but no 480p draft preview, and
  // 20 reference files (10 images, 5 clips, 5 audio). Billed on its own token rate
  // (`SEEDANCE_25_FLASH_PROVIDER_USD_PER_MILLION_TOKENS`), reconciled like 2.5.
  'seedance-2-5-flash': {
    label: 'Seedance 2.5 Flash',
    provider: 'byteplus' as const,
    modelId: 'dreamina-seedance-2-5-flash-261115',
    description: 'BytePlus — about twice as fast as Seedance 2.5, up to 720p, native audio',
    maxPromptChars: 5000,
    maxNegativePromptChars: 500,
    requiresImage: false as const,
    requiresReferences: false as const,
    supportsMultimodalRefs: true,
    supportsFirstLastFrame: true,
    strictFrameRatio: 'adaptive',
    options: {
      ratio: {
        label: 'Aspect Ratio',
        type: 'icon-grid' as const,
        choices: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', 'adaptive'] as const,
        labels: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', 'Smart'] as const,
        default: 'adaptive',
      },
      duration: { label: 'Duration', type: 'range' as const, min: 4, max: 30, step: 1, default: 5, suffix: 's' },
      resolution: { label: 'Resolution', type: 'pill-group' as const, choices: ['480p', '720p'] as const, default: '480p' },
      quantity: { label: 'Videos', type: 'range' as const, min: 1, max: 2, step: 1, default: 1, suffix: '' },
      generateAudio: {
        label: 'Output sound',
        type: 'boolean' as const,
        default: true,
        help: 'AI-generated sound effects, voice, and background music',
      },
    },
  },
  'seedance-2-0': {
    label: 'Seedance 2.0',
    provider: 'byteplus' as const,
    modelId: 'dreamina-seedance-2-0-260128',
    description: 'BytePlus — multimodal references (images, video, audio), native audio',
    maxPromptChars: 5000,
    maxNegativePromptChars: 500,
    requiresImage: false as const,
    requiresReferences: false as const,
    supportsMultimodalRefs: true,
    supportsFirstLastFrame: true,
    options: {
      ratio: {
        label: 'Aspect Ratio',
        type: 'icon-grid' as const,
        choices: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', 'adaptive'] as const,
        labels: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', 'Smart'] as const,
        default: 'adaptive',
      },
      duration: {
        label: 'Duration',
        type: 'range' as const,
        min: 4,
        max: 15,
        step: 1,
        default: 5,
        suffix: 's',
      },
      resolution: {
        label: 'Resolution',
        type: 'pill-group' as const,
        choices: ['720p', '1080p', '4k'] as const,
        default: '720p',
      },
      quantity: {
        label: 'Videos',
        type: 'range' as const,
        min: 1,
        max: 2,
        step: 1,
        default: 1,
        suffix: '',
      },
      generateAudio: {
        label: 'Output sound',
        type: 'boolean' as const,
        default: true,
        help: 'AI-generated sound effects, voice, and background music',
      },
    },
  },
  // Hidden as of ENG-882. Seedance 2.5 and Seedance 2.0 stay in the picker.
  // Keep these rows so a video already made, or still rendering, can finish and play.
  'seedance-2-0-fast': {
    label: 'Seedance 2.0 Fast',
    provider: 'byteplus' as const,
    hidden: true as const,
    modelId: 'dreamina-seedance-2-0-fast-260128',
    description: 'BytePlus — faster generation, ~20% cheaper',
    maxPromptChars: 5000,
    maxNegativePromptChars: 500,
    requiresImage: false as const,
    requiresReferences: false as const,
    supportsMultimodalRefs: true,
    supportsFirstLastFrame: true,
    options: {
      ratio: {
        label: 'Aspect Ratio',
        type: 'icon-grid' as const,
        choices: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', 'adaptive'] as const,
        labels: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', 'Smart'] as const,
        default: 'adaptive',
      },
      duration: {
        label: 'Duration',
        type: 'range' as const,
        min: 4,
        max: 15,
        step: 1,
        default: 5,
        suffix: 's',
      },
      resolution: {
        label: 'Resolution',
        type: 'pill-group' as const,
        choices: ['720p'] as const,
        default: '720p',
      },
      quantity: {
        label: 'Videos',
        type: 'range' as const,
        min: 1,
        max: 2,
        step: 1,
        default: 1,
        suffix: '',
      },
      generateAudio: {
        label: 'Output sound',
        type: 'boolean' as const,
        default: true,
        help: 'AI-generated sound effects, voice, and background music',
      },
    },
  },
  'seedance-2-0-mini': {
    label: 'Seedance 2.0 Mini',
    provider: 'byteplus' as const,
    hidden: true as const,
    modelId: 'dreamina-seedance-2-0-mini-260615',
    description: 'BytePlus — cost-efficient multimodal generation with native audio',
    maxPromptChars: 5000,
    maxNegativePromptChars: 500,
    requiresImage: false as const,
    requiresReferences: false as const,
    supportsMultimodalRefs: true,
    supportsFirstLastFrame: true,
    options: {
      ratio: {
        label: 'Aspect Ratio',
        type: 'icon-grid' as const,
        choices: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', 'adaptive'] as const,
        labels: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', 'Smart'] as const,
        default: 'adaptive',
      },
      duration: { label: 'Duration', type: 'range' as const, min: 4, max: 15, step: 1, default: 5, suffix: 's' },
      resolution: { label: 'Resolution', type: 'pill-group' as const, choices: ['720p'] as const, default: '720p' },
      quantity: { label: 'Videos', type: 'range' as const, min: 1, max: 2, step: 1, default: 1, suffix: '' },
      generateAudio: {
        label: 'Output sound',
        type: 'boolean' as const,
        default: true,
        help: 'AI-generated sound effects, voice, and background music',
      },
    },
  },
  'gemini-omni-flash': {
    label: 'Gemini Omni Flash',
    provider: 'google' as const,
    modelId: 'gemini-omni-flash-preview',
    description: 'Google — ~10s clip with native audio, 720p',
    maxPromptChars: 5000,
    maxNegativePromptChars: 500, // kept for shape parity; the google route never forwards it to Omni
    requiresImage: false as const,
    requiresReferences: false as const,
    options: {
      ratio: {
        label: 'Aspect Ratio',
        type: 'icon-grid' as const,
        choices: ['16:9', '9:16'] as const,
        labels: ['16:9', '9:16'] as const,
        default: '16:9',
      },
      duration: {
        // Omni decides length (capped at 10s) — min===max renders a locked slider, no new UI code.
        label: 'Duration',
        type: 'range' as const,
        min: 10,
        max: 10,
        step: 1,
        default: 10,
        suffix: 's',
      },
      resolution: {
        label: 'Resolution',
        type: 'pill-group' as const,
        choices: ['720p'] as const,
        default: '720p',
      },
      quantity: {
        // Capped at 1 — one blocking Gemini call keeps worst-case latency well under maxDuration.
        label: 'Videos',
        type: 'range' as const,
        min: 1,
        max: 1,
        step: 1,
        default: 1,
        suffix: '',
      },
    },
  },
  'happyhorse-1.0-t2v': {
    label: 'HappyHorse T2V',
    provider: 'dashscope' as const,
    hidden: true as const,
    modelId: 'happyhorse-1.0-t2v',
    description: 'DashScope — #1 ranked, native audio, cinematic quality',
    maxPromptChars: 5000,
    maxNegativePromptChars: 500,
    requiresImage: false as const,
    requiresReferences: false as const,
    options: {
      ratio: {
        label: 'Aspect Ratio',
        type: 'pill-group' as const,
        choices: ['16:9', '4:3', '1:1', '3:4', '9:16'] as const,
        default: '16:9',
      },
      duration: {
        label: 'Duration',
        type: 'range' as const,
        min: 2,
        max: 15,
        step: 1,
        default: 5,
        suffix: 's',
      },
      resolution: {
        label: 'Resolution',
        type: 'pill-group' as const,
        choices: ['720P', '1080P'] as const,
        default: '720P',
      },
      quantity: {
        label: 'Videos',
        type: 'range' as const,
        min: 1,
        max: 2,
        step: 1,
        default: 1,
        suffix: '',
      },
    },
  },
  'happyhorse-1.0-i2v': {
    label: 'HappyHorse I2V',
    provider: 'dashscope' as const,
    hidden: true as const,
    modelId: 'happyhorse-1.0-i2v',
    description: 'DashScope — animate any image with native audio',
    maxPromptChars: 5000,
    maxNegativePromptChars: 500,
    requiresImage: true as const,
    requiresReferences: false as const,
    options: {
      duration: {
        label: 'Duration',
        type: 'range' as const,
        min: 2,
        max: 15,
        step: 1,
        default: 5,
        suffix: 's',
      },
      resolution: {
        label: 'Resolution',
        type: 'pill-group' as const,
        choices: ['720P', '1080P'] as const,
        default: '720P',
      },
    },
  },
  'happyhorse-1.0-r2v': {
    label: 'HappyHorse R2V',
    provider: 'dashscope' as const,
    hidden: true as const,
    modelId: 'happyhorse-1.0-r2v',
    description: 'DashScope — multi-reference character-consistent generation',
    maxPromptChars: 5000,
    maxNegativePromptChars: 500,
    requiresImage: false as const,
    requiresReferences: true as const,
    options: {
      ratio: {
        label: 'Aspect Ratio',
        type: 'pill-group' as const,
        choices: ['16:9', '4:3', '1:1', '3:4', '9:16'] as const,
        default: '16:9',
      },
      duration: {
        label: 'Duration',
        type: 'range' as const,
        min: 2,
        max: 15,
        step: 1,
        default: 5,
        suffix: 's',
      },
      resolution: {
        label: 'Resolution',
        type: 'pill-group' as const,
        choices: ['720P', '1080P'] as const,
        default: '720P',
      },
    },
  },
  'happyhorse-1.1-t2v': {
    label: 'HappyHorse 1.1 T2V',
    provider: 'dashscope' as const,
    modelId: 'happyhorse-1.1-t2v',
    description: 'DashScope — HappyHorse 1.1, #1 ranked, native audio, cinematic quality',
    maxPromptChars: 5000,
    maxNegativePromptChars: 500,
    requiresImage: false as const,
    requiresReferences: false as const,
    options: {
      ratio: {
        label: 'Aspect Ratio',
        type: 'pill-group' as const,
        choices: ['16:9', '4:3', '1:1', '3:4', '9:16'] as const,
        default: '16:9',
      },
      duration: {
        label: 'Duration',
        type: 'range' as const,
        min: 2,
        max: 15,
        step: 1,
        default: 5,
        suffix: 's',
      },
      resolution: {
        label: 'Resolution',
        type: 'pill-group' as const,
        choices: ['720P', '1080P'] as const,
        default: '720P',
      },
      quantity: {
        label: 'Videos',
        type: 'range' as const,
        min: 1,
        max: 2,
        step: 1,
        default: 1,
        suffix: '',
      },
    },
  },
  'happyhorse-1.1-i2v': {
    label: 'HappyHorse 1.1 I2V',
    provider: 'dashscope' as const,
    modelId: 'happyhorse-1.1-i2v',
    description: 'DashScope — HappyHorse 1.1, animate any image with native audio',
    maxPromptChars: 5000,
    maxNegativePromptChars: 500,
    requiresImage: true as const,
    requiresReferences: false as const,
    options: {
      duration: {
        label: 'Duration',
        type: 'range' as const,
        min: 2,
        max: 15,
        step: 1,
        default: 5,
        suffix: 's',
      },
      resolution: {
        label: 'Resolution',
        type: 'pill-group' as const,
        choices: ['720P', '1080P'] as const,
        default: '720P',
      },
    },
  },
  'happyhorse-1.1-r2v': {
    label: 'HappyHorse 1.1 R2V',
    provider: 'dashscope' as const,
    modelId: 'happyhorse-1.1-r2v',
    description: 'DashScope — HappyHorse 1.1, multi-reference character-consistent generation',
    maxPromptChars: 5000,
    maxNegativePromptChars: 500,
    requiresImage: false as const,
    requiresReferences: true as const,
    options: {
      ratio: {
        label: 'Aspect Ratio',
        type: 'pill-group' as const,
        choices: ['16:9', '4:3', '1:1', '3:4', '9:16'] as const,
        default: '16:9',
      },
      duration: {
        label: 'Duration',
        type: 'range' as const,
        min: 2,
        max: 15,
        step: 1,
        default: 5,
        suffix: 's',
      },
      resolution: {
        label: 'Resolution',
        type: 'pill-group' as const,
        choices: ['720P', '1080P'] as const,
        default: '720P',
      },
    },
  },
  // Hidden as of ENG-654. Wan 3.0 is the live Wan line. Keep the rows for historical
  // retries, billing, and in-flight poll/settle. `hidden` is the only exposure lever.
  'wan2.7-t2v': {
    label: 'Wan 2.7 T2V',
    provider: 'dashscope' as const,
    hidden: true as const,
    modelId: 'wan2.7-t2v',
    description: 'DashScope — text to video with native audio, 5000 char prompts',
    maxPromptChars: 5000,
    maxNegativePromptChars: 500,
    requiresImage: false as const,
    requiresReferences: false as const,
    wan27InputContract: true as const,
    supportsAudio: true,
    audioMinDuration: 2,  // TODO: validate uploaded audio duration against these bounds (server-side)
    audioMaxDuration: 30,
    options: {
      ratio: {
        label: 'Aspect Ratio',
        type: 'pill-group' as const,
        choices: ['16:9', '4:3', '1:1', '3:4', '9:16'] as const,
        default: '16:9',
      },
      duration: {
        label: 'Duration',
        type: 'range' as const,
        min: 2,
        max: 15,
        step: 1,
        default: 5,
        suffix: 's',
      },
      resolution: {
        label: 'Resolution',
        type: 'pill-group' as const,
        choices: ['720P', '1080P'] as const,
        default: '720P',
      },
      quantity: {
        label: 'Videos',
        type: 'range' as const,
        min: 1,
        max: 2,
        step: 1,
        default: 1,
        suffix: '',
      },
      // No generateAudio — wan2.7 always generates audio natively (no API toggle)
      promptExtend: {
        label: 'Prompt Extend',
        type: 'boolean' as const,
        default: false,
        help: 'DashScope expands your prompt automatically',
      },
    },
  },
  'wan2.7-i2v': {
    label: 'Wan 2.7 I2V',
    provider: 'dashscope' as const,
    hidden: true as const,
    modelId: 'wan2.7-i2v',
    description: 'DashScope — image to video, animate any image',
    maxPromptChars: 5000,
    maxNegativePromptChars: 500,
    requiresImage: true as const,
    requiresReferences: false as const,
    wan27InputContract: true as const,
    supportsAudio: true,
    audioMinDuration: 3,
    audioMaxDuration: 30,
    options: {
      // No ratio — DashScope derives from input image dimensions
      duration: {
        label: 'Duration',
        type: 'range' as const,
        min: 2,
        max: 15,
        step: 1,
        default: 5,
        suffix: 's',
      },
      resolution: {
        label: 'Resolution',
        type: 'pill-group' as const,
        choices: ['720P', '1080P'] as const,
        default: '720P',
      },
      promptExtend: {
        label: 'Prompt Extend',
        type: 'boolean' as const,
        default: false,
        help: 'DashScope expands your prompt automatically',
      },
    },
  },
  'wan2.7-r2v': {
    label: 'Wan 2.7 R2V',
    provider: 'dashscope' as const,
    hidden: true as const,
    modelId: 'wan2.7-r2v',
    description: 'DashScope — reference to video, character-consistent generation',
    maxPromptChars: 5000,
    maxNegativePromptChars: 500,
    requiresImage: false as const,
    requiresReferences: true as const,
    wan27InputContract: true as const,
    options: {
      ratio: {
        label: 'Aspect Ratio',
        type: 'pill-group' as const,
        choices: ['16:9', '4:3', '1:1', '3:4', '9:16'] as const,
        default: '16:9',
      },
      duration: {
        label: 'Duration',
        type: 'range' as const,
        min: 2,
        max: 10,
        step: 1,
        default: 5,
        suffix: 's',
      },
      resolution: {
        label: 'Resolution',
        type: 'pill-group' as const,
        choices: ['720P', '1080P'] as const,
        default: '720P',
      },
      promptExtend: {
        label: 'Prompt Extend',
        type: 'boolean' as const,
        default: false,
        help: 'DashScope expands your prompt automatically',
      },
    },
  },
  // ── Wan 3.0 (ENG-417) ────────────────────────────────────────────────────────
  // Same DashScope endpoint, same DASHSCOPE_API_KEY, same submit/poll client as Wan 2.7 —
  // verified live 2026-08-25/26, not inferred. The public docs advertise a workspace-scoped
  // host ({WorkspaceId}.ap-southeast-1.maas.aliyuncs.com); it is NOT required, the flat
  // dashscope-intl endpoint accepts wan3.0-video and wan3.0-video-prime (probed 2026-10-27,
  // ENG-1729; the wire model is WAN3_WIRE_MODEL). Returned video_url is on
  // oss-accelerate.aliyuncs.com, already covered by ALLOWED_VIDEO_HOSTS and the CSP.
  //
  // `prompt_extend`, `negative_prompt`, and `ratio` are all ACCEPTED — a live task carrying
  // the exact payload buildWanOptions()/submitWanJob() emit reached SUCCEEDED
  // (415658ec-a95c-4986-9a8b-9c3066335d22). No provider-client change was needed.
  //
  // Duration runs to the model's 30s ceiling (verified: task 8e8ee1b9-7102-46d3-9541-5a92c0d3f82b
  // returned output_video_duration 30.0). ENG-1531 lifted the old 15s / 10s R2V caps for everyone;
  // the usage hold still refuses a clip the balance can't cover. With a reference video, input +
  // output must stay within 30s (enforced in the submit route).
  //
  // 480P is likewise omitted despite working (both live tasks above ran at SR:480). Our credit
  // rate is resolution-only and integer — 480P would bill identically to 720P at 1 cr/s, which
  // prices a draft tier as a delivery tier. Needs a rate decision before it ships.
  //
  // Visible as of ENG-633. `hidden` remains the only exposure lever: a compile-time
  // literal with no env or DB switch. Re-hiding costs a code change and a redeploy.
  //
  // No custom soundtrack (ENG-1743): Prime accepts `audio_url` and ignores it, keeping its own
  // generated sound; `driving_audio` is not a Wan 3.0 type; `reference_audio` cannot ride with a
  // frame. Verified live 2026-10-28 on T2V and I2V.
  'wan3.0-t2v': {
    label: 'Wan 3.0 T2V',
    provider: 'dashscope' as const,
    modelId: WAN3_WIRE_MODEL,
    description: 'DashScope — text to video with native audio, 5000 char prompts',
    maxPromptChars: 5000,
    maxNegativePromptChars: 500,
    requiresImage: false as const,
    requiresReferences: false as const,
    options: {
      ratio: {
        label: 'Aspect Ratio',
        type: 'pill-group' as const,
        choices: ['16:9', '4:3', '1:1', '3:4', '9:16'] as const,
        default: '16:9',
      },
      duration: {
        label: 'Duration',
        type: 'range' as const,
        min: 2,
        max: 30,
        step: 1,
        default: 5,
        suffix: 's',
      },
      resolution: {
        label: 'Resolution',
        type: 'pill-group' as const,
        choices: ['720P', '1080P'] as const,
        default: '720P',
      },
      quantity: {
        label: 'Videos',
        type: 'range' as const,
        min: 1,
        max: 2,
        step: 1,
        default: 1,
        suffix: '',
      },
      promptExtend: {
        label: 'Prompt Extend',
        type: 'boolean' as const,
        default: false,
        help: 'DashScope expands your prompt automatically',
      },
    },
  },
  'wan3.0-i2v': {
    label: 'Wan 3.0 I2V',
    provider: 'dashscope' as const,
    modelId: WAN3_WIRE_MODEL,
    description: 'DashScope — image to video, animate any image',
    maxPromptChars: 5000,
    maxNegativePromptChars: 500,
    requiresImage: true as const,
    requiresReferences: false as const,
    // Optional last frame, always with a start frame: Prime rejects last_frame alone. A last frame
    // of another shape is centre-cropped to the start frame's (ENG-1743 live checks).
    supportsFirstLastFrame: true,
    options: {
      // No ratio — DashScope derives from input image dimensions
      duration: {
        label: 'Duration',
        type: 'range' as const,
        min: 2,
        max: 30,
        step: 1,
        default: 5,
        suffix: 's',
      },
      resolution: {
        label: 'Resolution',
        type: 'pill-group' as const,
        choices: ['720P', '1080P'] as const,
        default: '720P',
      },
      promptExtend: {
        label: 'Prompt Extend',
        type: 'boolean' as const,
        default: false,
        help: 'DashScope expands your prompt automatically',
      },
    },
  },
  'wan3.0-r2v': {
    label: 'Wan 3.0 R2V',
    provider: 'dashscope' as const,
    modelId: WAN3_WIRE_MODEL,
    description: 'DashScope — reference to video, character-consistent generation',
    maxPromptChars: 5000,
    maxNegativePromptChars: 500,
    requiresImage: false as const,
    requiresReferences: true as const,
    options: {
      ratio: {
        label: 'Aspect Ratio',
        type: 'pill-group' as const,
        choices: ['16:9', '4:3', '1:1', '3:4', '9:16'] as const,
        default: '16:9',
      },
      duration: {
        // Reference-video input is reserved at its 15s provider cap and reconciled to
        // DashScope's server-reported input/output durations.
        label: 'Duration',
        type: 'range' as const,
        min: 2,
        max: 30,
        step: 1,
        default: 5,
        suffix: 's',
      },
      resolution: {
        label: 'Resolution',
        type: 'pill-group' as const,
        choices: ['720P', '1080P'] as const,
        default: '720P',
      },
      promptExtend: {
        label: 'Prompt Extend',
        type: 'boolean' as const,
        default: false,
        help: 'DashScope expands your prompt automatically',
      },
    },
  },
  // ── Kling (ENG-205) ──────────────────────────────────────────────────────────
  // All four are VISIBLE as of the un-hide, after an operator smoke pass on a preview
  // deployment (picker, generation, the audio price invariant, 1080p, Turbo's absent
  // first/last frame, Motion Control's cap-then-reconcile, the 5-slot queue, and cancel).
  //
  // THREE runbook items were NOT closed by that pass and are still open — see
  // docs/operations/runbooks/kling-live-validation.md: the webhook leg (a preview sends no
  // `callback_url`, because NEXT_PUBLIC_SITE_URL is production-only, so every preview
  // completion arrived through the poll cron), which callback shape Kling actually sends
  // (KTD4), and `billing[]` on a moderation-refused task. The poll cron is the proven
  // backstop for the first two; a broken webhook degrades completion latency to ~60s
  // rather than breaking completion.
  //
  // `hidden` remains the only exposure lever: a compile-time literal with no env or DB
  // switch behind it, so re-hiding costs a code change and a redeploy, not a flag flip.
  // If these need to come back out of the picker in a hurry, that is the cost.
  //
  // `modelId` is NOT the registry key. Kling puts the model in the request PATH
  // (POST /text-to-video/kling-3.0), so the dotted wire value lives here and the
  // dashed key follows the seedance-2-0 convention. Do not "correct" one to the other.
  //
  // `generateAudio` defaults to FALSE on 3.0 and Omni — the only entries in this file that
  // do. Audio costs +50% there ($0.084 → $0.126/s at 720p) while our credit charge is
  // resolution-only, so a defaulted-on generation halves margin with no visible symptom.
  // Every other model here defaults true because audio is free or native on its provider.
  // Turbo carries NO toggle at all: its API has no audio field and its single rate includes
  // native audio (see the note on its entry).
  //
  // `maxPromptChars` is 2500, not the 5000 the rest of the registry carries: Kling's hard
  // API cap is 3072 with a vendor recommendation of ≤2500, and the shared prompt kit folds
  // negatives into the prompt AFTER the route validates length — 2500 leaves that tail
  // ~570 chars of headroom below the hard cap instead of guaranteeing a 1201 at submit.
  'kling-3-0': {
    label: 'Kling 3.0',
    provider: 'kling' as const,
    modelId: 'kling-3.0',
    description: 'Kling — first+last frame, optional native audio, 720p/1080p/4K',
    maxPromptChars: 2500,
    // Kling has no negative_prompt field; negatives fold inline via the shared prompt kit.
    // Kept for shape parity with every other entry, same as gemini-omni-flash.
    maxNegativePromptChars: 500,
    requiresImage: false as const,
    requiresReferences: false as const,
    supportsFirstLastFrame: true,
    options: {
      ratio: {
        label: 'Aspect Ratio',
        type: 'icon-grid' as const,
        choices: ['16:9', '9:16', '1:1'] as const,
        labels: ['16:9', '9:16', '1:1'] as const,
        default: '16:9',
      },
      duration: {
        label: 'Duration',
        type: 'range' as const,
        min: 3,
        max: 15,
        step: 1,
        default: 5,
        suffix: 's',
      },
      resolution: {
        label: 'Resolution',
        type: 'pill-group' as const,
        choices: ['720p', '1080p', '4k'] as const,
        default: '720p',
      },
      quantity: {
        // Capped at 1 — stated rather than defaulted. The submit route derives this as
        // `options.quantity?.max ?? 2`, so omitting it would silently permit two videos
        // per submit against a 5-slot provider ceiling.
        label: 'Videos',
        type: 'range' as const,
        min: 1,
        max: 1,
        step: 1,
        default: 1,
        suffix: '',
      },
      generateAudio: {
        label: 'Output sound',
        type: 'boolean' as const,
        default: false,
        help: 'Native audio — costs 50% more per second',
      },
    },
  },
  'kling-3-0-turbo': {
    label: 'Kling 3.0 Turbo',
    provider: 'kling' as const,
    modelId: 'kling-3.0-turbo',
    description: 'Kling — faster generation, always-on native audio; no first/last frame',
    maxPromptChars: 2500,
    maxNegativePromptChars: 500,
    requiresImage: false as const,
    requiresReferences: false as const,
    // Turbo's own docs: "First Frame + Last Frame and Last Frame-only are not supported yet."
    // So Turbo cannot carry Story Studio seams — that stays on the 3.0 path.
    supportsFirstLastFrame: false,
    options: {
      ratio: {
        label: 'Aspect Ratio',
        type: 'icon-grid' as const,
        choices: ['16:9', '9:16', '1:1'] as const,
        labels: ['16:9', '9:16', '1:1'] as const,
        default: '16:9',
      },
      duration: {
        label: 'Duration',
        type: 'range' as const,
        min: 3,
        max: 15,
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
        max: 1,
        step: 1,
        default: 1,
        suffix: '',
      },
      // No generateAudio — Turbo's request schema has NO settings.audio field (verified
      // against its t2v doc 2026-07-31) and its rate card has ONE row, "With Native Audio"
      // at $0.112/s. Audio is always on and there is no cheaper silent rate, so a toggle
      // here would promise a saving that does not exist. Same convention as wan2.7.
    },
  },
  'kling-3-0-omni': {
    label: 'Kling 3.0 Omni',
    provider: 'kling' as const,
    modelId: 'kling-3.0-omni',
    description: 'Kling — scene and style reference images, first+last frame',
    maxPromptChars: 2500,
    maxNegativePromptChars: 500,
    requiresImage: false as const,
    // References are OPTIONAL on Omni, so this stays false — `requiresReferences: true`
    // would make the submit route 400 without them. Omni's whole reason to exist over
    // 3.0 is `refer_image`, declared below; see supportsReferenceImages.
    requiresReferences: false as const,
    supportsFirstLastFrame: true,
    // Optional scene/style reference images (Kling `refer_image`), max 7 when no reference
    // video and no video-role elements are present. Distinct from `requiresReferences`
    // (mandatory, R2V-style) and from Seedance's `supportsMultimodalRefs` (image+video+audio
    // with roles). No form surface consumes this yet — see ENG-205 notes.
    supportsReferenceImages: true,
    maxReferenceImages: 7,
    options: {
      ratio: {
        label: 'Aspect Ratio',
        type: 'icon-grid' as const,
        choices: ['16:9', '9:16', '1:1'] as const,
        labels: ['16:9', '9:16', '1:1'] as const,
        default: '16:9',
      },
      duration: {
        label: 'Duration',
        type: 'range' as const,
        min: 3,
        max: 15,
        step: 1,
        default: 5,
        suffix: 's',
      },
      resolution: {
        label: 'Resolution',
        type: 'pill-group' as const,
        choices: ['720p', '1080p', '4k'] as const,
        default: '720p',
      },
      quantity: {
        label: 'Videos',
        type: 'range' as const,
        min: 1,
        max: 1,
        step: 1,
        default: 1,
        suffix: '',
      },
      generateAudio: {
        label: 'Output sound',
        type: 'boolean' as const,
        default: false,
        help: 'Native audio — costs 50% more per second',
      },
    },
  },
  'kling-3-0-motion': {
    label: 'Kling Motion Control',
    provider: 'kling' as const,
    modelId: 'kling-3.0',
    description: 'Kling — drive a character image with a motion reference video',
    maxPromptChars: 2500,
    maxNegativePromptChars: 500,
    requiresImage: false as const,
    requiresReferences: false as const,
    supportsFirstLastFrame: false,
    // Motion Control is its own endpoint (/motion-control/kling-3.0) with its own contract:
    // contents [prompt, image (appearance), video (motion)], settings.character_orientation
    // REQUIRED, audio enum 'original'/'off' (NOT 'native' — R18), no multi_shot, no
    // aspect_ratio, no duration field. Output duration follows the usable motion extracted
    // from the reference video, so BILLING IS BY OUTPUT: the route charges the orientation
    // cap upfront (image→10s, video→30s) and completion reconciles down to the observed
    // output — the Gemini Omni pattern. Elements (face-locking) are NOT in this integration.
    motionControl: true,
    options: {
      // Duration exists for the registry-accessor contract (every entry carries one); the
      // route pins Motion Control billing to the orientation cap regardless, and the form
      // suppresses the slider — output length follows the motion video, not a setting.
      duration: {
        label: 'Duration',
        type: 'range' as const,
        min: 3,
        max: 30,
        step: 1,
        default: 30,
        suffix: 's',
      },
      characterOrientation: {
        label: 'Character orientation',
        type: 'pill-group' as const,
        choices: ['video', 'image'] as const,
        default: 'video',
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
        max: 1,
        step: 1,
        default: 1,
        suffix: '',
      },
      generateAudio: {
        // Defaults TRUE, unlike the other Kling entries: Motion Control's rate card has a
        // single price row (audio makes no cost difference), and 'original' — keeping the
        // motion video's own sound — is Kling's default. Maps to 'original'/'off', never
        // 'native' (R18).
        label: 'Keep original sound',
        type: 'boolean' as const,
        default: true,
        help: "Retain the motion video's own audio",
      },
    },
  },
  'minimax-h3-max': {
    label: 'MiniMax H3 Max',
    provider: 'minimax' as const,
    modelId: 'minimax/h3-max',
    description: 'MiniMax — prompt, one still, or first + last frame; native audio, up to 1080p',
    maxPromptChars: 5000,
    // No negative-prompt field on H3; negatives fold into the prompt before submit.
    maxNegativePromptChars: 500,
    requiresImage: false as const,
    requiresReferences: false as const,
    supportsFirstLastFrame: true,
    minimaxH3: 'frames' as const,
    options: {
      ratio: {
        label: 'Aspect Ratio',
        type: 'icon-grid' as const,
        choices: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'] as const,
        labels: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'] as const,
        default: '16:9',
      },
      ...MINIMAX_H3_SHARED_OPTIONS,
    },
  },
  'minimax-h3-max-reference': {
    label: 'MiniMax H3 Reference',
    provider: 'minimax' as const,
    modelId: 'minimax/h3-max',
    description: 'MiniMax — up to 9 images, 3 clips and 3 audio files cited in the prompt; native audio',
    maxPromptChars: 5000,
    maxNegativePromptChars: 500,
    requiresImage: false as const,
    requiresReferences: false as const,
    supportsFirstLastFrame: true,
    minimaxH3: 'reference' as const,
    options: {
      ratio: {
        label: 'Aspect Ratio',
        type: 'icon-grid' as const,
        choices: ['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'] as const,
        labels: ['Auto', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'] as const,
        default: '16:9',
      },
      ...MINIMAX_H3_SHARED_OPTIONS,
    },
  },
  // Genjutsu (Higgsfield video-to-video). Three separate products. The form hides the
  // duration slider — the price is the clip length, rounded up, capped at 30 seconds.
  'genjutsu-motion-transfer': {
    label: 'Motion transfer',
    provider: 'higgsfield' as const,
    modelId: 'higgsfield/genjutsu/motion-transfer/v1.0',
    description: 'Genjutsu — copy the motion from a clip onto pictures you upload',
    maxPromptChars: 10000,
    maxNegativePromptChars: 500,
    requiresImage: false as const,
    requiresReferences: false as const,
    genjutsu: 'motion-transfer' as const,
    options: {
      duration: {
        label: 'Duration',
        type: 'range' as const,
        min: 4,
        max: 30,
        step: 1,
        default: 4,
        suffix: 's',
      },
      resolution: {
        label: 'Quality',
        type: 'pill-group' as const,
        choices: ['480p', '720p', '1080p'] as const,
        default: '720p',
      },
      quantity: {
        label: 'Videos',
        type: 'range' as const,
        min: 1,
        max: 1,
        step: 1,
        default: 1,
        suffix: '',
      },
    },
  },
  'genjutsu-object-swap': {
    label: 'Object swap',
    provider: 'higgsfield' as const,
    modelId: 'higgsfield/genjutsu/object-swap/v1.0',
    description: 'Genjutsu — swap an object in a clip using pictures you upload',
    maxPromptChars: 10000,
    maxNegativePromptChars: 500,
    requiresImage: false as const,
    requiresReferences: false as const,
    genjutsu: 'object-swap' as const,
    options: {
      duration: {
        label: 'Duration',
        type: 'range' as const,
        min: 4,
        max: 30,
        step: 1,
        default: 4,
        suffix: 's',
      },
      resolution: {
        label: 'Quality',
        type: 'pill-group' as const,
        choices: ['480p', '720p', '1080p'] as const,
        default: '720p',
      },
      quantity: {
        label: 'Videos',
        type: 'range' as const,
        min: 1,
        max: 1,
        step: 1,
        default: 1,
        suffix: '',
      },
    },
  },
  'genjutsu-restyle': {
    label: 'Restyle',
    provider: 'higgsfield' as const,
    modelId: 'higgsfield/genjutsu/restyle/v1.0',
    description: 'Genjutsu — redraw a clip in a style you pick',
    maxPromptChars: 10000,
    maxNegativePromptChars: 500,
    requiresImage: false as const,
    requiresReferences: false as const,
    genjutsu: 'restyle' as const,
    options: {
      duration: {
        label: 'Duration',
        type: 'range' as const,
        min: 4,
        max: 30,
        step: 1,
        default: 4,
        suffix: 's',
      },
      resolution: {
        label: 'Quality',
        type: 'pill-group' as const,
        choices: ['480p', '720p', '1080p'] as const,
        default: '720p',
      },
      quantity: {
        label: 'Videos',
        type: 'range' as const,
        min: 1,
        max: 1,
        step: 1,
        default: 1,
        suffix: '',
      },
    },
  },
  // Genjutsu Light (ENG-1532): cheaper, uses only the first 15 seconds, keeps the source audio.
  'genjutsu-light-motion-transfer': {
    label: 'Motion transfer Light',
    provider: 'higgsfield' as const,
    modelId: 'higgsfield/genjutsu-light/motion-transfer/v1.0',
    description: 'Genjutsu Light — copy the motion from a clip of up to 15 seconds onto pictures you upload',
    maxPromptChars: 10000,
    maxNegativePromptChars: 500,
    requiresImage: false as const,
    requiresReferences: false as const,
    genjutsu: 'motion-transfer' as const,
    options: {
      duration: {
        label: 'Duration',
        type: 'range' as const,
        min: 4,
        max: 15,
        step: 1,
        default: 4,
        suffix: 's',
      },
      resolution: {
        label: 'Quality',
        type: 'pill-group' as const,
        choices: ['480p', '720p', '1080p'] as const,
        default: '720p',
      },
      quantity: {
        label: 'Videos',
        type: 'range' as const,
        min: 1,
        max: 1,
        step: 1,
        default: 1,
        suffix: '',
      },
    },
  },
  'genjutsu-light-object-swap': {
    label: 'Object swap Light',
    provider: 'higgsfield' as const,
    modelId: 'higgsfield/genjutsu-light/object-swap/v1.0',
    description: 'Genjutsu Light — swap an object in a clip of up to 15 seconds using pictures you upload',
    maxPromptChars: 10000,
    maxNegativePromptChars: 500,
    requiresImage: false as const,
    requiresReferences: false as const,
    genjutsu: 'object-swap' as const,
    options: {
      duration: {
        label: 'Duration',
        type: 'range' as const,
        min: 4,
        max: 15,
        step: 1,
        default: 4,
        suffix: 's',
      },
      resolution: {
        label: 'Quality',
        type: 'pill-group' as const,
        choices: ['480p', '720p', '1080p'] as const,
        default: '720p',
      },
      quantity: {
        label: 'Videos',
        type: 'range' as const,
        min: 1,
        max: 1,
        step: 1,
        default: 1,
        suffix: '',
      },
    },
  },
} as const

export type ModelId = keyof typeof AI_VIDEO_MODELS

/** Default model when AI Videos opens with no saved choice (ENG-882). */
export const DEFAULT_VIDEO_MODEL_ID = 'seedance-2-5' satisfies ModelId
export type Provider = (typeof AI_VIDEO_MODELS)[ModelId]['provider']
export type VideoModelFamily = 'seedance' | 'wan' | 'happyhorse' | 'kling' | 'minimax' | 'gemini' | 'genjutsu'
export type VideoGenerationMode = 't2v' | 'i2v' | 'r2v' | 'multimodal' | 'motion'

export interface VideoModelPresentation {
  family: VideoModelFamily
  familyLabel: string
  version: string
  mode: VideoGenerationMode
  modeLabel: string
}

/**
 * Presentation metadata stays separate from provider request configuration. A family is the
 * product users choose (Wan, Seedance, etc.); provider is only the transport used underneath.
 * Keeping this exhaustive makes a newly registered model fail type-check until its picker
 * placement and mode are intentional.
 */
export const VIDEO_MODEL_PRESENTATION: Record<ModelId, VideoModelPresentation> = {
  'seedance-1-5': { family: 'seedance', familyLabel: 'Seedance', version: '1.5', mode: 'multimodal', modeLabel: 'Create' },
  'seedance-2-0': { family: 'seedance', familyLabel: 'Seedance', version: '2.0', mode: 'multimodal', modeLabel: 'Create' },
  'seedance-2-0-fast': { family: 'seedance', familyLabel: 'Seedance', version: '2.0 Fast', mode: 'multimodal', modeLabel: 'Create' },
  'seedance-2-0-mini': { family: 'seedance', familyLabel: 'Seedance', version: '2.0 Mini', mode: 'multimodal', modeLabel: 'Create' },
  'seedance-2-5': { family: 'seedance', familyLabel: 'Seedance', version: '2.5', mode: 'multimodal', modeLabel: 'Create' },
  'seedance-2-5-flash': { family: 'seedance', familyLabel: 'Seedance', version: '2.5 Flash', mode: 'multimodal', modeLabel: 'Create' },
  'gemini-omni-flash': { family: 'gemini', familyLabel: 'Gemini', version: 'Omni Flash', mode: 'multimodal', modeLabel: 'Generate / Edit' },
  'happyhorse-1.0-t2v': { family: 'happyhorse', familyLabel: 'HappyHorse', version: '1.0', mode: 't2v', modeLabel: 'Text to video' },
  'happyhorse-1.0-i2v': { family: 'happyhorse', familyLabel: 'HappyHorse', version: '1.0', mode: 'i2v', modeLabel: 'Image to video' },
  'happyhorse-1.0-r2v': { family: 'happyhorse', familyLabel: 'HappyHorse', version: '1.0', mode: 'r2v', modeLabel: 'Reference to video' },
  'happyhorse-1.1-t2v': { family: 'happyhorse', familyLabel: 'HappyHorse', version: '1.1', mode: 't2v', modeLabel: 'Text to video' },
  'happyhorse-1.1-i2v': { family: 'happyhorse', familyLabel: 'HappyHorse', version: '1.1', mode: 'i2v', modeLabel: 'Image to video' },
  'happyhorse-1.1-r2v': { family: 'happyhorse', familyLabel: 'HappyHorse', version: '1.1', mode: 'r2v', modeLabel: 'Reference to video' },
  'wan2.7-t2v': { family: 'wan', familyLabel: 'Wan', version: '2.7', mode: 't2v', modeLabel: 'Text to video' },
  'wan2.7-i2v': { family: 'wan', familyLabel: 'Wan', version: '2.7', mode: 'i2v', modeLabel: 'Image to video' },
  'wan2.7-r2v': { family: 'wan', familyLabel: 'Wan', version: '2.7', mode: 'r2v', modeLabel: 'Reference to video' },
  'wan3.0-t2v': { family: 'wan', familyLabel: 'Wan', version: '3.0', mode: 't2v', modeLabel: 'Text to video' },
  'wan3.0-i2v': { family: 'wan', familyLabel: 'Wan', version: '3.0', mode: 'i2v', modeLabel: 'Image to video' },
  'wan3.0-r2v': { family: 'wan', familyLabel: 'Wan', version: '3.0', mode: 'r2v', modeLabel: 'Reference to video' },
  'kling-3-0': { family: 'kling', familyLabel: 'Kling', version: '3.0', mode: 'multimodal', modeLabel: 'Text / Image' },
  'kling-3-0-turbo': { family: 'kling', familyLabel: 'Kling', version: '3.0 Turbo', mode: 'multimodal', modeLabel: 'Text / Image' },
  'kling-3-0-omni': { family: 'kling', familyLabel: 'Kling', version: '3.0 Omni', mode: 'r2v', modeLabel: 'Omni reference' },
  'kling-3-0-motion': { family: 'kling', familyLabel: 'Kling', version: '3.0', mode: 'motion', modeLabel: 'Motion control' },
  'minimax-h3-max': { family: 'minimax', familyLabel: 'MiniMax H3', version: 'H3 Max', mode: 'multimodal', modeLabel: 'Text / Image' },
  'minimax-h3-max-reference': { family: 'minimax', familyLabel: 'MiniMax H3', version: 'H3 Max', mode: 'r2v', modeLabel: 'Reference' },
  'genjutsu-motion-transfer': { family: 'genjutsu', familyLabel: 'Genjutsu', version: '1.0', mode: 'motion', modeLabel: 'Motion transfer' },
  'genjutsu-object-swap': { family: 'genjutsu', familyLabel: 'Genjutsu', version: '1.0', mode: 'motion', modeLabel: 'Object swap' },
  'genjutsu-restyle': { family: 'genjutsu', familyLabel: 'Genjutsu', version: '1.0', mode: 'motion', modeLabel: 'Restyle' },
  'genjutsu-light-motion-transfer': { family: 'genjutsu', familyLabel: 'Genjutsu', version: 'Light', mode: 'motion', modeLabel: 'Motion transfer' },
  'genjutsu-light-object-swap': { family: 'genjutsu', familyLabel: 'Genjutsu', version: 'Light', mode: 'motion', modeLabel: 'Object swap' },
}

export interface VideoModelGroup {
  family: VideoModelFamily
  label: string
  models: ModelId[]
  variants: VideoModelVariant[]
}

export interface VideoModelModeOption {
  mode: VideoGenerationMode
  label: string
  modelId: ModelId
}

export interface VideoModelVariant {
  version: string
  modes: VideoModelModeOption[]
}

/** Visible picker groups in registry declaration order, preserving historical hidden entries. */
export function getVisibleModelGroups(): VideoModelGroup[] {
  const groups: VideoModelGroup[] = []
  for (const id of Object.keys(AI_VIDEO_MODELS) as ModelId[]) {
    const model = AI_VIDEO_MODELS[id]
    if ('hidden' in model && model.hidden) continue
    const presentation = VIDEO_MODEL_PRESENTATION[id]
    let group = groups.find(item => item.family === presentation.family)
    if (!group) {
      group = { family: presentation.family, label: presentation.familyLabel, models: [], variants: [] }
      groups.push(group)
    }
    group.models.push(id)
    let variant = group.variants.find(item => item.version === presentation.version)
    if (!variant) {
      variant = { version: presentation.version, modes: [] }
      group.variants.push(variant)
    }
    variant.modes.push({ mode: presentation.mode, label: presentation.modeLabel, modelId: id })
  }
  return groups
}

/**
 * Resolve a picker selection back to a model id. HIDDEN entries are skipped: they are declared
 * FIRST in the registry, so a first-match-wins scan would hand the picker a retired model the
 * moment a live one reused its version string (Seedance '2.0' vs the hidden '2.0 Fast' is one
 * rename away from colliding). The picker only ever offers visible versions/modes, so the
 * resolver must only ever answer with a visible model.
 */
export function resolveVideoModelId(
  family: VideoModelFamily,
  version: string,
  mode: VideoGenerationMode,
): ModelId | null {
  for (const id of Object.keys(AI_VIDEO_MODELS) as ModelId[]) {
    const model = AI_VIDEO_MODELS[id]
    if ('hidden' in model && model.hidden) continue
    const presentation = VIDEO_MODEL_PRESENTATION[id]
    if (presentation.family === family && presentation.version === version && presentation.mode === mode) {
      return id
    }
  }
  return null
}

export function getVideoModelSelection(modelId: ModelId): VideoModelPresentation {
  return VIDEO_MODEL_PRESENTATION[modelId]
}

/**
 * ONE precedence for the `imgUrl` / `img_url` alias pair. Validation resolved the alias
 * first-truthy-wins while persistence resolved it last-write-wins, so a request carrying BOTH
 * keys had one URL ownership-checked and the OTHER one submitted to the provider — the exact
 * bypass the "must be uploaded through the upload endpoint" guard exists to stop. Every reader
 * of the pair goes through here; never re-spell the `||` inline.
 */
export function resolveModelImageUrl(options: Record<string, unknown>): string | undefined {
  const candidate = options.imgUrl || options.img_url
  return typeof candidate === 'string' && candidate.length > 0 ? candidate : undefined
}

export function validateVideoModelMediaShape(
  modelId: ModelId,
  options: Record<string, unknown>,
): string | null {
  const model = AI_VIDEO_MODELS[modelId]
  const imageUrl = resolveModelImageUrl(options)
  const references = options.media

  if (model.requiresImage) {
    if (!imageUrl) return 'An image is required for Image-to-Video'
    if (Array.isArray(references) && references.length > 0) return 'Reference media is not supported for Image-to-Video'
    return null
  }

  if (model.requiresReferences) {
    if (!Array.isArray(references) || references.length === 0) {
      return 'At least one reference is required for Reference-to-Video'
    }
    if (modelId === 'happyhorse-1.1-r2v') {
      if (references.length > HAPPYHORSE_R2V_MAX_REFERENCE_IMAGES) {
        return `Maximum ${HAPPYHORSE_R2V_MAX_REFERENCE_IMAGES} reference images allowed`
      }
      const imagesOnly = references.every(reference => {
        if (!reference || typeof reference !== 'object' || Array.isArray(reference)) return false
        const type = (reference as Record<string, unknown>).type
        return type === 'image' || type === 'reference_image'
      })
      if (!imagesOnly) return 'HappyHorse R2V supports reference images only'
      if (imageUrl) return 'A source image is not supported for Reference-to-Video'
      return null
    }
    if (references.length > 5) return 'Maximum 5 references allowed'
    if (imageUrl) return 'A source image is not supported for Reference-to-Video'
    return null
  }

  if (imageUrl) return 'A source image is not supported for this model mode'
  if (Array.isArray(references) && references.length > 0) return 'Reference media is not supported for this model mode'
  return null
}

/**
 * Kling Motion Control charges the ORIENTATION CAP upfront and reconciles down to the observed
 * output (the model extracts only usable continuous motion, so the result can be shorter than
 * the reference). One source of truth because both ends must agree: the submit route bills from
 * it, and the generator form's credit preview reads it. They were separate literals, and the
 * form's preview fell through to `options.duration` — quoting 30 credits on an image-orientation
 * job that is charged 10.
 */
export const KLING_MOTION_ORIENTATION_CAP_SECONDS = { image: 10, video: 30 } as const

/**
 * Motion Control orientation. Blank means the registry default, video (Follow video, 30s cap).
 * Any other value is rejected — the form must not send a label in place of video or image.
 */
export function klingCharacterOrientation(value: unknown): 'video' | 'image' | null {
  if (value === 'video' || value === 'image') return value
  if (value === undefined || value === null || value === '') return 'video'
  return null
}

/** Seconds charged upfront for a Motion Control submit at the given character orientation. */
export function klingMotionCapSeconds(orientation: unknown): number {
  return klingCharacterOrientation(orientation) === 'image'
    ? KLING_MOTION_ORIENTATION_CAP_SECONDS.image
    : KLING_MOTION_ORIENTATION_CAP_SECONDS.video
}

/**
 * Provider display names — single source of truth, keyed on `Provider` so that adding a provider
 * to `AI_VIDEO_MODELS` without naming it here is a compile error rather than a blank label.
 * Lives next to the type it is keyed on so UI and help content read the same mapping.
 */
export const PROVIDER_LABELS: Record<Provider, string> = {
  byteplus: 'BytePlus',
  google: 'Google',
  dashscope: 'DashScope',
  kling: 'Kling',
  // The transport is fal; the product name is MiniMax. The vendor name never reaches the user.
  minimax: 'MiniMax',
  // The transport is Higgsfield. The picker group is the product name.
  higgsfield: 'Genjutsu',
}

/** User-facing refusal text naming the model's own vendor, never the transport vendor. */
export function contentBlockedMessage(modelId: string, detail: string): string {
  const vendor = providerLabel(getModelProvider(modelId) ?? 'kling')
  return `Content blocked by ${vendor}'s content policy: ${detail.slice(0, 150)}`
}

/** Tolerant lookup for callers holding an unnarrowed provider string (e.g. a historical DB row). */
export function providerLabel(provider: string): string {
  return PROVIDER_LABELS[provider as Provider] ?? provider
}

export type VideoGenerationInputMode = 't2v' | 'i2v' | 'r2v'

export function isVideoGenerationMode(mode: VideoGenerationMode): mode is VideoGenerationInputMode {
  return mode === 't2v' || mode === 'i2v' || mode === 'r2v'
}

export const GENERATION_MODE_TOGGLE_LABELS: Record<VideoGenerationInputMode, string> = {
  t2v: 'Text',
  i2v: 'Image',
  r2v: 'Reference',
}

export interface VideoPickerProduct {
  family: VideoModelFamily
  version: string
  label: string
  description: string
  provider: Provider
  models: ModelId[]
  modes: VideoModelModeOption[]
  defaultModelId: ModelId
}

export interface VideoProviderPickerGroup {
  provider: Provider
  label: string
  products: VideoPickerProduct[]
}

/** Drop the "BytePlus — " prefix the registry stores for help/tooltips. */
export function strippedModelDescription(modelId: ModelId): string {
  const model = AI_VIDEO_MODELS[modelId]
  const prefix = `${providerLabel(model.provider)} — `
  return model.description.startsWith(prefix) ? model.description.slice(prefix.length) : model.description
}

/**
 * Visible picker products grouped by provider in registry-first-seen order.
 * T2V/I2V/R2V of the same family+version collapse to one product; everything else stays a row.
 */
export function getVisibleProviderGroups(): VideoProviderPickerGroup[] {
  const groups: VideoProviderPickerGroup[] = []
  const collapsed = new Map<string, VideoPickerProduct>()

  for (const id of Object.keys(AI_VIDEO_MODELS) as ModelId[]) {
    const model = AI_VIDEO_MODELS[id]
    if ('hidden' in model && model.hidden) continue
    const presentation = VIDEO_MODEL_PRESENTATION[id]
    let group = groups.find(item => item.provider === model.provider)
    if (!group) {
      group = { provider: model.provider, label: PROVIDER_LABELS[model.provider], products: [] }
      groups.push(group)
    }

    if (isVideoGenerationMode(presentation.mode)) {
      const key = `${presentation.family}:${presentation.version}`
      let product = collapsed.get(key)
      if (!product) {
        product = {
          family: presentation.family,
          version: presentation.version,
          label: model.label,
          description: strippedModelDescription(id),
          provider: model.provider,
          models: [],
          modes: [],
          defaultModelId: id,
        }
        collapsed.set(key, product)
        group.products.push(product)
      }
      product.models.push(id)
      product.modes.push({ mode: presentation.mode, label: presentation.modeLabel, modelId: id })
      continue
    }

    group.products.push({
      family: presentation.family,
      version: presentation.version,
      label: model.label,
      description: strippedModelDescription(id),
      provider: model.provider,
      models: [id],
      modes: [{ mode: presentation.mode, label: presentation.modeLabel, modelId: id }],
      defaultModelId: id,
    })
  }

  for (const group of groups) {
    for (const product of group.products) {
      if (product.modes.length > 1 && product.modes.every(mode => isVideoGenerationMode(mode.mode))) {
        const presentation = VIDEO_MODEL_PRESENTATION[product.defaultModelId]
        product.label = `${presentation.familyLabel} ${product.version}`
        product.description = 'text, image, or reference'
      }
    }
  }

  return groups
}

export function getPickerProductForModel(modelId: ModelId): VideoPickerProduct | undefined {
  return getVisibleProviderGroups()
    .flatMap(group => group.products)
    .find(product => product.models.includes(modelId))
}

export function pickerSelectionLabel(modelId: ModelId): string {
  return getPickerProductForModel(modelId)?.label ?? AI_VIDEO_MODELS[modelId].label
}

export function generationModeOptions(modelId: ModelId): VideoModelModeOption[] {
  const product = getPickerProductForModel(modelId)
  if (!product || product.modes.length < 2 || !product.modes.every(mode => isVideoGenerationMode(mode.mode))) {
    return []
  }
  return product.modes
}

export function modelIdForPickerProduct(product: VideoPickerProduct, current: ModelId | 'auto'): ModelId {
  if (current === 'auto') return product.defaultModelId
  if (product.models.includes(current)) return current
  const currentMode = VIDEO_MODEL_PRESENTATION[current].mode
  return product.modes.find(mode => mode.mode === currentMode)?.modelId ?? product.defaultModelId
}

/** Display labels for video cards — derived from AI_VIDEO_MODELS, plus legacy entries for historical rows */
export const MODEL_LABELS: Record<string, string> = {
  ...Object.fromEntries(Object.entries(AI_VIDEO_MODELS).map(([id, m]) => [id, m.label])),
  // Legacy model IDs that may appear in historical rows but no longer exist in AI_VIDEO_MODELS
  'wan-2-6-t2v': 'Wan 2.6',
  // ENG-1250 — an upscaled copy (Topaz Proteus). Not a generation model; never offered in the picker.
  'topaz-proteus': 'Topaz upscale',
  // ENG-1495 — a transparent cut-out (fal BiRefNet). Not a generation model; never offered in the picker.
  'birefnet-v2-video': 'Background removed',
}

export type VideoModelDisplay =
  | { label: string; provider: Provider }
  | { label: string; provider?: never }

/** Presentation details for current models and label-only historical model records. */
export function videoModelDisplay(model: string): VideoModelDisplay | null {
  const label = MODEL_LABELS[model]
  if (!label) return null

  const provider = getModelProvider(model)
  return provider ? { label, provider } : { label }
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

/** Type guard for SeedanceResolution — validates against model config choices */
export function isSeedanceResolution(value: unknown): value is SeedanceResolution {
  return typeof value === 'string' && (AI_VIDEO_MODELS['seedance-1-5'].options.resolution.choices as readonly string[]).includes(value)
}

/**
 * Registry-derived per-model bounds (ENG-205 U3 / R12).
 *
 * The submit route used to resolve duration clamps, the resolution default, and the audio
 * default through `if (provider === ...)` chains — which meant a fourth provider silently
 * inherited the third's tail (Kling would have gotten DashScope's min-2s floor, '720P'
 * casing, and audio-on default; the audio one alone halves Kling margin). These accessors
 * make the model's own registry entry the single source, so a new model is wrong only if
 * its own entry is wrong.
 */

/** Duration clamp bounds from the model's own registry entry. */
export function getModelDurationBounds(modelId: ModelId): { min: number; max: number } {
  const d = AI_VIDEO_MODELS[modelId].options.duration
  return { min: d.min, max: d.max }
}

/** Resolution choices from the model's own registry entry. */
export function getModelResolutionChoices(modelId: ModelId): readonly string[] {
  return AI_VIDEO_MODELS[modelId].options.resolution.choices
}

/** Resolution default from the model's own registry entry. */
export function getModelResolutionDefault(modelId: ModelId): string {
  return AI_VIDEO_MODELS[modelId].options.resolution.default
}

export function normalizeModelResolution(modelId: ModelId, requested: unknown): string {
  return resolveModelResolution(modelId, requested) ?? getModelResolutionDefault(modelId)
}

/** Resolve harmless casing differences without substituting an unsupported requested value. */
export function resolveModelResolution(modelId: ModelId, requested: unknown): string | null {
  if (requested === undefined || requested === null || requested === '') {
    return getModelResolutionDefault(modelId)
  }
  if (typeof requested !== 'string') return null
  const normalized = requested.toLowerCase()
  return getModelResolutionChoices(modelId).find(choice => choice.toLowerCase() === normalized) ?? null
}

/**
 * Audio default from the model's own registry entry, or undefined when the model has no
 * audio toggle (Gemini, HappyHorse, Wan — their providers decide audio natively).
 */
export function getModelAudioDefault(modelId: ModelId): boolean | undefined {
  const opts = AI_VIDEO_MODELS[modelId].options as Record<string, { default?: unknown }>
  const def = opts.generateAudio?.default
  return typeof def === 'boolean' ? def : undefined
}

/** Get the provider for a model ID */
export function getModelProvider(modelId: string): Provider | undefined {
  if (modelId in AI_VIDEO_MODELS) {
    return AI_VIDEO_MODELS[modelId as ModelId].provider
  }
  return undefined
}

/** Reference limits for a Seedance job (ENG-1193). BytePlus: "Create a video generation task". */
export interface SeedanceReferenceLimits {
  minVideoSec: number
  maxVideoSec: number
  maxTotalVideoSec: number
  maxImages: number
  maxVideos: number
  maxAudio: number
  maxTotal: number
}

const SEEDANCE_20_REFERENCE_LIMITS: SeedanceReferenceLimits = {
  minVideoSec: 2, maxVideoSec: 15, maxTotalVideoSec: 15, maxImages: 9, maxVideos: 3, maxAudio: 3, maxTotal: 12,
}
const SEEDANCE_25_REFERENCE_LIMITS: SeedanceReferenceLimits = {
  minVideoSec: 2, maxVideoSec: 30, maxTotalVideoSec: 30, maxImages: 30, maxVideos: 10, maxAudio: 10, maxTotal: 50,
}
/** ENG-2134: Seedance 2.5 Flash takes 10 images, 5 clips (30 s in all) and 5 audio, 20 files at most. */
const SEEDANCE_25_FLASH_REFERENCE_LIMITS: SeedanceReferenceLimits = {
  minVideoSec: 2, maxVideoSec: 30, maxTotalVideoSec: 30, maxImages: 10, maxVideos: 5, maxAudio: 5, maxTotal: 20,
}

/** Seedance 2.5 and 2.5 Flash have their own limits; every other model on this path keeps Seedance 2.0's. */
export function seedanceReferenceLimits(modelId: string): SeedanceReferenceLimits {
  if (modelId === 'seedance-2-5-flash') return SEEDANCE_25_FLASH_REFERENCE_LIMITS
  return modelId === 'seedance-2-5' ? SEEDANCE_25_REFERENCE_LIMITS : SEEDANCE_20_REFERENCE_LIMITS
}

/** An extend clip may run 4–30 s on any Seedance model (ENG-1155). */
export const SEEDANCE_EXTEND_MAX_CLIP_SECONDS = 30

/**
 * Reference-clip seconds held before a job runs: the most the model accepts, never the length the
 * browser or API caller claims, so the hold always covers what BytePlus bills (ENG-1193). The
 * reconcile settles down to the real tokens.
 */
export function seedanceReferenceVideoHoldSeconds(modelId: string, extend = false): number {
  return Math.max(seedanceReferenceLimits(modelId).maxTotalVideoSec, extend ? SEEDANCE_EXTEND_MAX_CLIP_SECONDS : 0)
}

/**
 * ENG-1334: the Seedance 2.5 hold for a job whose every reference clip has a server-measured length.
 * BytePlus bills clip seconds plus output seconds, and an edit keeps its clip's length, so the
 * output side holds the longer of the length asked for and the longest clip. Null when there is no
 * clip or any clip is unmeasured: the caller keeps the cap hold (ENG-1193).
 */
export function seedance25MeasuredClipHold(
  outputSec: number,
  measuredClipSeconds: ReadonlyArray<number | undefined>,
  modelId: 'seedance-2-5' | 'seedance-2-5-flash' = 'seedance-2-5',
): { outputSec: number; clipSec: number } | null {
  if (measuredClipSeconds.length === 0) return null
  const clips: number[] = []
  for (const seconds of measuredClipSeconds) {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return null
    clips.push(seconds)
  }
  const cap = seedanceReferenceVideoHoldSeconds(modelId)
  return {
    outputSec: Math.min(Math.max(outputSec, ...clips), getModelDurationBounds(modelId).max),
    clipSec: Math.min(clips.reduce((sum, seconds) => sum + seconds, 0), cap),
  }
}

export const WAN3_REFERENCE_VIDEO_HOLD_SECONDS = 15

/** Wan 3.0 References tab: up to 5 references, one of them a 1–15 s clip, no audio (ENG-1743). */
export const WAN3_REFERENCE_LIMITS: SeedanceReferenceLimits = {
  minVideoSec: 1, maxVideoSec: WAN3_REFERENCE_VIDEO_HOLD_SECONDS, maxTotalVideoSec: WAN3_REFERENCE_VIDEO_HOLD_SECONDS,
  maxImages: 5, maxVideos: 1, maxAudio: 0, maxTotal: 5,
}

/**
 * ENG-1142: the usage HOLD for one video, in US cents (vendor cost incl. tax × 2.25, rounded up).
 * The name still says "credit" because the column it fills (`credit_cost`) kept its name; the
 * price lives in `@/lib/usage/prices`. `inputVideoDuration` is the reference-clip seconds the
 * vendor also bills. `generateAudio` matters for Kling only (unknown = priced with sound).
 */
export function calculateVideoCreditCost(
  model: string,
  duration: number,
  resolution: string,
  inputVideoDuration = 0,
  generateAudio?: boolean,
): number {
  return videoUsageCents({ model, durationSec: duration, resolution, inputVideoSec: inputVideoDuration, generateAudio })
}

/** What BytePlus bills for a Seedance 2.0 job's tokens, BEFORE tax (cost recording). Null without a rate. */
export function seedance2ProviderUsdFromTokens(
  model: string,
  resolution: string,
  completionTokens: number,
  hasReferenceVideo: boolean,
): number | null {
  if (!Number.isFinite(completionTokens) || completionTokens <= 0) return null
  const rates = SEEDANCE_2_PROVIDER_USD_PER_MILLION_TOKENS[model]
  const rate = rates?.[resolution.toLowerCase()] ?? rates?.['720p']
  if (!rate) return null
  return completionTokens * (hasReferenceVideo ? rate.withReferenceVideo : rate.withoutReferenceVideo) / 1_000_000
}

/** Seedance 2.0 with a reference clip: BytePlus USD per combined second, before tax (cost recording). */
export const SEEDANCE_WITH_VIDEO_PROVIDER_USD_PER_COMBINED_SECOND: Partial<Record<ModelId, Partial<Record<string, number>>>> = {
  'seedance-2-0': {
    '720p': SEEDANCE_TOKENS_PER_SECOND['720p'] * 4.3 / 1_000_000,
    '1080p': SEEDANCE_TOKENS_PER_SECOND['1080p'] * 4.7 / 1_000_000,
    '4k': SEEDANCE_TOKENS_PER_SECOND['4k'] * 2.4 / 1_000_000,
  },
  'seedance-2-0-fast': { '720p': SEEDANCE_TOKENS_PER_SECOND['720p'] * 3.3 / 1_000_000 },
  'seedance-2-0-mini': { '720p': SEEDANCE_TOKENS_PER_SECOND['720p'] * 2.1 / 1_000_000 },
}

/** Wan 3.0 per combined second, before tax (the price list's rate ÷ the 8% vendor tax). */
export const WAN3_PROVIDER_USD_PER_COMBINED_SECOND: Partial<Record<string, number>> = {
  '720p': Math.round(VIDEO_COST_USD_PER_SECOND.wan['720p'] / 1.08 * 1e4) / 1e4,
  '1080p': Math.round(VIDEO_COST_USD_PER_SECOND.wan['1080p'] / 1.08 * 1e4) / 1e4,
}

/** Seedance 2.0 family: the exact usage, in cents, of a finished job's completion tokens. */
export function calculateSeedanceCreditsFromCompletionTokens(
  model: string,
  resolution: string,
  completionTokens: number,
  hasReferenceVideo: boolean,
): number | null {
  return seedanceTokenCents(model, resolution, completionTokens, hasReferenceVideo)
}

export function isValidModelId(id: string): id is ModelId {
  return id in AI_VIDEO_MODELS
}

export function isHiddenVideoModel(modelId: ModelId): boolean {
  const model = AI_VIDEO_MODELS[modelId]
  return 'hidden' in model && model.hidden === true
}

export const HIDDEN_VIDEO_MODEL_UNAVAILABLE = 'This video model is no longer available'

/** Fail-closed admission gate for registered models whose commercial contract is not ready. */
export function isModelReadyForSubmission(modelId: ModelId): boolean {
  const model = AI_VIDEO_MODELS[modelId]
  return !('readiness' in model) || model.readiness !== 'pricing-pending'
}

/** Check if a model is a Seedance 2.0 variant. */
export function isSeedance2(modelId: string): boolean {
  return modelId === 'seedance-2-0'
    || modelId === 'seedance-2-0-fast'
    || modelId === 'seedance-2-0-mini'
    || modelId === 'seedance-2-5'
    || modelId === 'seedance-2-5-flash'
}

/**
 * ENG-2134: Seedance 2.5 and 2.5 Flash share 2.5's token billing, reference tiers, edit, and extend.
 * The 480p draft preview and its promote stay Seedance 2.5 only: Flash has no draft mode.
 */
export function isSeedance25(modelId: unknown): modelId is 'seedance-2-5' | 'seedance-2-5-flash' {
  return modelId === 'seedance-2-5' || modelId === 'seedance-2-5-flash'
}

// ============================================================
// Strict-frame ratio constraint (ENG-356)
// ============================================================
//
// ONE predicate, read by every layer that touches the ratio: the generator form (to show the
// value that will actually be used), the API route (so the persisted `options.ratio` matches
// what went over the wire) and the provider client (the choke point every submit passes
// through). Two copies of this rule WILL drift — the first draft of this fix carried a
// mode-based client copy alongside the role-based server one, and they already disagreed for a
// first/last-frame request with no frames uploaded.

/** BytePlus refuses an end picture without a start picture (ENG-1331). Checked in the form and on the server. */
export const SEEDANCE_LAST_FRAME_NEEDS_FIRST_MESSAGE = 'An end picture needs a start picture. Add a start picture, or remove the end picture.'

export function lastFrameWithoutFirst(references: ReadonlyArray<{ role?: string }> | undefined): boolean {
  const roles = (references ?? []).map(reference => reference.role)
  return roles.includes('last_frame') && !roles.includes('first_frame')
}

/** Reference roles that pin a frame, and so lock the output's aspect ratio at the provider. */
const STRICT_FRAME_ROLES: readonly string[] = ['first_frame', 'last_frame']

/**
 * True when the request pins a frame, in EITHER slot.
 *
 * Wider than the nine first+last failures that opened ENG-356, and deliberately so — BytePlus
 * names the wider rule in its own rejection, verified live against the failing payload on
 * 2026-08-20: "For first-frame or first-last-frame generation, the output ratio follows the
 * first-frame image." So first-frame-only (ordinary image-to-video) is constrained too, and
 * narrowing this to the first+last combination would leave that shape broken. `last_frame` is
 * included because the picker fills each slot independently, making a last-frame-only request
 * reachable; BytePlus does not name that shape, and forcing the inherited ratio on it is the
 * safe side of an untested boundary.
 */
export function hasStrictFrameReference(references: ReadonlyArray<{ role?: string }> | undefined): boolean {
  return (references ?? []).some(reference => STRICT_FRAME_ROLES.includes(reference.role ?? ''))
}

/**
 * The ratio a model forces on strict-frame generation, or undefined when it accepts an explicit
 * one. Takes EITHER a registry key ('seedance-2-5') or the provider-side model id
 * ('dreamina-seedance-2-5-...'), because the provider client only ever sees the latter.
 */
export function getStrictFrameRatio(modelId: string): string | undefined {
  const entry = AI_VIDEO_MODELS[modelId as ModelId]
  if (entry && 'strictFrameRatio' in entry && typeof entry.strictFrameRatio === 'string') {
    return entry.strictFrameRatio
  }
  for (const model of Object.values(AI_VIDEO_MODELS)) {
    if ('strictFrameRatio' in model && typeof model.strictFrameRatio === 'string' && model.modelId === modelId) {
      return model.strictFrameRatio
    }
  }
  return undefined
}

/**
 * The ratio this model will actually be given a frame-pinned request — the forced value, or
 * undefined when the caller's own choice stands. Callers that render a control use this to show
 * the truth; callers that build a payload use `resolveStrictFrameRatio`.
 */
export function lockedRatioForReferences(
  modelId: string,
  references: ReadonlyArray<{ role?: string }> | undefined,
): string | undefined {
  return hasStrictFrameReference(references) ? getStrictFrameRatio(modelId) : undefined
}

/** The ratio to submit: the model's forced strict-frame value, else the requested one. Idempotent. */
export function resolveStrictFrameRatio(
  modelId: string,
  requestedRatio: string,
  references: ReadonlyArray<{ role?: string }> | undefined,
): string {
  return lockedRatioForReferences(modelId, references) ?? requestedRatio
}

export function getDefaultOptions(modelId: ModelId): Record<string, unknown> {
  const model = AI_VIDEO_MODELS[modelId]
  const defaults: Record<string, unknown> = {}
  for (const [key, opt] of Object.entries(model.options)) {
    defaults[key] = (opt as { default: unknown }).default
  }
  return defaults
}

/** Type for a video generation record from the database */
export interface AiVideoGeneration {
  id: string
  publisher_id: string
  prompt: string
  negative_prompt?: string | null
  model: string  // ModelId or legacy model strings
  provider?: string | null
  options: Record<string, unknown>
  status: 'pending' | 'processing' | 'downloading' | 'completed' | 'failed' | 'cancelled'
  external_task_id?: string | null
  storage_path?: string | null
  video_url?: string | null
  duration_sec?: number | null
  error_message?: string | null
  credit_cost: number
  credits_refunded: boolean
  provider_total_tokens?: number | null
  billing_input_tier?: 'with-reference-video' | 'without-reference-video' | null
  billing_policy_version?: string | null
  usage_reconciliation_status?: 'pending' | 'applied' | 'no-adjustment' | 'absorbed-overage' | 'missing-usage' | 'retryable-error' | null
  usage_reconciled_at?: string | null
  storage_provider: 'supabase' | 'tos'
  created_at: string
  updated_at: string
  completed_at?: string | null
  queue_position?: number | null
  display_name?: string | null
  is_favorite?: boolean
  parent_video_id?: string | null
  seedance_draft_role?: 'preview' | 'final' | null
  seedance_draft_task_id?: string | null
  reupload_status?: 'pending' | 'uploading' | 'completed' | 'failed' | null
  /** Present only in the unified Creative archive. */
  sourceLabel?: string
}
