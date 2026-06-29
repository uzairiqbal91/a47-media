import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { callOpenRouter } from '@/lib/ai/openrouter'
import { buildSceneScriptRewritePrompt } from '@/lib/ai/story-studio/prompts'
import { checkStoryLlmRateLimit } from '@/lib/story-studio/rate-limit'
import {
  beatSheetSchema,
  type DramaSubgenre, type StoryGenre, type StoryLanguage,
} from '@/types/story-studio'

export const maxDuration = 60

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The DECOUPLE (issue #1): regenerate ONLY a scene's spoken script — leaving its
 * visual `description` (and therefore its storyboard/shots) untouched. Sized to
 * the scene's REAL video length (sum of shot durations) when shots exist, else
 * the beat estimate. Resets the scene's narration (the new words need re-voicing)
 * but never restales the visual chain.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const rate = checkStoryLlmRateLimit(user.id)
  if (!rate.allowed) {
    return NextResponse.json({ error: `Generation limit reached (${rate.limit}/hour). Try again later.` }, { status: 429 })
  }

  const { data: scene } = await supabase
    .from('story_scenes')
    .select('id, scene_number, description, episode_id, story_episodes(beat_sheet, story_projects(genre, sub_genre, sub_genre_guidance, language))')
    .eq('id', id)
    .eq('publisher_id', user.id)
    .single()
  if (!scene) return NextResponse.json({ error: 'Scene not found' }, { status: 404 })
  if (!scene.description?.trim()) {
    return NextResponse.json({ error: 'Generate the scene first' }, { status: 409 })
  }

  const episode = Array.isArray(scene.story_episodes) ? scene.story_episodes[0] : scene.story_episodes
  const project = episode && (Array.isArray(episode.story_projects) ? episode.story_projects[0] : episode.story_projects)
  const beatSheet = beatSheetSchema.safeParse(episode?.beat_sheet)
  if (!project || !beatSheet.success || !beatSheet.data.digest) {
    return NextResponse.json({ error: 'Approve a beat sheet first' }, { status: 409 })
  }
  const beat = beatSheet.data.beats.find(b => b.beatNumber === scene.scene_number)
  if (!beat) return NextResponse.json({ error: 'No matching beat for this scene' }, { status: 409 })

  // Real video length = sum of this scene's shot durations; fall back to the beat
  // estimate when the scene isn't storyboarded yet.
  const { data: shotRows } = await supabase
    .from('story_shots')
    .select('duration_sec')
    .eq('scene_id', id)
  const budgetSec = (shotRows ?? []).reduce((s, x) => s + (x.duration_sec ?? 0), 0) || beat.durationSec

  const genre = project.genre as StoryGenre
  const subGenre = project.sub_genre as string | null
  const subGenreGuidance = project.sub_genre_guidance as string | null
  const language = project.language as StoryLanguage | null

  let scriptText: string
  try {
    const { system, user: userPrompt } = buildSceneScriptRewritePrompt(
      genre, beatSheet.data.digest, beat, scene.description, budgetSec, subGenre, subGenreGuidance, language,
    )
    scriptText = (await callOpenRouter(system, userPrompt, { temperature: 0.7, maxTokens: 600, timeout: 60_000 })).trim()
  } catch (err) {
    console.error('[story-studio] script-only regen failed:', err)
    return NextResponse.json({ error: 'Generation failed — please retry' }, { status: 502 })
  }
  if (!scriptText) return NextResponse.json({ error: 'Empty script returned — please retry' }, { status: 502 })

  // Write the script ONLY. Reset narration (the words changed → re-voice). The
  // description and all shots are left exactly as they are — this is the decouple.
  // narration_status is a server-managed column (protect trigger), so this MUST
  // go through the service client; ownership was already verified above.
  const serviceClient = await createServiceClient()
  const { data: updated, error } = await serviceClient
    .from('story_scenes')
    .update({ script_text: scriptText, narration_status: 'none' })
    .eq('id', id)
    .eq('publisher_id', user.id)
    .select('id, scene_number, description, script_text, stale, narration_audio_url, narration_status, updated_at')
    .single()
  if (error || !updated) {
    console.error('[story-studio] script-only save failed:', error)
    return NextResponse.json({ error: 'Failed to save the new script' }, { status: 500 })
  }

  return NextResponse.json({ scene: updated })
}
