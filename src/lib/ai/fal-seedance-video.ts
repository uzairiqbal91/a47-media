import { assertLiveVendorCallsAllowed } from '@/lib/ops/preview-vendor-safety'
import { FalKlingApiError } from '@/lib/ai/fal-kling-video-provider'

const FAL_QUEUE_BASE = 'https://queue.fal.run'

function falKey(): string {
  const key = process.env.FAL_KEY
  if (!key) throw new Error('FAL_KEY is not configured')
  return key
}

/** Overflow only. A face job goes here when the 10 BytePlus Seedance slots are full. */
export async function submitFalSeedanceFace(args: {
  model: string
  prompt: string
  imageUrl: string
  duration: number
  resolution: string
}): Promise<string> {
  assertLiveVendorCallsAllowed('fal')
  const endpoint = args.model === 'seedance-2-5'
    ? 'bytedance/seedance-2.5/reference-to-video'
    : 'bytedance/seedance-2.0/reference-to-video'
  const key = falKey()
  let response: Response
  try {
    response = await fetch(`${FAL_QUEUE_BASE}/${endpoint}`, {
      method: 'POST',
      headers: { Authorization: `Key ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: args.prompt,
        image_urls: [args.imageUrl],
        duration: String(args.duration),
        resolution: args.resolution.toLowerCase(),
        generate_audio: true,
      }),
      signal: AbortSignal.timeout(30_000),
    })
  } catch (error) {
    // ENG-1386: the POST may have reached FAL. The caller holds the charge and flags the row.
    throw new FalKlingApiError(
      `FAL Seedance submit outcome indeterminate: ${error instanceof Error ? error.message : String(error)}`.slice(0, 200),
      'indeterminate',
    )
  }
  const payload = await response.json().catch(() => null) as { request_id?: string } | null
  if (!response.ok) throw new Error(`FAL Seedance submit failed: HTTP ${response.status}`)
  if (!payload?.request_id) throw new FalKlingApiError('FAL accepted the Seedance submission without a request_id', 'indeterminate', response.status)
  return payload.request_id
}
