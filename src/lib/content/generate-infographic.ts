import { NextResponse } from 'next/server'
import { callOpenRouterImageGen, GENERATE_INFOGRAPHIC_PROMPT } from '@/lib/ai'
import { ASPECT_RATIO_DIMENSIONS, VALID_ASPECT_RATIOS } from '@/lib/wizard/format-config'
import type { ContentGenContext } from './types'

/**
 * INFOGRAPHIC FORMAT: AI image generation (Gemini 3 Pro Image via OpenRouter).
 */
export async function generateInfographic(ctx: ContentGenContext): Promise<NextResponse> {
  const { runId, supabase, run, news, storyboard, storyboardArtifact, aspectRatio, refundCredits } = ctx

  const graphicStructure = storyboard.graphic_structure
  if (!graphicStructure) {
    await refundCredits('missing graphic_structure in storyboard')
    return NextResponse.json(
      { error: 'Storyboard must have graphic_structure for infographic generation.' },
      { status: 400 }
    )
  }

  // Resolve dimensions from aspect ratio (shortest edge = 2160px)
  const ratioKey = aspectRatio && VALID_ASPECT_RATIOS.includes(aspectRatio) ? aspectRatio : '9:16'
  const dims = ASPECT_RATIO_DIMENSIONS[ratioKey]

  // Build the image generation prompt
  const prompt = GENERATE_INFOGRAPHIC_PROMPT(
    graphicStructure,
    news?.title || 'Untitled Article',
    news?.summary || '',
    { width: dims.width, height: dims.height, label: ratioKey }
  )

  // Generate image via OpenRouter (Gemini 3 Pro Image)
  const { base64Data, mimeType, textResponse } = await callOpenRouterImageGen(prompt, ratioKey)

  // Convert base64 to Uint8Array for storage upload
  const imageBuffer = Buffer.from(base64Data, 'base64')
  const imageBytes = new Uint8Array(imageBuffer)

  // Determine next version number
  const { data: existingOutputs } = await supabase
    .from('content_outputs')
    .select('version_number')
    .eq('run_id', runId)
    .order('version_number', { ascending: false })
    .limit(1)

  const nextVersion = existingOutputs && existingOutputs.length > 0
    ? existingOutputs[0].version_number + 1
    : 1

  // Determine file extension from mime type
  const ext = mimeType === 'image/jpeg' ? 'jpg' : 'png'
  const storagePath = `${runId}/v${nextVersion}.${ext}`

  // Upload to Supabase Storage
  const { error: uploadError } = await supabase.storage
    .from('infographics')
    .upload(storagePath, imageBytes, {
      contentType: mimeType,
      upsert: false,
    })

  if (uploadError) {
    console.error('Failed to upload infographic:', uploadError)
    await refundCredits('infographic upload failed')
    return NextResponse.json(
      { error: 'Failed to upload infographic image. Please try again.' },
      { status: 500 }
    )
  }

  // Get public URL
  const { data: urlData } = supabase.storage
    .from('infographics')
    .getPublicUrl(storagePath)

  const imageUrl = urlData.publicUrl

  // Build infographic metadata
  const infographicImage = {
    image_url: imageUrl,
    storage_path: storagePath,
    prompt_used: prompt,
    model: 'google/gemini-3-pro-image-preview',
    mime_type: mimeType,
    generated_at: new Date().toISOString(),
    news_id: news?.id || '',
    artifact_id: storyboardArtifact?.id || null,
    text_response: textResponse || null,
  }

  // Mark existing versions as not current
  if (nextVersion > 1) {
    await supabase
      .from('content_outputs')
      .update({ is_current: false })
      .eq('run_id', runId)
      .eq('is_current', true)
  }

  // Insert content_output
  const { error: contentError } = await supabase
    .from('content_outputs')
    .insert({
      run_id: runId,
      client_workspace_id: run.client_workspace_id ?? null,
      content: 'INFOGRAPHIC_FORMAT',
      infographic_image: infographicImage,
      version_number: nextVersion,
      is_current: true,
      status: 'final',
    })

  if (contentError) {
    console.error('Failed to save infographic content:', contentError)
    await refundCredits('infographic DB save failed')
    return NextResponse.json(
      { error: 'Failed to save infographic. Please try again.' },
      { status: 500 }
    )
  }

  // Update run status to completed
  await supabase
    .from('runs')
    .update({
      status: 'completed',
      completed_at: new Date().toISOString(),
    })
    .eq('id', runId)

  return NextResponse.json({
    success: true,
    data: {
      infographic_image: infographicImage,
    },
  })
}
