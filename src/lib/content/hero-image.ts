import { createServiceClient } from '@/lib/supabase/server'
import { callOpenRouterImageGen } from '@/lib/ai'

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
    const { base64Data, mimeType } = await callOpenRouterImageGen(prompt, '4:3')

    const imageBuffer = Buffer.from(base64Data, 'base64')
    const imageBytes = new Uint8Array(imageBuffer)

    const ext = mimeType === 'image/jpeg' ? 'jpg' : 'png'
    const storagePath = `${runId}/hero-v${versionNumber}.${ext}`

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
          model: 'google/gemini-3-pro-image-preview',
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
