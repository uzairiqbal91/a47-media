import type { SupabaseClient } from '@supabase/supabase-js'
import { parseIsoMediaDuration } from '@/lib/ai/fal-kling-video-provider'
import { higgsfieldCustomerCallbackUrl } from '@/lib/ai/higgsfield-seedance-video'
import { isGenjutsuRestyleStyleId } from '@/lib/ai/genjutsu-restyle-styles'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'
import { reportProviderQuotaExhausted } from '@/lib/ops/report-provider-quota'
import { assertLiveVendorCallsAllowed } from '@/lib/ops/preview-vendor-safety'
import { studioUrlForVendorFetch } from '@/lib/storage/studio-signed-playback'
import {
  HiggsfieldError,
  isAmbiguousSubmitFailure,
  submitGeneration,
} from '@/lib/studio/higgsfield-client'

export const GENJUTSU_BILLING_POLICY = 'genjutsu-list-v1'
export const GENJUTSU_MIN_SOURCE_SECONDS = 4
export const GENJUTSU_MAX_SOURCE_SECONDS = 30
/** Higgsfield list price, turned into whole credits. 480p 3, 720p 6, 1080p 14. */
export const GENJUTSU_CREDITS_PER_SECOND = { '480p': 3, '720p': 6, '1080p': 14 } as const

export type GenjutsuTool = 'motion-transfer' | 'object-swap' | 'restyle'
export type GenjutsuModelId = 'genjutsu-motion-transfer' | 'genjutsu-object-swap' | 'genjutsu-restyle'

const ENDPOINTS: Record<GenjutsuTool, string> = {
  'motion-transfer': 'higgsfield/genjutsu/motion-transfer/v1.0',
  'object-swap': 'higgsfield/genjutsu/object-swap/v1.0',
  restyle: 'higgsfield/genjutsu/restyle/v1.0',
}

const MODEL_TOOLS: Record<GenjutsuModelId, GenjutsuTool> = {
  'genjutsu-motion-transfer': 'motion-transfer',
  'genjutsu-object-swap': 'object-swap',
  'genjutsu-restyle': 'restyle',
}

export function isGenjutsuModel(modelId: string): modelId is GenjutsuModelId {
  return modelId in MODEL_TOOLS
}

export function genjutsuToolOf(modelId: string): GenjutsuTool | null {
  return isGenjutsuModel(modelId) ? MODEL_TOOLS[modelId] : null
}

export function genjutsuImageBounds(tool: GenjutsuTool): { min: number; max: number } {
  if (tool === 'restyle') return { min: 0, max: 5 }
  return { min: 1, max: 8 }
}

/** Round the clip up to a whole second, cap at 30, and refuse anything under 4 seconds. */
export function genjutsuBillableSeconds(sourceSeconds: number): number | null {
  if (!Number.isFinite(sourceSeconds) || sourceSeconds < GENJUTSU_MIN_SOURCE_SECONDS) return null
  return Math.min(GENJUTSU_MAX_SOURCE_SECONDS, Math.ceil(sourceSeconds))
}

export function genjutsuCreditCost(resolution: string, billedSeconds: number): number {
  const rate = GENJUTSU_CREDITS_PER_SECOND[resolution as keyof typeof GENJUTSU_CREDITS_PER_SECOND] ?? GENJUTSU_CREDITS_PER_SECOND['720p']
  return billedSeconds * rate
}

export interface GenjutsuNormalizedInput {
  videoUrl: string
  imageUrls: string[]
  presetId?: string
  sourceDurationSec: number
  billedSeconds: number
  prompt?: string
}

export function normalizeGenjutsuInput(
  modelId: string,
  options: Record<string, unknown>,
  prompt: string,
): { ok: true; value: GenjutsuNormalizedInput } | { ok: false; message: string } {
  const tool = genjutsuToolOf(modelId)
  if (!tool) return { ok: false, message: 'Not a Genjutsu tool' }
  const videoUrl = typeof options.videoUrl === 'string' ? options.videoUrl.trim() : ''
  if (!videoUrl) return { ok: false, message: 'Add a video clip first.' }
  const imageUrls = Array.isArray(options.imageUrls)
    ? options.imageUrls.filter((url): url is string => typeof url === 'string' && url.length > 0)
    : []
  const bounds = genjutsuImageBounds(tool)
  if (imageUrls.length < bounds.min || imageUrls.length > bounds.max) {
    return {
      ok: false,
      message: tool === 'restyle'
        ? 'Restyle takes up to 5 extra pictures.'
        : 'Add between 1 and 8 pictures.',
    }
  }
  let presetId: string | undefined
  if (tool === 'restyle') {
    presetId = typeof options.presetId === 'string' ? options.presetId : ''
    if (!presetId || !isGenjutsuRestyleStyleId(presetId)) {
      return { ok: false, message: 'Pick a style.' }
    }
  }
  const sourceDurationSec = Number(options.sourceDurationSec)
  const billedSeconds = genjutsuBillableSeconds(sourceDurationSec)
  if (billedSeconds == null) {
    return { ok: false, message: 'The clip must be at least 4 seconds.' }
  }
  const trimmed = prompt.trim()
  return {
    ok: true,
    value: {
      videoUrl,
      imageUrls,
      ...(presetId ? { presetId } : {}),
      sourceDurationSec,
      billedSeconds,
      ...(trimmed && trimmed !== '.' ? { prompt: trimmed } : {}),
    },
  }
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

export function genjutsuSubmitBody(
  input: GenjutsuNormalizedInput,
  resolution: string,
  fetchable: { videoUrl: string; imageUrls: string[] },
): Record<string, unknown> {
  return {
    video_url: fetchable.videoUrl,
    resolution,
    ...(fetchable.imageUrls.length > 0 ? { image_urls: fetchable.imageUrls } : {}),
    ...(input.presetId ? { preset_id: input.presetId } : {}),
    ...(input.prompt ? { prompt: input.prompt } : {}),
  }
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
  const tool = genjutsuToolOf(args.modelId)
  if (!tool) return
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
      const submitted = await submitGeneration(ENDPOINTS[tool], body, webhookUrl, { allowMissingPrompt: true })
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
        console.error('[ai-videos] Genjutsu submit outcome unknown; not re-sending', rowId, err)
        await client
          .from('ai_video_generations')
          .update({
            status: 'processing',
            processing_started_at: new Date().toISOString(),
            error_message: 'Genjutsu submission outcome is uncertain; automatic resubmission disabled',
          })
          .eq('id', rowId)
          .eq('status', 'pending')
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
