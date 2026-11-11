import type { SupabaseClient } from '@supabase/supabase-js'

import { NANO_BANANA_PRO_MODEL, SEEDREAM_PRO_MODEL, STORAGE_BUCKET, type AiImageGeneration } from '@/lib/ai/ai-image-models'
import { safeFetch } from '@/lib/net/safe-fetch'
import { studioDurablePointer } from '@/lib/storage/studio-signed-playback'
import { uploadImageThumbnail } from './image-storage'

const MAX_EDITED_IMAGE_BYTES = 30 * 1024 * 1024

/**
 * ENG-2027 — `ai_image_generations.model` holds VENDOR model ids (`ai_image_generations_model_check`):
 * a fallback editor is stored under its vendor id, never the app's short name.
 */
const EDITOR_MODEL_COLUMN: Record<'gpt-image-2.5-flare' | 'nano-banana-pro', string> = {
  'gpt-image-2.5-flare': 'gpt-image-2.5-flare',
  'nano-banana-pro': NANO_BANANA_PRO_MODEL,
}

/**
 * Persist one flattened Seedream edit as a separate AI Images generation.
 *
 * The edit id is also the derivative generation id. That makes persistence replay-safe after the
 * provider URL has been checkpointed: a workflow retry resumes the same row and storage object
 * instead of creating duplicate library images.
 */
export async function persistSeedreamAiImageEditResult(params: {
  client: SupabaseClient
  editId: string
  publisherId: string
  source: AiImageGeneration
  instruction: string
  resultUrl: string
  /** ENG-2027 — the fallback editor that made it when Seedream refused. Absent = Seedream 5.0 Pro. */
  editorModel?: 'gpt-image-2.5-flare' | 'nano-banana-pro'
}): Promise<AiImageGeneration> {
  const { data: existing, error: existingError } = await params.client
    .from('ai_image_generations')
    .select('*')
    .eq('id', params.editId)
    .maybeSingle()
  if (existingError) throw new Error(`Edited image lookup failed: ${existingError.message}`)
  if (existing?.publisher_id !== undefined && existing.publisher_id !== params.publisherId) {
    throw new Error('Edited image identity belongs to another publisher.')
  }
  if (existing?.status === 'completed' && existing.image_url) {
    return existing as AiImageGeneration
  }

  if (!existing) {
    const sourceImageUrl = params.source.image_url
    if (!sourceImageUrl) throw new Error('Source AI image has no image URL.')
    const { error: insertError } = await params.client.from('ai_image_generations').insert({
      id: params.editId,
      publisher_id: params.publisherId,
      prompt: params.instruction.trim(),
      negative_prompt: null,
      size: '2K',
      model: params.editorModel ? EDITOR_MODEL_COLUMN[params.editorModel] : SEEDREAM_PRO_MODEL,
      status: 'processing',
      reference_image_url: JSON.stringify([studioDurablePointer(sourceImageUrl)]),
      media_request_id: null,
    })
    if (insertError) throw new Error(`Edited image record creation failed: ${insertError.message}`)
  } else {
    const { error: resetError } = await params.client.from('ai_image_generations')
      .update({ status: 'processing', error_message: null })
      .eq('id', params.editId)
      .eq('publisher_id', params.publisherId)
    if (resetError) throw new Error(`Edited image record resume failed: ${resetError.message}`)
  }

  const response = await safeFetch(params.resultUrl, { signal: AbortSignal.timeout(30_000) })
  if (!response.ok) throw new Error(`Edited image download failed (${response.status}).`)
  const buffer = Buffer.from(await response.arrayBuffer())
  if (buffer.byteLength === 0 || buffer.byteLength > MAX_EDITED_IMAGE_BYTES) {
    throw new Error('Edited image download had an invalid size.')
  }
  const contentType = response.headers.get('content-type')?.toLowerCase().includes('jpeg')
    ? 'image/jpeg'
    : 'image/png'
  const extension = contentType === 'image/jpeg' ? 'jpg' : 'png'
  const storagePath = `${params.publisherId}/${params.editId}.${extension}`
  const { error: uploadError } = await params.client.storage.from(STORAGE_BUCKET).upload(storagePath, buffer, {
    contentType,
    upsert: true,
  })
  if (uploadError) throw new Error(`Edited image upload failed: ${uploadError.message}`)
  await uploadImageThumbnail(buffer, storagePath, params.client, STORAGE_BUCKET)
  const imageUrl = params.client.storage.from(STORAGE_BUCKET).getPublicUrl(storagePath).data.publicUrl
  const { data: completed, error: completionError } = await params.client.from('ai_image_generations')
    .update({ status: 'completed', image_url: imageUrl, storage_path: storagePath, updated_at: new Date().toISOString() })
    .eq('id', params.editId)
    .eq('publisher_id', params.publisherId)
    .select('*')
    .single()
  if (completionError || !completed) {
    throw new Error(`Edited image completion failed: ${completionError?.message ?? 'missing row'}`)
  }
  return completed as AiImageGeneration
}
