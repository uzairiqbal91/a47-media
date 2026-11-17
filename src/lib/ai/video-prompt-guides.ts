import type { ModelId } from '@/lib/ai/ai-video-models'

// Official public prompt pages, checked 28 Sep 2026.
// The video form has no "Prompt guide" button (VideoGeneratorForm.ui.test). This map
// is the URL those controls would open. HappyHorse 1.1 and Gemini Omni Flash have no
// confirmed prompt-guide page, so they return null.
const SEEDANCE_SERIES_GUIDE_URL = 'https://docs.byteplus.com/en/docs/ModelArk/2222480'
const SEEDANCE_25_GUIDE_URL = 'https://docs.byteplus.com/en/docs/ModelArk/2607689'
const KLING_VIDEO_GUIDE_URL = 'https://kling.ai/document-api/guides/capability-map/video'
const KLING_MOTION_GUIDE_URL = 'https://kling.ai/document-api/api/video/motion-control'
const WAN_PROMPT_GUIDE_URL = 'https://www.alibabacloud.com/help/en/model-studio/text-to-video-prompt'
const MINIMAX_H3_BASE_GUIDE_URL = 'https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/docs/VIDEO_PROMPT_WRITING_GUIDE_base_en.md'
const MINIMAX_H3_REFERENCE_GUIDE_URL = 'https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/docs/VIDEO_PROMPT_WRITING_GUIDE_ref_en.md'

export function getVideoPromptGuideUrl(modelId: ModelId): string | null {
  if (modelId === 'seedance-2-5' || modelId === 'seedance-2-5-flash') return SEEDANCE_25_GUIDE_URL
  if (modelId.startsWith('seedance-2-0')) return SEEDANCE_SERIES_GUIDE_URL
  if (modelId === 'kling-3-0-motion') return KLING_MOTION_GUIDE_URL
  if (modelId.startsWith('kling-')) return KLING_VIDEO_GUIDE_URL
  if (modelId.startsWith('wan')) return WAN_PROMPT_GUIDE_URL
  if (modelId === 'minimax-h3-max-reference') return MINIMAX_H3_REFERENCE_GUIDE_URL
  if (modelId.startsWith('minimax-h3')) return MINIMAX_H3_BASE_GUIDE_URL
  return null
}

export { SEEDANCE_25_GUIDE_URL, SEEDANCE_SERIES_GUIDE_URL, KLING_VIDEO_GUIDE_URL, KLING_MOTION_GUIDE_URL, WAN_PROMPT_GUIDE_URL, MINIMAX_H3_BASE_GUIDE_URL, MINIMAX_H3_REFERENCE_GUIDE_URL }
