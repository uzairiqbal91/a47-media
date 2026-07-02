import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { callOpenRouter, parseAIResponse } from '@/lib/ai/openrouter'
import { buildSceneScriptPrompts } from '@/lib/ai/story-studio/prompts'
import { checkStoryLlmRateLimit } from '@/lib/story-studio/rate-limit'
import {
  beatSheetSchema, sceneScriptResponseSchema,
  type Beat, type StoryGenre, type StoryLanguage,
} from '@/types/story-studio'
import { z } from 'zod'

export const maxDuration = 300

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SCENE_CONCURRENCY = 3
// Attempts per scene around the LLM call + JSON-shape validation (a re-roll fixes
// most malformed responses). Only failing scenes retry; a good scene exits on attempt 1.
const SCENE_GEN_ATTEMPTS = 2

const bodySchema = z.object({
  // omit to generate all scenes; pass to (re)generate a subset (per-item retry)
  sceneNumbers: z.array(z.number().int().positive()).max(12).optional(),
})

interface SceneResult {
  sceneNumber: number
  ok: boolean
  error?: string
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const rate = checkStoryLlmRateLimit(user.id)
  if (!rate.allowed) {
    return NextResponse.json(
      { error: `Generation limit reached (${rate.limit}/hour). Try again later.` },
      { status: 429 }
    )
  }

  const rawBody = await req.json().catch(() => ({}))
  const parsedBody = bodySchema.safeParse(rawBody ?? {})
  if (!parsedBody.success) return NextResponse.json({ error: 'Invalid input' }, { status: 400 })

  const { data: episode } = await supabase
    .from('story_episodes')
    .select('id, beat_sheet, current_step, story_projects(genre, sub_genre, sub_genre_guidance, language)')
    .eq('id', id)
    .eq('publisher_id', user.id)
    .single()
  if (!episode) return NextResponse.json({ error: 'Episode not found' }, { status: 404 })

  const project = Array.isArray(episode.story_projects) ? episode.story_projects[0] : episode.story_projects
  const beatSheet = beatSheetSchema.safeParse(episode.beat_sheet)
  if (!project || !beatSheet.success || !beatSheet.data.digest) {
    return NextResponse.json({ error: 'Approve a beat sheet before generating the script' }, { status: 409 })
  }

  const { beats, digest } = beatSheet.data
  const genre = project.genre as StoryGenre
  const subGenre = project.sub_genre as string | null
  const subGenreGuidance = project.sub_genre_guidance as string | null
  const language = project.language as StoryLanguage | null
  const wanted = parsedBody.data.sceneNumbers
  const targetBeats = wanted ? beats.filter(b => wanted.includes(b.beatNumber)) : beats
  if (targetBeats.length === 0) {
    return NextResponse.json({ error: 'No matching beats' }, { status: 400 })
  }

