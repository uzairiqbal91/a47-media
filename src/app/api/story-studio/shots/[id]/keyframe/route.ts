import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { generateStoryImage, StoryImageError } from '@/lib/story-studio/generate-image'
import { buildKeyframePrompt } from '@/lib/ai/story-studio/prompts'
import { passesLikenessGate } from '@/lib/ai/story-studio/likeness-gate'
import { orderedEpisodeShots, predecessorOf } from '@/lib/story-studio/shot-neighbors'
import type { VisualStyle } from '@/types/story-studio'

export const maxDuration = 300

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Generate (or regenerate) a shot's keyframe — 1 credit. Regeneration resets approval. */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: shot } = await supabase
    .from('story_shots')
    .select('id, scene_id, episode_id, shot_number, transition, continuity_anchor, image_prompt, keyframe_status, video_status, story_episodes(story_projects(visual_style, aspect_ratio)), story_shot_references(position, story_reference_assets(id, image_url, status))')
    .eq('id', id)
    .eq('publisher_id', user.id)
    .single()
  if (!shot) return NextResponse.json({ error: 'Shot not found' }, { status: 404 })
  if (!shot.image_prompt) return NextResponse.json({ error: 'Shot has no image prompt' }, { status: 400 })

  // project visual style (the look-lock) — episode → project
  const ep = Array.isArray(shot.story_episodes) ? shot.story_episodes[0] : shot.story_episodes
  const proj = ep && (Array.isArray(ep.story_projects) ? ep.story_projects[0] : ep.story_projects)
  const visualStyle = (proj?.visual_style ?? null) as VisualStyle | null
  const aspectRatio = ((proj as { aspect_ratio?: string } | null)?.aspect_ratio ?? '9:16') as '9:16' | '16:9' | '1:1'

  // a keyframe swap under a queued/rendering shot would render the wrong frame
  if (shot.video_status === 'queued' || shot.video_status === 'rendering') {
    return NextResponse.json(
      { error: 'This shot is rendering — wait for it to finish before changing the keyframe' },
      { status: 409 }
    )
  }

  if (!(await passesLikenessGate(shot.image_prompt))) {
    return NextResponse.json(
      { error: 'The image prompt resembles a real person — adjust it before generating' },
      { status: 422 }
    )
  }

  const serviceClient = await createServiceClient()

  // CAS → generating (double-click ≠ double-charge)
  const { data: claimed } = await serviceClient
    .from('story_shots')
    .update({ keyframe_status: 'generating' })
    .eq('id', id)
    .in('keyframe_status', ['none', 'ready', 'approved', 'failed'])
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

  // Leading reference resolves to ONE of two continuity directives (mutually
  // exclusive), else none:
  //  • match_cut → echo the PREDECESSOR's ENDING frame (narrative order, across
  //    scenes). A graphic-match to a new scene: same composition, new content.
  //  • continuity_anchor → match the previous IN-SCENE shot's keyframe (same
  //    space, re-framed). First-in-scene shots have no prior → fresh look.
  let anchorUrl: string | null = null
  let matchCutEcho = false
  if (shot.transition === 'match_cut') {
    const ordered = await orderedEpisodeShots(serviceClient, shot.episode_id)
    const prev = predecessorOf(ordered, id)
    if (prev && ['ready', 'approved'].includes(prev.end_keyframe_status) && prev.end_keyframe_url) {
      anchorUrl = prev.end_keyframe_url
      matchCutEcho = true
    }
  }
  if (!anchorUrl && shot.continuity_anchor) {
    const { data: prior } = await serviceClient
      .from('story_shots')
      .select('keyframe_url')
      .eq('scene_id', shot.scene_id)
      .lt('shot_number', shot.shot_number)
      .in('keyframe_status', ['ready', 'approved'])
      .not('keyframe_url', 'is', null)
      .order('shot_number', { ascending: false })
      .limit(1)
      .maybeSingle()
    anchorUrl = prior?.keyframe_url ?? null
  }
  // anchor first, then asset refs, capped at the 4-ref limit
  const refUrls = (anchorUrl ? [anchorUrl, ...assetRefs] : assetRefs).slice(0, 4)

  try {
    const result = await generateStoryImage({
      userId: user.id,
      prompt: buildKeyframePrompt(shot.image_prompt, visualStyle, {
        continuityAnchor: !!anchorUrl && !matchCutEcho,
        matchCutEcho,
      }),
      referenceUrls: refUrls,
      aspectRatio,
      description: 'Story Studio keyframe',
      supabase,
      serviceClient,
    })
    const { data: updated, error: updateError } = await serviceClient
      .from('story_shots')
      .update({
        keyframe_status: 'ready', // regeneration resets approval by definition
        keyframe_url: result.imageUrl,
        keyframe_storage_path: result.storagePath,
        stale: false, // regenerating the keyframe is how a stale shot recovers
      })
      .eq('id', id)
      // MUST return `stale` — it was just cleared; without it the client's
      // optimistic merge keeps stale=true and Step 6 (approved && !stale) stays
      // locked even though the shot is renderable.
      .select('id, keyframe_url, keyframe_status, stale, updated_at')
      .single()
    if (updateError || !updated) throw new StoryImageError('Failed to save keyframe', 500)
    return NextResponse.json({ shot: updated })
  } catch (err) {
    await serviceClient.from('story_shots').update({ keyframe_status: 'failed' }).eq('id', id)
    if (err instanceof StoryImageError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    console.error('[story-studio] keyframe generation failed:', err)
    return NextResponse.json({ error: 'Generation failed — credit refunded, please retry' }, { status: 502 })
  }
}
