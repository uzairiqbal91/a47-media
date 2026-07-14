import { NextResponse } from 'next/server'
import { parseDurationSeconds } from '@/lib/ai/duration-parser'
import type { ContentGenContext } from './types'

/**
 * VIDEO FORMAT: trigger the VPS worker (fire-and-forget) and return a processing row.
 */
export async function generateVideo(ctx: ContentGenContext): Promise<NextResponse> {
  const { runId, supabase, run, news, format, storyboard, lensMarkdown, brandContext, refundCredits } = ctx

  const videoStructure = storyboard?.video_structure
  if (!videoStructure) {
    await refundCredits('missing video storyboard')
    return NextResponse.json(
      { error: 'Video storyboard required. Please generate a video storyboard first.' },
      { status: 400 }
    )
  }

  const durationSec = parseDurationSeconds(format.spec_details as Record<string, unknown> || {})

  // Determine next version number
  const { data: existingVideoOutputs } = await supabase
    .from('content_outputs')
    .select('version_number')
    .eq('run_id', runId)
    .order('version_number', { ascending: false })
    .limit(1)

  const nextVideoVersion = existingVideoOutputs && existingVideoOutputs.length > 0
    ? existingVideoOutputs[0].version_number + 1
    : 1

  // Mark existing versions as not current
  if (nextVideoVersion > 1) {
    await supabase
      .from('content_outputs')
      .update({ is_current: false })
      .eq('run_id', runId)
      .eq('is_current', true)
  }

  // Create content_outputs row with processing status
  const { data: output, error: contentError } = await supabase
    .from('content_outputs')
    .insert({
      run_id: runId,
      client_workspace_id: run.client_workspace_id ?? null,
      content: { format: 'video', spec_name: format.spec_name, status: 'processing' },
      video_status: 'processing',
      video_progress: 0,
      video_stage: 'Queued for processing',
      version_number: nextVideoVersion,
      is_current: true,
      status: 'processing'
    })
    .select('id')
    .single()

  if (contentError || !output) {
    console.error('Failed to create video content_output:', contentError)
    await refundCredits('video content_output creation failed')
    return NextResponse.json(
      { error: 'Failed to initialize video generation.' },
      { status: 500 }
    )
  }

  // Extract angle context for script-expander
  const { data: videoAnglesArtifact } = await supabase
    .from('artifacts')
    .select('content')
    .eq('run_id', runId)
    .eq('artifact_type', 'angles')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  const fullAngle = videoAnglesArtifact?.content?.angle_menu?.[run.selected_angle_index ?? 0]
    || (Array.isArray(videoAnglesArtifact?.content) ? videoAnglesArtifact.content[run.selected_angle_index ?? 0] : null)

  const selectedAngle = storyboard?.generation_meta
    ? {
        angle_id: storyboard.generation_meta.selected_angle_id || '',
        narrative_strategy: storyboard.narrative_strategy || [],
        narrative_framework: storyboard.narrative_framework || { name: '', rationale: '' },
        one_sentence_thesis: fullAngle?.one_sentence_thesis || '',
        key_focus: fullAngle?.key_focus || [],
        suggested_hook: fullAngle?.suggested_hook || '',
        key_quote: fullAngle?.key_quote || '',
        emotional_arc: fullAngle?.emotional_arc || '',
      }
    : null

  // Extract video type config for worker
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const videoType = run.video_types as any
  const videoTypePayload = videoType ? {
    slug: videoType.slug,
    worker_mode: videoType.worker_mode,
    scene_config: videoType.scene_config || {},
    expander_rules: videoType.expander_rules || '',
  } : null

  // Fire-and-forget POST to worker
  // Build presenter config for worker
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const presenterData = run.presenters as any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bgData = run.presenter_backgrounds as any
  let presenterPayload = null
  if (presenterData) {
    // Fetch composite URL for this presenter+background combo
    let compositeUrl: string | null = null
    if (run.presenter_id && run.background_id) {
      const { data: composite } = await supabase
        .from('presenter_composites')
        .select('composite_url')
        .eq('presenter_id', run.presenter_id)
        .eq('background_id', run.background_id)
        .eq('is_active', true)
        .maybeSingle()
      compositeUrl = composite?.composite_url || null
    }

    presenterPayload = {
      slug: presenterData.slug,
      name: presenterData.name,
      voice: run.voice_name || presenterData.default_voice,
      videoPromptBase: presenterData.video_prompt_base,
      negativePrompt: presenterData.negative_prompt,
      backgroundPromptFragment: bgData?.prompt_fragment || '',
      compositeUrl,
    }
  } else if (run.voice_name) {
    // Voiceover mode: no presenter selected but user chose a voice
    // Build minimal payload so the worker uses the selected voice
    presenterPayload = {
      slug: 'ali',
      name: 'Ali',
      voice: run.voice_name,
      videoPromptBase: '',
      negativePrompt: '',
      backgroundPromptFragment: '',
      compositeUrl: null,
    }
  }

  const workerPayload = {
    runId,
    contentOutputId: output.id,
    videoStructure,
    storyboard,
    newsTitle: news?.title || '',
    newsContent: news?.deep_research_article || news?.summary || '',
    lensMarkdown,
    brandContext,
    formatSpec: format,
    durationSec,
    selectedAngle,
    videoType: videoTypePayload,
    presenterConfig: presenterPayload,
  }

  const workerUrl = process.env.VIDEO_WORKER_URL
  if (workerUrl) {
    fetch(`${workerUrl}/jobs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${process.env.VIDEO_WORKER_SECRET || ''}`
      },
      body: JSON.stringify(workerPayload)
    }).catch(err => console.error('[Video] Worker trigger error:', err instanceof Error ? err.message : err))
  } else {
    console.error('[Video] VIDEO_WORKER_URL not configured')
  }

  // Update run status
  await supabase
    .from('runs')
    .update({ status: 'generating' })
    .eq('id', runId)

  return NextResponse.json({
    success: true,
    data: {
      video_status: 'processing',
      video_progress: 0,
      content_output_id: output.id
    }
  })
}
