import sharp from 'sharp'
import type { SupabaseClient } from '@supabase/supabase-js'
import { generateGptImage } from '@/lib/ai/gpt-image'
import { DEFAULT_GPT_IMAGE_MODEL } from '@/lib/ai/graphic-ladder-limits'
import { uploadImageToStorage } from '@/lib/ai/image-storage'
import { STORAGE_BUCKET, imageCreditsPerImage, type GptImage2Size } from '@/lib/ai/ai-image-models'
import { formatUsageDollars } from '@/lib/usage/prices'
import { measureAiCost } from '@/lib/usage/cost-scope'
import { settleExactCost } from '@/lib/usage/settle-exact-cost'
import { STORY_STUDIO_SOURCE } from '@/types/story-studio'
import { reportRefundFailure } from '@/lib/ops/report-refund-failure'
import { dedupeUsageRef } from '@/lib/usage/usage-ref'

// Agent-video keyframes (and retired Story Studio): the shared GPT default only (ENG-1138, was
// GPT Image 2 — locked by Spike B for native 9:16 + identity-preserving reference conditioning).
// ENG-1142: holds the AI Images price for one medium GPT image (usage cents) upfront, settles it
// down to the exact OpenRouter cost × 2.25 once the image is saved, refunds the hold on failure,
// and writes an ai_image_generations row with source='story-studio' so the AI Images history
// stays clean.
const KEYFRAME_QUALITY = 'medium' as const
const KEYFRAME_HOLD_CENTS = imageCreditsPerImage(DEFAULT_GPT_IMAGE_MODEL, KEYFRAME_QUALITY)

const MAX_REFS = 4 // payload budget (perf review): 4 × ≤2MB ≪ OpenRouter limits
// Higher-fidelity reference conditioning — a sharper reference gives GPT Image 2
// a stronger identity/style signal (consistency hardening). 1536px JPEG90 still
// lands ≤~1.5MB/ref, well under the 2MB/ref budget.
const REF_MAX_DIM = 1536
const REF_JPEG_QUALITY = 90

export class StoryImageError extends Error {
  constructor(message: string, public status: number = 500) {
    super(message)
  }
}

/** Validate a stored URL is this project's storage, scoped to the owner (re-validation rule: never trust stored URLs). */
export function isOwnGeneratedImageUrl(url: string, userId: string): boolean {
  try {
    const parsed = new URL(url)
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    if (!supabaseUrl) return false
    if (parsed.hostname !== new URL(supabaseUrl).hostname) return false
    return parsed.pathname.startsWith(`/storage/v1/object/public/${STORAGE_BUCKET}/${userId}/`)
  } catch {
    return false
  }
}

async function downloadAndDownscaleRef(url: string): Promise<{ base64: string; mimeType: string }> {
  const res = await fetch(url)
  if (!res.ok) throw new StoryImageError(`Failed to download reference image (${res.status})`, 502)
  const buf = Buffer.from(await res.arrayBuffer())
  const small = await sharp(buf)
    .resize(REF_MAX_DIM, REF_MAX_DIM, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: REF_JPEG_QUALITY })
    .toBuffer()
  return { base64: small.toString('base64'), mimeType: 'image/jpeg' }
}

export interface GenerateStoryImageInput {
  userId: string
  prompt: string
  /** Public URLs in ai-generated-images/{userId}/ — re-validated here */
  referenceUrls?: string[]
  description: string // credit-transaction description
  aspectRatio?: GptImage2Size // project orientation; defaults 9:16
  supabase: SupabaseClient // RLS client (concurrency check + insert)
  serviceClient: SupabaseClient
}

export interface GenerateStoryImageResult {
  rowId: string
  imageUrl: string
  storagePath: string
}

