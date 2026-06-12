import { calculateVideoCreditCost } from '@/lib/ai/ai-video-models'

// Pure model routing for story shots (plan B1, resolved by Spike A):
// - shots with reference assets → happyhorse-1.0-r2v (DashScope). r2v rejects
//   first_frame media, so the approved keyframe rides as the FIRST
//   reference_image ("style reference") followed by the asset refs (≤5 total).
// - shots without references → seedance-2-0 (BytePlus) I2V, keyframe honored
//   exactly via a first_frame reference.

export interface ShotRouteInput {
  durationSec: number
  keyframeUrl: string // bridged ai_videos/{uid}/uploads/story/... URL
  referenceUrls: string[] // bridged, ordered by position
}

export interface ShotRoute {
  model: 'happyhorse-1.0-r2v' | 'seedance-2-0'
  provider: 'dashscope' | 'byteplus'
  creditCost: number
  options: Record<string, unknown>
}

export function routeShot(input: ShotRouteInput): ShotRoute {
  const { durationSec, keyframeUrl, referenceUrls } = input

  if (referenceUrls.length > 0) {
    const media = [
      { type: 'reference_image', url: keyframeUrl, name: 'keyframe.png' },
      ...referenceUrls.slice(0, 4).map((url, i) => ({
        type: 'reference_image',
        url,
        name: `ref${i + 1}.png`,
      })),
    ].slice(0, 5)
    return {
      model: 'happyhorse-1.0-r2v',
      provider: 'dashscope',
      creditCost: calculateVideoCreditCost('happyhorse-1.0-r2v', durationSec, '720P'),
      // buildWanInput (requiresReferences) consumes options.media; HappyHorse
      // takes no ratio param (route.ts precedent) — orientation comes from refs
      options: { duration: durationSec, resolution: '720P', media },
    }
  }

  return {
    model: 'seedance-2-0',
    provider: 'byteplus',
    creditCost: calculateVideoCreditCost('seedance-2-0', durationSec, '720p'),
    options: {
      ratio: '9:16',
      duration: durationSec,
      resolution: '720p',
      generate_audio: false,
      watermark: false,
      references: [{ type: 'image', url: keyframeUrl, role: 'first_frame' }],
    },
  }
}
