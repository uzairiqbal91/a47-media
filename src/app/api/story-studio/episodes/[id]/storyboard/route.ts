import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { callOpenRouter, parseAIResponse } from '@/lib/ai/openrouter'
import { buildStoryboardScenePrompts } from '@/lib/ai/story-studio/prompts'
import { checkStoryLlmRateLimit } from '@/lib/story-studio/rate-limit'
import {
  beatSheetSchema, storyboardSceneResponseSchema, MAX_SHOTS_PER_EPISODE,
  type Beat, type StoryGenre,
} from '@/types/story-studio'

export const maxDuration = 300

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SCENE_CONCURRENCY = 3

/** Propose shots for every scene that has none yet (LLM, free). */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const rate = checkStoryLlmRateLimit(user.id)
  if (!rate.allowed) {
    return NextResponse.json({ error: `Generation limit reached (${rate.limit}/hour).` }, { status: 429 })
  }

  const { data: episode } = await supabase
    .from('story_episodes')
    .select('id, beat_sheet, current_step, story_projects(id, genre)')
    .eq('id', id)
    .eq('publisher_id', user.id)
    .single()
  if (!episode) return NextResponse.json({ error: 'Episode not found' }, { status: 404 })

  const project = Array.isArray(episode.story_projects) ? episode.story_projects[0] : episode.story_projects
  const beatSheet = beatSheetSchema.safeParse(episode.beat_sheet)
  if (!project || !beatSheet.success || !beatSheet.data.digest) {
    return NextResponse.json({ error: 'Approve the script first' }, { status: 409 })
  }

  const [{ data: scenes }, { data: references }, { count: existingShots }] = await Promise.all([
    supabase.from('story_scenes')
      .select('id, scene_number, description, script_text')
      .eq('episode_id', id).order('scene_number'),
    supabase.from('story_reference_assets')
      .select('id, name, kind, status')
      .eq('project_id', project.id),
    supabase.from('story_shots')
      .select('id', { count: 'exact', head: true })
      .eq('episode_id', id),
  ])
  if (!scenes?.length) return NextResponse.json({ error: 'Approve the script first' }, { status: 409 })
  if ((existingShots ?? 0) > 0) {
    return NextResponse.json({ error: 'Storyboard already exists' }, { status: 409 })
  }

  const refList = (references ?? []).map(r => ({ id: r.id, name: r.name, kind: r.kind }))
  const refByName = new Map(refList.map(r => [r.name.toLowerCase(), r.id]))
  const genre = project.genre as StoryGenre
  const { digest, beats } = beatSheet.data

  interface SceneShots {
    sceneId: string
    sceneNumber: number
    ok: boolean
    error?: string
    shots?: Array<{ shotNumber: number; vinRole: string; durationSec: number; imagePrompt: string; videoPrompt: string; referenceNames: string[] }>
  }

  async function generateForScene(scene: NonNullable<typeof scenes>[number]): Promise<SceneShots> {
    const beat: Beat | undefined = beats.find(b => b.beatNumber === scene.scene_number)
    if (!beat) return { sceneId: scene.id, sceneNumber: scene.scene_number, ok: false, error: 'No matching beat' }
    try {
      const { system, user: userPrompt } = buildStoryboardScenePrompts(
        genre, digest!,
        { sceneNumber: scene.scene_number, description: scene.description ?? '', scriptText: scene.script_text ?? '' },
        beat, refList,
      )
      const raw = await callOpenRouter(system, userPrompt, {
        temperature: 0.7, maxTokens: 4096, timeout: 120_000, responseFormat: { type: 'json_object' },
      })
      const validated = storyboardSceneResponseSchema.safeParse(parseAIResponse(raw))
      if (!validated.success) {
        return { sceneId: scene.id, sceneNumber: scene.scene_number, ok: false, error: 'Invalid structure — retry' }
      }
      return { sceneId: scene.id, sceneNumber: scene.scene_number, ok: true, shots: validated.data.shots }
    } catch (error) {
      console.error(`[story-studio] storyboard scene ${scene.scene_number} failed:`, error)
      return { sceneId: scene.id, sceneNumber: scene.scene_number, ok: false, error: 'Generation failed — retry' }
    }
  }

  const sceneResults: SceneShots[] = []
  for (let i = 0; i < scenes.length; i += SCENE_CONCURRENCY) {
    const settled = await Promise.allSettled(scenes.slice(i, i + SCENE_CONCURRENCY).map(generateForScene))
    for (const s of settled) {
      if (s.status === 'fulfilled') sceneResults.push(s.value)
    }
  }

  // Insert shots scene by scene, enforcing the episode cap
  let totalShots = 0
  for (const result of sceneResults) {
    if (!result.ok || !result.shots) continue
    const room = MAX_SHOTS_PER_EPISODE - totalShots
    const shots = result.shots.slice(0, Math.max(0, room))
    if (shots.length < result.shots.length) {
      result.error = `Episode shot cap (${MAX_SHOTS_PER_EPISODE}) reached — some shots dropped`
    }
    totalShots += shots.length
    if (shots.length === 0) continue

    const { data: insertedShots, error: shotError } = await supabase
      .from('story_shots')
      .insert(shots.map(s => ({
        scene_id: result.sceneId,
        episode_id: id,
        publisher_id: user.id,
        shot_number: s.shotNumber,
        vin_role: s.vinRole,
        duration_sec: s.durationSec,
        image_prompt: s.imagePrompt,
        video_prompt: s.videoPrompt,
      })))
      .select('id, shot_number')
    if (shotError || !insertedShots) {
      console.error('[story-studio] shot insert failed:', shotError)
      result.ok = false
      result.error = 'Failed to save shots'
      continue
    }

    // shot → reference links (RLS WITH CHECK verifies ownership + same project)
    const links = []
    for (const shot of insertedShots) {
      const spec = shots.find(s => s.shotNumber === shot.shot_number)
      if (!spec) continue
      let position = 1
      for (const name of spec.referenceNames.slice(0, 4)) {
        const refId = refByName.get(name.toLowerCase())
        if (refId) links.push({ shot_id: shot.id, reference_asset_id: refId, position: position++ })
      }
    }
    if (links.length > 0) {
      const { error: linkError } = await supabase.from('story_shot_references').insert(links)
      if (linkError) console.error('[story-studio] shot reference links failed:', linkError)
    }
  }

  if (totalShots > 0 && episode.current_step === 'references') {
    await supabase.from('story_episodes').update({ current_step: 'storyboard' })
      .eq('id', id).eq('publisher_id', user.id)
  }

  const { data: allShots } = await supabase
    .from('story_shots')
    .select('id, scene_id, shot_number, vin_role, duration_sec, image_prompt, video_prompt, keyframe_url, keyframe_status, video_status, stale, error_message, updated_at, story_shot_references(reference_asset_id, position)')
    .eq('episode_id', id)
    .order('shot_number')

  return NextResponse.json({
    results: sceneResults.map(r => ({ sceneNumber: r.sceneNumber, ok: r.ok, error: r.error })),
    shots: allShots ?? [],
  })
}
