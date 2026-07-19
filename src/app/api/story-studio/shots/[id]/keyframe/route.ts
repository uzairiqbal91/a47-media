import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { generateStoryImage, StoryImageError } from '@/lib/story-studio/generate-image'
import { buildKeyframePrompt } from '@/lib/ai/story-studio/prompts'
import { orderedEpisodeShots, predecessorOf } from '@/lib/story-studio/shot-neighbors'
import type { VisualStyle } from '@/types/story-studio'
import { reportRefundFailure } from '@/lib/ops/report-refund-failure'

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

  try { // rpc-trycatch-ok: error boundary; the refund_credits in the failure path below checks { error }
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
        // the motion board was conditioned on the OLD keyframe — invalidate it so
        // it isn't reused (misaligned pose guide) and the UI offers a fresh one.
        motion_board_url: null,
        motion_board_path: null,
        motion_board_status: 'none',
      })
      .eq('id', id)
      // MUST return `stale` + motion_board_status — both were just changed; without
      // them the client's optimistic merge keeps the old values and Step 6
      // (approved && !stale) / the board card stay out of sync.
      .select('id, keyframe_url, keyframe_status, stale, motion_board_url, motion_board_status, updated_at')
      .single()
    if (updateError || !updated) {
      // The image generated + charged, but attaching it to the shot failed.
      // generateStoryImage only self-refunds on ITS OWN failure, so refund here
      // explicitly — otherwise the user loses a credit while the message claims
      // it was refunded. p_video_gen_id MUST be null: the idempotency guard keys
      // on ai_video_generations.credits_refunded, and result.rowId is an
      // ai_image_generations id that would never match → RPC returns -1 and
      // refunds nothing. This is an image charge; refund unconditionally (this
      // branch runs at most once per save-failure), mirroring generateStoryImage.
      const { error: refundError } = await serviceClient.rpc('refund_credits', {
        p_publisher_id: user.id,
        p_amount: 1,
        p_description: 'Story Studio refund: keyframe save failed',
        p_related_id: null,
        p_video_gen_id: null,
      })
      if (refundError) {
        console.error('[story-studio] keyframe save-fail refund error:', refundError)
        await reportRefundFailure(serviceClient, {
          dedupeKey: result.rowId,
          message: 'Story Studio keyframe save-fail refund of 1 credit failed',
          context: { rpc: 'refund_credits', publisherId: user.id, amount: 1, shotId: id, error: refundError.message },
        })
      }
      await serviceClient.from('story_shots').update({ keyframe_status: 'failed' }).eq('id', id)
      return NextResponse.json(
        { error: 'Generated the image but failed to attach it — credit refunded, please retry' },
        { status: 500 }
      )
    }
    return NextResponse.json({ shot: updated })
  } catch (err) {
    await serviceClient.from('story_shots').update({ keyframe_status: 'failed' }).eq('id', id)
    if (err instanceof StoryImageError) {
      // generateStoryImage already refunds on its own failures; surface its
      // (accurate) message verbatim rather than re-claiming a refund.
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    console.error('[story-studio] keyframe generation failed:', err)
    return NextResponse.json({ error: 'Keyframe generation failed — please retry' }, { status: 502 })
  }
}
