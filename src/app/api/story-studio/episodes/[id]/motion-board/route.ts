import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { buildMotionBoardPrompt } from '@/lib/ai/story-studio/prompts'
import { generateMotionBoard } from '@/lib/story-studio/generate-motion-board'
import { StoryImageError } from '@/lib/story-studio/generate-image'
import type { VisualStyle } from '@/types/story-studio'

export const maxDuration = 300

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function loadEpisode(supabase: Awaited<ReturnType<typeof createClient>>, id: string, userId: string) {
  return supabase
    .from('story_episodes')
    .select('id, project_id, motion_board_url')
    .eq('id', id)
    .eq('publisher_id', userId)
    .single()
}

/** Current motion board for the episode. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { data: ep } = await loadEpisode(supabase, id, user.id)
  if (!ep) return NextResponse.json({ error: 'Episode not found' }, { status: 404 })
  return NextResponse.json({ motionBoardUrl: ep.motion_board_url ?? null })
}

/** Generate (or regenerate) the motion board — 1 credit. */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: ep } = await loadEpisode(supabase, id, user.id)
  if (!ep) return NextResponse.json({ error: 'Episode not found' }, { status: 404 })

  const [{ data: project }, { data: scenes }, { data: shots }, { data: refs }] = await Promise.all([
    supabase.from('story_projects').select('name, idea_text, visual_style').eq('id', ep.project_id).single(),
    supabase.from('story_scenes').select('id, scene_number').eq('episode_id', id),
    supabase.from('story_shots').select('scene_id, shot_number, video_prompt, image_prompt').eq('episode_id', id),
    supabase.from('story_reference_assets').select('kind, name, description, image_url, status').eq('project_id', ep.project_id),
  ])
  if (!project) return NextResponse.json({ error: 'Project not found' }, { status: 404 })
  if (!shots || shots.length === 0) {
    return NextResponse.json({ error: 'Storyboard the shots first — the motion board is built from them' }, { status: 409 })
  }

  // narrative order: scene_number, then shot_number within a scene
  const sceneOrder = new Map((scenes ?? []).map(s => [s.id, s.scene_number]))
  const ordered = [...shots].sort((a, b) =>
    (sceneOrder.get(a.scene_id) ?? 0) - (sceneOrder.get(b.scene_id) ?? 0) || a.shot_number - b.shot_number)
  const beats = ordered
    .map(s => (s.video_prompt ?? s.image_prompt ?? '').replace(/\s+/g, ' ').trim().slice(0, 90))
    .filter(Boolean)
  if (beats.length === 0) {
    return NextResponse.json({ error: 'Shots have no prompts yet — generate the storyboard first' }, { status: 409 })
  }

  const ready = (refs ?? []).filter(r => r.status === 'ready' && r.image_url)
  const characters = ready.filter(r => r.kind === 'character').map(r => ({ name: r.name, description: r.description }))
  const environments = ready.filter(r => r.kind === 'environment').map(r => ({ name: r.name, description: r.description }))
  // character refs first (identity matters most), then environment, capped downstream
  const referenceUrls = [
    ...ready.filter(r => r.kind === 'character'),
    ...ready.filter(r => r.kind === 'environment'),
  ].map(r => r.image_url as string)

  const prompt = buildMotionBoardPrompt({
    title: project.name,
    premise: (project.idea_text ?? '').replace(/\s+/g, ' ').trim().slice(0, 240),
    visualStyle: (project.visual_style ?? null) as VisualStyle | null,
    characters,
    environments,
    beats,
  })

  const serviceClient = await createServiceClient()
  try {
    const { imageUrl, storagePath } = await generateMotionBoard({
      userId: user.id, episodeId: id, prompt, referenceUrls, serviceClient,
      timestamp: Date.now(),
    })
    await serviceClient.from('story_episodes')
      .update({ motion_board_url: imageUrl, motion_board_path: storagePath })
      .eq('id', id)
    return NextResponse.json({ motionBoardUrl: imageUrl })
  } catch (err) {
    if (err instanceof StoryImageError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[story-studio] motion board failed:', err)
    return NextResponse.json({ error: 'Motion board generation failed' }, { status: 502 })
  }
}

/** Remove the motion board (renders stop using it). */
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { data: ep } = await loadEpisode(supabase, id, user.id)
  if (!ep) return NextResponse.json({ error: 'Episode not found' }, { status: 404 })
  await supabase.from('story_episodes').update({ motion_board_url: null, motion_board_path: null }).eq('id', id).eq('publisher_id', user.id)
  return NextResponse.json({ ok: true })
}
