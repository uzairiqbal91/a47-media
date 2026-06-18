import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { generateStoryImage, StoryImageError } from '@/lib/story-studio/generate-image'
import { buildEndKeyframePrompt } from '@/lib/ai/story-studio/prompts'
import { passesLikenessGate } from '@/lib/ai/story-studio/likeness-gate'
import type { VisualStyle } from '@/types/story-studio'

export const maxDuration = 300

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Generate (or regenerate) a shot's ENDING keyframe — 1 credit.
 * Phase 3 (match_cut): a shot that a `match_cut` follows needs its own closing
 * still so the next shot can echo its composition, and so the shot can be pinned
 * (first+last) to actually END on it. The ending frame is conditioned on the
 * shot's own refs + its opening keyframe (so it reads as the same shot ending).
 */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: shot } = await supabase
    .from('story_shots')
    .select('id, shot_number, end_image_prompt, end_keyframe_status, keyframe_url, video_status, story_episodes(story_projects(visual_style, aspect_ratio)), story_shot_references(position, story_reference_assets(id, image_url, status))')
    .eq('id', id)
    .eq('publisher_id', user.id)
    .single()
  if (!shot) return NextResponse.json({ error: 'Shot not found' }, { status: 404 })
  if (!shot.end_image_prompt) {
    return NextResponse.json({ error: 'This shot has no ending-frame description (only match_cut seams need one)' }, { status: 400 })
  }

  const ep = Array.isArray(shot.story_episodes) ? shot.story_episodes[0] : shot.story_episodes
  const proj = ep && (Array.isArray(ep.story_projects) ? ep.story_projects[0] : ep.story_projects)
  const visualStyle = (proj?.visual_style ?? null) as VisualStyle | null
  const aspectRatio = ((proj as { aspect_ratio?: string } | null)?.aspect_ratio ?? '9:16') as '9:16' | '16:9' | '1:1'

  if (shot.video_status === 'queued' || shot.video_status === 'rendering') {
    return NextResponse.json(
      { error: 'This shot is rendering — wait for it to finish before changing the ending keyframe' },
      { status: 409 }
    )
  }

  if (!(await passesLikenessGate(shot.end_image_prompt))) {
    return NextResponse.json(
      { error: 'The ending-frame prompt resembles a real person — adjust it before generating' },
      { status: 422 }
    )
  }

  const serviceClient = await createServiceClient()

  // CAS → generating (double-click ≠ double-charge)
  const { data: claimed } = await serviceClient
    .from('story_shots')
    .update({ end_keyframe_status: 'generating' })
    .eq('id', id)
    .in('end_keyframe_status', ['none', 'ready', 'approved', 'failed'])
    .select('id')
    .maybeSingle()
  if (!claimed) return NextResponse.json({ error: 'Already generating' }, { status: 409 })

  // condition on the shot's READY reference images, ordered by position
  const assetRefs = (shot.story_shot_references ?? [])
    .sort((a, b) => a.position - b.position)
    .map(link => {
      const asset = Array.isArray(link.story_reference_assets)
        ? link.story_reference_assets[0]
        : link.story_reference_assets
      return asset?.status === 'ready' ? asset.image_url : null
    })
    .filter((u): u is string => !!u)

  // the shot's own OPENING keyframe rides as the FIRST reference so the ending
  // reads as the same shot (same location/characters/lighting), only moved on.
  const openingAnchor = shot.keyframe_url ?? null
  const refUrls = (openingAnchor ? [openingAnchor, ...assetRefs] : assetRefs).slice(0, 4)

  try {
    const result = await generateStoryImage({
      userId: user.id,
      prompt: buildEndKeyframePrompt(shot.end_image_prompt, visualStyle, { hasOpeningAnchor: !!openingAnchor }),
      referenceUrls: refUrls,
      aspectRatio,
      description: 'Story Studio ending keyframe',
      supabase,
      serviceClient,
    })
    const { data: updated, error: updateError } = await serviceClient
      .from('story_shots')
      .update({
        end_keyframe_status: 'ready', // regeneration resets approval by definition
        end_keyframe_url: result.imageUrl,
        end_keyframe_storage_path: result.storagePath,
      })
      .eq('id', id)
      .select('id, end_keyframe_url, end_keyframe_status, updated_at')
      .single()
    if (updateError || !updated) throw new StoryImageError('Failed to save ending keyframe', 500)
    return NextResponse.json({ shot: updated })
  } catch (err) {
    await serviceClient.from('story_shots').update({ end_keyframe_status: 'failed' }).eq('id', id)
    if (err instanceof StoryImageError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    console.error('[story-studio] ending keyframe generation failed:', err)
    return NextResponse.json({ error: 'Generation failed — credit refunded, please retry' }, { status: 502 })
  }
}
