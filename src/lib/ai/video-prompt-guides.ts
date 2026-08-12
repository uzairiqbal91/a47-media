import type { ModelId } from '@/lib/ai/ai-video-models'

const SEEDANCE_SERIES_GUIDE_URL = 'https://docs.byteplus.com/en/docs/ModelArk/2222480'
const SEEDANCE_25_GUIDE_URL = 'https://console.byteplus.com/ark/region:ap-southeast-1/docs/ModelArk/2607689'

export function getVideoPromptGuideUrl(modelId: ModelId): string | null {
  if (modelId === 'seedance-2-5') return SEEDANCE_25_GUIDE_URL
  if (modelId.startsWith('seedance-2-0')) return SEEDANCE_SERIES_GUIDE_URL
  return null
}

export { SEEDANCE_25_GUIDE_URL, SEEDANCE_SERIES_GUIDE_URL }
