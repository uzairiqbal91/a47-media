import 'server-only'

import type { SupabaseClient } from '@supabase/supabase-js'
import { parseIsoMediaDuration } from '@/lib/ai/fal-kling-video-provider'
import { higgsfieldCustomerCallbackUrl } from '@/lib/ai/higgsfield-seedance-video'
import {
  genjutsuSubmitBody,
  isGenjutsuModel,
  type GenjutsuModelId,
  type GenjutsuNormalizedInput,
} from '@/lib/ai/genjutsu-rules'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'
import { markSubmitIndeterminate } from '@/lib/ai/submit-indeterminate'
import { reportProviderQuotaExhausted } from '@/lib/ops/report-provider-quota'
import { assertLiveVendorCallsAllowed } from '@/lib/ops/preview-vendor-safety'
import { studioUrlForVendorFetch } from '@/lib/storage/studio-signed-playback'
import {
  HiggsfieldError,
  isAmbiguousSubmitFailure,
  submitGeneration,
} from '@/lib/studio/higgsfield-client'

export {
  GENJUTSU_BILLING_POLICY,
  GENJUTSU_CREDITS_PER_SECOND,
  GENJUTSU_LIGHT_BILLING_POLICY,
  GENJUTSU_LIGHT_CREDITS_PER_SECOND,
  GENJUTSU_LIGHT_MAX_SOURCE_SECONDS,
  GENJUTSU_MAX_SOURCE_SECONDS,
  GENJUTSU_MIN_SOURCE_SECONDS,
  genjutsuBillableSeconds,
  genjutsuBillingPolicy,
  genjutsuClipTooLong,
  genjutsuClipTooLongMessage,
  genjutsuCreditCost,
  genjutsuMaxSourceSeconds,
  isGenjutsuLightModel,
  genjutsuImageBounds,
  genjutsuSubmitBody,
  genjutsuToolOf,
  isGenjutsuModel,
  normalizeGenjutsuInput,
  type GenjutsuModelId,
  type GenjutsuNormalizedInput,
  type GenjutsuTool,
} from '@/lib/ai/genjutsu-rules'

const ENDPOINTS: Record<GenjutsuModelId, string> = {
  'genjutsu-motion-transfer': 'higgsfield/genjutsu/motion-transfer/v1.0',
  'genjutsu-object-swap': 'higgsfield/genjutsu/object-swap/v1.0',
  'genjutsu-restyle': 'higgsfield/genjutsu/restyle/v1.0',
  'genjutsu-light-motion-transfer': 'higgsfield/genjutsu-light/motion-transfer/v1.0',
  'genjutsu-light-object-swap': 'higgsfield/genjutsu-light/object-swap/v1.0',
}

/** Read the clip length from the file. The price uses this, not a number the browser sent. */
export async function readGenjutsuSourceSeconds(url: string): Promise<number> {
  const response = await fetch(await studioUrlForVendorFetch(url), { signal: AbortSignal.timeout(30_000) })
  if (!response.ok) throw new Error('Could not read the clip.')
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (bytes.byteLength > 200 * 1024 * 1024) throw new Error('The clip must be under 200 MB.')
  const seconds = parseIsoMediaDuration(bytes)
  if (!seconds || !Number.isFinite(seconds)) throw new Error('Could not read the clip length. Use an MP4.')
  return seconds
}

async function failGenjutsuRow(
  client: SupabaseClient,
  rowId: string,
  publisherId: string,
  perVideoCost: number,
  errMsg: string,
): Promise<void> {
  const { data: claimed } = await client
    .from('ai_video_generations')
    .update({ status: 'failed', error_message: errMsg })
    .eq('id', rowId)
    .eq('status', 'pending')
    .select('id')
    .maybeSingle()
  if (claimed) await refundVideoCredits(client, rowId, publisherId, perVideoCost, errMsg)
}

export async function submitGenjutsuJobs(
  client: SupabaseClient,
  args: {
    modelId: string
    rowIds: string[]
    publisherId: string
    perVideoCost: number
    input: GenjutsuNormalizedInput
    resolution: string
  },
): Promise<void> {
  if (!isGenjutsuModel(args.modelId)) return
  const endpoint = ENDPOINTS[args.modelId]
  let videoUrl = args.input.videoUrl
  let imageUrls = args.input.imageUrls
  try {
    assertLiveVendorCallsAllowed('higgsfield')
    videoUrl = await studioUrlForVendorFetch(videoUrl)
    imageUrls = await Promise.all(imageUrls.map(url => studioUrlForVendorFetch(url)))
  } catch (err) {
    const message = err instanceof Error ? err.message : 'The clip could not be sent.'
    await Promise.allSettled(args.rowIds.map(rowId => failGenjutsuRow(
      client, rowId, args.publisherId, args.perVideoCost, message.slice(0, 200),
    )))
    return
  }

  const body = genjutsuSubmitBody(args.input, args.resolution, { videoUrl, imageUrls })
  await Promise.allSettled(args.rowIds.map(async (rowId) => {
    try {
      assertLiveVendorCallsAllowed('higgsfield')
      let webhookUrl: string | undefined
      try {
        webhookUrl = higgsfieldCustomerCallbackUrl(rowId)
      } catch {
        webhookUrl = undefined
      }
      const submitted = await submitGeneration(endpoint, body, webhookUrl, { allowMissingPrompt: true })
      const { error } = await client
        .from('ai_video_generations')
        .update({
          status: 'processing',
          external_task_id: submitted.requestId,
          processing_started_at: new Date().toISOString(),
        })
        .eq('id', rowId)
        .eq('status', 'pending')
      if (error) console.error('[ai-videos] Genjutsu accepted', submitted.requestId, 'but the row write failed', rowId, error)
    } catch (err) {
      if (isAmbiguousSubmitFailure(err)) {
        // Higgsfield may have the job: keep the charge, never resend, let the settle step decide (ENG-1335).
        await markSubmitIndeterminate(client, rowId, {
          provider: 'higgsfield',
          accountIndex: null,
          reason: err instanceof Error ? err.message : String(err),
          fromStatuses: ['pending'],
        })
        return
      }
      const message = err instanceof Error ? err.message : 'Unknown error'
      if (err instanceof HiggsfieldError && err.kind === 'credits') {
        await reportProviderQuotaExhausted(client, 'higgsfield', message)
      }
      await failGenjutsuRow(client, rowId, args.publisherId, args.perVideoCost, `Failed to submit: ${message}`.slice(0, 200))
    }
  }))
}
