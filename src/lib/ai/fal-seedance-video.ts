import { assertLiveVendorCallsAllowed } from '@/lib/ops/preview-vendor-safety'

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
  const response = await fetch(`${FAL_QUEUE_BASE}/${endpoint}`, {
    method: 'POST',
    headers: { Authorization: `Key ${falKey()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt: args.prompt,
      image_urls: [args.imageUrl],
      duration: String(args.duration),
      resolution: args.resolution.toLowerCase(),
      generate_audio: true,
    }),
    signal: AbortSignal.timeout(30_000),
  })
  const payload = await response.json().catch(() => null) as { request_id?: string } | null
  if (!response.ok || !payload?.request_id) {
    throw new Error(`FAL Seedance submit failed: HTTP ${response.status}`)
  }
  return payload.request_id
}
