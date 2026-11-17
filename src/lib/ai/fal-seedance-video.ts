import { submitFalQueueInput, type FalSeedanceEndpointId } from '@/lib/ai/fal-kling-video-provider'

/** The fal endpoint a Seedance face overflow job is sent to (and later polled under). */
export function falSeedanceFaceEndpoint(model: string): FalSeedanceEndpointId {
  // ENG-2134: fal has no Flash endpoint; a Flash overflow runs on Seedance 2.5 at 2.5's quoted price.
  return model === 'seedance-2-5' || model === 'seedance-2-5-flash'
    ? 'bytedance/seedance-2.5/reference-to-video'
    : 'bytedance/seedance-2.0/reference-to-video'
}

/**
 * Overflow only. A face job goes here when the 10 BytePlus Seedance slots are full. A send that
 * may have reached fal throws an `indeterminate` FalKlingApiError; the caller holds the charge.
 * ENG-1779: `webhookUrl` lets fal's callback claim a row whose submit got no answer.
 */
export async function submitFalSeedanceFace(args: {
  model: string
  prompt: string
  imageUrl: string
  duration: number
  resolution: string
  webhookUrl?: string
}): Promise<string> {
  return submitFalQueueInput(falSeedanceFaceEndpoint(args.model), {
    prompt: args.prompt,
    image_urls: [args.imageUrl],
    duration: String(args.duration),
    resolution: args.resolution.toLowerCase(),
    generate_audio: true,
  }, args.webhookUrl)
}
