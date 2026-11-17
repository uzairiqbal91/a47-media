import { createHmac, timingSafeEqual } from 'crypto'
import { submitGeneration } from '@/lib/studio/higgsfield-client'
import { assertLiveVendorCallsAllowed } from '@/lib/ops/preview-vendor-safety'
import { callbackUrl } from '@/lib/net/public-base-url'

/**
 * Overflow only. A face job comes here when BytePlus is full and Higgsfield still has room.
 * `webhookUrl` is optional: a missing public host still submits, and the minute check finishes the file.
 */
export async function submitHiggsfieldSeedanceFace(args: {
  model: string
  prompt: string
  imageUrl: string
  duration: number
  resolution: string
  webhookUrl?: string
}): Promise<string> {
  assertLiveVendorCallsAllowed('higgsfield')
  // ENG-2134: Higgsfield has no Flash endpoint; a Flash overflow runs on Seedance 2.5.
  const endpoint = args.model === 'seedance-2-5' || args.model === 'seedance-2-5-flash'
    ? 'bytedance/seedance-2.5/reference-to-video'
    : 'bytedance/seedance-2.0/reference-to-video'
  const submitted = await submitGeneration(endpoint, {
    prompt: args.prompt,
    image_urls: [args.imageUrl],
    duration: args.duration,
    resolution: args.resolution.toLowerCase(),
    generate_audio: true,
    aspect_ratio: '16:9',
  }, args.webhookUrl)
  return submitted.requestId
}

/**
 * Customer rows are returned with `select('*')`, so a secret column would ship to the browser.
 * The token is HMAC(job id) under the API key and is checked before any file is saved.
 * Rotating the key strands in-flight callbacks; the minute check still finishes those rows.
 */
export function higgsfieldCustomerWebhookAuth(jobId: string, token: string): 'ok' | 'missing-key' | 'reject' {
  const raw = (process.env.HIGGSFIELD_API_KEY ?? '').trim()
  if (!raw) return 'missing-key'
  const expected = createHmac('sha256', raw).update(jobId).digest('hex')
  const left = Buffer.from(token)
  const right = Buffer.from(expected)
  if (left.length !== right.length) return 'reject'
  return timingSafeEqual(left, right) ? 'ok' : 'reject'
}

/** Same receiver as Studio. `kind=video` is the customer overflow row, not `studio_generations`. */
export function higgsfieldCustomerCallbackUrl(jobId: string): string {
  const raw = (process.env.HIGGSFIELD_API_KEY ?? '').trim()
  if (!raw) throw new Error('HIGGSFIELD_API_KEY is not set — cannot sign a Higgsfield callback.')
  const token = createHmac('sha256', raw).update(jobId).digest('hex')
  return callbackUrl(`/api/webhook/higgsfield?job=${jobId}&token=${token}&kind=video`)
}
