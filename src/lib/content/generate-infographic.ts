import { NextResponse } from 'next/server'
import { VALID_ASPECT_RATIOS } from '@/lib/wizard/format-config'
import { generateInfographicImage } from '@/lib/content/infographic-image'
import type { ContentGenContext } from './types'

/**
 * INFOGRAPHIC FORMAT — thin caller over the shared native renderer (#346,
 * `src/lib/content/infographic-image.ts`: Seedream text-free field + sharp-typeset text,
 * brand reference conditioning). This wrapper owns what is wizard-specific: version
 * numbering, the `infographic_image` jsonb shape, run completion, and the billing
 * contract — `ctx.refundCredits` fires on EVERY post-deduct failure path.
 */
export async function generateInfographic(ctx: ContentGenContext): Promise<NextResponse> {
  const { runId, supabase, serviceClient, run, news, storyboard, storyboardArtifact, aspectRatio, refundCredits } = ctx

  const graphicStructure = storyboard.graphic_structure
  if (!graphicStructure) {
    await refundCredits('missing graphic_structure in storyboard')
    return NextResponse.json(
      { error: 'Storyboard must have graphic_structure for infographic generation.' },
      { status: 400 }
    )
  }

  const ratioKey = aspectRatio && VALID_ASPECT_RATIOS.includes(aspectRatio) ? aspectRatio : '9:16'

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

  let rendered
  try {
    rendered = await generateInfographicImage({
      graphicStructure,
      newsTitle: news?.title || 'Untitled Article',
      newsSummary: news?.summary || '',
      ratio: ratioKey,
      clientWorkspaceId: run.client_workspace_id ?? null,
      serviceClient,
      // The wizard uploads through the user's RLS client, exactly as the pre-migration
      // implementation did (the storage policy expects the owner).
      uploadClient: supabase,
      storagePath: `${runId}/v${nextVersion}.png`,
    })
  } catch (error) {
    console.error('Failed to render infographic:', error)
    await refundCredits('infographic generation failed')
    return NextResponse.json(
      { error: 'Failed to generate infographic image. Please try again.' },
      { status: 500 }
    )
  }

  if (!rendered.ok) {
    // Moderation is an actionable client error, not a server fault (R8) — refund + 422.
    await refundCredits('infographic moderation rejection')
    return NextResponse.json({ error: rendered.message }, { status: 422 })
  }

  // Build infographic metadata (same jsonb shape as the Gemini era + ref_tier provenance).
  const infographicImage = {
    image_url: rendered.imageUrl,
    storage_path: rendered.storagePath,
    prompt_used: rendered.promptUsed,
    model: rendered.model,
    ref_tier: rendered.refTier,
    mime_type: rendered.mimeType,
    generated_at: new Date().toISOString(),
    news_id: news?.id || '',
    artifact_id: storyboardArtifact?.id || null,
    text_response: null,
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
