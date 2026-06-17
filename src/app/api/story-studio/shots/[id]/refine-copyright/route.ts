import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { callOpenRouter, parseAIResponse } from '@/lib/ai'
import {
  COPYRIGHT_REFINE_SYSTEM, buildCopyrightRefineUser, copyrightRefineResponseSchema,
} from '@/lib/ai/story-studio/copyright-refine'
import { submitShotRender } from '@/lib/story-studio/submit-shot-render'

export const maxDuration = 60

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Copyright-failed shot recovery. Rewrites the shot's motion prompt to strip
 * recognizable IP (the reason the video model rejected it), persists it, then
 * re-queues the render on the shot's chosen model. The keyframe (already
 * approved) is untouched — only the prompt text the provider moderates changes.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const serviceClient = await createServiceClient()
  const { data: shot } = await serviceClient
    .from('story_shots')
    .select('id, video_prompt, story_episodes(story_projects(visual_style, genre))')
    .eq('id', id)
    .eq('publisher_id', user.id)
    .single()
  if (!shot) return NextResponse.json({ error: 'Shot not found' }, { status: 404 })
  if (!shot.video_prompt) return NextResponse.json({ error: 'Shot has no motion prompt to refine' }, { status: 400 })

  const ep = Array.isArray(shot.story_episodes) ? shot.story_episodes[0] : shot.story_episodes
  const proj = ep && (Array.isArray(ep.story_projects) ? ep.story_projects[0] : ep.story_projects)
  const visualStyle = (proj as { visual_style?: string | null } | null)?.visual_style ?? null
  const genre = (proj as { genre?: string | null } | null)?.genre ?? null

  // rewrite the prompt to remove recognizable IP
  let refined
  try {
    const raw = await callOpenRouter(
      COPYRIGHT_REFINE_SYSTEM,
      buildCopyrightRefineUser({ videoPrompt: shot.video_prompt, visualStyle, genre }),
      { temperature: 0.4, maxTokens: 2000, responseFormat: { type: 'json_object' } },
    )
    refined = copyrightRefineResponseSchema.parse(parseAIResponse(raw))
  } catch (err) {
    console.error(`[story-studio] copyright refine failed (${id}):`, err)
    return NextResponse.json({ error: 'Could not rewrite the prompt — please edit it manually and retry.' }, { status: 502 })
  }

  // persist the rewritten prompt + clear the prior copyright error
  const { error: updateError } = await serviceClient
    .from('story_shots')
    .update({ video_prompt: refined.videoPrompt, error_message: null })
    .eq('id', id)
  if (updateError) {
    console.error(`[story-studio] copyright refine persist failed (${id}):`, updateError)
    return NextResponse.json({ error: 'Failed to save the rewritten prompt' }, { status: 500 })
  }

  // re-queue on the shot's persisted model (no override → submitShotRender reads
  // render_model). submitShotRender's CAS clears copyright_refined, so we mark
  // it true AFTER a successful submit — a repeat copyright failure then escalates
  // the UI to "the keyframe/reference image is the trigger".
  const result = await submitShotRender(serviceClient, user.id, id)
  if (result.status === 202) {
    await serviceClient.from('story_shots').update({ copyright_refined: true }).eq('id', id)
  }

  return NextResponse.json(
    {
      videoPrompt: refined.videoPrompt,
      changes: refined.changes,
      likelyNeedsImageChange: refined.likelyNeedsImageChange,
      imageAssessment: refined.imageAssessment ?? null,
      render: result.body,
    },
    { status: result.status === 202 ? 200 : result.status },
  )
}
