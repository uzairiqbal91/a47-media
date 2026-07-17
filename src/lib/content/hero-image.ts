import sharp from 'sharp'
import { createServiceClient } from '@/lib/supabase/server'
import { generateSingleImage } from '@/lib/ai/seedream'
import { SEEDREAM_MODEL } from '@/lib/ai/ai-image-models'

/** Hero images are 4:3 landscape (matches the prior Gemini output shape). */
const HERO_WIDTH = 2880
const HERO_HEIGHT = 2160

/**
 * Render a hero illustration via Seedream 5.0 and cover-crop it to 4:3.
 *
 * Seedream only accepts size '2K' (aspect ratio is not an API parameter), so — like
 * the native carousel path — we generate at 2K and crop to the hero's 4:3 frame with
 * sharp. Returns finished PNG bytes ready to upload; throws on generation/download
 * failure so each caller's existing catch marks the row failed.
 */
export async function renderHeroImageBytes(
  prompt: string
): Promise<{ bytes: Uint8Array; mimeType: 'image/png' }> {
  const { tempUrl } = await generateSingleImage(prompt, '2K', false)
  const res = await fetch(tempUrl, { signal: AbortSignal.timeout(30_000) })
  if (!res.ok) throw new Error(`hero image download failed: ${res.status}`)
  const raw = Buffer.from(await res.arrayBuffer())
  const cropped = await sharp(raw)
    .resize(HERO_WIDTH, HERO_HEIGHT, { fit: 'cover' })
    .png()
    .toBuffer()
  return { bytes: new Uint8Array(cropped), mimeType: 'image/png' }
}

/**
 * Fire-and-forget hero image generation for text content outputs.
 * Generates an editorial illustration and updates the content_outputs row.
 * Targets row by specific ID to avoid race conditions with version changes.
 */
export async function generateHeroImageBackground(
  contentOutputId: string,
  runId: string,
  prompt: string,
  versionNumber: number
): Promise<void> {
  try {
    const { bytes: imageBytes, mimeType } = await renderHeroImageBytes(prompt)

    const storagePath = `${runId}/hero-v${versionNumber}.png`

    const serviceClient = await createServiceClient()

    const { error: uploadError } = await serviceClient.storage
      .from('hero-images')
      .upload(storagePath, imageBytes, {
        contentType: mimeType,
        upsert: false,
      })

    if (uploadError) {
      console.error('[Hero Image] Upload failed:', uploadError)
      await serviceClient
        .from('content_outputs')
        .update({ hero_image: { status: 'failed', error: 'Upload failed' } })
        .eq('id', contentOutputId)
      return
    }

    const { data: urlData } = serviceClient.storage
      .from('hero-images')
      .getPublicUrl(storagePath)

    await serviceClient
      .from('content_outputs')
      .update({
        hero_image: {
          status: 'completed',
          image_url: urlData.publicUrl,
          storage_path: storagePath,
          prompt_used: prompt,
          model: SEEDREAM_MODEL,
          mime_type: mimeType,
          generated_at: new Date().toISOString(),
        },
      })
      .eq('id', contentOutputId)

    console.log('[Hero Image] Generated successfully for content_output:', contentOutputId)
  } catch (error) {
    console.error('[Hero Image] Generation failed:', error)
    try {
      const serviceClient = await createServiceClient()
      await serviceClient
        .from('content_outputs')
        .update({
          hero_image: {
            status: 'failed',
            error: error instanceof Error ? error.message : 'Image generation failed',
          },
        })
        .eq('id', contentOutputId)
    } catch (updateErr) {
      console.error('[Hero Image] Failed to update status to failed:', updateErr)
    }
  }
}
