import sharp from 'sharp'
import type { SupabaseClient } from '@supabase/supabase-js'
import { generateGptImage2 } from '@/lib/ai/gpt-image'
import { uploadImageToStorage } from '@/lib/ai/image-storage'
import { STORAGE_BUCKET } from '@/lib/ai/ai-image-models'
import { StoryImageError } from '@/lib/story-studio/generate-image'
import { reportRefundFailure } from '@/lib/ops/report-refund-failure'

// Motion-board image generation. Unlike the keyframe path (generateStoryImage,
// capped at 1000 chars + locked 9:16/medium), the board needs the full board
// structure + 16:9 + higher fidelity, so it calls GPT Image 2 directly. Bills
// 1 credit upfront, refunds on failure. Character + environment reference IMAGES
// are passed to the model to hold consistency (same mechanism as keyframes).

const REF_MAX_DIM = 1536
const MAX_REFS = 4

async function downscaleRef(url: string): Promise<{ base64: string; mimeType: string }> {
  const res = await fetch(url)
  if (!res.ok) throw new StoryImageError(`Failed to download reference image (${res.status})`, 502)
  const buf = Buffer.from(await res.arrayBuffer())
  const small = await sharp(buf)
    .resize(REF_MAX_DIM, REF_MAX_DIM, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 90 })
    .toBuffer()
  return { base64: small.toString('base64'), mimeType: 'image/jpeg' }
}

export interface GenerateMotionBoardInput {
  userId: string
  subjectId: string // shot id (or episode id) — used in the storage key
  prompt: string
  referenceUrls: string[] // character + environment reference images (public URLs)
  serviceClient: SupabaseClient
  timestamp: number // unique storage key (passed in; route context)
}

export async function generateMotionBoard(input: GenerateMotionBoardInput): Promise<{ imageUrl: string; storagePath: string }> {
  const { userId, subjectId, prompt, referenceUrls, serviceClient, timestamp } = input

  const { error: deductError } = await serviceClient.rpc('deduct_credits', {
    p_publisher_id: userId,
    p_amount: 1,
    p_description: 'Story Studio motion board',
    p_related_id: null,
  })
  if (deductError) throw new StoryImageError('Insufficient credits (1 credit per motion board)', 402)

  try {
    const refs = referenceUrls.slice(0, MAX_REFS)
    const refBase64s = refs.length > 0 ? await Promise.all(refs.map(downscaleRef)) : undefined
    const { buffer, contentType } = await generateGptImage2(prompt, 'high', '16:9', refBase64s)
    const ext = contentType.includes('png') ? 'png' : 'jpg'
    const storagePath = `${userId}/motion-board-${subjectId}-${timestamp}.${ext}`
    const imageUrl = await uploadImageToStorage(buffer, contentType, storagePath, serviceClient, STORAGE_BUCKET)
    return { imageUrl, storagePath }
  } catch (err) {
    try { // rpc-trycatch-ok: best-effort refund — { error } logged below; try guards a network throw
      const { error: refundError } = await serviceClient.rpc('refund_credits', {
        p_publisher_id: userId, p_amount: 1,
        p_description: 'Story Studio refund: motion board failed',
        p_related_id: null, p_video_gen_id: null,
      })
      if (refundError) {
        console.error('[story-studio] motion-board REFUND FAILED:', refundError)
        await reportRefundFailure(serviceClient, {
          dedupeKey: `motion-board-${subjectId}`,
          message: 'Story Studio motion-board refund of 1 credit failed',
          context: { rpc: 'refund_credits', publisherId: userId, amount: 1, error: refundError.message },
        })
      }
    } catch (e) {
      console.error('[story-studio] motion-board REFUND threw:', e)
      await reportRefundFailure(serviceClient, {
        dedupeKey: `motion-board-${subjectId}`,
        message: 'Story Studio motion-board refund of 1 credit threw',
        context: { rpc: 'refund_credits', publisherId: userId, amount: 1, error: e instanceof Error ? e.message : String(e) },
      })
    }
    if (err instanceof StoryImageError) throw err
    const message = err instanceof Error ? err.message : 'Generation failed'
    const isFilter = /safety|content|policy|filter/i.test(message)
    throw new StoryImageError(
      isFilter
        ? 'The board was blocked by the content filter — adjust the story and retry (credit refunded)'
        : 'Motion board generation failed — credit refunded, please retry',
      isFilter ? 422 : 502,
    )
  }
}
