import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

export const maxDuration = 30

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Live episode state for client re-hydration. The wizard/canvas seed from the
 * page's server fetch (a load-time snapshot); when a surface remounts (the
 * Wizard⇄Canvas toggle) or Next serves a cached RSC payload, that snapshot is
 * stale and in-session generations "disappear". On mount each surface refetches
 * this and replaces its state with current DB truth. Shapes mirror the page
 * query exactly so the setters are drop-in.
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: episode } = await supabase
    .from('story_episodes')
    .select('id, project_id, current_step, beat_sheet, positions')
    .eq('id', id)
    .eq('publisher_id', user.id)
    .single()
  if (!episode) return NextResponse.json({ error: 'Episode not found' }, { status: 404 })

  const [{ data: scenes }, { data: references }, { data: shots }] = await Promise.all([
    supabase.from('story_scenes')
      .select('id, episode_id, scene_number, description, script_text, stale, narration_audio_url, narration_status, updated_at')
      .eq('episode_id', id).order('scene_number'),
    supabase.from('story_reference_assets')
      .select('id, project_id, kind, name, description, image_url, status')
      .eq('project_id', episode.project_id).order('created_at'),
    supabase.from('story_shots')
      .select('id, scene_id, episode_id, shot_number, vin_role, duration_sec, image_prompt, video_prompt, keyframe_url, keyframe_status, video_generation_id, video_status, video_url, stale, error_message, copyright_refined, continuity_anchor, motion_board_url, motion_board_status, transition, end_image_prompt, end_keyframe_url, end_keyframe_status, updated_at')
      .eq('episode_id', id).order('shot_number'),
  ])

  const shotIds = (shots ?? []).map(s => s.id)
  const { data: shotRefs } = shotIds.length
    ? await supabase.from('story_shot_references').select('shot_id, reference_asset_id, position').in('shot_id', shotIds)
    : { data: [] }

  return NextResponse.json({
    currentStep: episode.current_step,
    beatSheet: episode.beat_sheet,
    positions: episode.positions ?? null,
    scenes: scenes ?? [],
    references: references ?? [],
    shots: shots ?? [],
    shotRefs: shotRefs ?? [],
  })
}
