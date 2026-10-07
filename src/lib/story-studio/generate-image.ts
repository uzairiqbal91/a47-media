import sharp from 'sharp'
import type { SupabaseClient } from '@supabase/supabase-js'
import { generateGptImage } from '@/lib/ai/gpt-image'
import { DEFAULT_GPT_IMAGE_MODEL } from '@/lib/ai/graphic-ladder-limits'
import { uploadImageToStorage } from '@/lib/ai/image-storage'
import { STORAGE_BUCKET, type GptImage2Size } from '@/lib/ai/ai-image-models'
import { STORY_STUDIO_SOURCE } from '@/types/story-studio'
import { reportRefundFailure } from '@/lib/ops/report-refund-failure'

// Agent-video keyframes (and retired Story Studio): the shared GPT default only (ENG-1138, was
// GPT Image 2 — locked by Spike B for native 9:16 + identity-preserving reference conditioning).
// Bills 1 credit upfront, refunds on failure, writes an
// ai_image_generations row with source='story-studio' so the AI Images
// history stays clean.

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

  const { error: deductError } = await serviceClient.rpc('deduct_credits', {
    p_publisher_id: userId,
    p_amount: 1,
    p_description: description,
    p_related_id: null,
  })
  if (deductError) throw new StoryImageError('Insufficient credits (1 credit per image)', 402)

  const { data: row, error: insertError } = await supabase
    .from('ai_image_generations')
    .insert({
      publisher_id: userId,
      prompt,
      size: aspectRatio,
      model: DEFAULT_GPT_IMAGE_MODEL,
      quality: 'medium',
      status: 'processing',
      source: STORY_STUDIO_SOURCE,
      reference_image_url: refs.length > 0 ? JSON.stringify(refs) : null,
    })
    .select()
    .single()
  if (insertError || !row) {
    // No row id exists yet — a random dedupe key makes each lost-credit incident its own alert.
    await refundQuietly(serviceClient, userId, `Story Studio refund: failed to create record`, crypto.randomUUID())
    console.error('[story-studio] image row insert failed:', insertError)
    throw new StoryImageError('Failed to create image record', 500)
  }

  try {
    const refBase64s = refs.length > 0 ? await Promise.all(refs.map(downloadAndDownscaleRef)) : undefined
    const { buffer, contentType } = await generateGptImage(prompt, DEFAULT_GPT_IMAGE_MODEL, 'medium', aspectRatio, refBase64s)
    const ext = contentType.includes('png') ? 'png' : 'jpg'
    const storagePath = `${userId}/${row.id}.${ext}`
    const imageUrl = await uploadImageToStorage(buffer, contentType, storagePath, serviceClient, STORAGE_BUCKET)

    await serviceClient
      .from('ai_image_generations')
      .update({ status: 'completed', image_url: imageUrl, storage_path: storagePath })
      .eq('id', row.id)

    return { rowId: row.id, imageUrl, storagePath }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Generation failed'
    await serviceClient
      .from('ai_image_generations')
      .update({ status: 'failed', error_message: message })
      .eq('id', row.id)
    await refundQuietly(serviceClient, userId, `Story Studio refund: image generation failed`, row.id)
    // sanitized reason: provider messages can carry URLs/internal detail
    const isFilter = /safety|content|policy|filter/i.test(message)
    throw new StoryImageError(
      isFilter
        ? 'The image was blocked by the content filter — adjust the description and retry (credit refunded)'
        : 'Image generation failed — credit refunded, please retry',
      isFilter ? 422 : 502
    )
  }
}

async function refundQuietly(serviceClient: SupabaseClient, userId: string, description: string, dedupeKey: string) {
  // best-effort refund — { error } already checked below; try guards a network throw
  try { // rpc-trycatch-ok
    const { error } = await serviceClient.rpc('refund_credits', {
      p_publisher_id: userId,
      p_amount: 1,
      p_description: description,
      p_related_id: null,
      p_video_gen_id: null,
    })
    if (error) {
      console.error('[story-studio] REFUND FAILED (1 credit):', error)
      await reportRefundFailure(serviceClient, {
        dedupeKey,
        message: `${description} — refund of 1 credit FAILED`,
        context: { rpc: 'refund_credits', publisherId: userId, amount: 1, error: error.message },
      })
    }
  } catch (err) {
    console.error('[story-studio] REFUND FAILED (1 credit):', err)
    await reportRefundFailure(serviceClient, {
      dedupeKey,
      message: `${description} — refund of 1 credit THREW`,
      context: { rpc: 'refund_credits', publisherId: userId, amount: 1, error: err instanceof Error ? err.message : String(err) },
    })
  }
}