  async function generateScene(beat: Beat): Promise<SceneResult> {
    try {
      // Retry the LLM call + shape-validation: callOpenRouter retries transport errors
      // (429/502/503/timeouts), but a 200-OK whose JSON fails the scene schema is a
      // one-shot miss that usually succeeds on a re-roll. Without this, a single bad
      // response leaves a permanent GAP (no scene row at that number) that only manual
      // per-scene retry recovers — the intermittent "missing scene" bug.
      let sceneData: { description: string; scriptText: string } | null = null
      for (let attempt = 0; attempt < SCENE_GEN_ATTEMPTS && !sceneData; attempt++) {
        const { system, user: userPrompt } = buildSceneScriptPrompts(genre, digest!, beat, beats.length, subGenre, subGenreGuidance, language)
        const raw = await callOpenRouter(system, userPrompt, {
          temperature: 0.7,
          maxTokens: 2048,
          timeout: 120_000,
          responseFormat: { type: 'json_object' },
        })
        const validated = sceneScriptResponseSchema.safeParse(parseAIResponse(raw))
        if (validated.success) sceneData = validated.data
        else console.warn(`[story-studio] scene ${beat.beatNumber} invalid shape (attempt ${attempt + 1}/${SCENE_GEN_ATTEMPTS})`)
      }
      if (!sceneData) {
        return { sceneNumber: beat.beatNumber, ok: false, error: 'Invalid structure returned — retry this scene' }
      }
      const { description, scriptText } = sceneData
      // upsert on (episode_id, scene_number): beat → scene mapping is 1:1
      const { data: saved, error } = await supabase
        .from('story_scenes')
        .upsert(
          {
            episode_id: id,
            publisher_id: user!.id,
            scene_number: beat.beatNumber,
            description,
            script_text: scriptText,
          },
          { onConflict: 'episode_id,scene_number' }
        )
        .select('id')
        .single()
      if (error || !saved) {
        console.error('[story-studio] scene save failed:', error)
        return { sceneNumber: beat.beatNumber, ok: false, error: 'Failed to save scene' }
      }
      // Symmetric cascade (issue #4): this regenerate rewrites BOTH fields, so
      // invalidate BOTH chains — reset THIS scene's narration (the script
      // changed) and clear its own stale flag (it was just regenerated). The
      // VISUAL restale is done once, episode-wide, after the loop — matching the
      // edit route (PATCH /scenes) and staying safe for cross-scene continuity.
      // On first-ever generation these are no-ops (no shots/narration yet).
      const serviceClient = await createServiceClient()
      await Promise.all([
        serviceClient.from('story_scenes').update({ stale: false }).eq('id', saved.id).eq('stale', true),
        serviceClient.from('story_scenes').update({ narration_status: 'none' }).eq('id', saved.id).neq('narration_status', 'none'),
      ])
      return { sceneNumber: beat.beatNumber, ok: true }
    } catch (error) {
      console.error(`[story-studio] scene ${beat.beatNumber} generation failed:`, error)
      return { sceneNumber: beat.beatNumber, ok: false, error: 'Generation failed — retry this scene' }
    }
  }

  // bounded concurrency: per-scene calls in chunks of SCENE_CONCURRENCY
  const results: SceneResult[] = []
  for (let i = 0; i < targetBeats.length; i += SCENE_CONCURRENCY) {
    const chunk = targetBeats.slice(i, i + SCENE_CONCURRENCY)
    const settled = await Promise.allSettled(chunk.map(generateScene))
    for (const s of settled) {
      results.push(s.status === 'fulfilled' ? s.value : { sceneNumber: -1, ok: false, error: 'Unexpected failure' })
    }
  }

  // Visual restale (issue #4): a regenerated description can shift downstream
  // scenes via the storyboard's continuity threading, which runs FORWARD only — so
  // restale from the EARLIEST regenerated scene forward, not the whole episode (#7).
  // Scenes before it are unaffected. No-op on first-ever generation (no shots yet).
  if (results.some(r => r.ok)) {
    const minAffected = Math.min(...results.filter(r => r.ok).map(r => r.sceneNumber))
    const serviceClient = await createServiceClient()
    const { data: downstream } = await serviceClient
      .from('story_scenes').select('id').eq('episode_id', id).gte('scene_number', minAffected)
    const downstreamIds = (downstream ?? []).map(s => s.id)
    if (downstreamIds.length > 0) {
      await Promise.all([
        serviceClient.from('story_shots').update({ stale: true }).in('scene_id', downstreamIds).eq('stale', false),
        serviceClient.from('story_shots').update({ video_status: 'none' }).in('scene_id', downstreamIds).eq('video_status', 'queued'),
      ])
    }
  }

  if (results.some(r => r.ok) && episode.current_step === 'beats') {
    await supabase
      .from('story_episodes')
      .update({ current_step: 'script' })
      .eq('id', id)
      .eq('publisher_id', user.id)
  }

  const { data: scenes } = await supabase
    .from('story_scenes')
    .select('id, scene_number, description, script_text, stale, narration_audio_url, narration_status')
    .eq('episode_id', id)
    .order('scene_number')

  return NextResponse.json({ results, scenes: scenes ?? [] })
}