export async function generateStoryImage(input: GenerateStoryImageInput): Promise<GenerateStoryImageResult> {
  const { userId, prompt, referenceUrls = [], description, aspectRatio = '9:16', supabase, serviceClient } = input

  if (prompt.length > 1000) throw new StoryImageError('Image prompt exceeds 1000 characters', 400)
  const refs = referenceUrls.slice(0, MAX_REFS)
  for (const url of refs) {
    if (!isOwnGeneratedImageUrl(url, userId)) {
      throw new StoryImageError('Reference image is not in your storage', 400)
    }
  }

  // shared concurrency cap with the AI Images page
  const maxConcurrent = parseInt(process.env.MAX_USER_CONCURRENT_IMAGES || '4', 10)
  const { count: activeCount } = await supabase
    .from('ai_image_generations')
    .select('*', { count: 'exact', head: true })
    .eq('publisher_id', userId)
    .in('status', ['pending', 'processing'])
  if ((activeCount ?? 0) + 1 > maxConcurrent) {
    throw new StoryImageError('Too many images generating — wait for them to finish', 429)
  }

  // ENG-1142: the hold's dedupe id is its charge ref — the settle and any refund find it by it.
  const holdId = crypto.randomUUID()
  const { error: deductError } = await serviceClient.rpc('deduct_credits', {
    p_publisher_id: userId,
    p_amount: KEYFRAME_HOLD_CENTS,
    p_description: description,
    p_related_id: null,
    p_dedupe_id: holdId,
  })
  if (deductError) {
    throw new StoryImageError(`Not enough usage left (this image needs ${formatUsageDollars(KEYFRAME_HOLD_CENTS)})`, 402)
  }

  const { data: row, error: insertError } = await supabase
    .from('ai_image_generations')
    .insert({
      // The row carries the hold's id, so the stranded-image reaper's refund (ref dd:<row id>)
      // finds the hold and returns it to the bucket it came from.
      id: holdId,
      publisher_id: userId,
      prompt,
      size: aspectRatio,
      model: DEFAULT_GPT_IMAGE_MODEL,
      quality: KEYFRAME_QUALITY,
      status: 'processing',
      source: STORY_STUDIO_SOURCE,
      reference_image_url: refs.length > 0 ? JSON.stringify(refs) : null,
    })
    .select()
    .single()
  if (insertError || !row) {
    // No row id exists yet — a random dedupe key makes each lost-usage incident its own alert.
    await refundQuietly(serviceClient, userId, `Story Studio refund: failed to create record`, crypto.randomUUID(), holdId)
    console.error('[story-studio] image row insert failed:', insertError)
    throw new StoryImageError('Failed to create image record', 500)
  }

  try {
    const refBase64s = refs.length > 0 ? await Promise.all(refs.map(downloadAndDownscaleRef)) : undefined
    const generated = await measureAiCost(() =>
      generateGptImage(prompt, DEFAULT_GPT_IMAGE_MODEL, KEYFRAME_QUALITY, aspectRatio, refBase64s))
    const { buffer, contentType } = generated.value
    const ext = contentType.includes('png') ? 'png' : 'jpg'
    const storagePath = `${userId}/${row.id}.${ext}`
    const imageUrl = await uploadImageToStorage(buffer, contentType, storagePath, serviceClient, STORAGE_BUCKET)

    await serviceClient
      .from('ai_image_generations')
      .update({ status: 'completed', image_url: imageUrl, storage_path: storagePath })
      .eq('id', row.id)

    // Never throws; a failed settle keeps the hold and raises a staff alert.
    await settleExactCost(serviceClient, {
      publisherId: userId,
      dedupeKey: row.id,
      holdCents: KEYFRAME_HOLD_CENTS,
      costUsd: generated.costUsd,
      // No metered call at all means the cost is unknown, not zero: keep the hold.
      complete: generated.complete && generated.calls > 0,
      description: `${description} — unused hold returned (exact cost)`,
      usageRef: dedupeUsageRef(holdId),
    })

    return { rowId: row.id, imageUrl, storagePath }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Generation failed'
    await serviceClient
      .from('ai_image_generations')
      .update({ status: 'failed', error_message: message })
      .eq('id', row.id)
    await refundQuietly(serviceClient, userId, `Story Studio refund: image generation failed`, row.id, holdId)
    // sanitized reason: provider messages can carry URLs/internal detail
    const isFilter = /safety|content|policy|filter/i.test(message)
    throw new StoryImageError(
      isFilter
        ? 'The image was blocked by the content filter — adjust the description and retry (usage refunded)'
        : 'Image generation failed — usage refunded, please retry',
      isFilter ? 422 : 502
    )
  }
}

async function refundQuietly(serviceClient: SupabaseClient, userId: string, description: string, dedupeKey: string, holdId: string) {
  // best-effort refund — { error } already checked below; try guards a network throw
  try { // rpc-trycatch-ok
    const { error } = await serviceClient.rpc('refund_credits', {
      p_publisher_id: userId,
      p_amount: KEYFRAME_HOLD_CENTS,
      p_description: description,
      p_related_id: null,
      p_video_gen_id: null,
      p_usage_ref: dedupeUsageRef(holdId),
    })
    if (error) {
      console.error(`[story-studio] REFUND FAILED (${KEYFRAME_HOLD_CENTS} cents):`, error)
      await reportRefundFailure(serviceClient, {
        dedupeKey,
        message: `${description} — refund of ${KEYFRAME_HOLD_CENTS} cents FAILED`,
        context: { rpc: 'refund_credits', publisherId: userId, amount: KEYFRAME_HOLD_CENTS, error: error.message },
      })
    }
  } catch (err) {
    console.error(`[story-studio] REFUND FAILED (${KEYFRAME_HOLD_CENTS} cents):`, err)
    await reportRefundFailure(serviceClient, {
      dedupeKey,
      message: `${description} — refund of ${KEYFRAME_HOLD_CENTS} cents THREW`,
      context: { rpc: 'refund_credits', publisherId: userId, amount: KEYFRAME_HOLD_CENTS, error: err instanceof Error ? err.message : String(err) },
    })
  }
}
