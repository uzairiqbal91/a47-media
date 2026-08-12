import type { ModelId } from '@/lib/ai/ai-video-models'

const SEEDANCE_SERIES_GUIDE_URL = 'https://docs.byteplus.com/en/docs/ModelArk/2222480'

export function getVideoPromptGuideUrl(modelId: ModelId): string | null {
  if (modelId === 'seedance-2-5') return '/dashboard/ai-videos/guides/seedance-2-5'
  if (modelId.startsWith('seedance-2-0')) return SEEDANCE_SERIES_GUIDE_URL
  return null
}

export { SEEDANCE_SERIES_GUIDE_URL }
